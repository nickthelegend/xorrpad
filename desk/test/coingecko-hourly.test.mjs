// MIT · Copyright (c) 2026 Nivesh Gajengi
/** tools/train/coingecko-hourly.mjs: the trainer's CoinGecko source (XORR_TRAIN_SOURCE=coingecko), used to cross-check the
 * Binance-trained numbers on another venue's prices. The fixture is CoinGecko's own recorded response (SOL, Dec 5-7 2026),
 * replayed; no API is mocked. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { coingeckoHourly, COINGECKO_IDS } from "../../tools/train/coingecko-hourly.mjs";

const HOUR = 3600000;
const fx = JSON.parse(readFileSync(new URL("./fixtures/coingecko-ohlc/SOL-2026-12-05.json", import.meta.url), "utf8"));
const replay = asked => async u => { asked.push(u); return new Response(JSON.stringify(fx.rows), { status: 200, headers: { "content-type": "application/json" } }); };

test("no key: it fails loudly with Setup required, before any request", async () => {
  const asked = [];
  await assert.rejects(coingeckoHourly("SOL", { start: 0, end: HOUR, key: "", fetchImpl: replay(asked) }), /^Error: Setup required: COINGECKO_API_KEY/);
  assert.equal(asked.length, 0);
  await assert.rejects(coingeckoHourly("DOGE", { start: 0, end: HOUR, key: "k", fetchImpl: replay(asked) }), /no CoinGecko id for DOGE/);
});

test("hourly rows become the trainer's candles: t is the hour's open (stamp - 1 h), closed hours inside [start, end) only", async () => {
  assert.equal(fx.coinId, COINGECKO_IDS.SOL); assert.match(fx.source, /CoinGecko Pro API/);
  const asked = [], start = fx.from * 1000, end = fx.to * 1000;
  const c = await coingeckoHourly("SOL", { start, end, key: "k", fetchImpl: replay(asked) });
  assert.equal(asked.length, 1, "two days is one request (at most 30 days each)");
  assert.match(asked[0], /\/coins\/solana\/ohlc\/range\?vs_currency=usd&from=\d+&to=\d+&interval=hourly$/);
  assert.equal(c.length, 48, "48 closed hours in two days");
  assert.equal(c[0].t, start); assert.equal(c.at(-1).t + HOUR, end);
  assert.ok(c.every((x, i) => x.t % HOUR === 0 && (i === 0 || x.t - c[i - 1].t === HOUR)), "on the hour, ascending, no gaps or duplicates");
  const last = fx.rows.at(-1);
  assert.deepEqual(c.at(-1), { t: last[0] - HOUR, open: last[1], high: last[2], low: last[3], close: last[4], volume: 0 });
  assert.ok(fx.rows.some(r => r[0] - HOUR < start), "the row stamped at the start closes the hour before it, and is left out");
});

test("a longer window is fetched in 30-day chunks; an HTTP error names the status and CoinGecko's message", async () => {
  const asked = [], start = fx.from * 1000;
  await coingeckoHourly("SOL", { start, end: start + 61 * 86400000, key: "k", fetchImpl: replay(asked) });
  assert.equal(asked.length, 3);
  const refused = async () => new Response(JSON.stringify({ status: { error_code: 10005, error_message: "interval=5m is exclusive to Enterprise plan customers only." } }), { status: 401 });
  await assert.rejects(coingeckoHourly("SOL", { start, end: start + HOUR, key: "k", fetchImpl: refused }), /CoinGecko OHLC SOL: HTTP 401 interval=5m is exclusive/);
});
