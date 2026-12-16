// MIT · Copyright (c) 2026 Nivesh Gajengi
// The strategy-call rules on REAL recorded CoinGecko 5-minute prices (desk/test/fixtures/coingecko-calls, recorded from
// the Pro API with the Analyst key). No API is mocked: the fixtures are the provider's own numbers, replayed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { momentumRule, fadeRule, replay, priceAt, RULES, CallScanner, PriceStore, ASSETS } from "../main/strategy-calls.mjs";

const fixture = a => JSON.parse(readFileSync(new URL(`./fixtures/coingecko-calls/${a}.json`, import.meta.url), "utf8"));
const MIN = 60_000;

test("fixtures are real CoinGecko 5-minute prices for BTC, ETH and SOL", () => {
  for (const a of Object.keys(ASSETS)) {
    const f = fixture(a);
    assert.equal(f.coinId, ASSETS[a]);
    assert.match(f.source, /CoinGecko Pro API/);
    assert.ok(f.prices.length >= 280, `${a}: ${f.prices.length} points`);
    const steps = f.prices.slice(1).map((p, i) => p[0] - f.prices[i][0]);
    assert.ok(steps.filter(s => s === 5 * MIN).length >= f.prices.length - 3, `${a}: 5-minute spacing`);
  }
});

test("every Momentum call on the recorded tape really moved past the threshold and broke the prior hour", () => {
  let n = 0;
  for (const a of Object.keys(ASSETS)) {
    const pts = fixture(a).prices;
    for (const c of replay(a, pts).filter(c => c.strategy === "Momentum")) {
      n++;
      const p0 = priceAt(pts, c.at - 5 * MIN), change = (c.price / p0 - 1) * 100;
      assert.ok(Math.abs(change) >= RULES.MOMENTUM_PCT, `${a} ${new Date(c.at).toISOString()} moved ${change}`);
      assert.equal(c.direction, change > 0 ? "up" : "down");
      const before = pts.filter(([t]) => t > c.at - 65 * MIN && t <= c.at - 5 * MIN).map(x => x[1]);
      if (c.direction === "up") assert.ok(c.price > Math.max(...before)); else assert.ok(c.price < Math.min(...before));
      assert.match(c.reason, /^[+-]\d+\.\d\d% in 5 min, 1h (high|low)$/);
      assert.equal(c.reason.includes("high"), c.direction === "up");
    }
  }
  assert.ok(n > 0, "the recorded day has momentum calls");
});

test("every Fade call is a real stretch from the 100-minute mean that stopped extending, called back toward the mean", () => {
  let n = 0;
  for (const a of Object.keys(ASSETS)) {
    const pts = fixture(a).prices;
    for (const c of replay(a, pts).filter(c => c.strategy === "Fade")) {
      n++;
      assert.ok(Math.abs(c.z) >= RULES.FADE_Z);
      assert.equal(c.direction, c.z < 0 ? "up" : "down", "a fade calls against the stretch");
      // Independent recomputation of the z-score from the raw points.
      const closes = []; for (let i = RULES.FADE_BARS; i >= 1; i--) closes.push(priceAt(pts, c.at - i * 5 * MIN));
      const mean = closes.reduce((x, y) => x + y, 0) / closes.length, sd = Math.sqrt(closes.reduce((x, v) => x + (v - mean) ** 2, 0) / closes.length);
      assert.ok(Math.abs((c.price - mean) / sd - c.z) < 0.01);
    }
  }
  assert.ok(n > 0, "the recorded day has fade calls");
});

test("thresholds fire a few times an hour across the three assets on the recorded day, never spamming one asset", () => {
  const calls = Object.keys(ASSETS).flatMap(a => replay(a, fixture(a).prices));
  const hours = 24, perHour = calls.length / hours;
  assert.ok(perHour >= 1 && perHour <= 6, `${perHour.toFixed(2)} calls/hour`);
  for (const a of Object.keys(ASSETS)) for (const s of ["Momentum", "Fade"]) {
    const t = calls.filter(c => c.asset === a && c.strategy === s).map(c => c.at);
    for (let i = 1; i < t.length; i++) assert.ok(t[i] - t[i - 1] >= RULES.COOLDOWN_MIN * MIN, `${a} ${s} cooldown`);
  }
});

