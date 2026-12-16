// MIT · Copyright (c) 2026 Nivesh Gajengi
/** SIGNALS / AGENTS proof on a LOCAL MAINNET FORK (tools/localfork/start.sh), the pad played by padsim (PadSimulatorV2).
 *
 * Phases (SIGNALS_PHASES=a,b,... picks some; the default runs all, in this order):
 *   alerts     price alerts fire once, on their side of the level, with the live Pyth price; the pad gets the alert page.
 *              A buy-the-dip rule with no grant (signal mode) raises ONE call on the pad -> YES -> fill; it does not fire again.
 *   files      the seeded strategy library; POST /strategies/run on every runnable file (a decision -> YES or NO on the pad);
 *              the trained rsi:21:25:50 run continuously as a bot (one scheduler pass on real hourly candles).
 *   agentcall  POST /autopilot/call: the agents look at the market in hand; a raised call -> YES -> fill.
 *   pad        live signals -> the pad: the recording profile's scanner on real CoinGecko 1-minute candles (SOL, BTC, ETH,
 *              JUP) puts CALL pages on the pad. Calls the fork cannot fill (no JUP/cbBTC/ETH pool in the snapshot) get NO.
 *              A SOL call gets BUY: the keys' decision with the venue's quote -> YES -> fill. A DCA bot (no grant) does the same.
 *   limits     the session Autopilot's limits one at a time, driven by real bot fires (level rules on the live Pyth price):
 *              per trade, per day, markets, venues, Permissions, cooldown, and two contradicting signals at once.
 *   autopilot  the session Autopilot (Claude claude-haiku-5-5) decides on live CoinGecko calls by itself until N fills.
 *   kill       KILL on the pad (2 s hold): the Autopilot stops at once; nothing trades in the 2 minutes after.
 *   restart    the desk process is started again on the same data dir (node desk/main/server.mjs): the Autopilot is off,
 *              its policy, today's spend and its log survive, and it can be started again.
 *   mcp        the MCP server (desk/main/mcp.mjs, official SDK client over stdio) against this desk with no grant open:
 *              every tool is listed and called; each answers with data or a readable refusal.
 *
 * Nothing is mocked: prices and calls are live CoinGecko and Pyth data, quotes and fills are the fork's mainnet program
 * bytes and pool snapshot, decisions are Claude's. Fills are labelled localfork; none of this is mainnet traction.
 *
 *   set -a; . ~/.config/grokbot/coingecko.env; . ~/.config/grokbot/anthropic.env; . ~/.config/grokbot/deepgram.env; set +a
 *   eval "$(XORR_LOCALFORK_DIR=<dir> XORR_LOCALFORK_PORTS='28899 28896 28897 28902-28930' tools/localfork/start.sh | grep ^export)"
 *   XORR_SIGNALS_PROFILE=recording XORR_CALL_KIND=spot node tools/localfork/signals-proof.mjs [out.json]
 */
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { PadSimulatorV2 } from "../padsim/v2.mjs";

const root = new URL("../../", import.meta.url);
const require = createRequire(new URL("desk/package.json", root));
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { getOrCreateAssociatedTokenAccount, mintTo } = require("@solana/spl-token");

