// MIT · Copyright (c) 2026 Nivesh Gajengi
// SCAN against the real public feeds: GeckoTerminal Solana pool candles and Binance BTC daily. No key.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const dir = await mkdtemp(path.join(tmpdir(), "xorr-scan-live-"));
process.env.XORR_USER_DATA = dir;
const { scan } = await import("../main/scan.mjs");
const { scanRecord } = await import("../main/pad-scan.mjs");

test("SCAN reads SOL's own pool candles and runs the book on them", { timeout: 120000 }, async (t) => {
  t.after(() => rm(dir, { recursive: true, force: true }));
  const r = await scan({ symbols: ["SOL"], budgetMs: 60000 });
  const sol = r.markets[0];
  assert.equal(sol.symbol, "SOL");
  assert.equal(sol.error, undefined, sol.error);
  assert.ok(sol.price > 0 && Number.isFinite(sol.rsi) && Number.isFinite(sol.atrPct), JSON.stringify(sol));
  assert.ok(["TREND_UP", "RISK_OFF", "CHOP"].includes(sol.regime));
  assert.ok(Array.isArray(sol.fired));
  assert.doesNotMatch(r.summary, /Setup required/);
  assert.match(r.summary, /signal\(s\) across|no setup on 1 of 1 markets/);
  assert.equal(scanRecord(r).checkedCount, 1);
  console.log(`  [scan] SOL ${sol.price} rsi ${sol.rsi} ${sol.regime}: ${r.summary}`);
});

test("a market SCAN cannot reach inside its budget is named, not guessed", { timeout: 60000 }, async () => {
  const r = await scan({ symbols: ["SPYx", "QQQx"], budgetMs: 0 });
  assert.equal(r.signals.length, 0);
  for (const m of r.markets) assert.match(m.error, /scan budget ran out/);
  assert.match(r.summary, /^market candles unavailable — not read/);
});
