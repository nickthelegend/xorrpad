// MIT · Copyright (c) 2026 Nivesh Gajengi
// The venue layer against the LIVE venues and Solana mainnet, no mocks: Phoenix markets (+ Flight builds), a Jupiter
// spot swap and a round trip built and simulated on mainnet as a real public USDC holder, the live Up/Down rounds and
// a prediction order built and simulated, Pacifica's markets and a book quote (plus its testnet checking our order
// signature), buildRouted for one route of each venue, and the HTTP routes. Simulations run with sigVerify off:
// nothing is signed for anyone or sent. Mainnet reads use XORR_MAINNET_RPC from the repo's .env (never printed).
//   LIVE=1 node --test desk/test/venues.live.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";

try { process.loadEnvFile(new URL("../../.env", import.meta.url)); } catch {}
const LIVE = process.env.LIVE === "1";
const V = await import("../main/venue-route.mjs");
const px = await import("../main/chains/phoenix-trade.mjs");
const jv = await import("../main/chains/jupiter-venue.mjs");
const pac = await import("../main/chains/pacifica.mjs");
const routes = await import("../main/venue-routes.mjs");

// Public mainnet addresses, each checked live for the state its step needs (never assumed): a wallet holding USDC
// and SOL (simulation signer for Jupiter), a Phoenix trader with collateral, a wallet with SOL and no Phoenix trader.
const USDC_HOLDER = process.env.XORR_TEST_USDC_HOLDER || "1imt7zeK3mE17dvdfztuEDhfoCUwnK8RVcjRzxnXLba";
const PHOENIX_TRADERS = ["DuyJffWSmNtaauW2UDiULLUeT1J57UQWphUoZCwvvDdm"];
const UNREGISTERED = ["kkUbnzG1DZxyEHZ9uwMgcZAL1PC7R4xKCEyBjBX7JNX", "6usPSsycKfrcmEc8zxmRmjVvUCGu2Ygf89RHk7peauhc"];
const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";

