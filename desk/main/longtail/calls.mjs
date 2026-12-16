// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The long-tail agent: XOR reads CoinGecko's on-chain Solana data (scout.mjs), Claude picks at most one survivor and says
 * why in plain words, and the call goes to the pad as ONE gated decision, spoken aloud: ✓ fills it through Jupiter,
 * ✗ declines it. On the local fork only pools snapshotted by tools/localfork/dump-longtail.mjs can fill.
 *
 * Guardrails, in order: the scout's rules (every check keeps its value), the model may only pick from the survivors and
 * every number in its reason must be one the scout read (otherwise the reason is rebuilt from the numbers), the desk's
 * gate (LONGTAIL opt-in and its own cap, daily cap, cooldowns), then the operator's ✓. */
import { Scout } from "./scout.mjs";
import { CoinGecko, ATTRIBUTION } from "./coingecko.mjs";
import { localForkActive } from "../localfork.mjs";
import { sayUsd, plainSpeech, speechProblems } from "../spoken.mjs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { Connection, PublicKey } = require("@solana/web3.js");

const round = (v, d = 1) => (Number.isFinite(v) ? Number(v.toFixed(d)) : null);
const kusd = v => !Number.isFinite(v) ? "unknown" : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${Math.round(v / 1e3)}k` : `$${Math.round(v)}`;
const ticker = s => String(s || "").replace(/^\$/, "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);

/** What the model sees for one survivor: only numbers the scout read, each named. */
export function card(d) {
  const p = d.pool, h1 = p.tx.h1;
  return { pool: d.route.pool, name: p.name, ticker: ticker(d.token.symbol), dex: d.route.label, ageHours: round(p.ageHours), liquidityUsd: Math.round(p.liquidityUsd),
    volume24hUsd: Math.round(p.volumeUsd.h24), buyersLastHour: h1.buyers, sellersLastHour: h1.sellers, change1hPct: round(p.changePct.h1), change6hPct: round(p.changePct.h6),
    candles: d.candles ? { change6hPct: d.candles.change6hPct, change24hPct: d.candles.change24hPct, fromHighPct: d.candles.fromHighPct, greenHours: d.candles.greenHours, hours: d.candles.hours } : "unchecked",
    top10HoldersPct: d.info?.top10Pct ?? d.holders?.top10Pct ?? "unchecked", holders: d.info?.holders ?? "unchecked",
    mintAuthority: d.mint ? (d.mint.mintAuthority ? "active" : "revoked") : "unknown", priceImpactPct: d.route.impactPct, unchecked: d.unchecked || [] };
}
/** Every number in `text` must be one of the card's (or that number rounded, or in k/M). */
export function numbersOk(text, c) {
  const known = []; const walk = v => { if (typeof v === "number") known.push(v); else if (v && typeof v === "object") Object.values(v).forEach(walk); }; walk(c);
  const found = [...String(text).matchAll(/(\d+(?:\.\d+)?)\s*([kKmM])?/g)].map(m => Number(m[1]) * (m[2] ? (/[kK]/.test(m[2]) ? 1e3 : 1e6) : 1));
  return found.every(n => known.some(v => Math.abs(Math.abs(v) - n) <= Math.max(0.051 * Math.abs(v), 0.51)));
}
/** The reason built from the card alone, when the model's does not check out. */
export function ruleReason(c) {
  return `${c.ageHours} hours old with ${kusd(c.liquidityUsd)} of liquidity and ${kusd(c.volume24hUsd)} traded today; ${c.buyersLastHour} buyers to ${c.sellersLastHour} sellers in the last hour.`;
}

export const SYSTEM = `You are XOR, the agent on a hardware trading pad. You read the long tail of Solana for your owner and you say no to almost everything.
You get the pools that survived the scout's rules, each as a card of numbers read from CoinGecko's on-chain API, Solana RPC and Jupiter.
Pick AT MOST ONE to call as a small buy, or pass. Prefer depth, two-sided flow, a pullback inside an uptrend and revoked authorities; distrust vertical moves and anything unchecked.
Call call_trade or pass exactly once. The reason is spoken aloud: at most 22 words, plain English, no tickers in brackets, no addresses, and only numbers that appear in the card.`;
export const TOOLS = [
  { name: "call_trade", description: "Call one small buy of one surviving pool. The owner must hold YES on the pad before anything trades.",
    parameters: { type: "object", properties: { pool: { type: "string" }, reason: { type: "string" }, conviction: { type: "integer", minimum: 1, maximum: 5 } }, required: ["pool", "reason", "conviction"] } },
  { name: "pass", description: "Call nothing this time.", parameters: { type: "object", properties: { reason: { type: "string" } }, required: ["reason"] } },
];

export class LongTail {
  #survivors;
  constructor({ llm, signals, mem, state, notify, propose, usd = Number(process.env.XORR_LONGTAIL_USD || 3), slippageBps = Number(process.env.XORR_LONGTAIL_SLIPPAGE_BPS || 300), publish = () => {} }) {
    Object.assign(this, { llm, signals, mem, state, notify, propose, usd, slippageBps, publish });
    this.cg = new CoinGecko({ log: m => this.publish({ type: "longtail_log", message: m }) });
    this.scout = new Scout({ cg: this.cg, onStep: s => this.publish({ type: "longtail_step", step: s }) });
    this.last = null; this.calls = []; this.busy = null; this.#survivors = [];
    signals.on("event", e => this.#follow(e));
  }
  status() { return { plan: this.cg.cfg.plan, attribution: ATTRIBUTION, usd: this.usd, slippageBps: this.slippageBps, fork: localForkActive(process.env.SOLANA_RPC || ""), busy: !!this.busy,
    last: this.last, calls: this.calls.slice(0, 10), coingecko: this.cg.status(), xorLive: this.xorLive?.status() ?? null }; }

  /** On the fork, a pool can fill only if its accounts were snapshotted. */
  async #onFork(pool) {
    const rpc = process.env.SOLANA_RPC || "";
    if (!localForkActive(rpc)) return true;
    return !!(await new Connection(rpc, "confirmed").getAccountInfo(new PublicKey(pool)));
  }

  /** One full look: scan, pick, and (when the model calls one) raise the decision. */
  look({ origin = "desk" } = {}) {
    if (this.busy) return this.busy;
    this.busy = this.#look(origin).finally(() => { this.busy = null; });
    return this.busy;
  }
  async #look(origin) {
    if (!this.state.armed) return { ok: false, error: "Killed: re-arm on the pad to trade" };
    if (this.state.pending && this.signals.get(this.state.pending.id)?.state === "awaiting") return { ok: false, error: "A decision is already waiting on ✓" };
    const scan = await this.scout.scan({ usd: this.usd, onFork: localForkActive(process.env.SOLANA_RPC || "") ? p => this.#onFork(p) : null });
    const cards = scan.callable.map(card);
    this.#survivors = scan.callable;
    const rejectedBy = {};
    for (const r of scan.rejected) for (const f of r.failed) rejectedBy[f] = (rejectedBy[f] || 0) + 1;
    this.last = { at: scan.at, origin, plan: scan.plan, discovered: scan.discovered, passed: scan.passed, deep: scan.deep.map(d => ({ name: d.pool.name, dex: d.pool.dex, page: d.pool.page,
      pass: d.pass, checks: d.checks, candles: d.candles || null, route: d.route || null, onFork: d.onFork ?? null })), callable: cards, rejectedBy, steps: scan.steps, source: scan.source, pick: null };
    this.publish({ type: "longtail_scan", scan: this.last });
    if (!cards.length) return { ok: true, raised: false, tail: { summary: `${scan.discovered} pools read, none passed every check`, headline: "Tail: nothing passed" }, scan: this.last };

    // The model picks (or passes) from the survivors only.
    const user = `Survivors (${cards.length} of ${scan.discovered} pools read; ${Object.entries(rejectedBy).map(([k, v]) => `${v} failed ${k}`).join(", ")}):\n${JSON.stringify(cards, null, 1)}\nStake: $${this.usd}. Call call_trade or pass.`;
    let reply;
    try { reply = await this.llm.chat({ system: SYSTEM, messages: [{ role: "user", content: user }], tools: TOOLS }); }
    catch (e) { return { ok: false, error: e.message, scan: this.last }; }
    const t = reply.toolCalls?.[0];
    if (!t || t.name === "pass") {
      const why = plainSpeech(String(t?.arguments?.reason || reply.content || "nothing worth the risk")).slice(0, 240);
      this.last.pick = { pass: true, reason: why, model: reply.model };
      this.notify("call", `Long tail: passed. ${why}`, { pad: false, call: { agent: "longtail", headline: "Tail: passed" } }, `Long tail: I'm passing. ${why}`);
      return { ok: true, raised: false, tail: { summary: `passed: ${why}`, headline: "Tail: passed" }, scan: this.last };
    }
    const c = cards.find(x => x.pool === t.arguments.pool);
    if (!c) return { ok: false, error: "the model named a pool that did not survive the scout; nothing raised", scan: this.last };
    const modelReason = plainSpeech(String(t.arguments.reason || "")).slice(0, 240);
    const numbersRead = !!modelReason && numbersOk(modelReason, c), speakable = !!modelReason && !speechProblems(modelReason).length;
    const checked = numbersRead && speakable;
    const reason = checked ? modelReason : ruleReason(c);
    this.last.pick = { pool: c.pool, ticker: c.ticker, reason, reasonFrom: checked ? "model" : !numbersRead ? "rules (the model's reason quoted a number the scout did not read)" : "rules (the model's reason was too long to speak: over 25 words)", modelReason, conviction: t.arguments.conviction, model: reply.model };
    return this.#raise(c, scan.callable.find(x => x.route.pool === c.pool), reason, "agent");
  }

  /** The owner takes a survivor from the last scan themselves (XOR passed, or picked another). Same gate, same ✓. */
  async take(pool) {
    if (!this.state.armed) return { ok: false, error: "Killed: re-arm on the pad to trade" };
    if (this.state.pending && this.signals.get(this.state.pending.id)?.state === "awaiting") return { ok: false, error: "A decision is already waiting on ✓" };
    const d = this.#survivors?.find(x => x.route.pool === pool);
    if (!d) return { ok: false, error: "That pool did not survive the last scan: read the long tail again" };
    return this.#raise(card(d), d, ruleReason(card(d)), "owner");
  }

  /** A call made by XOR Live (apps/xor-live, the hosted agent on CoinGecko's live trade stream): same gate, same ✓.
   * `deep` is the scout's record for the called pool, read by XOR Live's own scan. */
  async adopt(call, deep) {
    if (!this.state.armed) return { ok: false, error: "Killed: re-arm on the pad to trade" };
    if (this.state.pending && this.signals.get(this.state.pending.id)?.state === "awaiting") return { ok: false, error: "A decision is already waiting on ✓" };
    if (this.calls.some(x => x.xorLive === call.id)) return { ok: false, error: "already on the pad" };
    if (!deep?.route?.pool || !deep?.token?.mint) return { ok: false, error: "XOR Live sent a call without its scan record" };
    if (localForkActive(process.env.SOLANA_RPC || "") && !(await this.#onFork(deep.route.pool)))
      return { ok: false, error: `Setup required: the called pool is not on this fork (node tools/localfork/dump-longtail.mjs 0 ${deep.pool.address}, then restart the fork)` };
    this.#survivors = [deep];
    this.last = { at: call.at, origin: "xor-live", plan: "pro", discovered: null, passed: null, deep: [], callable: [card(deep)], rejectedBy: {}, steps: [], source: deep.source || null,
      pick: { pool: deep.route.pool, ticker: call.symbol, reason: call.reason, reasonFrom: `XOR Live (${call.trigger === "live" ? "CoinGecko live trades" : "CoinGecko scan"}): ${call.reasonFrom}`, conviction: call.conviction, model: call.model } };
    const r = await this.#raise(card(deep), deep, call.reason, "xor-live");
    if (r.call) { r.call.xorLive = call.id; r.call.trigger = call.trigger; }
    return r;
  }

  async #raise(c, d, reason, origin) {
    const sig = { kind: "spot", side: "BUY", symbol: c.ticker, sizeUsd: this.usd, manualConfirmation: true, agent: "longtail",
      // The pad's source badge and one-line reason (padlink signal()).
      source: { owner: "Long tail", agent: "Long tail scout", "xor-live": "XOR Live" }[origin] || "Long tail",
      reason: `CoinGecko long tail (${origin === "owner" ? "you took it" : "XOR's call"}): ${reason}`.replace(/\s+/g, " ").trim().slice(0, 160), slippageBps: this.slippageBps,
      longtail: { pool: c.pool, cgPool: d.pool.address, mint: d.token.mint, quoteMint: d.token.quoteMint, dex: d.pool.dex, decimals: d.mint?.decimals, name: d.pool.name, page: d.pool.page } };
    if (!Number.isInteger(sig.longtail.decimals)) return { ok: false, error: "Setup required: the token's decimals (Solana mint read failed)", scan: this.last };
    const proposal = await this.propose(sig, await this.mem.recallBrief());
    if (proposal.verdict.action !== "EXECUTE") {
      const why = proposal.verdict.why?.at(-1) || proposal.verdict.ruleId;
      this.notify("call", `Long tail: ${c.ticker} refused by the desk: ${why}`, { pad: false }, `The desk refused the long-tail call: ${plainSpeech(why)}.`);
      return { ok: true, raised: false, refused: why, tail: { summary: `${c.ticker} refused: ${why}`, headline: `Tail: ${c.ticker} refused` }, scan: this.last };
    }
    const queued = await this.signals.create(proposal);
    if (this.signals.get(queued.id)?.state === "awaiting") this.state.pending = { id: queued.id, sig: proposal.signal, verdict: proposal.verdict, routing: proposal.routing };
    const venue = proposal.routing.best.quote.label;
    const speech = plainSpeech(origin === "xor-live" ? `XOR Live call from CoinGecko's live trades: buy ${sayUsd(this.usd)} of ${c.ticker} on ${venue}. ${reason} Hold YES on the pad.` : origin === "owner" ? `You took ${c.ticker} from the long tail: buy ${sayUsd(this.usd)} on ${venue}, through Jupiter. ${reason} Hold YES on the pad.`
      : `Long-tail call from CoinGecko data: buy ${sayUsd(this.usd)} of ${c.ticker} on ${venue}, through Jupiter. ${reason} Hold YES on the pad.`);
    const text = `Long tail (data by CoinGecko): BUY ${c.ticker} $${this.usd} on ${venue} via Jupiter · ${reason} Hold YES on the pad.`;
    const call = { id: queued.id, at: new Date().toISOString(), ticker: c.ticker, usd: this.usd, venue, pool: c.pool, page: d.pool.page, reason, origin, reasonFrom: origin === "owner" ? "the scout's numbers (you took it)" : this.last.pick.reasonFrom,
      price: proposal.routing.best.price, impactPct: proposal.routing.best.impactPct, state: "awaiting", speech, text };
    this.calls.unshift(call); this.calls.length = Math.min(this.calls.length, 20);
    this.notify("call", text, { signal: queued.id, pad: false, call: { agent: "longtail", headline: `Tail: buy $${this.usd} ${c.ticker}` } }, speech);
    this.publish({ type: "longtail_call", call });
    return { ok: true, raised: true, call, signal: proposal.signal, verdict: proposal.verdict, routing: proposal.routing, awaiting: "yes/no",
      tail: { summary: `BUY ${c.ticker} $${this.usd} on ${venue} · press ✓`, headline: `Tail: buy $${this.usd} ${c.ticker}` }, scan: this.last };
  }
  #follow(e) {
    const id = e.type === "signal" ? e.signal?.id : e.type === "receipt" ? e.receipt?.signalId : null;
    const call = id && this.calls.find(c => c.id === id);
    if (!call || ["filled", "declined", "expired", "failed"].includes(call.state)) return;
    if (e.type === "receipt") {
      Object.assign(call, { state: "filled", signature: e.receipt.signature, explorer: e.receipt.explorer, cluster: e.receipt.cluster });
      if (call.xorLive) this.onXorFill?.(call);
      this.notify("call", `Filled: bought ${call.ticker} for $${call.usd} through Jupiter (${e.receipt.cluster}).`, { signal: id, pad: false, signature: e.receipt.signature },
        `Filled. You bought ${sayUsd(call.usd)} of ${call.ticker}.`);
    } else if (["refused", "rejected"].includes(e.signal.state)) {
      call.state = "declined";
      this.notify("call", `Declined on the pad: ${call.ticker} $${call.usd}. Journaled.`, { signal: id, pad: false }, `Declined. Nothing traded.`);
    } else if (["expired", "failed"].includes(e.signal.state)) {
      Object.assign(call, { state: e.signal.state, error: e.signal.error || null });
      this.notify("call", `The long-tail call ${e.signal.state}: ${call.ticker}.${e.signal.error ? " " + e.signal.error : ""}`, { signal: id, pad: false }, `That call ${e.signal.state}. Nothing traded.`);
    } else return;
    this.publish({ type: "longtail_call", call });
  }
}
