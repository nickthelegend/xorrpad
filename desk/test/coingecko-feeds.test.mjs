// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Dec 16 CoinGecko audit fixes, without the network: candles priced for the long-tail token (not the pool's base side),
 * minute candles cached one minute, the 1-minute feed backing off a 429 instead of polling through it, one plan reading
 * for history and the scout, and on-chain bars inside the provider's settle window never kept.
 * CoinGecko is replaced by a recorder (fetchImpl, or global fetch for history.mjs) answering in the response shapes read
 * live on Dec 16 (ohlcv_list rows [t s, o, h, l, c, v] newest first; meta.base/quote; pools with relationships). The live
 * side of the same checks is coingecko-feeds.live.test.mjs. */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { CoinGecko } from "../main/longtail/coingecko.mjs";
import { Scout } from "../main/longtail/scout.mjs";
import { MinuteFeed, MINUTE_POOLS } from "../main/strategy-calls.mjs";
import { geckoRoute, GeckoHistory, barMaySettle, SETTLE_S } from "../main/history.mjs";
import { CandleCache } from "../main/candles.mjs";

const WSOL = "So11111111111111111111111111111111111111112", USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const TAIL = "8Wgsvuha5V8EEjyDJLVRdGAPeL9otq3d4btt4pQSbonk";
const PRO = { COINGECKO_API_KEY: "test-key", COINGECKO_PLAN: "pro", COINGECKO_GAP_MS: "1" };
const ohlcv = (n, step, last = Math.floor(Date.now() / 1000 / step) * step) =>
  ({ data: { attributes: { ohlcv_list: Array.from({ length: n }, (_, i) => [last - i * step, 1, 1.1, 0.9, 1 + i / 1000, 50]) } }, meta: {} });
const recorder = (answer) => { const urls = []; const f = async (url) => { urls.push(String(url)); return answer(String(url)); }; f.urls = urls; return f; };

test("pool OHLCV names the token to price, and minute candles are cached one minute, hourly ones five", async () => {
  const f = recorder(() => Response.json(ohlcv(30, 60)));
  const cg = new CoinGecko({ env: PRO, fetchImpl: f });
  const now = Date.now();
  mock.timers.enable({ apis: ["Date"], now });
  try {
    await cg.ohlcv("POOL", { timeframe: "minute", limit: 30, token: TAIL });
    assert.match(f.urls[0], /\/pools\/POOL\/ohlcv\/minute\?aggregate=1&limit=30&currency=usd&token=8Wgsvuha/);
    await cg.ohlcv("POOL", { timeframe: "minute", limit: 30, token: TAIL });
    assert.equal(f.urls.length, 1, "inside a minute: cached");
    mock.timers.tick(61_000);
    await cg.ohlcv("POOL", { timeframe: "minute", limit: 30, token: TAIL });
    assert.equal(f.urls.length, 2, "after a minute: read again");
    await cg.ohlcv("POOL", { timeframe: "hour", limit: 24 });
    mock.timers.tick(61_000);
    await cg.ohlcv("POOL", { timeframe: "hour", limit: 24 });
    assert.equal(f.urls.length, 3, "hourly candles keep their five minutes");
    assert.ok(!f.urls[2].includes("token="), "no token given: CoinGecko's default (base) side");
  } finally { mock.timers.reset(); }
});