const out = process.argv[2] || fileURLToPath(new URL("docs/hardware-dec16/signals-proof.json", root)); // the repo path has a space
const ALL = ["alerts", "files", "agentcall", "pad", "limits", "autopilot", "kill", "restart", "mcp"];
const PHASES = new Set((process.env.SIGNALS_PHASES || ALL.join(",")).split(",").map(s => s.trim()).filter(Boolean));
for (const p of PHASES) if (!ALL.includes(p)) { console.error(`unknown phase ${p}: ${ALL.join(", ")}`); process.exit(2); }
const LIVE_FILLS = Number(process.env.SIGNALS_LIVE_FILLS || 3);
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
const raw = async (p, body, base = origin) => { const r = await fetch(base + p, { method: body ? "POST" : "GET", headers, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, json: await r.json().catch(() => null) }; };
const api = async (p, body) => { const r = await raw(p, body); if (r.status >= 300) throw Error(`${p}: ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const proof = { cluster: "localfork", rpc: RPC, genesis: process.env.XORR_LOCALFORK_GENESIS, startedAt: new Date().toISOString(), phases: [...PHASES],
  profile: "recording (XORR_SIGNALS_PROFILE=recording, XORR_CALL_KIND=spot)", alerts: null, rules: null, files: null, agentCall: null,
  calls: [], padDecisions: [], limits: [], autopilot: { trades: [], notices: [], passes: 0, decisions: [] }, kill: null, restart: null, mcp: null };
const verify = async sig => { const tx = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }); if (!tx || tx.meta.err !== null) throw Error(`not confirmed on the fork: ${sig}`); return tx.slot; };
const pilot = () => server.agentDesk.session;
const rows = () => pilot().recent.slice().reverse();          // oldest first
const tool = (name, args) => api("/autopilot/tool", { name, arguments: args });

// ── Pad helpers: every CALL page the pad shows is answered; pages the step is not about get NO (a logged pass). ───────
const handled = new Set();
const callRow = page => { const c = server.callDesk.calls.get(page.id) || {}; return { id: page.id, at: new Date().toISOString(), headline: page.headline, rows: page.rows, network: page.network, ttl: page.ttl, source: c.source, strategy: c.strategy, profile: c.profile || null }; };
const skip = (page, why) => {
  handled.add(page.id);
  pad.send({ type: "key", edge: "down", id: `proof-skip-${page.id}`, action: "desk:call_skip", ticket: page.id });
  const row = { ...callRow(page), answer: `NO (pass: ${why})` }; proof.calls.push(row); say(`CALL ${page.headline} · ${row.rows?.[1]?.[1]} -> NO (${why})`);
};
/** YES on the decision now on the pad (held 820 ms), then its receipt, read back on the fork. */
const yesOnDecision = async n => {
  const signal = await pad.waitFor(m => m.type === "signal" || m.type === "error", { after: n, timeout: 90000 });
  if (signal.type !== "signal") return { refused: JSON.stringify(signal).slice(0, 300) };
  pad.pressConfirm(); await delay(820); pad.confirm();
  const receipt = await pad.waitFor(m => m.type === "receipt" || m.type === "error", { after: n, timeout: 120000 });
  if (receipt.type !== "receipt") return { refused: JSON.stringify(receipt).slice(0, 300) };
  const slot = await verify(receipt.signature);
  return { signal: { side: signal.trusted?.side, venue: signal.trusted?.venue, usd: signal.trusted?.sizeUsd ?? signal.sizeUsd, title: signal.title, badge: signal.source ?? null, why: signal.reason ?? null },
    signature: receipt.signature, cluster: receipt.cluster, slot };
};
const takeOnPad = async page => {
  handled.add(page.id);
  const n = pad.history.length;
  pad.send({ type: "key", edge: "down", id: `proof-call-${page.id}`, action: "desk:call_agree", ticket: page.id });
  const row = { ...callRow(page), answer: "BUY (take it)", ...(await yesOnDecision(n)) }; proof.calls.push(row);
  say(`CALL ${page.headline} · ${row.rows?.[1]?.[1]} -> ${row.signature ? "filled " + row.signature : "refused " + row.refused}`);
  return row;
};
/** The next CALL page that `want` accepts; any other call page that shows up first is answered NO. */
const nextCall = async (want, ms, what) => {
  const t = Date.now();
  for (;;) {
    const page = pad.history.find(m => m.type === "hardware" && m.page === "call" && !handled.has(m.id));
    if (page) { if (want(page)) return page; skip(page, page.symbol === "SOL" ? "not this step" : `the fork has no ${page.symbol} pool`); continue; }
    if (Date.now() - t > ms) throw Error(`timeout: ${what}`);
    await delay(500);
  }
};
const fromSource = src => page => (server.callDesk.calls.get(page.id) || {}).source === src;

try {
  await new Promise(r => server.listen(DESK_PORT, "127.0.0.1", r));
  // The session wallet, funded on the fork only: SOL by airdrop, USDC by the fork's throwaway mint authority.
  const authority = await key("mint-authority.json");
  const owner = new PublicKey((await server.executor.agentWalletIdentity({ create: true })).address);
  await conn.confirmTransaction(await conn.requestAirdrop(owner, 2e9), "confirmed");
  const ata = await getOrCreateAssociatedTokenAccount(conn, authority, USDC, owner);
  await mintTo(conn, authority, USDC, ata.address, authority, 80_000_000);
  server.executor.setMode("session");
  proof.owner = owner.toBase58();
  await pad.listen(PAD_PORT);
  const peer = server.padlink.attach(net.createConnection(PAD_PORT, "127.0.0.1"), "usb");
  await until(() => peer.candidate || server.padlink.pendingPairings.has(pad.device), 20000, "pairing");
  server.padlink.pair(pad.pairing); await until(() => peer.verified && pad.verified, 20000, "verified link");
  await mem.setReference("risk/limits", { allow: ["SOL", "JUP", "cbBTC", "ETH@7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs", "USDC"], max_trade_usd: 10, max_day_usd: 80 });
  state.armed = true; state.sizeUsd = 2; server.padlink.setOptions({ holdThreshold: 0 });
  say(`desk ${origin}, pad on ${PAD_PORT}, session wallet ${proof.owner}, calls: ${(await api("/calls")).source}, phases: ${[...PHASES].join(",")}`);

  // ── alerts: fire once, on their side, with the live price; a signal-mode rule raises one call ───────────────────────
  if (PHASES.has("alerts")) {
    const probe = await tool("set_alert", { kind: "price", asset: "SOL", direction: "above", level: 1000000 });
    const px = probe.nowPrice, lv = (f, d) => +(px * f).toFixed(d);
    const set = [["below", lv(1.01, 2), true], ["above", lv(1.01, 2), false], ["below", lv(0.99, 2), false]];
    const ids = [];
    for (const [direction, level] of set) ids.push((await tool("set_alert", { kind: "price", asset: "SOL", direction, level })).alert.id);
    const n0 = pad.history.length;
    await api("/autopilot/pass", {}); await api("/autopilot/pass", {});
    const alerts = (await tool("list_alerts", {})).alerts;
    const notes = (await api("/autopilot/desk")).notes.filter(x => x.kind === "alert");
    const padAlerts = pad.history.slice(n0).filter(m => m.type === "hardware" && m.page === "alert");
    proof.alerts = { livePriceAtSet: px, source: "Pyth on-chain SOL/USD (mainnet read)", alerts: [probe.alert.id, ...ids].map(id => { const a = alerts.find(x => x.id === id); return { id, direction: a.direction, level: a.level, status: a.status, firedPrice: a.firedPrice ?? null }; }),
      expected: { [ids[0]]: "fires (price is below)", [ids[1]]: "stays (price is not above)", [ids[2]]: "stays (price is not below)", [probe.alert.id]: "stays" },
      notes: notes.map(x => x.text), padPages: padAlerts.map(m => ({ headline: m.headline, detail: m.detail })) };
    say(`ALERTS ${JSON.stringify(proof.alerts.alerts)}; notes ${notes.length}; pad alert pages ${padAlerts.length}`);
    for (const id of [probe.alert.id, ids[1], ids[2]]) await tool("cancel_alert", { id });
    // A buy-the-dip rule above the live price, no grant: one call on the pad, YES fills it, no second call.
    const rule = await tool("add_rule", { mode: "dip", venue: "meteora", market: "SOL", level: lv(1.05, 2), usd: 2, cooldownMin: 0 });
    const high = await tool("add_rule", { mode: "high", venue: "meteora", market: "SOL", level: lv(1.05, 2), cooldownMin: 0 });
    await api("/autopilot/pass", {});
    const page = await nextCall(fromSource("rule"), 120000, "the rule's call");
    const taken = await takeOnPad(page);
    if (taken.signature) proof.padDecisions.push(taken);
    for (let i = 0; i < 3; i++) await api("/autopilot/pass", {});
    await delay(2000);
    const rs = (await tool("list_rules", {})).rules;
    const ruleCalls = server.callDesk.history.filter(c => c.source === "rule").length + (server.callDesk.queue || []).filter(c => c.source === "rule").length;
    proof.rules = { mode: rule.rule.mode_, note: rule.note, dip: rs.find(r => r.id === rule.rule.id), high: rs.find(r => r.id === high.rule.id), callsRaisedByRules: ruleCalls, fill: taken.signature || null, slot: taken.slot || null };
    say(`RULE dip ${proof.rules.dip.status} fires=${proof.rules.dip.fires.length} calls=${ruleCalls} fill=${taken.signature}; high ${proof.rules.high.status} fires=${proof.rules.high.fires.length}`);
    await tool("cancel_rule", { id: high.rule.id });
  }

  // ── files: the seeded library, one look per runnable file, and a trained rule run continuously ──────────────────────
  if (PHASES.has("files")) {
    const lib = await api("/strategies/library");
    const files = lib.files.filter(f => !f.error);
    proof.files = { seeded: files.length, runnable: files.filter(f => f.runnable).length, reference: files.filter(f => !f.runnable).map(f => ({ title: f.title, spec: f.spec, why: f.why })), runs: [], bot: null };
    for (const f of files.filter(f => f.runnable)) {
      const n = pad.history.length, r = await raw("/strategies/run", { id: f.id });
      const row = { title: f.title, spec: f.spec, asset: f.asset, status: r.status, fired: r.json?.fired ?? null, side: r.json?.side ?? null, reason: r.json?.reason || r.json?.why || r.json?.error || null,
        candles: r.json?.candles || null, decision: r.json?.signal || null };
      if (r.json?.signal?.state === "awaiting") {
        if (f.asset === "SOL" && r.json.side === "buy") { const y = await yesOnDecision(n); Object.assign(row, { answer: "YES", signature: y.signature || null, slot: y.slot || null, refused: y.refused || null }); if (y.signature) proof.padDecisions.push({ headline: `file ${f.title}`, ...y }); }
        else { await pad.waitFor(m => m.type === "signal", { after: n, timeout: 30000 }); pad.key("no"); row.answer = "NO (the fork has no pool for it, or a sell)"; await delay(1500); }
      }
      proof.files.runs.push(row); say(`FILE ${f.title}: ${r.status} ${row.fired ? `${row.side} · ${row.reason}` : row.reason}${row.signature ? ` -> ${row.signature}` : row.answer ? ` -> ${row.answer}` : ""}`);
    }
    const tr = files.find(f => f.spec === "rsi:21:25:50" && f.asset === "SOL");
    await tool("attach_strategy", { bot: "rsi-sol", strategy: tr.spec, venue: "meteora", market: "SOL", usd: 2, signalAsset: "SOL" });
    await tool("start_bot", { bot: "rsi-sol" });
    await api("/autopilot/pass", {});
    const bot = (await tool("list_bots", {})).bots.find(b => b.name === "rsi-sol");
    proof.files.bot = { name: bot.name, strategy: bot.strategy, mode: bot.mode, lastBar: bot.state.lastBar ?? null, lastError: bot.lastError || null, fires: bot.fires, note: "one scheduler pass; the bot then waits for the next closed hour" };
    say(`BOT rsi-sol: lastBar ${bot.state.lastBar} error ${bot.lastError || "none"} fires ${bot.fires.length}`);
    await tool("stop_bot", { bot: "rsi-sol" });
    for (const page of pad.history.filter(m => m.type === "hardware" && m.page === "call" && !handled.has(m.id) && fromSource("bot")(m))) skip(page, "the rsi bot's call, not this step");
  }

  // ── agent calls: POST /autopilot/call ───────────────────────────────────────────────────────────────────────────────
  if (PHASES.has("agentcall")) {
    state.market = "SOL";
    const n = pad.history.length, r = await raw("/autopilot/call", {});
    proof.agentCall = { status: r.status, raised: r.json?.raised ?? null, agent: r.json?.agent ?? null, why: r.json?.why ?? null, speech: r.json?.speech ?? null, text: r.json?.text ?? null, skipped: r.json?.skipped ?? null, inputs: r.json?.inputs ?? null };
    if (r.json?.raised) {
      const y = await yesOnDecision(n); Object.assign(proof.agentCall, { signature: y.signature || null, slot: y.slot || null, refused: y.refused || null });
      if (y.signature) proof.padDecisions.push({ headline: `agent call ${r.json.agent}`, ...y });
    }
    const again = await raw("/autopilot/call", {});
    proof.agentCall.second = { status: again.status, raised: again.json?.raised ?? null, why: again.json?.why ?? null };
    say(`AGENT CALL ${r.status} raised=${proof.agentCall.raised} ${proof.agentCall.agent || proof.agentCall.why} ${proof.agentCall.signature || ""}; again: ${proof.agentCall.second.why}`);
  }

  // ── pad: live calls and a bot's signal on the pad's CALL page ───────────────────────────────────────────────────────
  if (PHASES.has("pad")) {
    const r0 = await tool("attach_strategy", { bot: "dca-sol", strategy: "bot:dca", venue: "meteora", market: "SOL", usd: 2 });
    say(`bot ${r0.bot.name} mode ${r0.bot.mode}: ${r0.note}`);
    const live = await nextCall(p => p.symbol === "SOL" && fromSource("coingecko")(p), 40 * 60_000, "a live SOL call");
    const s = await takeOnPad(live); if (s.signature) proof.padDecisions.push(s);
    await tool("start_bot", { bot: "dca-sol" }); say("bot dca-sol started");
    const b = await takeOnPad(await nextCall(fromSource("bot"), 120000, "the DCA bot's call"));
    if (b.signature) proof.padDecisions.push(b);
    await tool("stop_bot", { bot: "dca-sol" });
    if (!s.signature || !b.signature) throw Error(`pad path incomplete (strategy fill ${!!s.signature}, bot fill ${!!b.signature})`);
  }

  // ── limits: each session-Autopilot limit on its own, driven by real bot fires ───────────────────────────────────────
  const perms = { autoAccept: { venues: { meteora: true }, kinds: { spot: true } }, maxTradeUsd: 10, maxDayUsd: 80, alwaysAskAboveUsd: 20 };
  if (PHASES.has("limits") || PHASES.has("autopilot")) {
    await api("/permissions", perms);
    for (const page of pad.history.filter(m => m.type === "hardware" && m.page === "call" && !handled.has(m.id))) skip(page, "before the Autopilot");
  }
  if (PHASES.has("limits")) {
    server.callDesk.scanner?.stop();                 // live calls paused: each limit is read off the bots' own signals
    const step = async (name, fn) => { const from = pilot().recent.length ? pilot().recent[0].at : ""; const t0 = Date.now(); let extra; try { extra = await fn(); } catch (e) { extra = { error: e.message }; } // one limit not shown is recorded, not fatal
      const rs = rows().filter(r => r.at > from && r.decision !== "idle").map(({ at, decision, asset, side, usd, why, reason, by, signature, venue, source, strategy }) => ({ at, decision, asset, side, usd, venue, by, why: why || reason, source, strategy, signature }));
      for (const r of rs) if (r.decision === "filled") r.slot = await verify(r.signature);
      proof.limits.push({ limit: name, seconds: Math.round((Date.now() - t0) / 1000), ...extra, decisions: rs });
      say(`LIMIT ${name}: ${rs.map(r => `${r.decision}${r.usd ? " $" + r.usd : ""}${r.why ? " (" + r.why.slice(0, 90) + ")" : ""}`).join(" | ")}`); };
    const runBot = async (name, until_, ms) => { await arm(); await tool("start_bot", { bot: name }); try { await until(until_, ms, `${name}: ${until_}`); } finally { await tool("stop_bot", { bot: name }); } };
    const since = () => { const t = pilot().recent[0]?.at || ""; return () => rows().filter(r => r.at > t); };
    await api("/autopilot/session/policy", { perTradeUsd: 2, dailyUsd: 3, markets: ["SOL"], venues: ["meteora"], maxLeverage: 1, cooldownSec: 0, tickSec: 10 });
    const started = await api("/autopilot/session/start", {});
    say(`session Autopilot running=${started.running} model=${started.model}`);
    // Level bots set just past the live Pyth price, re-set before each step so they keep firing while the price moves.
    // (Run 1 used level:below:1000000: Claude passed every fire as "a misconfigured level, not a real entry signal".)
    const arm = async () => { const px = await server.agentDesk.price("SOL");
      await tool("attach_strategy", { bot: "buyer", strategy: `level:below:${(px * 1.003).toFixed(2)}`, venue: "meteora", market: "SOL", usd: 5, cooldownMin: 0 });
      await tool("attach_strategy", { bot: "seller", strategy: `level:above:${(px * 0.997).toFixed(2)}`, venue: "meteora", market: "SOL", usd: 2, cooldownMin: 0 });
      return px; };
    await step("per trade $2 and per day $3 (bot asks $5 each fire)", async () => {
      const s = since(); await runBot("buyer", () => s().some(r => r.decision === "pass" && r.by === "policy" && /today/.test(r.why)), 8 * 60_000);
      return { policy: { perTradeUsd: 2, dailyUsd: 3 }, today: pilot().status().today };
    });
    await step("markets (a JUP bot signal; markets = SOL)", async () => {
      await api("/autopilot/session/policy", { dailyUsd: 40 });
      const s = since(); const r = await api("/autopilot/session/offer", { asset: "JUP", side: "buy", usd: 2, strategy: "Bot jup-dip", reason: "JUP signal for the markets check", source: "bot" });
      await until(() => s().some(x => x.decision === "pass"), 60000, "JUP pass"); return { offered: r };
    });
    await step("venues (venues = jupiter; the fork routes SOL to Meteora)", async () => {
      await api("/autopilot/session/policy", { venues: ["jupiter"] });
      const s = since(); await runBot("buyer", () => s().some(r => r.decision === "refused"), 3 * 60_000);
      await api("/autopilot/session/policy", { venues: ["meteora"] }); return {};
    });
    await step("Permissions (auto-accept off for Meteora)", async () => {
      await api("/permissions", { ...perms, autoAccept: { venues: { meteora: false }, kinds: { spot: true } } });
      const s = since(); try { await runBot("buyer", () => s().some(r => r.decision === "refused"), 3 * 60_000); } finally { await api("/permissions", perms); }
      return {};
    });
    await step("cooldown 90 s (two fills; signals in between are held, then expire as passes)", async () => {
      await api("/autopilot/session/policy", { cooldownSec: 90 });
      const s = since(); await runBot("buyer", () => s().filter(r => r.decision === "filled").length >= 2, 6 * 60_000);
      const f = s().filter(r => r.decision === "filled"); return { gapSec: Math.round((Date.parse(f[1].at) - Date.parse(f[0].at)) / 1000) };
    });
    await step("two contradicting signals at once (a buy and a sell on SOL in one pass)", async () => {
      await api("/autopilot/session/policy", { cooldownSec: 0 });
      const s = since(); await arm(); await tool("start_bot", { bot: "buyer" }); await tool("start_bot", { bot: "seller" });
      try { await until(() => { const r = s().filter(x => x.callId && ["pass", "filled", "refused", "failed"].includes(x.decision)); return r.length >= 2; }, 3 * 60_000, "both decided"); }
      finally { await tool("stop_bot", { bot: "buyer" }); await tool("stop_bot", { bot: "seller" }); }
      return {};
    });
    proof.limits.push({ limit: "max leverage", decisions: [], note: "not exercisable: the session Autopilot trades spot only (every trade 1x); a policy's maxLeverage is 1 to 20 and a spot trade never exceeds it" });
    await delay(3000);
    server.callDesk.scanner?.start().catch(e => say(`scanner restart: ${e.message}`));
  }

  // ── autopilot: the session Autopilot trades live calls by itself ────────────────────────────────────────────────────
  if (PHASES.has("autopilot")) {
    proof.autopilot.policy = (await api("/autopilot/session/policy", { perTradeUsd: 2, dailyUsd: 40, markets: ["SOL"], venues: ["meteora"], maxLeverage: 1, cooldownSec: 30, tickSec: 15 })).policy;
    if (!pilot().running()) { const started = await api("/autopilot/session/start", {}); say(`session Autopilot running=${started.running} model=${started.model}`); }
    const t0 = pilot().recent[0]?.at || "";
    const padNotices = () => pad.history.filter(m => m.type === "auto_trade" || (m.type === "reply" && m.headline === "Autopilot"));
    const fills = () => rows().filter(r => r.decision === "filled" && r.at > t0 && r.source === "coingecko");
    const slots = new Map();
    await until(async () => { for (const f of fills()) if (!slots.has(f.signature)) { slots.set(f.signature, await verify(f.signature)); say(`AUTOPILOT ${f.side} ${f.asset} $${f.usd}: ${f.signature}`); } return slots.size >= LIVE_FILLS; },
      60 * 60_000, `${LIVE_FILLS} Autopilot fills on live calls`);
    for (const f of fills()) proof.autopilot.trades.push({ ...f, slot: slots.get(f.signature) });
    proof.autopilot.notices = padNotices().map(m => m.type === "auto_trade" ? { type: m.type, side: m.side, symbol: m.symbol, sizeUsd: m.sizeUsd, source: m.source, reason: m.reason } : m.text);
  }

  // ── kill: KILL on the pad ───────────────────────────────────────────────────────────────────────────────────────────
  if (PHASES.has("kill")) {
    const tradesBefore = rows().filter(r => ["trade", "filled"].includes(r.decision)).length;
    pad.kill(2100);
    await until(() => !pilot().running() && pilot().killed, 10000, "Autopilot stopped by KILL");
    const killedAt = Date.now();
    say(`KILL: Autopilot running=${pilot().running()} killed=${JSON.stringify(pilot().killed)}`);
    await delay(120_000);
    const after = rows().filter(r => ["trade", "filled"].includes(r.decision) && Date.parse(r.at) > killedAt).length;
    const start = await raw("/autopilot/session/start", {});
    proof.kill = { at: new Date(killedAt).toISOString(), stoppedWithin: "the KILL record (2 s hold) -> /key kill -> AgentDesk.kill -> SessionAutopilot.kill", status: pilot().status().killed,
      armed: state.armed, tradesBeforeKill: tradesBefore, tradesInTwoMinutesAfter: after, callsSeenAfter: server.callDesk.history.filter(c => Date.parse(c.at) > killedAt).length,
      startWhileKilled: { status: start.status, error: start.json?.error } };
    if (after !== 0) throw Error("a trade after KILL");
  }
  const all = rows();
  proof.autopilot.passes = all.filter(r => r.decision === "pass").length;
  proof.autopilot.passesByModel = all.filter(r => r.decision === "pass" && r.by === "model").map(({ at, asset, side, why, model, source }) => ({ at, asset, side, why, model, source }));
  proof.autopilot.decisions = all.filter(r => r.decision !== "idle").map(({ at, decision, asset, side, why, reason, signature, usd, by, model, source }) => ({ at, decision, asset, side, usd, by, model, source, why: why || reason, signature }));
  try { proof.signalLog = (await readFile(path.join(data, "signal-log.jsonl"), "utf8")).trim().split("\n").length + " lines in signal-log.jsonl"; } catch {}
} catch (e) {
  console.error("FAILED:", e.message);
  for (const s of server.signals.list().slice(-8)) console.error("signal", s.id, s.state, s.ruleId || "", s.setupRequired || "", s.error || "");
  proof.error = e.message;
  process.exitCode = 1;
} finally {
  server.agentDesk?.session?.stop("proof finished"); server.agentDesk?.stop(); server.callDesk?.stop();
  server.padlink.close(); server.signals.close(); await pad.close().catch(() => {});
  server.closeAllConnections?.(); await new Promise(r => server.close(r)); mem.stop();
}

// ── restart: the desk as its own process again, on the same data dir ──────────────────────────────────────────────────
if (PHASES.has("restart") && !proof.error) {
  const child = spawn(process.execPath, [fileURLToPath(new URL("desk/main/server.mjs", root))], { env: { ...process.env, PORT: String(DESK_PORT), HOST: "127.0.0.1", XORR_CALLS: "off", XORR_SIGNALS_PROFILE: "",
    SIBYL_DB: path.join(data, "memory.db"), XORR_PAD_SERIAL: "/dev/cu.none-signals-proof" }, stdio: ["ignore", "pipe", "pipe"] });
  let log = ""; child.stdout.on("data", d => { log += d; }); child.stderr.on("data", d => { log += d; });
  try {
    await until(async () => (await raw("/autopilot/session").catch(() => ({ status: 0 }))).status === 200, 60000, "desk process up");
    const s = (await raw("/autopilot/session")).json;
    const start = await raw("/autopilot/session/start", {});
    const stop = await raw("/autopilot/session/stop", {});
    proof.restart = { pid: child.pid, afterRestart: { running: s.running, killed: s.killed, policy: s.policy, today: s.today, lastTradeAt: s.lastTradeAt, recentRows: s.recent.length, newest: s.recent.slice(0, 3) },
      startAgain: { status: start.status, running: start.json?.running ?? null, error: start.json?.error ?? null }, stop: { status: stop.status, running: stop.json?.running ?? null } };
    say(`RESTART running=${s.running} spent=$${s.today.spentUsd} recent=${s.recent.length} -> start ${start.status} ${start.json?.running ?? start.json?.error}`);
  } catch (e) { proof.restart = { error: e.message, log: log.slice(-1500) }; process.exitCode = 1; }
  finally {
    // ── mcp: the official SDK client against this desk, no grant open ───────────────────────────────────────────────
    if (PHASES.has("mcp")) {
      try {
        const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
        const { StdioClientTransport } = require("@modelcontextprotocol/sdk/client/stdio.js");
        const client = new Client({ name: "agents-audit", version: "1.0.0" });
        await client.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL("desk/main/mcp.mjs", root))], env: { ...process.env, XORR_DESK: origin, PAD_TOKEN: process.env.PAD_TOKEN } }));
        try {
          const tools = (await client.listTools()).tools;
          const calls = [];
          for (const [name, args] of [["grant_status", {}], ["markets", {}], ["open_trade", { venue: "meteora", market: "Bonk", side: "buy", usd: 1, reason: "audit: no grant open" }], ["close_trade", { venue: "meteora", market: "Bonk" }], ["activity_log", {}]]) {
            const r = await client.callTool({ name, arguments: args });
            calls.push({ name, args, isError: !!r.isError, text: r.content?.[0]?.text?.slice(0, 400) });
          }
          await raw("/panic", {});
          const killed = await client.callTool({ name: "open_trade", arguments: { venue: "meteora", market: "Bonk", side: "buy", usd: 1 } });
          calls.push({ name: "open_trade (after /panic)", isError: !!killed.isError, text: killed.content?.[0]?.text?.slice(0, 400) });
          proof.mcp = { transport: "stdio, @modelcontextprotocol/sdk Client", tools: tools.map(t => ({ name: t.name, args: Object.keys(t.inputSchema?.properties || {}) })), calls };
          say(`MCP tools ${tools.map(t => t.name).join(", ")}; ${calls.map(c => `${c.name}: ${c.isError ? "refused: " + c.text.slice(0, 80) : "ok"}`).join(" | ")}`);
        } finally { await client.close(); }
      } catch (e) { proof.mcp = { error: e.message }; process.exitCode = 1; }
    }
    child.kill("SIGTERM"); await delay(1500); if (child.exitCode === null) child.kill("SIGKILL");
  }
}
proof.finishedAt = new Date().toISOString();
await writeFile(out, JSON.stringify(proof, null, 2) + "\n");
say(`proof written: ${out}${proof.error ? ` (FAILED: ${proof.error})` : ""}`);
for (const p of proof.padDecisions) say(`PAD ${p.headline}: ${p.signature}`);
for (const t of proof.autopilot.trades) say(`AUTOPILOT ${t.side} ${t.asset} $${t.usd}: ${t.signature}`);
setTimeout(() => process.exit(process.exitCode || 0), 1000).unref();
