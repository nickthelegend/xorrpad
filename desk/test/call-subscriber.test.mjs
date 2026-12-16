// MIT · Copyright (c) 2026 Nivesh Gajengi
// The desk's strategy-call subscriber and live chart. The link below is a recorder of what the desk would send the pad
// (no external API is involved); prices are the recorded CoinGecko fixtures. The gate is the real decide().
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CallDesk, LiveChart, liveAsset } from "../main/call-subscriber.mjs";
import { PriceStore } from "../main/strategy-calls.mjs";

const fixture = a => JSON.parse(readFileSync(new URL(`./fixtures/coingecko-calls/${a}.json`, import.meta.url), "utf8")).prices;
const LIMITS = { limits: { max_trade_usd: 25, max_day_usd: 100, max_leverage: 5, allow: ["SOL", "BTC", "ETH", "USDC"] }, journal_recent: [] };
function rig({ brief = LIMITS, preset = { usd: 10, leverage: 5 }, env = { XORR_CALLS: "off" } } = {}) {
  const peer = { device: "pad-1", secure: true, verified: true }, sent = [], notes = [], journal = [], tickets = [];
  const link = { peers: new Set([peer]), send: (p, r) => sent.push(r), getStatus: () => ({ market: "SOL" }) };
  const desk = new CallDesk({ link, env, settings: { read: () => ({ callPreset: preset }) }, notify: (...a) => notes.push(a), journal: async e => journal.push(e),
    brief: async () => brief, pushTicket: async (p, o) => { tickets.push(o); return { type: "hardware", page: "perp", id: "ticket-" + tickets.length, network: "Local fork", ...o }; }, log: () => {} });
  return { desk, peer, sent, notes, journal, tickets };
}
const call = (over = {}) => ({ id: "c-" + Math.random().toString(36).slice(2), asset: "SOL", direction: "up", strategy: "Momentum", reason: "+0.31% in 5 min, 1h high",
  price: 55.2, change: 0.31, window: "5 min", source: "coingecko", at: new Date().toISOString(), expiresAt: new Date(Date.now() + 90000).toISOString(), ...over });

test("a call becomes the pad's CALL page with the preset, a Notifications row and a spoken line", async () => {
  const { desk, sent, notes } = rig();
  const c = call();
  await desk.onCall(c);
  const page = sent.find(r => r.page === "call");
  assert.equal(page.type, "hardware"); assert.equal(page.id, c.id); assert.equal(page.symbol, "SOL"); assert.equal(page.side, "long");
  assert.equal(page.headline, "SOL moving up");
  assert.deepEqual(page.rows, [["Strategy", "Momentum"], ["Why", "+0.31% in 5 min, 1h high"], ["Preset", "$10 · 5x long"]]);
  assert.ok(page.ttl > 80 && page.ttl <= 90); assert.equal(page.network, "Data · CoinGecko");
  assert.equal(notes[0][0], "call"); assert.match(notes[0][1], /Data · CoinGecko$/); assert.equal(notes[0][2].source, "CoinGecko"); assert.match(notes[0][3], /Buy to agree, sell to fade/);
});

test("never invents or repeats: malformed, expired and duplicate calls are dropped; a second call waits its turn", async () => {
  const { desk, sent } = rig();
  await desk.onCall({ ...call(), source: "elsewhere" });
  await desk.onCall(call({ expiresAt: new Date(Date.now() + 2000).toISOString() }));
  assert.equal(sent.length, 0);
  const a = call(), b = call({ asset: "BTC", direction: "down" });
  await desk.onCall(a); await desk.onCall(a); await desk.onCall(b);
  assert.equal(sent.filter(r => r.page === "call").length, 1, "one call on the pad at a time");
  await desk.action(null, { action: "desk:call_skip", ticket: a.id });
  desk.next();
  assert.deepEqual(sent.filter(r => r.page === "call").map(r => r.symbol), ["SOL", "BTC"]);
});