test("the scout's hourly candles are priced for the long-tail token even when it is the quote side of a SOL pool", async () => {
  const pool = { id: "solana_P", type: "pool", attributes: { address: "P00LSoLTaiL", name: "SOL / Tail", pool_created_at: new Date(Date.now() - 30 * 3.6e6).toISOString(),
    base_token_price_usd: "55.3", quote_token_price_usd: "0.0012", reserve_in_usd: "90000", fdv_usd: "900000", market_cap_usd: null,
    volume_usd: { m5: "100", h1: "9000", h6: "40000", h24: "120000" }, price_change_percentage: { m5: "0.1", h1: "2", h6: "5", h24: "20" },
    transactions: { h1: { buys: 40, sells: 20, buyers: 30, sellers: 15 }, h24: { buys: 900, sells: 700, buyers: 400, sellers: 300 } } },
    relationships: { base_token: { data: { id: `solana_${WSOL}` } }, quote_token: { data: { id: `solana_${TAIL}` } }, dex: { data: { id: "pumpswap" } } } };
  const f = recorder(url => /trending_pools/.test(url) ? Response.json({ data: [pool] }) : /new_pools/.test(url) ? Response.json({ data: [] })
    : /ohlcv/.test(url) ? Response.json(ohlcv(24, 3600)) : Response.json({ data: { attributes: { holders: { count: 999, distribution_percentage: { top_10: "20" } } } } }));
  const saved = process.env.JUPITER_API; process.env.JUPITER_API = "http://127.0.0.1:9";     // no quote here: only the candle call is under test
  try {
    const scout = new Scout({ cg: new CoinGecko({ env: PRO, fetchImpl: f }), readRpc: "http://127.0.0.1:9" });
    const scan = await scout.scan({ usd: 3 });
    assert.equal(scan.passed, 1, "the quote-side pool passes the screen");
    const candleUrl = f.urls.find(u => /ohlcv\/hour/.test(u));
    assert.ok(candleUrl.includes(`token=${TAIL}`), candleUrl);
  } finally { if (saved === undefined) delete process.env.JUPITER_API; else process.env.JUPITER_API = saved; }
});

test("a 429 pauses the 1-minute feed (Retry-After), its points keep their own times, and a success resumes it", async () => {
  let status = 200;
  const f = recorder(() => status === 200 ? Response.json(ohlcv(180, 60)) : new Response("{}", { status, headers: { "retry-after": "30" } }));
  const feed = new MinuteFeed({ coingeckoKey: "test-key", plan: "pro", assets: ["SOL", "JUP"], fetchImpl: f });
  feed.stopped = false;
  await feed.pullAll();
  assert.equal(f.urls.length, 2); assert.match(f.urls[0], new RegExp(`/pools/${MINUTE_POOLS.SOL.pool}/ohlcv/minute\\?aggregate=1&limit=180&currency=usd&token=${WSOL}`));
  const solAt = feed.points.SOL.at(-1)[0];
  status = 429;
  await feed.pullAll();
  assert.equal(f.urls.length, 3, "the first 429 stops the round: JUP is not asked");
  assert.match(feed.errors.SOL, /429.*pausing 1-minute candles 30 s/);
  assert.ok(feed.status().pausedUntil, "status says it is paused");
  await feed.pullAll();
  assert.equal(f.urls.length, 3, "no calls at all while paused");
  assert.equal(feed.points.SOL.at(-1)[0], solAt, "the held point is not re-stamped as live");
  feed.pausedUntil = 0; status = 200;
  await feed.pullAll();
  assert.equal(f.urls.length, 5); assert.equal(feed.errors.SOL, undefined); assert.equal(feed.backoffMs, 0);
  status = 503;
  await feed.pullAll();
  assert.ok(feed.pausedUntil - Date.now() > 25_000, "a 5xx without Retry-After backs off at least 40 s");
  feed.stop();
});

test("history reads CoinGecko's Pro host only on a paid plan, read the way the scout reads it", () => {
  const gt = "https://api.geckoterminal.com/api/v2/networks/solana/pools/P/ohlcv/hour?limit=1";
  const pro = geckoRoute(gt, { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "analyst-hackathon-until-2026-12-31" });
  assert.equal(pro.url, "https://pro-api.coingecko.com/api/v3/onchain/networks/solana/pools/P/ohlcv/hour?limit=1");
  assert.equal(pro.headers["x-cg-pro-api-key"], "k"); assert.equal(pro.spacing, 250);
  for (const env of [{}, { COINGECKO_API_KEY: "k" }, { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "gold" }]) {
    const r = geckoRoute(gt, env);
    assert.equal(r.url, gt, JSON.stringify(env)); assert.equal(r.headers["x-cg-pro-api-key"], undefined); assert.equal(r.spacing, 2100);
  }
});

