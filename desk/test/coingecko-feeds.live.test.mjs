// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Live CoinGecko checks for every feed the desk reads (Dec 16 audit). Skips without COINGECKO_API_KEY (the Analyst key):
 *   set -a; . ~/.config/grokbot/coingecko.env; set +a; node --test test/coingecko-feeds.live.test.mjs
 * About 15 REST calls and a few dozen WebSocket messages (0.1 credit each). Tolerances: 0.5% between a Solana pool's
 * price and CoinGecko's aggregated coin price (different venues, a few seconds apart); 1.5 percentage points between a
 * pool's 24 h change and the coin's 24 h change. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { CoinGecko, cgPlan } from "../main/longtail/coingecko.mjs";
import { MinuteFeed, MINUTE_POOLS, LivePrices, ASSETS, COIN_IDS } from "../main/strategy-calls.mjs";

const KEY = process.env.COINGECKO_API_KEY, skip = !KEY && "needs COINGECKO_API_KEY (the Analyst key)";
const SOL_USDC = MINUTE_POOLS.SOL.pool, USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const off = (a, b) => Math.abs(a / b - 1) * 100;
let spot = null;
async function simple() {
  if (spot) return spot;
  const r = await fetch(`https://pro-api.coingecko.com/api/v3/simple/price?ids=${Object.values(COIN_IDS).join(",")}&vs_currencies=usd&include_24hr_change=true&include_last_updated_at=true`,
    { headers: { "x-cg-pro-api-key": KEY } });
  assert.equal(r.status, 200); return (spot = await r.json());
}

test("live: the pool fields the scout reads exist, in USD and percent", { skip }, async () => {
  const cg = new CoinGecko({ env: { ...process.env, COINGECKO_PLAN: cgPlan(process.env).plan } });
  const { pools } = await cg.trendingPools();
  assert.ok(pools.length >= 10);
  for (const p of pools) {
    assert.ok(p.address && p.name && p.dex && p.baseMint && p.quoteMint, p.name);
    for (const v of [p.liquidityUsd, p.volumeUsd.h24, p.changePct.h1, p.changePct.h24]) assert.ok(Number.isFinite(v), `${p.name}: ${v}`);
    for (const k of ["buys", "sells", "buyers", "sellers"]) assert.ok(Number.isInteger(p.tx.h1[k]), `${p.name} tx.h1.${k}`);
  }
  const { pool } = await cg.pool(SOL_USDC), s = await simple();
  assert.ok(off(pool.priceUsd, s.solana.usd) < 0.5, `SOL/USDC pool $${pool.priceUsd} vs CoinGecko $${s.solana.usd}`);
  assert.ok(Math.abs(pool.changePct.h24 - s.solana.usd_24h_change) < 1.5, `24 h change is percent: pool ${pool.changePct.h24} vs coin ${s.solana.usd_24h_change}`);
  const { info } = await cg.tokenInfo(pools[0].baseMint);
  assert.ok(Number.isFinite(info.holders) && info.holders > 0); assert.ok(info.top10Pct > 0 && info.top10Pct <= 100, `top 10 share is percent: ${info.top10Pct}`);
  const { holders } = await cg.topHolders(pools[0].baseMint);
  assert.equal(holders.length, 10); assert.ok(holders.every(h => Number(h.percentage) >= 0 && Number(h.percentage) <= 100));
});

test("live: candles come oldest first, in seconds, priced for the side asked", { skip }, async () => {
  const cg = new CoinGecko({ env: { ...process.env, COINGECKO_PLAN: cgPlan(process.env).plan } });
  const base = await cg.ohlcv(SOL_USDC, { timeframe: "hour", limit: 24 });
  const quote = await cg.ohlcv(SOL_USDC, { timeframe: "hour", limit: 24, token: USDC });
  assert.equal(base.candles.length, 24);
  assert.ok(base.candles.every((c, i) => i === 0 || c.t - base.candles[i - 1].t === 3600), "hourly, ascending, unix seconds");
  assert.ok(Math.abs(base.candles.at(-1).t - Date.now() / 1000) < 3600, "the last bar is this hour's (still forming)");
  assert.ok(off(base.candles.at(-1).c, (await simple()).solana.usd) < 0.5, "default side: SOL");
  assert.ok(Math.abs(quote.candles.at(-1).c - 1) < 0.01, `token=USDC prices the quote side: ${quote.candles.at(-1).c}`);
});

test("live: the recording profile's 1-minute candles match CoinGecko's coin prices", { skip }, async () => {
  const feed = new MinuteFeed({ coingeckoKey: KEY, plan: process.env.COINGECKO_PLAN });
  feed.stopped = false;
  await feed.pullAll();
  feed.stop();
  assert.deepEqual(feed.errors, {});
  const s = await simple();
  for (const a of feed.assets) {
    const pts = feed.points[a], last = pts.at(-1);
    assert.ok(pts.length >= 100, `${a}: ${pts.length} minutes`);
    assert.ok(pts.every((p, i) => i === 0 || p[0] > pts[i - 1][0]), `${a}: ascending`);
    assert.ok(Date.now() - last[0] < 3 * 60_000, `${a}: newest bar is under 3 minutes old`);
    assert.ok(off(last[1], s[COIN_IDS[a]].usd) < 0.5, `${a} (${MINUTE_POOLS[a].name}) $${last[1]} vs CoinGecko $${s[COIN_IDS[a]].usd}`);
  }
});

test("live: the standard profile's seed and WebSocket ticks match CoinGecko's REST price", { skip, timeout: 60_000 }, async () => {
  const ticks = [];
  const feed = new LivePrices({ coingeckoKey: KEY, onTick: t => ticks.push(t) });
  try {
    await feed.start();
    assert.equal(feed.seedError, null);
    for (const a of Object.keys(ASSETS)) {
      const pts = feed.points[a];
      assert.ok(pts.length >= 280, `${a}: a day of 5-minute prices (${pts.length})`);
      assert.ok(pts.slice(1, 200).every((p, i) => p[0] - pts[i][0] === 300_000), `${a}: 5-minute steps in milliseconds`);
    }
    const until = Date.now() + 40_000;
    while (Date.now() < until && !Object.keys(ASSETS).every(a => ticks.some(t => t.asset === a && t.source === "CoinGecko WebSocket"))) await new Promise(r => setTimeout(r, 500));
    const s = await simple();
    for (const a of Object.keys(ASSETS)) {
      const t = ticks.filter(x => x.asset === a && x.source === "CoinGecko WebSocket").at(-1);
      assert.ok(t, `${a}: a WebSocket tick within 40 s`);
      assert.ok(Math.abs(Date.parse(t.at) - Date.now()) < 120_000, `${a}: the tick's time is seconds converted to ms (${t.at})`);
      assert.ok(off(t.price, s[ASSETS[a]].usd) < 0.5, `${a}: tick $${t.price} vs REST $${s[ASSETS[a]].usd}`);
    }
  } finally { feed.stop(); }
});
