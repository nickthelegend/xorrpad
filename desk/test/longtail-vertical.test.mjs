// MIT · Copyright (c) 2026 Nivesh Gajengi
// The deep read checks "not a vertical run" again on the hourly candles, since the pool's own 24 h figure can lag.
import test from "node:test";
import assert from "node:assert/strict";
import { candleRead, candleChecks, DEFAULT_RULES } from "../main/longtail/scout.mjs";

// A 7-hour-old pool that went from 0.001 to 0.0089 (+790%) and has pulled back 5% from its high.
const young = [0.001, 0.002, 0.004, 0.006, 0.0075, 0.0094, 0.0089].map((c, i, a) => ({ t: i, o: i ? a[i - 1] : 0.001, h: Math.max(c, i ? a[i - 1] : 0.001) * 1.0, l: Math.min(c, i ? a[i - 1] : 0.001), c, v: 1000 }));

test("a young pool's run on its candles fails the vertical-run check, even when its pool figure would pass", () => {
  const c = candleRead(young);
  assert.equal(c.hours, 7);
  assert.ok(c.change24hPct > 700, `candles said ${c.change24hPct}%`);
  const checks = candleChecks(c, DEFAULT_RULES);
  const v = checks.find(x => x.rule.startsWith("not a vertical run"));
  assert.equal(v.rule, "not a vertical run (candles, 7 h)");
  assert.equal(v.ok, false);
});

test("a calm day passes the candle checks", () => {
  const calm = [1, 1.01, 0.99, 1.02, 1.03, 1.05, 1.04, 1.06, 1.08, 1.07, 1.09, 1.12, 1.1, 1.11, 1.13, 1.15, 1.14, 1.16, 1.18, 1.2, 1.22, 1.25, 1.27, 1.24]
    .map((c, i, a) => ({ t: i, o: i ? a[i - 1] : 1, h: Math.max(c, i ? a[i - 1] : 1), l: Math.min(c, i ? a[i - 1] : 1), c, v: 1000 }));
  const checks = candleChecks(candleRead(calm), DEFAULT_RULES);
  assert.deepEqual(checks.map(x => x.ok), [true, true, true]);
  assert.equal(checks[2].rule, "not a vertical run (candles, 24 h)");
});

test("no candles fails closed", () => {
  assert.deepEqual(candleChecks(null, DEFAULT_RULES).map(x => x.ok), [false, false, false]);
});