test("no call without the move: a flat tape and too-short history stay silent", () => {
  const t0 = Date.UTC(2026, 11, 15);
  const flat = Array.from({ length: 40 }, (_, i) => [t0 + i * 5 * MIN, 100 + (i % 2) * 0.01]);
  assert.equal(momentumRule(flat), null);
  assert.equal(fadeRule(flat), null);
  const sol = fixture("SOL").prices;
  assert.equal(momentumRule(sol.slice(0, 5)), null, "under an hour of history");
  assert.equal(fadeRule(sol.slice(0, 10)), null, "under 20 bars");
  assert.deepEqual(replay("SOL", flat), []);
});

test("CallScanner.scanNow only calls on fresh prices, emits the call shape, and respects the cooldown", async () => {
  // Replays the recorded SOL tape into the scanner's own price store, re-stamped so its last point is "now".
  const sol = fixture("SOL").prices;
  const hit = replay("SOL", sol)[0];
  const upto = sol.filter(([t]) => t <= hit.at), shift = Date.now() - hit.at;
  const store = new PriceStore();
  for (const [t, p] of upto) store.add("SOL", p, t + shift, "CoinGecko fixture");
  const emitted = [];
  const s = new CallScanner({ prices: store, emit: c => emitted.push(c) });
  const call = await s.scanNow();
  assert.ok(call, "the recorded condition holds");
  assert.deepEqual(Object.keys(call).filter(k => k !== "z").sort(), ["asset", "at", "change", "direction", "expiresAt", "id", "price", "reason", "source", "strategy", "window"].sort());
  assert.equal(call.asset, "SOL"); assert.equal(call.source, "coingecko"); assert.equal(call.strategy, hit.strategy); assert.equal(call.direction, hit.direction);
  assert.equal(Date.parse(call.expiresAt) - Date.parse(call.at), RULES.CALL_TTL_S * 1000);
  assert.equal(emitted.length, 1); assert.deepEqual(s.latest().map(c => c.id), [call.id]);
  assert.equal(await s.scanNow(), null, "cooldown: the same rule does not call twice");
  // A stale tape (last price 3 minutes old) never calls.
  const stale = new PriceStore();
  for (const [t, p] of upto) stale.add("SOL", p, t + shift - 3 * MIN);
  assert.equal(await new CallScanner({ prices: stale }).scanNow(), null);
});

// ── Recording profile: the same rules on REAL recorded 1-minute candles (desk/test/fixtures/coingecko-minute, recorded
// from CoinGecko's on-chain OHLCV with the Analyst key on each asset's MINUTE_POOLS pool, Dec 15 2026). ─────────────────
import { PROFILES, profileOf, rulesFor, MINUTE_POOLS, MinuteFeed } from "../main/strategy-calls.mjs";
const minute = a => JSON.parse(readFileSync(new URL(`./fixtures/coingecko-minute/${a}.json`, import.meta.url), "utf8"));
const closes = a => minute(a).ohlcv.map(([t, , , , c]) => [(t + 60) * 1000, c]);

test("recording fixtures are real CoinGecko 1-minute candles of the profile's pools (SOL, BTC, ETH, JUP)", () => {
  assert.deepEqual(PROFILES.recording.assets, ["SOL", "BTC", "ETH", "JUP"]);
  for (const a of PROFILES.recording.assets) {
    const f = minute(a);
    assert.equal(f.pool, MINUTE_POOLS[a].pool); assert.equal(f.token, MINUTE_POOLS[a].token);
    assert.match(f.source, /CoinGecko Pro API \/onchain\/networks\/solana\/pools\/\{pool\}\/ohlcv\/minute/);
    assert.equal(f.ohlcv.length, 1000);
    const steps = f.ohlcv.slice(1).map((b, i) => b[0] - f.ohlcv[i][0]); // a minute with no trade has no candle
    assert.ok(steps.every(d => d > 0 && d % 60 === 0) && steps.filter(d => d === 60).length >= 0.8 * steps.length, `${a}: 1-minute candles`);
  }
});

test("profiles: standard by default, recording by XORR_SIGNALS_PROFILE, anything else fails loudly", () => {
  assert.equal(profileOf({}).name, "standard");
  assert.equal(profileOf({ XORR_SIGNALS_PROFILE: "recording" }).name, "recording");
  assert.throws(() => profileOf({ XORR_SIGNALS_PROFILE: "fast" }), /Setup required: XORR_SIGNALS_PROFILE must be standard or recording/);
  for (const k of Object.keys(RULES)) assert.equal(PROFILES.standard[k], RULES[k], `standard keeps ${k}`);
  assert.deepEqual(rulesFor(PROFILES.recording).Fade, { z: 1.8, bars: 20, barMin: 1 });
  assert.throws(() => new MinuteFeed({}), /Setup required: COINGECKO_API_KEY/);
});

