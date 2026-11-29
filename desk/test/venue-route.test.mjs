// MIT · Copyright (c) 2026 Nivesh Gajengi
// The venue router's rules (desk/main/venue-route.mjs), pure: no network, no chain. The rows below are copied from
// the live sources on Nov 29, 2026 (Phoenix /exchange/markets + stats, Pacifica /api/v1/info, Jupiter Prediction
// events, Jupiter Perps custodies); desk/test/venues.live.test.mjs runs the same router on the live rows.
//   node --test desk/test/venue-route.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { routeIntent, normalizeIntent, VENUES } from "../main/venue-route.mjs";

const NOW = Date.parse("2026-11-29T20:57:00Z");
const tiers = (...t) => t.map(([maxLeverage, maxSizeBaseLots]) => ({ maxLeverage, maxSizeBaseLots }));
const phoenix = [
  { market: "SOL", status: "active", isolatedOnly: false, markPrice: 71.92, maxLeverage: 25, baseLotsDecimals: 2, takerFeeRate: 0.00035, leverageTiers: tiers([25, 500000], [10, 2000000], [3, 9e15]) },
  { market: "BTC", status: "active", isolatedOnly: false, markPrice: 59824, maxLeverage: 25, baseLotsDecimals: 4, takerFeeRate: 0.00035, leverageTiers: tiers([25, 100000], [5, 9e15]) },
  { market: "ETH", status: "active", isolatedOnly: false, markPrice: 1651.5, maxLeverage: 25, baseLotsDecimals: 3, takerFeeRate: 0.00035, leverageTiers: tiers([25, 9e15]) },
  { market: "NVDA", status: "active", isolatedOnly: false, markPrice: 182.4, maxLeverage: 10, baseLotsDecimals: 2, takerFeeRate: 0.0005, leverageTiers: tiers([10, 9e15]) },
  { market: "GOLD", status: "active", isolatedOnly: true, markPrice: 3670, maxLeverage: 10, baseLotsDecimals: 3, takerFeeRate: 0.0005, leverageTiers: tiers([10, 9e15]) },
  { market: "SILVER", status: "active", isolatedOnly: true, markPrice: 46.2, maxLeverage: 10, baseLotsDecimals: 2, takerFeeRate: 0.0005, leverageTiers: tiers([10, 9e15]) },
  { market: "kBONK", status: "active", isolatedOnly: false, markPrice: 0.0118, maxLeverage: 10, baseLotsDecimals: -2, takerFeeRate: 0.0005, leverageTiers: tiers([10, 9e15]) },
  { market: "ORE", status: "postOnly", isolatedOnly: false, markPrice: 120, maxLeverage: 5, baseLotsDecimals: 2, takerFeeRate: 0.0005, leverageTiers: tiers([5, 9e15]) },
];
const pacifica = [
  { symbol: "WIF", lotSize: 1, minOrderUsd: 10, maxOrderUsd: 5000000, maxLeverage: 10, isolatedOnly: false },
  { symbol: "TRUMP", lotSize: 0.01, minOrderUsd: 10, maxOrderUsd: 5000000, maxLeverage: 10, isolatedOnly: false },
  { symbol: "SOL", lotSize: 0.01, minOrderUsd: 10, maxOrderUsd: 5000000, maxLeverage: 20, isolatedOnly: false },
  { symbol: "XAU", lotSize: 0.0001, minOrderUsd: 10, maxOrderUsd: 1000000, maxLeverage: 10, isolatedOnly: false },
  { symbol: "XAG", lotSize: 0.01, minOrderUsd: 10, maxOrderUsd: 1000000, maxLeverage: 10, isolatedOnly: false },
];
const spotMints = {
  SOL: "So11111111111111111111111111111111111111112", WIF: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
  TRUMP: "6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN", BONK: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
  USDC: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", GOLD: "GoLDppdjB1vDTPSGxyMJFqdnj134yH6Prg9eqsGDiw6A",
};
const round = (asset, minutes, closesAt, n) => ({ market: `POLY-${n}`, asset, minutes, title: `${asset} Up or Down`, opensAt: closesAt - minutes * 60000, closesAt,
  upOutcome: `POLY-${n}-0`, downOutcome: `POLY-${n}-1`, upPriceUsd: 0.52, downPriceUsd: 0.49 });
