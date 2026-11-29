// MIT · Copyright (c) 2026 Nivesh Gajengi
// Spoken orders resolved against the desk's own market book (markets.mjs): no network, no model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseIntent, resolveMarket } from "../main/voice.mjs";
import { MARKETS, VERIFIED_MARKETS } from "../main/markets.mjs";

const order = (text, inHand = "SPYx") => parseIntent(text, "momentum", inHand);

test("an order that names SOL or an xStock trades that market, whatever is in hand", () => {
  for (const [text, symbol, side, usd] of [
    ["buy 5 dollars of SOL", "SOL", "BUY", 5],
    ["Buy $5 of sol.", "SOL", "BUY", 5],
    ["buy five dollars of solana", "SOL", "BUY", 5],
    ["By $5 of SOL.", "SOL", "BUY", 5],
    ["Buy $5 of SPYx.", "SPYx", "BUY", 5],
    ["sell 10 dollars of spyx", "SPYx", "SELL", 10],
    ["sell 10 dollars of spy x", "SPYx", "SELL", 10],
    ["sell 10 dollars of S P Y X", "SPYx", "SELL", 10],
    ["buy $20 of nvda x", "NVDAx", "BUY", 20],
    ["buy 20 dollars of TSLAx", "TSLAx", "BUY", 20],
  ]) {
    const sig = order(text, symbol === "SOL" ? "SPYx" : "SOL");
    assert.equal(sig?.symbol, symbol, text); assert.equal(sig.side, side, text); assert.equal(sig.sizeUsd, usd, text);
    assert.equal(sig.assumedMarket, undefined, text);
    assert.ok(MARKETS[sig.symbol], `${text} resolved to a market the desk trades`);
  }
});

test("every verified market resolves case-insensitively, by its ticker and spoken", () => {
  for (const s of VERIFIED_MARKETS) {
    assert.equal(resolveMarket(s.toLowerCase()), s); assert.equal(resolveMarket(s.toUpperCase()), s);
    assert.equal(order(`buy 5 dollars of ${s}`, s === "SOL" ? "SPYx" : "SOL")?.symbol, s, s);
    assert.equal(order(`buy 5 dollars of ${s.toLowerCase().split("").join(" ")}`, s === "SOL" ? "SPYx" : "SOL")?.symbol, s, `spelled ${s}`);
  }
});

test("a catalog ticker said exactly trades that ticker; unknown or untraded names are refused by name", () => {
  assert.equal(order("buy 5 dollars of jup").symbol, "JUP");
  for (const [text, heard] of [["Buy $50 of ETH.", "ETH"], ["buy 5 dollars of usdc", "USDC"], ["Buy $50 Absorb Locks.", "absorb locks"],
                               ["buy 5 dollars of zorblaxqq", "zorblaxqq"]]) {
    const sig = order(text);
    assert.equal(sig.needsMarket, true, text); assert.equal(sig.heard, heard, text); assert.equal(sig.symbol, undefined, text);
  }
  assert.equal(resolveMarket("0"), null);
  assert.equal(resolveMarket(""), null);
});

test("an order that names no market uses the market in hand and says so", () => {
  const sig = order("buy 5 dollars", "SOL");
  assert.equal(sig.symbol, "SOL"); assert.equal(sig.assumedMarket, "SOL");
  assert.equal(order("what is my balance"), null);
  assert.equal(order("buy sol"), null, "no amount is not an order");
});