test("recording: every call is the real rule on 1-minute candles (move over 3 min past the 10-min range; z on 1-minute bars)", () => {
  const P = PROFILES.recording; let m = 0, f = 0;
  for (const a of P.assets) {
    const pts = closes(a);
    for (const c of replay(a, pts, { profile: P })) {
      const p0 = priceAt(pts, c.at - P.MOMENTUM_WINDOW_MIN * MIN);
      if (c.strategy === "Momentum") {
        m++;
        const change = (c.price / p0 - 1) * 100;
        assert.ok(Math.abs(change) >= P.MOMENTUM_PCT, `${a} moved ${change}`);
        const before = pts.filter(([t]) => t > c.at - (P.MOMENTUM_WINDOW_MIN + P.BREAKOUT_LOOKBACK_MIN) * MIN && t <= c.at - P.MOMENTUM_WINDOW_MIN * MIN).map(x => x[1]);
        if (c.direction === "up") assert.ok(c.price > Math.max(...before)); else assert.ok(c.price < Math.min(...before));
        assert.match(c.reason, /^[+-]\d+\.\d\d% in 3 min, 10-min (high|low)$/);
      } else {
        f++;
        assert.ok(Math.abs(c.z) >= P.FADE_Z);
        const bars = []; for (let i = P.FADE_BARS; i >= 1; i--) bars.push(priceAt(pts, c.at - i * MIN));
        const mean = bars.reduce((x, y) => x + y, 0) / bars.length, sd = Math.sqrt(bars.reduce((x, v) => x + (v - mean) ** 2, 0) / bars.length);
        assert.ok(Math.abs((c.price - mean) / sd - c.z) < 0.01);
        assert.match(c.reason, /sd (under|over) 20-min mean$/);
      }
    }
  }
  assert.ok(m > 50 && f > 20, `momentum ${m}, fade ${f}`);
});

test("recording cadence: the real CallScanner over the recorded tape puts a call on the pad every 1-3 minutes", async () => {
  // Drive the scanner's own clock across the overlap of the four tapes, polling every 20 s as MinuteFeed does; the pad
  // shows one call at a time for its 60 s (a call that arrives meanwhile waits, and is dropped with under 15 s left).
  const P = PROFILES.recording, tapes = Object.fromEntries(P.assets.map(a => [a, closes(a)]));
  const t0 = Math.max(...P.assets.map(a => tapes[a][0][0])) + 31 * MIN, t1 = Math.min(...P.assets.map(a => tapes[a].at(-1)[0]));
  const store = new PriceStore({ assets: P.assets }), emitted = [];
  const s = new CallScanner({ prices: store, profile: P, emit: c => emitted.push(c) });
  for (let now = t0; now <= t1; now += 20_000) {
    for (const a of P.assets) store.points[a] = tapes[a].filter(([t]) => t <= now && t > now - 120 * MIN);
    await s.scanNow(now);
  }
  assert.ok(emitted.every(c => c.profile === "recording" && c.timeframe === "1m" && Date.parse(c.expiresAt) - Date.parse(c.at) === 60_000));
  assert.deepEqual([...new Set(emitted.map(c => c.asset))].sort(), ["BTC", "ETH", "JUP", "SOL"]);
  const shown = []; let free = 0;
  for (const c of emitted) { const at = Math.max(Date.parse(c.at), free); if (at - Date.parse(c.at) > 45_000) continue; shown.push(at); free = at + 60_000; }
  const gaps = shown.slice(1).map((t, i) => (t - shown[i]) / MIN).sort((a, b) => a - b), hours = (t1 - t0) / 3.6e6;
  const median = gaps[gaps.length >> 1], within = gaps.filter(g => g <= 3).length / gaps.length;
  assert.ok(median >= 1 && median <= 3, `median gap ${median} min`);
  assert.ok(within >= 0.75, `${(within * 100).toFixed(0)}% of gaps within 3 min`);
  assert.ok(shown.length / hours >= 20, `${(shown.length / hours).toFixed(1)} calls an hour on the pad`);
});