const unavailable = e => /HTTP 429|HTTP 5\d\d|fetch failed|ECONN|ENOTFOUND|aborted due to timeout/i.test(String(e?.message || e));
function live(name, fn) {
  test(name, { timeout: 240000, skip: LIVE ? false : "set LIVE=1 (reads live venues and Solana mainnet)" }, async t => {
    try { await fn(t); } catch (e) { if (!unavailable(e)) throw e; t.skip(`venue unavailable right now: ${e.message}`); }
  });
}
let conn, ctx;
const connection = async () => (conn ??= await V.mainnetConnection());
const context = async () => (ctx ??= await V.liveContext({ fresh: true }));
async function usdcOf(owner) {
  const b = await (await connection()).getTokenAccountBalance(getAssociatedTokenAddressSync(new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"), new PublicKey(owner), true)).catch(() => null);
  return b ? Number(b.value.uiAmount) : 0;
}
async function phoenixTrader() {
  for (const a of PHOENIX_TRADERS) { const s = await px.traderStatus(a); if (s.registered && s.collateralUsd > 25) return a; }
  throw new Error("none of the known public Phoenix traders has 25+ USD collateral now; pick one from Phoenix's latest fills");
}

live("liveContext reads every venue's live rows", async () => {
  const c = await context();
  assert.deepEqual(c.errors, {}, JSON.stringify(c.errors));
  assert.ok(c.phoenix.length > 50, `Phoenix markets: ${c.phoenix.length}`);
  const sol = c.phoenix.find(m => m.market === "SOL");
  assert.ok(sol.status === "active" && !sol.isolatedOnly && sol.markPrice > 0 && sol.leverageTiers.length);
  assert.ok(c.phoenix.find(m => m.market === "GOLD")?.isolatedOnly, "Phoenix GOLD is isolated-only (why gold routes to Pacifica)");
  assert.ok(c.pacifica.some(m => m.symbol === "XAU") && c.pacifica.some(m => m.symbol === "WIF"));
  assert.deepEqual(c.jupiterPerps.map(m => m.market).sort(), ["BTC", "ETH", "SOL"]);
  assert.equal(c.spotMints.WIF, WIF, "WIF resolves to the real mint on Jupiter's verified list");
  assert.ok(c.rounds.some(r => r.asset === "BTC") && c.rounds.every(r => [5, 15].includes(r.minutes) && r.closesAt > r.opensAt));
  console.log(`  phoenix ${c.phoenix.length}, pacifica ${c.pacifica.length}, verified spot tickers ${Object.keys(c.spotMints).length}, rounds ${c.rounds.map(r => `${r.asset} ${r.minutes}m`).join(", ")}`);
});

live("Phoenix: lotsFor, a book-walk quote, a Flight-wrapped order and the registerBuilder instruction", async () => {
  const l = await px.lotsFor("SOL", 50);
  assert.ok(l.lots > 0n && Math.abs(l.baseUnits * l.markPrice - 50) < l.markPrice / 100);
  const q = await px.bookQuote({ market: "SOL", side: "sell", lots: l.lots });
  assert.ok(q.entryPrice > 0 && q.worstPrice <= q.entryPrice && q.takerFeeUsd > 0);
  const builder = Keypair.generate().publicKey.toBase58();
  const o = await px.orderInstruction({ authority: USDC_HOLDER, market: "SOL", side: "buy", lots: 1, flight: { builderAuthority: builder } });
  assert.equal(o.instruction.programId.toBase58(), px.FLIGHT_PROGRAM.toBase58());
  assert.equal(o.builder, builder);
  const plain = await px.orderInstruction({ authority: USDC_HOLDER, market: "SOL", side: "buy", lots: 1, flight: null });
  assert.equal(plain.instruction.programId.toBase58(), "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih");
  const reg = await px.registerBuilder(builder, 5);
  assert.equal(reg.programId.toBase58(), px.FLIGHT_PROGRAM.toBase58());
  assert.ok(reg.keys.some(k => k.pubkey.toBase58() === builder && k.isSigner));
  assert.throws(() => px.flightFromEnv({ XORR_PHOENIX_BUILDER: "nope" }), /public address/);
  assert.equal(px.flightFromEnv({}), null);
  assert.equal(await px.builderState(await connection(), builder), null, "a fresh key is not a Flight builder");
});

live("Jupiter spot: a 10 USDC -> SOL swap and a WIF round trip, built by Swap API v2 and simulated on mainnet as a public USDC holder", async () => {
  const c = await connection();
  assert.ok(await usdcOf(USDC_HOLDER) >= 25, `${USDC_HOLDER} must hold 25+ USDC (set XORR_TEST_USDC_HOLDER)`);
  const s = await jv.spotSwap({ connection: c, taker: USDC_HOLDER, inputMint: jv.USDC_MINT, outputMint: "So11111111111111111111111111111111111111112", amount: 10_000_000n });
  const sim = await V.simulateOnMainnet(c, s.tx);
  assert.ok(sim.ok, `swap: ${JSON.stringify(sim.err)} ${sim.logTail}`);
  assert.ok(s.outAmount > 0n && s.minOut <= s.outAmount);
  // live pools move between the quote and the simulation (prop AMMs reprice every slot); Jupiter's 0x1771 (slippage
  // exceeded) gets a fresh build, at most three in all, and the attempts are printed
  let r, rs, attempts = 0;
  for (let n = 0; n < 3; n++) {
    attempts++;
    r = await jv.spotRoundTrip({ connection: c, taker: USDC_HOLDER, mint: WIF, usdc: 25_000_000n, slippageBps: 300 });
    rs = await V.simulateOnMainnet(c, r.tx);
    if (rs.ok || JSON.stringify(rs.err) !== '{"InstructionError":[4,{"Custom":6001}]}' && !/0x1771/.test(rs.logTail.join(" "))) break;
  }
  assert.ok(rs.ok, `round trip: ${JSON.stringify(rs.err)} ${rs.logTail}`);
  assert.ok(r.bytes <= 1232, `fits one transaction (${r.bytes} bytes)`);
  console.log(`  swap ${s.route.join(">")} ${sim.unitsConsumed} CU; round trip ${r.route.join(">")} ${rs.unitsConsumed} CU (attempt ${attempts}), sold back for ${Number(r.sellOutUsdc) / 1e6} USDC`);
});

live("Jupiter Prediction: live Up/Down rounds and a 5 USDC 'Up' order built and simulated on mainnet", async () => {
  const rounds = await jv.upDownRounds();
  // the latest-closing BTC round: the one whose outcome is still open (a round near its bell trades near 0 or 1)
  const r = rounds.filter(x => x.asset === "BTC" && x.closesAt > Date.now() + 60_000).sort((a, b) => b.closesAt - a.closesAt)[0];
  assert.ok(r, `no BTC round with 60+ s left: ${rounds.map(x => x.title).join(" | ")}`);
  const o = await jv.predictionOrder({ owner: USDC_HOLDER, marketId: r.upOutcome, depositUsd: 5 });
  assert.ok(o.contracts > 0 && o.orderCostUsd <= 5 && Math.abs(o.payoutUsd - o.contracts) < 0.01, JSON.stringify({ contracts: o.contracts, cost: o.orderCostUsd, payout: o.payoutUsd }));
  const sim = await V.simulateOnMainnet(await connection(), o.tx);
  assert.ok(sim.ok, `prediction order: ${JSON.stringify(sim.err)} ${sim.logTail}`);
  await assert.rejects(jv.predictionOrder({ owner: USDC_HOLDER, marketId: r.upOutcome, depositUsd: 4 }), /at least 5 USDC/);
  console.log(`  ${r.title}: ${o.contracts} Up contracts for ${o.orderCostUsd} USDC, pays ${o.payoutUsd}; ${sim.unitsConsumed} CU`);
});

live("Pacifica: markets, a book quote, no account for a fresh wallet, and its testnet checking our order signature", async () => {
  const ms = await pac.markets();
  const xau = ms.find(m => m.symbol === "XAU");
  assert.ok(xau && xau.minOrderUsd > 0 && xau.lotSize > 0);
  const q = await pac.quote({ symbol: "WIF", side: "short", usd: 25, lotSize: ms.find(m => m.symbol === "WIF").lotSize });
  assert.ok(q.amount > 0 && q.avgPrice > 0 && q.worstPrice <= q.avgPrice && q.notionalUsd <= 25);
  const kp = Keypair.generate();
  assert.equal(await pac.account(kp.publicKey.toBase58()), null);
  // Pacifica's testnet verifies the signature before the account: ours gets past it (stopped only at "first deposit"),
  // a tampered one is refused. A throwaway testnet key, no money, no account created.
  const good = await pac.marketOrder(kp, { symbol: "WIF", side: "short", amount: 200 }, { base: pac.TESTNET_API });
  assert.equal(good.ok, false);
  assert.match(String(good.error), /first deposit/i, `signed order: ${good.status} ${good.error}`);
  const body = { ...pac.signed(kp, "create_market_order", pac.marketOrderData({ symbol: "WIF", side: "short", amount: 200 })), amount: "201" };
  assert.equal(pac.verifySigned(body, "create_market_order", kp.publicKey.toBytes()), false);
  const r = await fetch(`${pac.TESTNET_API}/api/v1/orders/create_market`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({}));
  assert.ok(r.status >= 400 && /signature/i.test(String(j.error)), `tampered order: ${r.status} ${j.error}`);
});

live("buildRouted: one route of each venue, built unsigned and simulated on mainnet where the venue allows", async () => {
  const c = await context();
  const trader = await phoenixTrader();
  const unregistered = [];
  for (const a of UNREGISTERED) if (!(await px.traderStatus(a)).registered) unregistered.push(a);
  const cases = [
    [{ asset: "SOL", side: "long", usd: 10, leverage: 2 }, trader, "phoenix-perp", "wallet", true],
    [{ asset: "SOL", side: "short", usd: 10, leverage: 2, venue: "jupiter-perps" }, USDC_HOLDER, "jupiter-perps", "jupiter-execute", true],
    [{ asset: "WIF", side: "buy", usd: 10 }, USDC_HOLDER, "jupiter-spot", "wallet", true],
    [{ asset: "WIF", side: "short", usd: 10, leverage: 2 }, USDC_HOLDER, "pacifica-perp", "pacifica-signature", null],
    [{ asset: "BTC", side: "long", usd: 5, minutes: 15 }, USDC_HOLDER, "jupiter-prediction", "jupiter-execute", true],
  ];
  if (unregistered[0]) cases.push([{ asset: "ETH", side: "long", usd: 10, leverage: 3 }, unregistered[0], "phoenix-perp", "phoenix-register-first", true]);
  for (const [intent, owner, venue, signing, simOk] of cases) {
    const route = V.routeIntent(intent, c);
    assert.equal(route.venue, venue, JSON.stringify({ intent, route }));
    const b = await V.buildRouted(route, { owner });
    assert.equal(b.venue, venue); assert.equal(b.signing, signing);
    assert.ok(b.notionalUsd > 0 && b.quote, `${venue}: quote and notional`);
    if (simOk === null) {
      assert.equal(b.simulation, null, "Pacifica matches off-chain: no simulation");
      assert.match(b.setupRequired, /^Setup required: a Pacifica account/);
      assert.equal(b.order.data.side, "ask");
    } else {
      assert.ok(b.unsignedTx && b.simulation.ok, `${venue}: ${JSON.stringify(b.simulation?.err)} ${b.simulation?.logTail}`);
    }
    if (signing === "phoenix-register-first") assert.match(b.setupRequired, /^Setup required: a Phoenix trader/);
    console.log(`  ${venue} (${signing}) ${b.notionalUsd.toFixed(2)} USD, fee ${b.feeUsd == null ? "unknown" : b.feeUsd.toFixed(4)}, sim ${b.simulation ? `${b.simulation.ok} ${b.simulation.unitsConsumed} CU` : "n/a"}${b.setupRequired ? ` | ${b.setupRequired.slice(0, 60)}` : ""}`);
  }
  const refused = await V.buildRouted(V.routeIntent({ asset: "FOO", side: "long", usd: 10, leverage: 3 }, c), { owner: USDC_HOLDER });
  assert.equal(refused.venue, "refuse"); assert.match(refused.reason, /Phoenix doesn't list FOO/);
  await assert.rejects(V.buildRouted(V.routeIntent({ asset: "WIF", side: "buy", usd: 10 }, c), {}), /owner/);
});

live("HTTP: /venues/markets, /venues/route and /venues/build answer through the route table", async () => {
  assert.deepEqual(routes.ROUTES, { "/venues/markets": ["GET"], "/venues/route": ["POST"], "/venues/build": ["POST"] });
  const call = async (path, body) => {
    let out;
    const handled = await routes.route(new URL(`http://desk${path}`), (status, json) => { out = { status, json }; }, body);
    assert.equal(handled, true);
    return out;
  };
  const m = await call("/venues/markets");
  assert.equal(m.status, 200); assert.ok(m.json.phoenix.length > 50 && m.json.rounds.length && m.json.spot.verifiedTickers > 1000);
  const r = await call("/venues/route", { intent: { asset: "GOLD", side: "short", usd: 20, leverage: 2 } });
  assert.equal(r.json.route.venue, "pacifica-perp"); assert.equal(r.json.route.symbol, "XAU");
  const b = await call("/venues/build", { intent: { asset: "SOL", side: "buy", usd: 5 }, owner: USDC_HOLDER });
  assert.equal(b.json.route.venue, "jupiter-spot"); assert.ok(b.json.build.simulation.ok, JSON.stringify(b.json.build.simulation));
  const x = await call("/venues/build", { intent: { asset: "SOL", side: "short", usd: 5, kind: "spot" }, owner: USDC_HOLDER });
  assert.equal(x.json.route.venue, "refuse"); assert.equal(x.json.build, null);
});

live("the Markets venue strip lists Pacifica perps and the live Jupiter Prediction Up/Down rounds, read-only", async () => {
  const { venues } = await import("../main/aggregate.mjs");
  const rows = await venues({ includeMarkets: true });
  for (const name of ["pacifica", "jupiter-prediction"]) {
    const v = rows.find(r => r.venue === name);
    assert.ok(v, `${name} is listed`);
    if (!v.ok) { if (unavailable(v.error)) return; assert.fail(`${name}: ${v.error}`); }
    assert.equal(v.listOnly, true);
    assert.ok(v.marketCount > 0, `${name} has live markets: ${v.marketCount}`);
    assert.equal(v.markets, undefined, `${name} adds no symbols the Markets ticket could not quote`);
  }
  const { route } = await import("../main/aggregate.mjs");
  const perp = await route({ kind: "perp", market: "SOL", side: "long", size: 2 }).catch(e => ({ error: e.message }));
  assert.ok(!perp.alternatives?.some(a => a.venue === "pacifica"), "route() still quotes only its own venues");
});
