// MIT · Copyright (c) 2026 Nivesh Gajengi
/** SIGNALS proof on a LOCAL MAINNET FORK (tools/localfork/start.sh), the pad played by padsim (PadSimulatorV2).
 *
 *   1. live signals -> the pad: the recording profile's scanner on real CoinGecko 1-minute candles (SOL, BTC, ETH, JUP)
 *      puts CALL pages on the pad. Calls the fork cannot fill (no JUP/cbBTC/ETH pool in the snapshot) get NO: a pass in
 *      the log. A SOL call gets BUY (take it): the keys' decision with the venue's quote -> YES held 820 ms -> fill.
 *   2. a bot's signal: a DCA bot attached with no grant runs in signal mode; its fire is a CALL page -> BUY -> YES -> fill.
 *   3. the session Autopilot: Claude (claude-haiku-5-5) decides on each live call by itself and trades SOL with the
 *      session wallet inside its limits, until 3 fills; each fill sends the pad an "Autopilot bought ..." notice.
 *   4. KILL on the pad (2 s hold): the Autopilot stops at once; nothing trades after it.
 *
 * Nothing is mocked: prices and calls are live CoinGecko data, quotes and fills are the fork's mainnet program bytes and
 * pool snapshot, decisions are Claude's. Fills are labelled localfork; none of this is mainnet traction.
 *
 *   set -a; . ~/.config/grokbot/coingecko.env; . ~/.config/grokbot/anthropic.env; . ~/.config/grokbot/deepgram.env; set +a
 *   eval "$(XORR_LOCALFORK_DIR=<dir> XORR_LOCALFORK_PORTS='28899 28896 28897 28902-28930' tools/localfork/start.sh | grep ^export)"
 *   XORR_SIGNALS_PROFILE=recording XORR_CALL_KIND=spot node tools/localfork/signals-proof.mjs [out.json]
 */
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { PadSimulatorV2 } from "../padsim/v2.mjs";

const root = new URL("../../", import.meta.url);
const require = createRequire(new URL("desk/package.json", root));
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { getOrCreateAssociatedTokenAccount, mintTo } = require("@solana/spl-token");

const out = process.argv[2] || fileURLToPath(new URL("docs/hardware-dec16/signals-proof.json", root)); // the repo path has a space
const RPC = process.env.SOLANA_RPC, DIR = process.env.XORR_LOCALFORK_DIR;
const need = [["XORR_LOCALFORK=1 and SOLANA_RPC (tools/localfork/start.sh)", process.env.XORR_LOCALFORK === "1" && RPC && DIR],
  ["COINGECKO_API_KEY", process.env.COINGECKO_API_KEY], ["ANTHROPIC_API_KEY", process.env.ANTHROPIC_API_KEY], ["DEEPGRAM_API_KEY (auto-accept speaks first)", process.env.DEEPGRAM_API_KEY],
  ["XORR_SIGNALS_PROFILE=recording", process.env.XORR_SIGNALS_PROFILE === "recording"], ["XORR_CALL_KIND=spot (SOL calls fill on the fork's Meteora pools)", process.env.XORR_CALL_KIND === "spot"]];
for (const [what, ok] of need) if (!ok) { console.error(`Setup required: ${what}`); process.exit(2); }
const DESK_PORT = Number(process.env.SIGNALS_DESK_PORT || 8715), PAD_PORT = Number(process.env.SIGNALS_PAD_PORT || 8716);
const USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const conn = new Connection(RPC, "confirmed");
if ((await conn.getGenesisHash()) !== process.env.XORR_LOCALFORK_GENESIS) { console.error("Setup required: local fork genesis mismatch"); process.exit(2); }
const key = async f => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(path.join(DIR, "keys", f), "utf8"))));
const until = async (fn, ms, what) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw Error(`timeout: ${what}`); await delay(250); } };
const say = m => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);

const data = process.env.XORR_USER_DATA || await mkdtemp(path.join(tmpdir(), "xorr-signals-proof-"));
process.env.XORR_USER_DATA = data; process.env.PAD_TOKEN ||= "signals-proof-" + Math.random().toString(36).slice(2);
const { createServer, state } = await import("../../desk/main/server.mjs");
const { Memory } = await import("../../desk/main/memory.mjs");
const mem = new Memory({ db: path.join(data, "memory.db") }), server = createServer(mem);
const pad = new PadSimulatorV2({ device: "signals-proof-pad", serial: true });
const headers = { authorization: "Bearer " + process.env.PAD_TOKEN, "content-type": "application/json" };
const origin = `http://127.0.0.1:${DESK_PORT}`;
const api = async (p, body) => { const r = await fetch(origin + p, { method: body ? "POST" : "GET", headers, ...(body ? { body: JSON.stringify(body) } : {}) }); const j = await r.json(); if (!r.ok) throw Error(`${p}: ${r.status} ${JSON.stringify(j)}`); return j; };
const proof = { cluster: "localfork", rpc: RPC, genesis: process.env.XORR_LOCALFORK_GENESIS, startedAt: new Date().toISOString(), profile: "recording (XORR_SIGNALS_PROFILE=recording, XORR_CALL_KIND=spot)",
  calls: [], padDecisions: [], autopilot: { trades: [], notices: [], passes: 0, decisions: [] }, kill: null };