test("an on-chain page ending inside the settle window is served but never kept; an older one is kept", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "xorr-settle-")), real = globalThis.fetch, urls = [];
  const saved = { k: process.env.COINGECKO_API_KEY, p: process.env.COINGECKO_PLAN };
  delete process.env.COINGECKO_API_KEY;
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    if (/\/tokens\//.test(url)) return Response.json({ data: [{ id: "solana_SOLUSDC", attributes: { address: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE", name: "SOL / USDC", reserve_in_usd: "13707702" },
      relationships: { base_token: { data: { id: `solana_${WSOL}` } }, quote_token: { data: { id: `solana_${USDC}` } }, dex: { data: { id: "orca" } } } }] });
    const before = Number(new URL(url).searchParams.get("before_timestamp")), last = Math.floor(before / 60) * 60;
    return Response.json({ ...ohlcv(15, 60, last), meta: { base: { address: WSOL }, quote: { address: USDC } } });
  };
  try {
    const h = new GeckoHistory({ dir }), minute = Math.floor(Date.now() / 60_000) * 60;
    assert.equal(barMaySettle(minute), true); assert.equal(barMaySettle(minute - SETTLE_S - 60), false);
    const fresh = await h.get({ symbol: "SOL", from: minute - 600, to: minute, resolution: "1" });
    assert.ok(fresh.candles.length >= 5);
    assert.deepEqual((await readdir(path.join(dir, "history", "geckoterminal-v1"))).filter(f => f.startsWith("ohlcv-")), [], "the settling page was not written");
    await h.get({ symbol: "SOL", from: minute - 600, to: minute, resolution: "1" });
    assert.equal(urls.filter(u => /ohlcv/.test(u)).length, 2, "so the same read asks again");
    const old = minute - 3600;
    await h.get({ symbol: "SOL", from: old - 600, to: old, resolution: "1" });
    await h.get({ symbol: "SOL", from: old - 600, to: old, resolution: "1" });
    assert.equal(urls.filter(u => /ohlcv/.test(u)).length, 3, "an hour-old page is kept and read from disk");
  } finally {
    globalThis.fetch = real;
    if (saved.k !== undefined) process.env.COINGECKO_API_KEY = saved.k; if (saved.p !== undefined) process.env.COINGECKO_PLAN = saved.p;
    await rm(dir, { recursive: true, force: true });
  }
});

test("the candle cache fetches a just-closed bar again on the next read instead of holding it forever", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "xorr-candles-settle-")), M = 60, calls = [];
  const history = { async get(input) {
    calls.push([input.from, input.to]); const candles = [];
    for (let t = Math.ceil(input.from / M) * M; t + M <= input.to; t += M) candles.push({ t: t * 1000, tClose: (t + M) * 1000, open: 1, high: 1, low: 1, close: calls.length, volume: 1 });
    return { provider: "geckoterminal", source: "GeckoTerminal · SOL / USDC", pool: { address: "pool-1" }, networkRequests: 1, cacheHits: 0, warnings: [], candles };
  } };
  try {
    const cache = new CandleCache({ history, dir }), to = Math.floor(Date.now() / 60_000) * 60;
    const a = await cache.get({ symbol: "SOL", from: to - 30 * M, to, resolution: "1" });
    assert.equal(a.candles.length, 30);
    const b = await cache.get({ symbol: "SOL", from: to - 30 * M, to, resolution: "1" });
    assert.deepEqual(calls[1], [to - M, to], "only the settling bar is read again");
    assert.equal(b.candles.at(-1).close, 2, "and its newer values replace the first read's");
  } finally { await rm(dir, { recursive: true, force: true }); }
});