test("BUY agrees (call's direction), SELL fades (opposite), NO skips; each journaled; agree/fade go through decide() to the perp ticket", async () => {
  const { desk, journal, tickets } = rig();
  const up = call(); await desk.onCall(up);
  const t1 = await desk.action(null, { action: "desk:call_agree", ticket: up.id });
  assert.equal(t1.page, "perp"); assert.deepEqual(tickets[0], { venue: "Jupiter Perps", symbol: "SOL", side: "long", size: 10, leverage: 5, operation: "open" });
  assert.equal(journal.at(-1).acted.action, "CALL_AGREED");
  await assert.rejects(desk.action(null, { action: "desk:call_fade", ticket: up.id }), /already ticket/);
  const down = call({ asset: "BTC", direction: "down" }); await desk.onCall(down);
  await desk.action(null, { action: "desk:call_fade", ticket: down.id });
  assert.equal(tickets[1].side, "long", "fading a down call goes long"); assert.equal(tickets[1].symbol, "BTC");
  assert.equal(journal.at(-1).acted.action, "CALL_FADED");
  const third = call({ asset: "ETH" }); await desk.onCall(third);
  assert.deepEqual(await desk.action(null, { action: "desk:call_skip", ticket: third.id }), { type: "hardware", page: "" });
  assert.equal(journal.at(-1).acted.action, "CALL_SKIPPED"); assert.equal(tickets.length, 2, "a skip trades nothing");
});

test("the gate is real: leverage over the remembered cap and a disarmed desk refuse before any ticket", async () => {
  const { desk, tickets, journal } = rig({ brief: { limits: { ...LIMITS.limits, max_leverage: 2 }, journal_recent: [] } });
  const c = call(); await desk.onCall(c);
  await assert.rejects(desk.action(null, { action: "desk:call_agree", ticket: c.id }), /Desk refused: leverage exceeds permission cap \(2\)/);
  assert.equal(tickets.length, 0); assert.equal(journal.at(-1).acted.action, "REJECT");
  const r = rig(); r.desk.isArmed = () => false; const c2 = call(); await r.desk.onCall(c2);
  await assert.rejects(r.desk.action(null, { action: "desk:call_agree", ticket: c2.id }), /Killed/);
});

test("the Phoenix fork takes SOL calls; BTC and ETH go to the Jupiter Perps ticket", async () => {
  const { desk, tickets } = rig({ env: { XORR_CALLS: "off", XORR_PHOENIX_FORK_DIR: "/fork" } });
  for (const asset of ["SOL", "BTC"]) { const c = call({ asset }); await desk.onCall(c); await desk.action(null, { action: "desk:call_agree", ticket: c.id }); desk.calls.get(c.id).state = "filled"; }
  assert.deepEqual(tickets.map(t => t.venue), ["Phoenix", "Jupiter Perps"]);
});

test("the source is chosen by env and said, never silently", () => {
  const src = env => new CallDesk({ env }).source();
  assert.equal(src({}).mode, "off"); assert.match(src({}).why, /Setup required: XORR_BRAIN_URL/);
  assert.equal(src({ XORR_BRAIN_URL: "https://brain.example/" }).mode, "brain");
  assert.equal(src({ XORR_BRAIN_URL: "https://brain.example", XORR_CALLS: "local" }).mode, "local");
  assert.equal(src({ XORR_BRAIN_URL: "https://brain.example", XORR_CALLS: "off" }).mode, "off");
});

test("live chart: a rolling 30-minute window (120 closes of 15 s) from CoinGecko prices for SOL / BTC / ETH, labelled, and ~1 Hz ticks", () => {
  assert.equal(liveAsset("SOL"), "SOL"); assert.equal(liveAsset("cbBTC"), "BTC"); assert.equal(liveAsset("ETH@7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs"), "ETH"); assert.equal(liveAsset("SPYx"), null);
  const store = new PriceStore(), pts = fixture("SOL"), shift = Date.now() - 5000 - pts.at(-1)[0];
  for (const [t, p] of pts) store.add("SOL", p, t + shift);
  const ch = new LiveChart({ prices: store }).chart("SOL");
  assert.equal(ch.live, true); assert.equal(ch.source, "Data · CoinGecko (live)"); assert.equal(ch.closes.length, 120); assert.equal(ch.window, "30 MIN");
  assert.equal(ch.bucketMs, 15000); assert.equal(ch.bucket % 15000, 0); assert.ok(ch.hi >= ch.lo);
  assert.equal(ch.price, Number(pts.at(-1)[1].toPrecision(8))); assert.ok(Number.isFinite(ch.change24h));
  assert.equal(new LiveChart({ prices: store }).chart("SPYx"), null);
  const { desk, sent } = rig(); desk.prices = store; desk.chart = new LiveChart({ prices: store });
  desk.tickPads(); store.add("SOL", pts.at(-1)[1] * 1.01, Date.now()); desk.tickPads(); desk.tickPads();
  const ticks = sent.filter(r => r.type === "tick");
  assert.equal(ticks[0].closes.length, 120); assert.equal(ticks[0].closes.at(-1), ticks[0].price); assert.equal(ticks[0].market, "SOL"); assert.equal(ticks[0].window, "30 MIN"); assert.equal(ticks[1].closes, undefined);
  assert.ok(ticks[1].price > ticks[0].price && ticks[2].price > ticks[1].price && ticks[2].price < pts.at(-1)[1] * 1.01, "eased toward the new price");
  // A stale feed (3+ minutes) stops the live chart instead of freezing a price.
  const old = new PriceStore(); old.add("SOL", 55, Date.now() - 4 * 60000);
  assert.equal(new LiveChart({ prices: old }).chart("SOL"), null);
});