const verify = async sig => { const tx = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }); if (!tx || tx.meta.err !== null) throw Error(`not confirmed on the fork: ${sig}`); return tx.slot; };

try {
  await new Promise(r => server.listen(DESK_PORT, "127.0.0.1", r));
  // The session wallet, funded on the fork only: SOL by airdrop, USDC by the fork's throwaway mint authority.
  const authority = await key("mint-authority.json");
  const owner = new PublicKey((await server.executor.agentWalletIdentity({ create: true })).address);
  await conn.confirmTransaction(await conn.requestAirdrop(owner, 2e9), "confirmed");
  const ata = await getOrCreateAssociatedTokenAccount(conn, authority, USDC, owner);
  await mintTo(conn, authority, USDC, ata.address, authority, 60_000_000);
  server.executor.setMode("session");
  proof.owner = owner.toBase58();
  await pad.listen(PAD_PORT);
  const peer = server.padlink.attach(net.createConnection(PAD_PORT, "127.0.0.1"), "usb");
  await until(() => peer.candidate || server.padlink.pendingPairings.has(pad.device), 20000, "pairing");
  server.padlink.pair(pad.pairing); await until(() => peer.verified && pad.verified, 20000, "verified link");
  await mem.setReference("risk/limits", { allow: ["SOL", "JUP", "cbBTC", "ETH@7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs", "USDC"], max_trade_usd: 10, max_day_usd: 60 });
  state.armed = true; state.sizeUsd = 2; server.padlink.setOptions({ holdThreshold: 0 });
  say(`desk ${origin}, pad on ${PAD_PORT}, session wallet ${proof.owner}, calls: ${(await api("/calls")).source}`);

  // ── 1 + 2: live calls and a bot's signal on the pad's CALL page ──────────────────────────────────────────
  const r0 = await api("/autopilot/tool", { name: "attach_strategy", arguments: { bot: "dca-sol", strategy: "bot:dca", venue: "meteora", market: "SOL", usd: 2 } });
  say(`bot ${r0.bot.name} mode ${r0.bot.mode}: ${r0.note}`);
  const handled = new Set(); let strategyFill = null, botFill = null, botStarted = false;
  const takeOnPad = async page => {
    const n = pad.history.length;
    pad.send({ type: "key", edge: "down", id: `proof-call-${page.id}`, action: "desk:call_agree", ticket: page.id });
    const signal = await pad.waitFor(m => m.type === "signal" || m.type === "error", { after: n, timeout: 90000 });
    if (signal.type !== "signal") return { refused: JSON.stringify(signal).slice(0, 300) };
    pad.pressConfirm(); await delay(820); pad.confirm();
    const receipt = await pad.waitFor(m => m.type === "receipt" || m.type === "error", { after: n, timeout: 120000 });
    if (receipt.type !== "receipt") return { refused: JSON.stringify(receipt).slice(0, 300) };
    const slot = await verify(receipt.signature);
    return { signal: { side: signal.trusted?.side, venue: signal.trusted?.venue, usd: signal.trusted?.sizeUsd ?? signal.sizeUsd, title: signal.title, badge: signal.source ?? null, why: signal.reason ?? null },
      signature: receipt.signature, cluster: receipt.cluster, slot };
  };
  const deadline = Date.now() + 40 * 60_000;
  while ((!strategyFill || !botFill) && Date.now() < deadline) {
    if (strategyFill && !botStarted) { await api("/autopilot/tool", { name: "start_bot", arguments: { bot: "dca-sol" } }); botStarted = true; say("bot dca-sol started"); }
    const page = pad.history.find(m => m.type === "hardware" && m.page === "call" && !handled.has(m.id));
    if (!page) { await delay(500); continue; }
    handled.add(page.id);
    const call = server.callDesk.calls.get(page.id) || {};
    const row = { id: page.id, at: new Date().toISOString(), headline: page.headline, rows: page.rows, network: page.network, ttl: page.ttl, source: call.source, strategy: call.strategy, profile: call.profile || null };
    const fromBot = call.source === "bot", wantIt = page.symbol === "SOL" && (fromBot ? !botFill : !strategyFill);
    if (!wantIt) {
      pad.send({ type: "key", edge: "down", id: `proof-skip-${page.id}`, action: "desk:call_skip", ticket: page.id });
      row.answer = "NO (pass: " + (page.symbol === "SOL" ? "already proven" : `the fork has no ${page.symbol} pool`) + ")";
      proof.calls.push(row); say(`CALL ${page.headline} · ${row.rows?.[1]?.[1]} -> NO`); continue;
    }
    row.answer = "BUY (take it)";
    const r = await takeOnPad(page);
    Object.assign(row, r); proof.calls.push(row);
    say(`CALL ${page.headline} · ${row.rows?.[1]?.[1]} -> ${r.signature ? "filled " + r.signature : "refused " + r.refused}`);
    if (r.signature) { if (fromBot) botFill = row; else strategyFill = row; proof.padDecisions.push(row); }
  }
  if (!strategyFill || !botFill) throw Error(`pad path incomplete (strategy fill ${!!strategyFill}, bot fill ${!!botFill})`);
  await api("/autopilot/tool", { name: "stop_bot", arguments: { bot: "dca-sol" } });

  // ── 3: the session Autopilot trades live calls by itself ───────────────────────────────────────────────
  await api("/permissions", { autoAccept: { venues: { meteora: true }, kinds: { spot: true } }, maxTradeUsd: 10, maxDayUsd: 60, alwaysAskAboveUsd: 20 });
  proof.autopilot.policy = (await api("/autopilot/session/policy", { perTradeUsd: 2, dailyUsd: 10, markets: ["SOL"], venues: ["meteora"], maxLeverage: 1, cooldownSec: 30, tickSec: 15 })).policy;
  const started = await api("/autopilot/session/start", {});
  say(`session Autopilot running=${started.running} model=${started.model}`);
  // padlink's auto_trade notice (firmware "Autopilot bought $2 SOL") where the desk has autoTrade(), else the reply fallback.
  const padNotices = () => pad.history.filter(m => m.type === "auto_trade" || (m.type === "reply" && m.headline === "Autopilot"));
  const fills = () => server.agentDesk.session.recent.filter(r => r.decision === "filled");
  // Each fill is looked up on the fork as soon as it lands: the local validator prunes old slots from its ledger.
  const slots = new Map();
  await until(async () => { for (const f of fills()) if (!slots.has(f.signature)) { slots.set(f.signature, await verify(f.signature)); say(`AUTOPILOT ${f.side} ${f.asset} $${f.usd}: ${f.signature}`); } return slots.size >= 3; },
    60 * 60_000, "3 Autopilot fills");
  for (const f of fills().reverse()) proof.autopilot.trades.push({ ...f, slot: slots.get(f.signature) });
  proof.autopilot.notices = padNotices().map(m => m.type === "auto_trade" ? { type: m.type, side: m.side, symbol: m.symbol, sizeUsd: m.sizeUsd, source: m.source, reason: m.reason } : m.text);

  // ── 4: KILL on the pad ─────────────────────────────────────────────────────────────────────────────────
  const tradesBefore = server.agentDesk.session.recent.filter(r => ["trade", "filled"].includes(r.decision)).length;
  pad.kill(2100);
  await until(() => !server.agentDesk.session.running() && server.agentDesk.session.killed, 10000, "Autopilot stopped by KILL");
  const killedAt = Date.now();
  say(`KILL: Autopilot running=${server.agentDesk.session.running()} killed=${JSON.stringify(server.agentDesk.session.killed)}`);
  await delay(120_000);
  const after = server.agentDesk.session.recent.filter(r => ["trade", "filled"].includes(r.decision) && Date.parse(r.at) > killedAt).length;
  proof.kill = { at: new Date(killedAt).toISOString(), stoppedWithin: "the KILL record (2 s hold) -> /key kill -> AgentDesk.kill -> SessionAutopilot.kill", status: server.agentDesk.session.status().killed,
    armed: state.armed, tradesBeforeKill: tradesBefore, tradesInTwoMinutesAfter: after, callsSeenAfter: server.callDesk.history.filter(c => Date.parse(c.at) > killedAt).length };
  if (after !== 0) throw Error("a trade after KILL");
  const rows = server.agentDesk.session.recent.slice().reverse();
  proof.autopilot.passes = rows.filter(r => r.decision === "pass").length;
  proof.autopilot.decisions = rows.filter(r => r.decision !== "idle").map(({ at, decision, asset, side, why, reason, signature, usd, by, model }) => ({ at, decision, asset, side, usd, by, model, why: why || reason, signature }));
  proof.signalLog = (await readFile(path.join(data, "signal-log.jsonl"), "utf8")).trim().split("\n").length + " lines in signal-log.jsonl";
  proof.finishedAt = new Date().toISOString();
  await writeFile(out, JSON.stringify(proof, null, 2) + "\n");
  say(`proof written: ${out}`);
  for (const p of proof.padDecisions) say(`PAD ${p.headline}: ${p.signature}`);
  for (const t of proof.autopilot.trades) say(`AUTOPILOT ${t.side} ${t.asset} $${t.usd}: ${t.signature}`);
} catch (e) {
  console.error("FAILED:", e.message);
  for (const s of server.signals.list().slice(-8)) console.error("signal", s.id, s.state, s.ruleId || "", s.setupRequired || "", s.error || "");
  try { await writeFile(out.replace(/\.json$/, ".partial.json"), JSON.stringify({ ...proof, error: e.message }, null, 2) + "\n"); } catch {}
  process.exitCode = 1;
} finally {
  server.agentDesk?.session?.stop("proof finished"); server.agentDesk?.stop(); server.callDesk?.stop();
  server.padlink.close(); server.signals.close(); await pad.close().catch(() => {});
  server.closeAllConnections?.(); await new Promise(r => server.close(r)); mem.stop();
  setTimeout(() => process.exit(process.exitCode || 0), 1000).unref();
}
