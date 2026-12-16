// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The desk's candle cache (candles.mjs): a repeat backtest reads no history, a later one fetches only the hours it
 * lacks, a fresh desk reads the disk copy, a partial series keeps its note, and a Pyth fallback is never kept.
 * The provider is a recording stand-in that returns GeckoTerminal-shaped results for exactly the span asked. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { CandleCache } from "../main/candles.mjs";

const H = 3600;
function provider({ provider = "geckoterminal", partialBefore = null } = {}) {
  const calls = [];
  return { calls, async get(input) {
    calls.push([input.from, input.to]);
    const start = Math.max(input.from, partialBefore ?? input.from), candles = [];
    for (let t = Math.ceil(start / H) * H; t + H <= input.to; t += H)
      candles.push({ t: t * 1000, tClose: (t + H) * 1000, open: 100 + t % 7, high: 110, low: 90, close: 101, volume: 5 });
    return { provider, source: "GeckoTerminal · SOL/USDC", pool: { address: "pool-1" }, symbol: "Crypto.SOL/USD", networkRequests: 1, cacheHits: 0,
      warnings: partialBefore ? ["History unavailable: GeckoTerminal: HTTP 401 while paging older history; coverage is partial."] : [], candles };
  } };
}

test("candle cache: hit, top-up, disk copy, partial note, no Pyth caching", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "xorr-candles-"));
  try {
    const now = Math.floor(Date.now() / 1000 / H) * H - 2 * H;           // two closed hours ago, on the boundary
    const from = now - 48 * H, src = provider(), cache = new CandleCache({ history: src, dir });
    const a = await cache.get({ symbol: "SOL", from: from + 120, to: now + 30, resolution: "60" });
    assert.deepEqual(src.calls, [[from, now]], "edges on bar boundaries: the provider's page URL is stable all hour");
    assert.equal(a.candleCache, "fetched"); assert.equal(a.networkRequests, 1);
    assert.equal(a.candles.length, 47); assert.equal(a.candles[0].t, (from + H) * 1000);
    const b = await cache.get({ symbol: "SOL", from: from + 120, to: now + 900, resolution: "60" });
    assert.equal(src.calls.length, 1, "a repeat in the same hour fetches nothing");
    assert.equal(b.candleCache, "hit"); assert.equal(b.networkRequests, 0); assert.deepEqual(b.candles, a.candles);
    const c = await cache.get({ symbol: "SOL", from, to: now + H, resolution: "60" });
    assert.deepEqual(src.calls[1], [now, now + H], "an hour later only the new hour is fetched");
    assert.equal(c.candleCache, "topped up"); assert.equal(c.candles.length, 49); assert.equal(c.complete, true);
    // Two readers of one series at once: one fetch.
    await Promise.all([cache.get({ symbol: "SOL", from, to: now + H, resolution: "60" }), cache.get({ symbol: "SOL", from, to: now + H, resolution: "60" })]);
    assert.equal(src.calls.length, 2);

    const fresh = provider(), restarted = new CandleCache({ history: fresh, dir });
    const d = await restarted.get({ symbol: "SOL", from, to: now + H, resolution: "60" });
    assert.equal(fresh.calls.length, 0, "a restarted desk reads the disk copy"); assert.equal(d.candles.length, 49);

    const cut = provider({ partialBefore: now - 10 * H }), daily = new CandleCache({ history: cut, dir });
    const e = await daily.get({ symbol: "BTC", from, to: now, resolution: "60" });
    const f = await daily.get({ symbol: "BTC", from, to: now, resolution: "60" });
    assert.equal(cut.calls.length, 1, "a partial series is kept, not re-fetched every time");
    assert.equal(e.complete, false); assert.equal(f.complete, false);
    assert.ok(f.warnings.some((w) => /coverage is partial/.test(w)), "and keeps its note");
    assert.ok(f.warnings.includes("Requested start predates the available pool history."));

    const pyth = provider({ provider: "pyth" }), oracle = new CandleCache({ history: pyth, dir });
    await oracle.get({ symbol: "ETH", from, to: now, resolution: "60" }); await oracle.get({ symbol: "ETH", from, to: now, resolution: "60" });
    assert.equal(pyth.calls.length, 2, "a Pyth fallback is served, never kept");
  } finally { await rm(dir, { recursive: true, force: true }); }
});