const rounds = [
  round("BTC", 5, Date.parse("2026-11-29T21:00:00Z"), 1), round("BTC", 5, Date.parse("2026-11-29T21:05:00Z"), 2),
  round("BTC", 15, Date.parse("2026-11-29T21:00:00Z"), 3), round("ETH", 5, Date.parse("2026-11-29T21:00:00Z"), 4),
  round("ETH", 15, Date.parse("2026-11-29T20:57:20Z"), 5), round("ETH", 15, Date.parse("2026-11-29T21:12:20Z"), 6),
];
const jupiterPerps = [{ market: "SOL", markPrice: 71.3, maxLeverage: 500 }, { market: "ETH", markPrice: 1651.5, maxLeverage: 500 }, { market: "BTC", markPrice: 59824, maxLeverage: 500 }];
const ctx = { now: NOW, phoenix, pacifica, spotMints, rounds, jupiterPerps, errors: {} };
const go = intent => routeIntent(intent, ctx);

test("a cross-margin perp Phoenix lists goes to the Phoenix order book", () => {
  const r = go({ asset: "SOL", side: "long", usd: 10, leverage: 5 });
  assert.equal(r.venue, "phoenix-perp");
  assert.equal(r.symbol, "SOL"); assert.equal(r.side, "long"); assert.equal(r.notionalUsd, 50); assert.equal(r.collateralUsd, 10);
  assert.equal(r.approxLots, String(Math.floor(50 / 71.92 * 100)));
  assert.ok(Math.abs(r.estFeeUsd - 50 * 0.00035) < 1e-12);
  assert.match(r.basis, /Phoenix SOL cross-margin/);
  assert.equal(go({ asset: "nvda-perp", side: "short", usd: 20, leverage: 3 }).venue, "phoenix-perp");
  // k-markets (negative lot decimals) and kind "perp" with buy/sell
  const k = go({ asset: "KBONK", side: "buy", usd: 20, leverage: 2, kind: "perp" });
  assert.equal(k.venue, "phoenix-perp"); assert.equal(k.symbol, "kBONK"); assert.equal(k.side, "long");
});

test("buy/sell of a token is a Jupiter spot swap on the verified mint", () => {
  const b = go({ asset: "WIF", side: "buy", usd: 25 });
  assert.equal(b.venue, "jupiter-spot");
  assert.equal(b.side, "buy"); assert.equal(b.mint, spotMints.WIF); assert.equal(b.inputMint, spotMints.USDC); assert.equal(b.outputMint, spotMints.WIF);
  const s = go({ asset: "$WIF", side: "sell", usd: 25 });
  assert.equal(s.venue, "jupiter-spot"); assert.equal(s.inputMint, spotMints.WIF); assert.equal(s.outputMint, spotMints.USDC);
  // SOL buy is spot even though Phoenix lists SOL: the trader asked to buy the token
  assert.equal(go({ asset: "SOL", side: "buy", usd: 5 }).venue, "jupiter-spot");
  // a pinned mint wins over the ticker lookup
  const pinned = go({ asset: "XYZ", side: "buy", usd: 5, mint: spotMints.BONK });
  assert.equal(pinned.venue, "jupiter-spot"); assert.equal(pinned.mint, spotMints.BONK); assert.match(pinned.mintBasis, /pinned/);
  // kind spot + long is a buy
  assert.equal(go({ asset: "TRUMP", side: "long", usd: 5, kind: "spot" }).side, "buy");
});

