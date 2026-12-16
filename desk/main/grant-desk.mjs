// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The desk side of the agent grant: market catalog, the owner's pad-signed open and revoke, the
 * agent key, the Autopilot and its receipts. Routes live under /grant. */
import { readFileSync, existsSync } from "node:fs";
import { writeFile, appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Connection, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import { appDataDir } from "./permissions.mjs";
import { SessionWallet, assertSigningCluster } from "./session-wallet.mjs";
import { attachPadSignature } from "./pad-signer.mjs";
import { localForkActive, genesisOk, isLocalForkGenesis } from "./localfork.mjs";
import { buildOpenGrant, buildRevoke, grantAddress, readGrant, limitInstruction } from "./grant.mjs";
import { AgentTrader } from "./agent-trader.mjs";
import { GrantAgent } from "./grant-agent.mjs";
import { LLM } from "./llm.mjs";
import { tokenOf, TOKENS } from "./spot-book.mjs";
import * as meteora from "./chains/meteora.mjs";
import * as pmamm from "./chains/pmamm.mjs";
import { pythPrice } from "./pyth.mjs";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const MEMES = ["Bonk", "WIF", "POPCAT", "TRUMP", "FARTCOIN", "PENGU"];
const rpcOf = cluster => cluster === "devnet" ? process.env.PMAMM_RPC || "https://api.devnet.solana.com" : process.env.SOLANA_RPC || "https://api.mainnet-beta.solana.com";
const conn = cluster => new Connection(rpcOf(cluster), { commitment: "confirmed", disableRetryOnRateLimit: true,
  fetch: (url, o) => fetch(url, { ...o, signal: AbortSignal.timeout(20000) }) });
const short = s => s ? s.slice(0, 8) : "";
const toRaw = usd => { if (!Number.isFinite(usd) || usd <= 0 || usd > 1e6) throw new Error("caps must be positive dollars"); return Math.round(usd * 1e6); };

const SUBJECT = { SOL: "So11111111111111111111111111111111111111112", BTC: "cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij", ETH: "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs" };
const LOCAL_ICON = { [USDC]: "/desktop/media/logos/circle.png", "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ": "/desktop/media/logos/circle.png",
  So11111111111111111111111111111111111111112: "/desktop/media/logos/solana.png" };
export const VENUE_ICON = { meteora: "/desktop/media/logos/meteora.png", pmamm: "https://predict-pm-amm.dev/favicon.png" };
const icons = new Map();
/** The token's own brand icon from Jupiter's token list (mainnet identity), cached. */
export async function iconFor(mint) {
  if (LOCAL_ICON[mint]) return LOCAL_ICON[mint];
  if (!icons.has(mint)) icons.set(mint, (async () => {
    try {
      const r = await fetch(`https://lite-api.jup.ag/tokens/v2/search?query=${encodeURIComponent(mint)}`, { signal: AbortSignal.timeout(8000) });
      const row = r.ok ? (await r.json()).find(t => t.id === mint) : null;
      return row?.icon || null;
    } catch { icons.delete(mint); return null; }
  })());
  return icons.get(mint);
}
/** A prediction market shows its subject's logo (SOL, BTC, ETH), read from its question. */
export async function subjectIcon(name = "") {
  const hit = Object.keys(SUBJECT).find(s => new RegExp(`\\b${s}\\b`, "i").test(name));
  return hit ? iconFor(SUBJECT[hit]) : VENUE_ICON.pmamm;
}

/** One local fork serves both venues; on real clusters pm-AMM is devnet and Meteora memes mainnet. */
export function sharedFork() {
  return localForkActive(process.env.SOLANA_RPC || "") && process.env.SOLANA_RPC === process.env.PMAMM_RPC;
}

export class GrantDesk {
  constructor({ padlink, publish = () => {}, getKey = async () => "", dir = appDataDir(), isArmed = () => true }) {
    Object.assign(this, { padlink, publish, getKey, dir, isArmed });
    this.file = path.join(dir, "grant.json"); this.log = path.join(dir, "grant-log.jsonl");
    this.key = new SessionWallet({ dir, name: "agent-key" });
    // Receipts of the current grant survive a desk restart (the log is append-only, newest last).
    this.receipts = [];
    try {
      const grant = this.meta()?.grant;
      if (grant && existsSync(this.log)) this.receipts = readFileSync(this.log, "utf8").trim().split("\n").filter(Boolean)
        .map(l => JSON.parse(l)).filter(r => r.grant === grant).reverse().slice(0, 50);
    } catch { this.receipts = []; }
    this.autopilot = new GrantAgent({
      llm: new LLM({ provider: "anthropic", model: process.env.XORR_AGENT_MODEL || process.env.XORR_AUTOPILOT_MODEL }, { getKey }),
      desk: this, publish: e => this.publish(e),
    });
  }
  meta() { return existsSync(this.file) ? JSON.parse(readFileSync(this.file, "utf8")) : null; }
  async #save(meta) { await mkdir(this.dir, { recursive: true, mode: 0o700 }); await writeFile(this.file, JSON.stringify(meta, null, 2)); }
  async agentKey() {
    try { return (await this.key.info()).publicKey; }
    catch (e) {
      if (!/create or import/.test(e.message)) throw e;
      try { return (await this.key.create()).publicKey; } catch (e2) { if (e2.code !== "EEXIST") throw e2; return (await this.key.info()).publicKey; }
    }
  }
  #device(device) {
    const peer = [...this.padlink.peers].find(p => p.secure && p.verified && (!device || p.device === device));
    if (!peer) throw new Error("Setup required: connect and pair your pad; it signs the grant");
    return peer.device;
  }

  /** Markets a grant can name, read live. On the local fork only pools that exist there are listed. */
  async catalog() {
    const fork = sharedFork(), out = { memes: [], outcomes: [], fork, errors: [] };
    const memes = await Promise.all(MEMES.filter(s => TOKENS[s]).map(async symbol => {
      try {
        const pools = (await meteora.markets(symbol)).sort((a, b) => b.liquidityUsd - a.liquidityUsd);
        for (const p of pools.slice(0, 5)) {
          if (fork && !(await conn("mainnet-beta").getAccountInfo(new PublicKey(p.pool)))) continue;
          const mint = tokenOf(symbol).mint;
          return { venue: "meteora", token: symbol, mint, address: p.pool, name: p.name, liquidityUsd: p.liquidityUsd, icon: await iconFor(mint) };
        }
      } catch (e) { out.errors.push(`${symbol}: ${e.message}`); }
      return null;
    }));
    out.memes = memes.filter(Boolean);
    try {
      const now = Date.now() / 1000;
      out.outcomes = await Promise.all((await pmamm.markets()).filter(m => (m.endTs ?? Infinity) > now)
        .map(async m => ({ venue: "pmamm", address: m.market, name: m.name, yes: m.yesPrice ?? null, endTs: m.endTs ?? null, icon: await subjectIcon(m.name) })));
    } catch (e) { out.errors.push(`pm-AMM: ${e.message}`); }
    return out;
  }

  async #padSign(device, cluster, instructions, what) {
    assertSigningCluster(cluster, { endpoint: rpcOf(cluster) });
    const c = conn(cluster), genesis = await c.getGenesisHash();
    if (!genesisOk(cluster, genesis, rpcOf(cluster))) throw new Error("grant RPC genesis does not match the cluster");
    const state = await this.padlink.sessionStatus(device);
    if (!state.publicKey) throw new Error("Setup required: pad signing key");
    const owner = new PublicKey(state.publicKey), latest = await c.getLatestBlockhash("confirmed");
    const legacy = new Transaction({ feePayer: owner, ...latest }).add(...instructions(owner));
    const tx = VersionedTransaction.deserialize(legacy.serialize({ requireAllSignatures: false, verifySignatures: false }));
    this.publish({ type: "grant_state", state: "awaiting_pad", what });
    const result = await this.padlink.signSession(device, { unsignedTx: Buffer.from(tx.serialize()).toString("base64"),
      signalId: `grant-${randomUUID().slice(0, 8)}`, remainingMs: 120000, cluster });
    if (!result?.ok) throw new Error(`pad refused: ${result?.error || "no signature"}`);
    attachPadSignature(tx, result, owner.toBase58());
    const signature = await c.sendRawTransaction(tx.serialize());
    const r = await c.confirmTransaction({ signature, ...latest }, "confirmed");
    if (r.value.err) throw new Error(`${what} failed on chain: ${JSON.stringify(r.value.err)}`);
    return { owner: owner.toBase58(), signature, cluster };
  }

  async forkEndpoint() {
    const rpc=rpcOf("devnet");
    if (!sharedFork() || !isLocalForkGenesis(await conn("devnet").getGenesisHash(),rpc))
      throw Error("Connect the local mainnet fork");
    return rpc;
  }

  // A hardware grant starts with one pm-AMM market. Its full address, funding,
  // lifetime cap and expiry appear in the transaction review before it can sign.
  async setPadLimits({device, perTradeUsd, dailyUsd, minutes, keepExpiry}) {
    await this.forkEndpoint();
    if (![perTradeUsd,dailyUsd,minutes].every(Number.isSafeInteger) || minutes<1 || minutes>43200 ||
        perTradeUsd<1 || dailyUsd<perTradeUsd || dailyUsd>1000) throw Error("Invalid grant limits");
    const meta=this.meta(), open=meta && !meta.revokedAt;
    const expiresAt=open && keepExpiry===true ? meta.expiresAt : Math.floor(Date.now()/1000)+minutes*60;
    if (open && meta.cluster!=="devnet") throw Error("Grant belongs to another network");
    const agent=await this.agentKey();
    let next=meta, market=null;
    if (!open) {
      [market]=(await pmamm.markets()).filter(m=>m.liquidity>0).sort((a,b)=>a.endTs-b.endTs || a.market.localeCompare(b.market));
      if (!market) throw Error("Fund a pm-AMM fork market");
    } else if (meta.device!==device || meta.agent!==agent) throw Error("Select the grant owner pad");
    const per=toRaw(perTradeUsd),daily=toRaw(dailyUsd);
    const signed=await this.#padSign(device,"devnet",owner=>{
      const grant=grantAddress(owner,agent);
      if (open && (grant.toBase58()!==meta.grant || meta.owner!==owner.toBase58())) throw Error("Grant owner mismatch");
      const ixs=open?[]:buildOpenGrant({owner,agent,expiresAt,markets:[market.market],
        budgets:[{mint:pmamm.COLLATERAL,perTrade:per,total:daily,deposit:daily}],agentLamports:30000000}).instructions;
      return [...ixs,limitInstruction(owner,grant,per,daily,expiresAt)];
    },open?"update limits":"set limits");
    if (!open) next={grant:grantAddress(signed.owner,agent).toBase58(),owner:signed.owner,agent,cluster:"devnet",device,
      markets:[{venue:"pmamm",address:market.market,name:market.name}],openedAt:new Date().toISOString(),signature:signed.signature,totalUsd:dailyUsd};
    next={...next,perTradeUsd,dailyUsd,expiresAt,limitsSignature:signed.signature};
    await this.#save(next);
    this.publish({type:"grant_state",state:open?"updated":"open",grant:next});
    return next;
  }

  /** The owner's one grant, signed on the pad. `markets` are addresses from the catalog. */
  async open({ device, markets, perTradeUsd, totalUsd, expiresInMin, depositUsd }) {
    const existing = this.meta();
    if (existing && !existing.revokedAt) {
      const live = await readGrant(conn(existing.cluster), existing.grant).catch(() => null);
      if (live) throw new Error("a grant is already open: revoke it first");
    }
    if (!Array.isArray(markets) || !markets.length || markets.length > 8) throw new Error("pick 1 to 8 markets");
    if (!Number.isInteger(expiresInMin) || expiresInMin < 1 || expiresInMin > 60 * 24 * 30) throw new Error("expiry must be 1 minute to 30 days");
    const catalog = await this.catalog(), all = [...catalog.memes, ...catalog.outcomes];
    const picked = markets.map(a => { const m = all.find(x => x.address === a); if (!m) throw new Error(`market ${a} is not in the live catalog`); return m; });
    const venues = new Set(picked.map(m => m.venue));
    if (venues.size > 1 && !catalog.fork) throw new Error("pm-AMM is on devnet and Meteora memes on mainnet: one grant per cluster");
    const cluster = venues.has("pmamm") || catalog.fork ? "devnet" : "mainnet-beta";
    const per = toRaw(perTradeUsd), total = toRaw(totalUsd), deposit = toRaw(depositUsd ?? totalUsd);
    if (total < per) throw new Error("total cap must be at least the per-trade cap");
    const budgets = [...venues].map(v => ({ mint: v === "meteora" ? USDC : pmamm.COLLATERAL.toBase58(), perTrade: per, total, deposit }));
    const agent = await this.agentKey(), expiresAt = Math.floor(Date.now() / 1000) + expiresInMin * 60;
    const agentBalance = await conn(cluster).getBalance(new PublicKey(agent));
    device = this.#device(device);
    const signed = await this.#padSign(device, cluster, owner => buildOpenGrant({ owner, agent, expiresAt, markets: picked.map(m => m.address), budgets,
      agentLamports: agentBalance < 10_000_000 ? 30_000_000 : 0 }).instructions, "grant");
    const meta = { grant: grantAddress(signed.owner, agent).toBase58(), owner: signed.owner, agent, cluster, device, markets: picked,
      perTradeUsd, totalUsd, expiresAt, openedAt: new Date().toISOString(), signature: signed.signature };
    await this.#save(meta);
    this.publish({ type: "grant_state", state: "open", grant: meta });
    this.#pad(`GRANT OPEN · $${perTradeUsd}/trade · $${totalUsd} total · ${picked.length} markets · ${short(signed.signature)}`);
    return meta;
  }
  async revoke({ device } = {}) {
    const meta = this.meta();
    if (!meta) throw new Error("no grant to revoke");
    this.autopilot.stop();
    const status = await (await this.trader()).status();
    if (!status.open) throw new Error("the grant is already closed on chain");
    device = this.#device(device || meta.device);
    const mints = status.holdings.map(h => h.mint);
    const signed = await this.#padSign(device, meta.cluster, owner => buildRevoke({ owner, grant: meta.grant, mints }), "revoke");
    const next = { ...meta, revokedAt: new Date().toISOString(), revokeSignature: signed.signature };
    await this.#save(next);
    this.publish({ type: "grant_state", state: "revoked", grant: next });
    this.#pad(`GRANT REVOKED · vault returned · ${short(signed.signature)}`);
    return next;
  }

  /** A model proposal uses the same live market, expiry and stable-outflow limits as the vault. */
  async reviewProposal(signal) {
    const meta=this.meta();
    if (signal.grantSignature && (meta?.signature !== signal.grantSignature || meta.revokedAt))
      throw new Error("Grant changed: request a new proposal");
    if (!meta || meta.revokedAt) return;
    const status=await (await this.trader()).status();
    if (!status.open || status.expired) throw new Error("Grant closed or expired");
    const market=await this.resolve(signal.venue,signal.market || signal.symbol);
    if (!status.markets.includes(market.address)) throw new Error("Market outside the grant");
    signal.grantSignature=meta.signature;
    if (signal.side === "SELL" || signal.reduceOnly) return;
    const mint=market.venue === "pmamm" ? pmamm.COLLATERAL.toBase58() : USDC;
    const budget=status.budgets.find(b=>b.mint===mint);
    if (!budget) throw new Error("No grant budget for this market");
    const usd=signal.sizeUsd;
    if (usd > budget.perTradeUsd) throw new Error("PerTradeCapExceeded");
    if (usd > budget.leftUsd) throw new Error("TotalCapExceeded");
    const daily=status.daily;
    const spent=daily?.day === Math.floor(Date.now()/86400000) ? daily.spent : 0;
    if (daily?.cap > 0 && usd > daily.cap-spent) throw new Error("DailyCapExceeded");
  }
  async trader() {
    const meta = this.meta();
    if (!meta || meta.revokedAt) throw new Error("no open grant: it was revoked or never signed; sign one on your pad");
    return new AgentTrader({ connection: conn(meta.cluster), key: this.key, agent: meta.agent, grant: meta.grant, cluster: meta.cluster,
      meteora, pmamm, publish: e => this.#receipt(e.receipt) });
  }
  async #receipt(receipt) {
    receipt = { ...receipt, origin: this.autopilot.origin || "owner", grant: this.meta()?.grant };
    this.receipts.unshift(receipt); this.receipts.length = Math.min(this.receipts.length, 50);
    await appendFile(this.log, JSON.stringify(receipt) + "\n").catch(() => {});
    this.publish({ type: "grant_trade", receipt });
    this.#pad(receipt.ok ? `AUTOPILOT ${receipt.label} · ${short(receipt.signature)}` : `REFUSED ON CHAIN · ${(receipt.refused || receipt.error || "").split(":")[0]}`);
    // The firmware's automatic-trade notice ("Autopilot bought $5 SOL"), through padlink's autoTrade() (PADFLOWS) where the
    // desk has it. Buys carry their dollars; a sale's size is in tokens, so it keeps only the reply above.
    const usd = Number(receipt.usd), side = receipt.venue === "pmamm" ? (/^close/.test(receipt.label) ? "SELL" : "BUY") : String(receipt.side || "").toUpperCase();
    if (receipt.ok && Number.isFinite(usd) && typeof this.padlink?.autoTrade === "function")
      try { this.padlink.autoTrade({ signalId: receipt.signature, state: "executed", side, symbol: receipt.token || receipt.name || "Outcome", sizeUsd: usd,
        venue: receipt.venue, source: "autopilot", agent: "autopilot", reason: receipt.reason || receipt.label }); } catch {}
  }
  #pad(text) {
    for (const p of this.padlink.peers) if (p.device && p.secure && p.verified) this.padlink.send(p, { type: "reply", text: text.slice(0, 200) });
  }

  async requireBrain() {
    if (!await this.getKey("anthropic")) throw new Error("Setup required: ANTHROPIC_API_KEY");
  }

  /** The pad's `autopilot` key: start on a 30 s tick, or pause. */
  async togglePad() {
    if (this.autopilot.state().running) { this.autopilot.stop(); this.#pad("AUTOPILOT PAUSED"); return { ok: true, running: false }; }
    await this.requireBrain();
    if (!this.isArmed()) { this.#pad("AUTOPILOT OFF · re-arm the pad first"); return { ok: false, error: "disarmed: re-arm before Autopilot runs" }; }
    const s = await (await this.trader()).status().catch(e => ({ open: false, error: e.message }));
    if (!s.open || s.expired) { this.#pad("AUTOPILOT · sign a grant first"); return { ok: false, error: "Setup required: sign a grant on the pad" }; }
    this.autopilot.start(30); this.#pad(`AUTOPILOT ON · every 30s · ${Math.floor(s.secondsLeft / 60)} min left`);
    return { ok: true, running: true, intervalSec: 30 };
  }

  /** Live prices for the grant's markets. */
  async markets() {
    const meta = this.meta();
    if (!meta) throw new Error("no grant");
    return Promise.all(meta.markets.map(async m => {
      try {
        if (m.venue === "meteora") {
          const q = await meteora.quote("USDC", m.mint, 1, { slippageBps: 100 });
          return { venue: "meteora", token: m.token, mint: m.mint, pool: m.address, usdPerToken: 1 / q.amountOut, impactPct: q.impactPct };
        }
        const yes = await pmamm.price(m.address);
        // The question's subject priced by Pyth, so the agent can compare it with the strike.
        const subject = Object.keys({ SOL: 1, BTC: 1, ETH: 1 }).find(s => new RegExp(`\\b${s}\\b`, "i").test(m.name || ""));
        const pyth = subject ? await pythPrice(subject).catch(e => ({ error: e.message })) : null;
        return { venue: "pmamm", market: m.address, name: m.name, yes, no: 1 - yes, ...(pyth ? { pyth } : {}) };
      } catch (e) { return { ...m, error: e.message }; }
    }));
  }
  async resolve(venue, market) {
    const meta = this.meta();
    const m = meta?.markets.find(x => x.venue === venue && [x.address, x.mint, x.token?.toLowerCase()].includes(venue === "meteora" ? (market.length > 20 ? market : market.toLowerCase()) : market));
    if (!m) throw new Error(`${market} is not a ${venue} market in the grant`);
    return m;
  }
  async status() {
    const meta = this.meta();
    let chain = null, error = null;
    if (meta && !meta.revokedAt) { try { chain = await (await this.trader()).status(); } catch (e) { error = e.message; } }
    if (chain?.holdings) {
      const known = new Map(meta.markets.filter(m => m.mint).map(m => [m.mint, m]));
      chain.tokens = chain.holdings.filter(h => known.has(h.mint) || LOCAL_ICON[h.mint])
        .map(h => ({ ...h, symbol: h.mint === "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ" ? "mUSDC" : h.symbol || known.get(h.mint)?.token || "USDC", icon: known.get(h.mint)?.icon || LOCAL_ICON[h.mint] }));
      const outcomes = await pmamm.vaultPositions(chain.vault).catch(() => []);
      chain.outcomes = outcomes.map(p => ({ ...p, icon: meta.markets.find(m => m.address === p.market)?.icon || VENUE_ICON.pmamm }));
    }
    return { grant: meta, chain, error, venueIcons: VENUE_ICON, autopilot: this.autopilot.state(), receipts: this.receipts,
      transcript: this.autopilot.transcript.slice(-40) };
  }

  /** Routes: returns true when handled. */
  async route(url, req, body, send) {
    if (!url.pathname.startsWith("/grant")) return false;
    const p = url.pathname;
    if (p === "/grant" && req.method === "GET") return send(200, await this.status()), true;
    if (p === "/grant/catalog") return send(200, await this.catalog()), true;
    if (p === "/grant/agent") return send(200, { agent: await this.agentKey() }), true;
    if (p === "/grant/open" && req.method === "POST") return send(200, await this.open(body)), true;
    if (p === "/grant/revoke" && req.method === "POST") return send(200, await this.revoke(body)), true;
    if (p === "/grant/chat" && req.method === "POST") return send(200, await this.autopilot.turn(body.message)), true;
    // The MCP server's calls: the same tools Autopilot uses, run directly, receipts tagged "mcp".
    if (p === "/grant/tool" && req.method === "POST") {
      const { reason: argReason, ...args } = body.arguments || {}, prev = this.autopilot.origin;
      this.autopilot.origin = "mcp";
      try { return send(200, await this.autopilot.tool(body.name, args, String(body.reason || argReason || `mcp ${body.name}`))), true; }
      finally { this.autopilot.origin = prev; }
    }
    if (p === "/grant/autopilot" && req.method === "POST") {
      if (body.on) await this.requireBrain();
      return send(200, body.on ? this.autopilot.start(body.intervalSec ?? 60) : this.autopilot.stop()), true;
    }
    return false;
  }
}
export const GRANT_ROUTES = { "/grant": ["GET"], "/grant/catalog": ["GET"], "/grant/agent": ["GET"], "/grant/open": ["POST"],
  "/grant/revoke": ["POST"], "/grant/chat": ["POST"], "/grant/autopilot": ["POST"], "/grant/tool": ["POST"] };