test("live chart scrolls: one bucket closing sends roll, a gap re-sends the whole window", () => {
  const store = new PriceStore(), pts = fixture("SOL"), now = Date.now(), shift = now - 60_000 - pts.at(-1)[0];
  for (const [t, p] of pts) store.add("SOL", p, t + shift);
  const { desk, sent } = rig(); desk.prices = store; desk.chart = new LiveChart({ prices: store });
  const last = pts.at(-1)[1], b0 = Math.floor((now - 60_000) / 15000) * 15000;
  desk.tickPads();                                                   // first tick: the whole window
  store.add("SOL", last * 1.001, b0 + 15000 + 1); desk.tickPads();   // next bucket: roll, no closes
  store.add("SOL", last * 1.002, b0 + 15000 + 2); desk.tickPads();   // same bucket: price only
  store.add("SOL", last * 1.003, b0 + 45000 + 1); desk.tickPads();   // two buckets on: whole window again
  const t = sent.filter(r => r.type === "tick");
  assert.equal(t.length, 4);
  assert.equal(t[0].closes.length, 120); assert.equal(t[0].roll, undefined);
  assert.equal(t[1].roll, true); assert.equal(t[1].closes, undefined);
  assert.equal(t[2].roll, undefined); assert.equal(t[2].closes, undefined); assert.ok(t[2].price > t[1].price);
  assert.equal(t[3].roll, undefined); assert.equal(t[3].closes.length, 120); assert.equal(t[3].closes.at(-1), t[3].price);
});

