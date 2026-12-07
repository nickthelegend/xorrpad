// MIT · Copyright (c) 2026 Nivesh Gajengi
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { exportStrategy, verifyStrategyFile, bodyHash, StrategyLibrary, SCHEMA } from "../main/strategy-files.mjs";

test("a strategy file round-trips, and any edit to its body is refused", () => {
  const f = exportStrategy({ spec: "book:deep_stretch_reversion", asset: "SOL", usd: 3 });
  assert.equal(f.schema, SCHEMA); assert.equal(f.sha256, bodyHash(f.body)); assert.equal(verifyStrategyFile(f).runnable, true);
  const reordered = { ...f, body: Object.fromEntries(Object.entries(f.body).reverse()) };
  assert.equal(verifyStrategyFile(reordered).runnable, true, "the hash is over canonical JSON, so key order does not matter");
  assert.throws(() => verifyStrategyFile({ ...f, body: { ...f.body, usdPerTrade: 500 } }), /edited or corrupted/);
  assert.throws(() => verifyStrategyFile({ ...f, schema: "other/v1" }), /not a xorrpad\.strategy\/v1 file/);
  assert.throws(() => exportStrategy({ spec: "book:nope" }), /unknown strategy/);
  assert.throws(() => exportStrategy({ spec: "book:deep_stretch_reversion", asset: "BONK" }), /SOL, BTC or ETH/);
});
test("Pine files keep their source and attribution but are not run; the library stores by hash", () => {
  const body = { kind: "pine", title: "RSI fade", author: "a trader.dev user", symbol: "SOLUSDT", timeframe: "60", pineSource: "//@version=6\nstrategy('x')",
    source: { kind: "mcp", name: "trader.dev", url: "https://mcp-api.trader.dev/strategy/X", strategyId: "X" }, createdAt: "2026-12-07T00:00:00Z" };
  const v = verifyStrategyFile({ schema: SCHEMA, body, sha256: bodyHash(body) });
  assert.equal(v.runnable, false); assert.match(v.why, /Pine Script/);
  assert.throws(() => verifyStrategyFile({ schema: SCHEMA, body: { ...body, source: {} }, sha256: bodyHash({ ...body, source: {} }) }), /attribution/);
  const lib = new StrategyLibrary({ dir: mkdtempSync(path.join(tmpdir(), "strat-")) });
  const f = exportStrategy({ spec: "level:below:50", asset: "SOL" });
  const row = lib.save(f);
  assert.equal(row.id, f.sha256.slice(0, 16)); assert.equal(lib.list().length, 1); assert.deepEqual(lib.get(row.id).body, f.body);
  assert.throws(() => lib.get("../../etc"), /invalid strategy id/);
});
