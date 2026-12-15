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
