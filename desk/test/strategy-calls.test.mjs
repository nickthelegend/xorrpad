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