// ── Every source on the CALL page: spot calls (JUP, bots, rules) go through the keys' propose() path; passes are logged ──
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
function spotRig({ verdict = { action: "EXECUTE", sizeUsd: 7, why: ["ok"] }, autopilot = null } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "xorr-calls-")), signals = new EventEmitter(), raised = [];
  const r = rig();
  const desk = new CallDesk({ link: { peers: new Set([r.peer]), send: (p, x) => r.sent.push(x), getStatus: () => ({ market: "SOL" }) }, env: { XORR_CALLS: "off" }, dir, signals,
    settings: { read: () => ({ callPreset: { usd: 10, leverage: 5 } }) }, notify: (...a) => r.notes.push(a), journal: async e => r.journal.push(e), brief: async () => LIMITS, size: () => 7,
    raise: async a => { raised.push(a); return { proposal: { signal: { venue: "jupiter", kind: "spot" }, verdict }, entry: { id: "sig-" + raised.length, state: verdict.action === "EXECUTE" ? "awaiting" : "refused" } }; },
    pushTicket: async () => { throw Error("a spot call never opens a perp ticket"); }, log: () => {} });
  if (autopilot) desk.autopilot = autopilot;
  const lines = () => { try { return readFileSync(path.join(dir, "signal-log.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)); } catch { return []; } };
  return { ...r, desk, signals, raised, lines, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test("a recording-profile JUP call is a spot call: CALL page with size, source and expiry; YES raises the keys' decision; the fill is logged", async () => {
  const r = spotRig();
  try {
    const c = call({ asset: "JUP", reason: "+0.11% in 3 min, 10-min high", window: "3 min", profile: "recording", timeframe: "1m", data: "CoinGecko on-chain 1-minute candles · JUP / SOL · Orca",
      expiresAt: new Date(Date.now() + 60000).toISOString() });
    await r.desk.onCall(c);
    const page = r.sent.find(x => x.page === "call");
    assert.equal(page.symbol, "JUP"); assert.equal(page.headline, "JUP moving up"); assert.equal(page.network, "CoinGecko 1m · recording");
    assert.deepEqual(page.rows, [["Strategy", "Momentum · 1m"], ["Why", "+0.11% in 3 min, 10-min high"], ["Size", "$7 · buy spot"]]);
    assert.ok(page.ttl > 50 && page.ttl <= 60); assert.match(page.detail, /Recording profile: 1-minute timeframe/);
    const back = await r.desk.action(r.peer, { action: "desk:call_agree", ticket: c.id });
    assert.deepEqual(back, { type: "hardware", page: "" }, "the decision page replaces the CALL page");
    assert.deepEqual(r.raised[0], { asset: "JUP", side: "buy", usd: 7, reason: "Took the Momentum call (CoinGecko): +0.11% in 3 min, 10-min high", source: "coingecko", strategy: "Momentum", agent: "calls", callId: c.id });
    assert.equal(r.desk.calls.get(c.id).state, "decision"); assert.equal(r.journal.at(-1).acted.action, "CALL_AGREED");
    r.signals.emit("event", { type: "signal", signal: { id: "sig-1", state: "executed", receipt: { signature: "5abc", cluster: "localfork", venue: "meteora", usd: 7 } } });
    assert.equal(r.desk.calls.get(c.id).state, "filled"); assert.equal(r.desk.calls.get(c.id).signature, "5abc");
    assert.deepEqual(r.lines().map(l => l.event), ["offered", "shown", "decision", "filled"]);
    assert.equal(r.lines().at(-1).signature, "5abc"); assert.equal(r.lines()[0].call.profile, "recording");
  } finally { r.done(); }
});

test("a bot's signal (offer) is a CALL; SELL takes the other side; NO on the decision and a skipped call are passes in the log", async () => {
  const r = spotRig();
  try {
    await r.desk.offer({ asset: "SOL", side: "buy", strategy: "Bot dipper · level:below:60", reason: "SOL at $55.80 is under $60.00", source: "bot", ttlSec: 90 });
    const page = r.sent.find(x => x.page === "call");
    assert.equal(page.headline, "Buy SOL?"); assert.equal(page.network, "Bot signal");
    assert.deepEqual(page.rows, [["Strategy", "Bot dipper · level:below:60"], ["Why", "SOL at $55.80 is under $60.00"], ["Size", "$7 · buy spot"]]);
    await r.desk.action(r.peer, { action: "desk:call_fade", ticket: page.id });
    assert.equal(r.raised[0].side, "sell", "SELL on a buy signal takes the opposite side"); assert.equal(r.raised[0].source, "bot");
    r.signals.emit("event", { type: "signal", signal: { id: "sig-1", state: "refused", ruleId: "signals.operator_refused" } });
    assert.equal(r.desk.calls.get(page.id).state, "passed");
    r.desk.calls.get(page.id).expiresAt = new Date(0).toISOString();
    await r.desk.offer({ asset: "JUP", side: "sell", strategy: "Rule r3 · sell the high", reason: "JUP rose 4% from its low", source: "rule" });
    const second = r.sent.filter(x => x.page === "call").at(-1);
    assert.equal(second.headline, "Sell JUP?");
    await r.desk.action(r.peer, { action: "desk:call_skip", ticket: second.id });
    const ev = r.lines().map(l => l.event);
    assert.deepEqual(ev, ["offered", "shown", "decision", "passed", "offered", "shown", "skipped"]);
    assert.match(r.lines().at(-1).why, /NO on the pad/);
    assert.equal(r.raised.length, 1, "a skip raises nothing");
    assert.equal(await r.desk.offer({ asset: "SOL", side: "hold", reason: "x", source: "bot" }), null, "only buy or sell");
    await r.desk.onCall({ ...call(), source: "rumour" }); assert.equal(r.sent.filter(x => x.page === "call").length, 2, "unknown sources are dropped");
  } finally { r.done(); }
});

test("a refused spot decision says why; while the session Autopilot runs, calls go to it instead of the pad", async () => {
  const r = spotRig({ verdict: { action: "REJECT", sizeUsd: 0, why: ["SOL is not in the allowlist"] } });
  try {
    await r.desk.offer({ asset: "SOL", side: "buy", strategy: "Bot b", reason: "r", source: "bot" });
    const id = r.sent.find(x => x.page === "call").id;
    await assert.rejects(r.desk.action(r.peer, { action: "desk:call_agree", ticket: id }), /Desk refused: SOL is not in the allowlist/);
    assert.equal(r.lines().at(-1).event, "refused");
  } finally { r.done(); }
  const seen = [], pilot = { running: () => true, consider: c => seen.push(c) };
  const a = spotRig({ autopilot: pilot });
  try {
    const c = call({ asset: "SOL" }); await a.desk.onCall(c);
    assert.equal(a.sent.filter(x => x.page === "call").length, 0, "nothing asks the pad");
    assert.equal(seen[0].id, c.id); assert.equal(seen[0].state, "autopilot"); assert.equal(seen[0].kind, "perp");
    assert.deepEqual(a.lines().map(l => l.event), ["offered", "autopilot"]);
  } finally { a.done(); }
});

test("XORR_SIGNALS_PROFILE=recording runs a local scanner on 1-minute candles, labelled; spot kind by env", () => {
  const d = new CallDesk({ env: { XORR_SIGNALS_PROFILE: "recording" } });
  assert.equal(d.source().mode, "local"); assert.match(d.source().why, /1-minute CoinGecko on-chain candles \(SOL, BTC, ETH, JUP\); labelled recording profile/);
  assert.equal(new CallDesk({ env: { XORR_SIGNALS_PROFILE: "recording", XORR_CALLS: "off" } }).source().mode, "off", "XORR_CALLS=off still wins");
  assert.equal(d.kindOf({ asset: "SOL", source: "coingecko" }), "perp"); assert.equal(d.kindOf({ asset: "JUP", source: "coingecko" }), "spot");
  assert.equal(new CallDesk({ env: { XORR_CALL_KIND: "spot" } }).kindOf({ asset: "SOL", source: "coingecko" }), "spot");
  assert.equal(d.kindOf({ asset: "SOL", source: "bot" }), "spot");
});

// ── The pad's source badge and one-line reason on every signal this desk raises (padlink signal() / autoTrade()) ──
import { signalLabel, spotRaiser } from "../main/call-subscriber.mjs";
test("every spot signal carries a source badge and a one-line reason for the pad's Take this trade? screen", async () => {
  assert.deepEqual(signalLabel({ source: "coingecko", strategy: "Momentum", reason: "Took the Momentum call (CoinGecko):\n  +0.12% in 3 min, 10-min high" }),
    { source: "Momentum", reason: "Took the Momentum call (CoinGecko): +0.12% in 3 min, 10-min high" });
  assert.equal(signalLabel({ source: "bot", strategy: "Bot dca-sol · dca" }).source, "Bot dca-sol");
  assert.equal(signalLabel({ source: "rule", strategy: "Rule r3 · buy the dip" }).source, "Rule r3");
  assert.equal(signalLabel({ source: "coingecko" }).source, "CoinGecko", "no strategy: the call source's name");
  const long = signalLabel({ source: "session-autopilot", strategy: "ignored", reason: "why ".repeat(100) });
  assert.equal(long.source, "Autopilot"); assert.equal(long.reason.length, 160); assert.doesNotMatch(long.reason, /\n/);
  const seen = [];
  const spot = spotRaiser({ state: { armed: true }, mem: { recallBrief: async () => ({}) }, signals: { create: async p => ({ id: "s1", state: "awaiting", ...p }) },
    propose: async sig => { seen.push(sig); return { signal: sig, verdict: { action: "EXECUTE", sizeUsd: sig.sizeUsd } }; },
    getMarket: async () => ({ prices: {} }), heldQty: async () => null, pendingSignal: () => ({}) });
  await spot.raise({ asset: "SOL", side: "buy", usd: 2, reason: "Took the Fade call (CoinGecko): 1.8 sd under 20-min mean", source: "coingecko", strategy: "Fade", agent: "calls" });
  assert.equal(seen[0].source, "Fade"); assert.equal(seen[0].reason, "Took the Fade call (CoinGecko): 1.8 sd under 20-min mean"); assert.equal(seen[0].manualConfirmation, true);
  await spot.quote({ asset: "BTC", side: "buy", usd: 2, reason: "Autopilot (Momentum): up", source: "session-autopilot", agent: "autopilot", manual: false });
  assert.equal(seen[1].source, "Autopilot"); assert.equal(seen[1].symbol, "cbBTC"); assert.equal(seen[1].agent, "autopilot"); assert.equal(seen[1].manualConfirmation, undefined);
});

test("one-press calls (XORR_CALL_ONE_PRESS): BUY on the CALL page fills at once and the pad gets Sent with the signature, or the reason", async () => {
  const r = spotRig();
  try {
    const accepted = [];
    r.desk.acceptNow = async id => { accepted.push(id); return { state: "accepted", execution: { state: "executed", receipt: { signature: "5oneP1ressSig", cluster: "mainnet-beta" } } }; };
    const c = call({ asset: "JUP", reason: "+0.2% in 3 min", window: "3 min", profile: "recording", timeframe: "1m", expiresAt: new Date(Date.now() + 60000).toISOString() });
    await r.desk.onCall(c);
    const back = await r.desk.action(r.peer, { action: "desk:call_agree", ticket: c.id });
    assert.ok(r.sent.some(x => x.type === "hardware" && x.page === "") && r.sent.some(x => x.type === "reply" && x.headline === "Sending…"), "the press closes the CALL page and says Sending… at once");
    assert.deepEqual(accepted, ["sig-1"], "the queued decision is accepted on the same press");
    assert.equal(back.type, "reply"); assert.equal(back.headline, "Sent"); assert.match(back.text, /Buy JUP \$7 · 5oneP1re/);
    assert.equal(r.desk.calls.get(c.id).state, "filled"); assert.equal(r.desk.calls.get(c.id).signature, "5oneP1ressSig");
    const c2 = call({ asset: "JUP", reason: "+0.3% in 3 min", window: "3 min", profile: "recording", timeframe: "1m", expiresAt: new Date(Date.now() + 60000).toISOString() });
    r.desk.acceptNow = async () => { throw new Error("429 rate limited"); };
    r.desk.calls.clear?.(); await r.desk.onCall(c2);
    const bad = await r.desk.action(r.peer, { action: "desk:call_agree", ticket: c2.id });
    assert.equal(bad.headline, "Not sent"); assert.match(bad.text, /429 rate limited/);
  } finally { r.done(); }
});

test("a spot sell call for a coin the wallet doesn't hold is skipped, not shown (BUY could only fail: nothing to sell)", async () => {
  const held = { JUP: 0 };
  const { desk, sent } = rig(); desk.holds = async s => held[s] ?? null;
  assert.equal(await desk.onCall(call({ asset: "JUP", direction: "down", profile: "recording" })), null);
  assert.equal(sent.filter(r => r.page === "call").length, 0);
  // Holding some: the sell call shows, as spot.
  held.JUP = 3;
  await desk.onCall(call({ asset: "JUP", direction: "down", profile: "recording" }));
  const page = sent.find(r => r.page === "call");
  assert.equal(page.headline, "JUP moving down"); assert.match(page.rows[2][1], /sell spot/);
});

test("a spot buy call shows with nothing held, and perp calls never ask for holdings", async () => {
  const asked = [];
  const a = rig(); a.desk.holds = async s => { asked.push(s); return 0; };
  await a.desk.onCall(call({ asset: "JUP", direction: "up", profile: "recording" }));
  assert.match(a.sent.find(r => r.page === "call").rows[2][1], /buy spot/);
  const b = rig(); b.desk.holds = async s => { asked.push(s); return s === "USDC" ? 50 : 0; };
  await b.desk.onCall(call({ asset: "BTC", direction: "down" }));
  assert.equal(b.sent.find(r => r.page === "call").side, "short");
  assert.deepEqual(asked, ["USDC"]); // the perp call asks only for USDC collateral, never the coin
});

test("a perp call the wallet can't fund (USDC under the preset collateral) is skipped, not shown", async () => {
  const bal = { USDC: 5.53 };
  const a = rig(); a.desk.holds = async s => bal[s] ?? null;
  assert.equal(await a.desk.onCall(call({ asset: "ETH", direction: "up" })), null);
  assert.equal(a.sent.filter(r => r.page === "call").length, 0);
  bal.USDC = 15.53;
  await a.desk.onCall(call({ asset: "ETH", direction: "up" }));
  assert.equal(a.sent.find(r => r.page === "call").side, "long");
});
