// MIT · Copyright (c) 2026 Nivesh Gajengi
// The desk's market book, read from the pinned catalog (markets.solana.json): no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MARKETS, SYMBOLS, VERIFIED_MARKETS } from "../main/markets.mjs";
import { catalog, tokenOf } from "../main/spot-book.mjs";
import { XSTOCKS } from "../main/xstocks.mjs";

test("the verified book comes first, SOL first, and no ticker is number-only", () => {
  assert.deepEqual(VERIFIED_MARKETS, ["SOL", ...Object.keys(XSTOCKS)]);
  assert.deepEqual(SYMBOLS.slice(0, VERIFIED_MARKETS.length).sort(), [...VERIFIED_MARKETS].sort());
  for (const s of SYMBOLS) assert.match(s.startsWith("mint:") ? "mint" : s.split("@")[0], /[A-Za-z]/, `junk ticker ${s}`);
  assert.equal(Object.hasOwn(MARKETS, "0"), false);
});

test("a number-only catalog ticker stays tradeable by its exact mint only", () => {
  const junk = catalog.spotMarkets.find((t) => t.jupiter && t.symbol === "0");
  assert.ok(junk, "the pinned catalog lists a ticker named 0");
  assert.equal(tokenOf(junk.mint).symbol, `mint:${junk.mint}`);
  assert.equal(tokenOf(`mint:${junk.mint}`).mint, junk.mint);
  assert.throws(() => tokenOf("0"), /not an unambiguous allowlisted/);
});

test("the desk opens on SOL when MARKET is not set", async () => {
  delete process.env.MARKET;
  const { state } = await import("../main/server.mjs");
  assert.equal(state.market, "SOL");
});
