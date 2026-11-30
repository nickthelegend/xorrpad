// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The pad's PORTFOLIO line never shows "$0.00" for balances that have no USD feed (the local fork, devnet). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { keySummary } from "../main/pad-keys.mjs";

const result = (cluster, totalUsd, pricedTotalUsd = 0) => ({ ok: true, balances: {}, totalUsd, wallet: { pricedTotalUsd },
  portfolio: { cluster, totalUsd, partial: totalUsd == null, rows: [] } });

test("PORTFOLIO says there is no USD feed on the fork and devnet instead of $0.00", () => {
  assert.equal(keySummary("portfolio", result("localfork", null)), "PORTFOLIO · value: fork, no USD feed");
  assert.equal(keySummary("portfolio", result("devnet", null)), "PORTFOLIO · value: devnet, no USD feed");
});

test("PORTFOLIO on mainnet shows its total, or what is priced when some holdings are not", () => {
  assert.equal(keySummary("portfolio", result("mainnet-beta", 12.345)), "PORTFOLIO · $12.35");
  assert.equal(keySummary("portfolio", result("mainnet-beta", null, 7)), "PORTFOLIO · $7.00 priced, some holdings unpriced");
  assert.equal(keySummary("portfolio", { ok: true, balances: {}, setupRequired: true, message: "Create your agent wallet in XOR Desktop", portfolio: {} }),
    "PORTFOLIO · Create your agent wallet in XOR Desktop");
});

test("key answers round unrounded feed prices before the pad shows them", () => {
  const grid = keySummary("grid", { ok: true, evaluation: { why: "SOL is within 3% of the remembered entry 70.1535792335079" } });
  assert.match(grid, /remembered entry 70\.15$/);
  const tiny = keySummary("risk", { ok: true, evaluation: { why: "BONK at 0.0000020341234 is inside its stop" } });
  assert.match(tiny, /BONK at 0\.000002034 is inside/);
  assert.match(keySummary("momentum", { ok: true, evaluation: { why: "SOL +0.94% over 24h is inside the ±2% trigger" } }), /SOL \+0\.94% over 24h/);
});
