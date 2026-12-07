// MIT · Copyright (c) 2026 Nivesh Gajengi
import test from "node:test";
import assert from "node:assert/strict";
import { ladder } from "../main/books/clmm.mjs";
import { orderBody, connectMessage } from "../main/chains/imperial.mjs";

test("a CLMM ladder holds exactly L·(1/√a − 1/√b) of base per level", () => {
  // One range of constant liquidity across the whole ladder; SOL (9) / USDC (6) raw prices.
  const L = 1e12, decB = 9, decQ = 6, price = 60, raw = p => p * 10 ** (decQ - decB);
  const { asks, bids } = ladder({ segments: [{ a: raw(50), b: raw(70), L }], price, decB, decQ, levels: 3, stepBps: 10 });
  const want = (lo, hi) => (L * (1 / Math.sqrt(raw(lo)) - 1 / Math.sqrt(raw(hi)))) / 1e9;
  assert.ok(Math.abs(asks[0][1] - want(60, 60.06)) / want(60, 60.06) < 1e-6);
  assert.ok(Math.abs(bids[0][1] - want(59.94, 60)) / want(59.94, 60) < 1e-6);
  assert.equal(asks.length, 3); assert.ok(asks[2][0] > asks[0][0]); assert.ok(bids[2][0] < bids[0][0]);
  // Outside the liquidity there is nothing to trade, so the level is zero, not interpolated.
  const empty = ladder({ segments: [{ a: raw(61), b: raw(62), L }], price, decB, decQ, levels: 2, stepBps: 10 });
  assert.equal(empty.asks[0][1], 0); assert.equal(empty.bids[0][1], 0);
});
test("Imperial order bodies follow the API's units and refuse what the API refuses", () => {
  const o = orderBody({ wallet: "W", symbol: "SOL", side: "short", usd: 5, leverage: 3, markPrice: 64.94, slippageBps: 50 });
  assert.equal(o.marketPrice, 64940000); assert.equal(o.sizeUsd, 15_000_000); assert.equal(o.collateralAmount, 5_000_000);
  assert.equal(o.side, 1); assert.equal(o.action, 0); assert.equal(o.underwriter, 7); assert.equal(o.orderType, 0);
  const c = orderBody({ wallet: "W", symbol: "SOL", side: "long", markPrice: 64.94, close: true });
  assert.equal(c.action, 1); assert.equal(c.closeBps, 10000);
  assert.throws(() => orderBody({ wallet: "W", symbol: "SOL", side: "long", usd: 5, markPrice: 64.94, slippageBps: 0 }), /slippageBps/);
  assert.throws(() => orderBody({ wallet: "W", symbol: "SOL", side: "up", usd: 5, markPrice: 64.94 }), /side/);
  assert.match(connectMessage("W", 1796640000000), /^imperial:mobile-connect:W:1796640000000$/);
});