test("spot refusals: a short, leverage, an unknown token, USDC itself", () => {
  assert.match(go({ asset: "WIF", side: "short", usd: 5, kind: "spot" }).reason, /spot can't short/);
  assert.match(go({ asset: "WIF", side: "buy", usd: 5, leverage: 3 }).reason, /no leverage/);
  const u = go({ asset: "NOPE", side: "buy", usd: 5 });
  assert.equal(u.venue, "refuse"); assert.match(u.reason, /no Jupiter-verified NOPE/);
  assert.match(go({ asset: "USDC", side: "buy", usd: 5 }).reason, /quote currency/);
});

test("Jupiter Perps when the caller asks (SOL/BTC/ETH only), within its leverage", () => {
  const r = go({ asset: "SOL", side: "short", usd: 10, leverage: 5, venue: "jupiter-perps" });
  assert.equal(r.venue, "jupiter-perps"); assert.equal(r.side, "short"); assert.equal(r.notionalUsd, 50); assert.equal(r.maxLeverage, 500);
  assert.match(r.basis, /as asked/);
  assert.match(go({ asset: "WIF", side: "long", usd: 10, venue: "jupiter-perps" }).reason, /lists only SOL, BTC, ETH/);
  assert.match(go({ asset: "BTC", side: "long", usd: 10, leverage: 600, venue: "jupiter-perps" }).reason, /above Jupiter Perps BTC's 500x/);
});

test("Jupiter Perps when Phoenix can't take SOL/BTC/ETH (leverage over the size tier)", () => {
  const r = go({ asset: "SOL", side: "long", usd: 10, leverage: 40 });
  assert.equal(r.venue, "jupiter-perps");
  assert.match(r.basis, /40x is above Phoenix SOL's 25x/);
  // Phoenix's tier shrinks with size: 3x max above 2,000,000 lots (20,000 SOL)
  const big = go({ asset: "SOL", side: "short", usd: 600000, leverage: 5 });
  assert.equal(big.venue, "jupiter-perps"); assert.match(big.basis, /above Phoenix SOL's 3x for this size/);
});

test("gold and silver go to Pacifica (Phoenix's are isolated-margin only), either side", () => {
  for (const [asset, sym] of [["GOLD", "XAU"], ["xau", "XAU"], ["SILVER", "XAG"]]) {
    for (const side of ["long", "short"]) {
      const r = go({ asset, side, usd: 20, leverage: 2 });
      assert.equal(r.venue, "pacifica-perp", `${asset} ${side}`);
      assert.equal(r.symbol, sym); assert.equal(r.notionalUsd, 40);
      assert.match(r.basis, /isolated-margin only/);
    }
  }
  // gold 1x long is NOT bought as the GOLD spot token (a different asset)
  assert.equal(go({ asset: "GOLD", side: "long", usd: 20 }).venue, "pacifica-perp");
  const tiny = go({ asset: "GOLD", side: "short", usd: 4, leverage: 2 });
  assert.equal(tiny.venue, "refuse"); assert.match(tiny.reason, /under Pacifica's 10 USD minimum/);
});

test("a token Phoenix doesn't list: 1x long = spot buy, short = Pacifica, levered long = Pacifica", () => {
  const l = go({ asset: "WIF", side: "long", usd: 10 });
  assert.equal(l.venue, "jupiter-spot"); assert.equal(l.side, "buy"); assert.match(l.basis, /unlevered long is the token itself/);
  const s = go({ asset: "WIF", side: "short", usd: 10, leverage: 3 });
  assert.equal(s.venue, "pacifica-perp"); assert.equal(s.side, "short"); assert.equal(s.notionalUsd, 30);
  const s1 = go({ asset: "TRUMP", side: "short", usd: 12 });
  assert.equal(s1.venue, "pacifica-perp");
  const lev = go({ asset: "WIF", side: "long", usd: 10, leverage: 4 });
  assert.equal(lev.venue, "pacifica-perp"); assert.equal(lev.side, "long");
  assert.match(go({ asset: "WIF", side: "short", usd: 10, leverage: 20 }).reason, /20x is above Pacifica WIF's 10x/);
  assert.match(go({ asset: "WIF", side: "short", usd: 5 }).reason, /under Pacifica's 10 USD minimum/);
});

test("refusals name what each venue lacked", () => {
  const r = go({ asset: "FOO", side: "long", usd: 10, leverage: 3 });
  assert.equal(r.venue, "refuse");
  assert.match(r.reason, /Phoenix doesn't list FOO/); assert.match(r.reason, /Pacifica doesn't list FOO/);
  // SOL at 600x: over Phoenix, Jupiter Perps and Pacifica
  const x = go({ asset: "SOL", side: "short", usd: 10, leverage: 600 });
  assert.equal(x.venue, "refuse");
  assert.match(x.reason, /600x is above Phoenix SOL's 25x/); assert.match(x.reason, /Jupiter Perps SOL's 500x/); assert.match(x.reason, /Pacifica SOL's 20x/);
  // a 1x long on a token no one lists: Phoenix and spot both say why
  const n = go({ asset: "NOPE", side: "long", usd: 10 });
  assert.match(n.reason, /Phoenix doesn't list NOPE; no Jupiter-verified NOPE token/);
  // asking for Phoenix explicitly when it can't
  assert.match(go({ asset: "WIF", side: "long", usd: 10, venue: "phoenix-perp" }).reason, /Phoenix doesn't list WIF/);
  assert.match(go({ asset: "SOL", side: "long", usd: 10, venue: "pacifica-perp", leverage: 30 }).reason, /Pacifica SOL's 20x/);
});

test("Phoenix status, lot size and mark price are checked", () => {
  // post-only market: Phoenix can't take a market order; ORE has no other venue
  assert.match(go({ asset: "ORE", side: "long", usd: 50, leverage: 2 }).reason, /Phoenix ORE is postOnly/);
  // below one base lot (0.01 SOL = 0.72 USD)
  const t = go({ asset: "SOL", side: "short", usd: 0.5 });
  assert.equal(t.venue, "jupiter-perps"); assert.match(t.basis, /below one Phoenix SOL base lot/);
  const noMark = routeIntent({ asset: "NVDA", side: "long", usd: 50, leverage: 2 }, { ...ctx, phoenix: phoenix.map(m => (m.market === "NVDA" ? { ...m, markPrice: null } : m)) });
  assert.match(noMark.reason, /Phoenix NVDA has no mark price/);
});

test("a source that is down is named in the refusal", () => {
  const down = { ...ctx, pacifica: [], errors: { pacifica: "Pacifica /api/v1/info HTTP 503" } };
  const r = routeIntent({ asset: "WIF", side: "short", usd: 20 }, down);
  assert.equal(r.venue, "refuse"); assert.match(r.reason, /pacifica unavailable: Pacifica \/api\/v1\/info HTTP 503/);
  const nr = routeIntent({ asset: "BTC", side: "long", usd: 5, minutes: 5 }, { ...ctx, rounds: [], errors: { rounds: "Jupiter rate limit (HTTP 429)" } });
  assert.match(nr.reason, /no live BTC 5-minute Up\/Down round.*rounds unavailable/);
});

test("5/15-minute BTC/ETH up/down goes to the live Jupiter Prediction round", () => {
  const up = go({ asset: "BTC", side: "long", usd: 5, kind: "prediction", minutes: 5 });
  assert.equal(up.venue, "jupiter-prediction");
  assert.equal(up.outcome, "up"); assert.equal(up.marketId, "POLY-1-0"); assert.equal(up.market, "POLY-1"); assert.equal(up.depositUsd, 5);
  assert.ok(Math.abs(up.estShares - 5 / 0.52) < 1e-9);
  const down = go({ asset: "BTC", side: "sell", usd: 8, minutes: 5 }); // minutes alone means prediction
  assert.equal(down.venue, "jupiter-prediction"); assert.equal(down.outcome, "down"); assert.equal(down.marketId, "POLY-1-1");
  assert.equal(go({ asset: "BTC", side: "long", usd: 5, minutes: 15 }).market, "POLY-3");
  // the ETH 15-minute round closing in 20 s is skipped for the next one
  assert.equal(go({ asset: "ETH", side: "short", usd: 5, minutes: 15 }).market, "POLY-6");
});

test("prediction refusals: asset, minutes, leverage, the 5 USDC minimum, no live round", () => {
  assert.match(go({ asset: "SOL", side: "long", usd: 5, minutes: 5 }).reason, /BTC and ETH only/);
  assert.match(go({ asset: "BTC", side: "long", usd: 5, kind: "prediction" }).reason, /minutes: 5 or 15/);
  assert.match(go({ asset: "BTC", side: "long", usd: 5, minutes: 5, leverage: 2 }).reason, /no leverage/);
  assert.match(go({ asset: "BTC", side: "long", usd: 4.99, minutes: 5 }).reason, /at least 5 USDC/);
  const late = routeIntent({ asset: "BTC", side: "long", usd: 5, minutes: 15 }, { ...ctx, now: Date.parse("2026-11-29T20:59:40Z") });
  assert.match(late.reason, /no live BTC 15-minute Up\/Down round with 30\+ s left/);
});

test("intent validation", () => {
  for (const [bad, re] of [
    [null, /object/], [{ asset: "", side: "long", usd: 5 }, /ticker/], [{ asset: "SOL", side: "up", usd: 5 }, /side must be/],
    [{ asset: "SOL", side: "long", usd: -1 }, /usd must be/], [{ asset: "SOL", side: "long", usd: "abc" }, /usd must be/],
    [{ asset: "SOL", side: "long", usd: 5, leverage: 0.5 }, /leverage/], [{ asset: "SOL", side: "long", usd: 5, kind: "option" }, /kind must be/],
    [{ asset: "BTC", side: "long", usd: 5, minutes: 10 }, /minutes must be 5 or 15/], [{ asset: "SOL", side: "long", usd: 5, venue: "drift" }, /venue, when given/],
    [{ asset: "SOL", side: "buy", usd: 5, mint: "not-a-mint" }, /mint must be/],
  ]) {
    const r = routeIntent(bad, ctx);
    assert.equal(r.venue, "refuse"); assert.match(r.reason, re, JSON.stringify(bad));
  }
  assert.deepEqual(normalizeIntent({ asset: "sol-perp", side: "LONG", usd: "10" }), { asset: "SOL", side: "long", usd: 10, leverage: 1, kind: "perp", minutes: null, venue: null, mint: null });
});

test("every answer is one of the six venues, with a basis; refusals carry a reason", () => {
  const intents = [];
  for (const asset of ["SOL", "BTC", "ETH", "NVDA", "GOLD", "WIF", "TRUMP", "FOO", "ORE"])
    for (const side of ["long", "short", "buy", "sell"])
      for (const leverage of [1, 5, 40]) intents.push({ asset, side, usd: 20, leverage });
  intents.push({ asset: "BTC", side: "long", usd: 5, minutes: 5 }, { asset: "ETH", side: "short", usd: 5, minutes: 15 });
  const seen = new Set();
  for (const it of intents) {
    const r = go(it);
    assert.ok(VENUES.includes(r.venue), JSON.stringify(it));
    assert.equal(typeof r.basis, "string");
    if (r.venue === "refuse") assert.ok(r.reason.length > 5); else assert.ok(r.notionalUsd > 0);
    seen.add(r.venue);
  }
  assert.deepEqual([...seen].sort(), [...VENUES].sort());
});
