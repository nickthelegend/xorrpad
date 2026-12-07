// MIT · Copyright (c) 2026 Nivesh Gajengi
import test from "node:test";
import assert from "node:assert/strict";
import { normalizePool, cgPlan } from "../main/longtail/coingecko.mjs";
import { screen, orient, candleRead } from "../main/longtail/scout.mjs";
import { jupiterLabel, WSOL } from "../main/longtail/jupiter.mjs";

// The shape CoinGecko's /onchain/networks/solana/new_pools returned on 2026-12-07 (one pool, values trimmed).
const raw = { id: "solana_POOL", type: "pool", attributes: { address: "2BGxSVKDqThDrWAKMTzeT81hsEZXpBQyjhYqDL4QJga8", name: "Reapjay / SOL",
  pool_created_at: new Date(Date.now() - 6 * 3.6e6).toISOString(), base_token_price_usd: "0.00057", quote_token_price_usd: "62.14",
  reserve_in_usd: "76719", fdv_usd: "570000", market_cap_usd: null,
  volume_usd: { m5: "40", h1: "3287.8", h6: "20000", h24: "41000" }, price_change_percentage: { m5: "0.4", h1: "6.9", h6: "12", h24: "30" },
  transactions: { h1: { buys: 40, sells: 20, buyers: 30, sellers: 15 }, h24: { buys: 400, sells: 300, buyers: 200, sellers: 150 } } },
  relationships: { base_token: { data: { id: "solana_8Wgsvuha5V8EEjyDJLVRdGAPeL9otq3d4btt4pQSbonk" } }, quote_token: { data: { id: `solana_${WSOL}` } }, dex: { data: { id: "pumpswap" } } } };

test("a CoinGecko pool normalises to plain numbers and orients to the long-tail token", () => {
  const p = normalizePool(raw);
  assert.equal(p.baseSymbol, "Reapjay"); assert.equal(p.liquidityUsd, 76719); assert.equal(p.tx.h1.buyers, 30);
  const side = orient(p);
  assert.equal(side.mint, "8Wgsvuha5V8EEjyDJLVRdGAPeL9otq3d4btt4pQSbonk"); assert.equal(side.quoteSymbol, "SOL");
});
test("the screen passes a liquid, two-sided, not-chasing pool and names every failed rule", () => {
  const ok = screen(normalizePool(raw));
  assert.equal(ok.pass, true, ok.failed.join(","));
  const thin = screen(normalizePool({ ...raw, attributes: { ...raw.attributes, reserve_in_usd: "900", price_change_percentage: { ...raw.attributes.price_change_percentage, h1: "400" } } }));
  assert.equal(thin.pass, false);
  assert.deepEqual(thin.failed, ["liquidity", "not a vertical chase (1 h)"]);
});
test("majors are not the long tail, and pairs without SOL/USDC are skipped", () => {
  const sol = screen(normalizePool({ ...raw, relationships: { ...raw.relationships, base_token: { data: { id: "solana_DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" } } } }));
  assert.ok(sol.failed.includes("long tail (not a major)"));
  const odd = screen(normalizePool({ ...raw, relationships: { ...raw.relationships, quote_token: { data: { id: "solana_jKtcR8HyyauU7PuN52PnuzCLYRyPNWTKrp8DhWRpump" } } } }));
  assert.ok(odd.failed.includes("pairs with SOL or USDC"));
});
test("candles reduce to the numbers a call may quote", () => {
  const c = Array.from({ length: 24 }, (_, i) => ({ t: i, o: 1 + i / 100, h: 1.3, l: 0.9, c: 1 + (i + 1) / 100, v: 100 }));
  const r = candleRead(c);
  assert.equal(r.hours, 24); assert.equal(r.high, 1.3); assert.equal(r.volumeUsd, 2400); assert.ok(r.fromHighPct < 0); assert.ok(r.change6hPct > 0);
});
test("plan selection never exposes the key and maps DEX ids to Jupiter labels", () => {
  assert.equal(cgPlan({}).plan, "keyless");
  const pro = cgPlan({ COINGECKO_API_KEY: "x", COINGECKO_PLAN: "pro" });
  assert.equal(pro.base, "https://pro-api.coingecko.com/api/v3"); assert.equal(pro.header, "x-cg-pro-api-key"); assert.equal(JSON.stringify(pro).includes('"x"'), false);
  assert.equal(cgPlan({ COINGECKO_API_KEY: "x" }).header, "x-cg-demo-api-key");
  assert.equal(jupiterLabel("pumpswap"), "Pump.fun Amm"); assert.equal(jupiterLabel("unknown-dex"), null);
});
