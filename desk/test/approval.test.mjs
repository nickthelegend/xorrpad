// MIT · Copyright (c) 2026 Nivesh Gajengi
import { test } from "node:test";
import assert from "node:assert/strict";
import { withinApproval } from "../main/pad-v2.mjs";

const shown = { fee: "0.04", market: "pmamm:M:yes", price: "0.5", side: "yes", signalId: "s1", size: "2", venue: "pmamm" };

test("a fresh quote within the shown slippage keeps the approval; anything else is refused", () => {
  assert.equal(withinApproval(shown, { ...shown, price: "0.5024" }, 50), true, "buy: +0.48% inside 50 bps");
  assert.equal(withinApproval(shown, { ...shown, price: "0.49" }, 50), true, "buy: a better price is fine");
  assert.equal(withinApproval(shown, { ...shown, price: "0.5026" }, 50), false, "buy: +0.52% exceeds 50 bps");
  for (const k of ["market", "side", "size", "venue", "signalId"])
    assert.equal(withinApproval(shown, { ...shown, [k]: "other" }, 50), false, `${k} must not change`);
  assert.equal(withinApproval(shown, { ...shown, fee: "0.05" }, 50), false, "fee may not rise beyond the bound");
  assert.equal(withinApproval(shown, { ...shown, price: "0" }, 50), false, "no price, no approval");
  const sell = { ...shown, side: "sell" };
  assert.equal(withinApproval(sell, { ...sell, price: "0.4976" }, 50), true, "sell: -0.48% inside 50 bps");
  assert.equal(withinApproval(sell, { ...sell, price: "0.4974" }, 50), false, "sell: -0.52% exceeds 50 bps");
  assert.equal(withinApproval(shown, { ...shown, price: "0.6" }, 9999), false, "an absurd slippage falls back to 50 bps");
});
