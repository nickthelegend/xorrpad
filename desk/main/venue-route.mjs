// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * Where a trader's intent goes: the best Solana venue that can take it, or a refusal with the reason.
 * Ported from Clashy's game-trade router (projects/clashy/chain/scripts/venues/route.ts) and reshaped for a trader:
 * the input is what the trader asked for, not a game round.
 *
 *   intent                                         venue                  why / limits
 *   ---------------------------------------------  ---------------------  ------------------------------------------------
 *   kind "prediction" (or `minutes`), BTC/ETH,     jupiter-prediction     the live 5/15-minute "Up or Down" round with
 *     long/buy = Up, short/sell = Down                                      30+ s left; deposit >= 5 USDC; no leverage
 *   side buy/sell (or kind "spot")                 jupiter-spot           a Jupiter-verified mint (or `intent.mint`);
 *                                                                           no leverage; a spot short is refused
 *   perp long/short, Phoenix lists it as an        phoenix-perp           cross-margin, active, mark price, leverage
 *     active cross-margin perp                                              within the live size tier, >= 1 base lot
 *   perp on SOL/BTC/ETH, asked for                 jupiter-perps          `intent.venue: "jupiter-perps"`, or Phoenix
 *     (venue "jupiter-perps") or Phoenix can't                              can't (leverage, size, status)
 *   perp on gold / silver, either side             pacifica-perp          Phoenix's GOLD/SILVER are isolated-margin only
 *   perp long, 1x, Phoenix doesn't list it         jupiter-spot (buy)     an unlevered long is the token itself
 *   perp short Phoenix can't take (or a levered    pacifica-perp          Pacifica lists it; leverage <= its maximum;
 *     long only Pacifica lists)                                              notional >= its minimum order (10 USD)
 *   anything else                                  refuse                 `reason` says what each venue lacked
 *
 * Pure: the caller passes the live rows in `ctx` (Phoenix markets, Pacifica markets, Jupiter-verified spot mints,
 * Up/Down rounds, Jupiter Perps markets, now), so every rule is unit-tested without a network
 * (desk/test/venue-route.test.mjs). `liveContext()` reads those rows; `buildRouted()` builds the routed trade for an
 * owner and simulates it on mainnet (sigVerify off). Nothing here signs or sends.
 */
import { Connection, PublicKey, VersionedTransaction } from "@solana/web3.js";

export const VENUES = ["phoenix-perp", "jupiter-perps", "jupiter-spot", "pacifica-perp", "jupiter-prediction", "refuse"];
export const JUPITER_PERPS = ["SOL", "BTC", "ETH"];
export const PREDICTION_ASSETS = ["BTC", "ETH"];
export const PREDICTION_MIN_USD = 5;
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const METALS = { GOLD: ["GOLD", "XAU"], XAU: ["XAU", "GOLD"], SILVER: ["SILVER", "XAG"], XAG: ["XAG", "SILVER"] };
const SIDES = { long: "long", short: "short", buy: "buy", sell: "sell" };

const refuse = (reason, extra = {}) => ({ venue: "refuse", basis: "no Solana venue takes this intent", reason, ...extra });
const usd2 = n => (Math.round(n * 100) / 100).toString();
const namesOf = asset => METALS[asset] ?? [asset];
const findRow = (rows, names, key) => {
  for (const n of names) {
    const hit = (rows ?? []).find(r => String(r[key]).toUpperCase() === n);
    if (hit) return hit;
  }
  return null;
};
const sourceDown = (ctx, k) => (ctx.errors?.[k] ? ` (${k} unavailable: ${ctx.errors[k]})` : "");

/** Check and normalize an intent; returns { error } or the normalized intent. */
export function normalizeIntent(intent) {
  if (!intent || typeof intent !== "object") return { error: "intent must be an object" };
  const asset = String(intent.asset ?? "").trim().toUpperCase().replace(/^\$/, "").replace(/-PERP$/, "");
  if (!/^[A-Z0-9.]{1,16}$/.test(asset)) return { error: "asset must be a ticker such as SOL" };
  const side = SIDES[String(intent.side ?? "").toLowerCase()];
  if (!side) return { error: 'side must be "long", "short", "buy" or "sell"' };
  const usd = Number(intent.usd);
  if (!Number.isFinite(usd) || usd <= 0 || usd > 1e7) return { error: "usd must be a positive amount up to 10,000,000" };
  if (intent.leverage != null && (!Number.isFinite(Number(intent.leverage)) || Number(intent.leverage) < 1 || Number(intent.leverage) > 1000))
    return { error: "leverage must be at least 1" };
  const leverage = intent.leverage == null ? 1 : Number(intent.leverage);
  if (intent.kind != null && !["perp", "spot", "prediction"].includes(intent.kind)) return { error: 'kind must be "perp", "spot" or "prediction"' };
  if (intent.minutes != null && ![5, 15].includes(Number(intent.minutes))) return { error: "minutes must be 5 or 15" };
  if (intent.venue != null && !["phoenix-perp", "jupiter-perps", "pacifica-perp"].includes(intent.venue))
    return { error: 'venue, when given, must be "phoenix-perp", "jupiter-perps" or "pacifica-perp"' };
  if (intent.mint != null) { try { new PublicKey(intent.mint); } catch { return { error: "mint must be a Solana mint address" }; } }
  const kind = intent.kind ?? (intent.minutes != null ? "prediction" : side === "buy" || side === "sell" ? "spot" : "perp");
  return { asset, side, usd, leverage, kind, minutes: intent.minutes == null ? null : Number(intent.minutes), venue: intent.venue ?? null, mint: intent.mint ?? null };
}

/** Why Phoenix can't take this perp, or the row it can. */
function phoenixFor(ctx, names, side, usd, leverage) {
  const m = findRow(ctx.phoenix, names, "market");
  if (!m) return { reason: `Phoenix doesn't list ${names[0]}${sourceDown(ctx, "phoenix")}` };
  if (m.status !== "active") return { reason: `Phoenix ${m.market} is ${m.status}` };
  if (m.isolatedOnly) return { reason: `Phoenix ${m.market} is isolated-margin only` };
  if (!(m.markPrice > 0)) return { reason: `Phoenix ${m.market} has no mark price` };
  const notional = usd * leverage, lots = Math.floor(notional / m.markPrice * 10 ** m.baseLotsDecimals);
  if (lots < 1) return { reason: `${usd2(notional)} USD is below one Phoenix ${m.market} base lot (${usd2(m.markPrice / 10 ** m.baseLotsDecimals)} USD)` };
  const tiers = m.leverageTiers ?? [{ maxLeverage: m.maxLeverage, maxSizeBaseLots: Number.MAX_SAFE_INTEGER }];
  const tier = tiers.find(t => lots <= Number(t.maxSizeBaseLots));
  if (!tier) return { reason: `${usd2(notional)} USD is above Phoenix ${m.market}'s largest size tier` };
  if (leverage > tier.maxLeverage) return { reason: `${leverage}x is above Phoenix ${m.market}'s ${tier.maxLeverage}x for this size` };
  return { row: m, lots, notional, side };
}
function jupiterPerpsFor(ctx, asset, leverage) {
  if (!JUPITER_PERPS.includes(asset)) return { reason: `Jupiter Perps lists only ${JUPITER_PERPS.join(", ")}` };
  const m = (ctx.jupiterPerps ?? []).find(r => r.market === asset);
  if (m && leverage > m.maxLeverage) return { reason: `${leverage}x is above Jupiter Perps ${asset}'s ${m.maxLeverage}x maximum` };
  return { row: m ?? null };
}
function pacificaFor(ctx, names, leverage, notional) {
  const m = findRow(ctx.pacifica, names, "symbol");
  if (!m) return { reason: `Pacifica doesn't list ${names[0]}${sourceDown(ctx, "pacifica")}` };
  if (leverage > m.maxLeverage) return { reason: `${leverage}x is above Pacifica ${m.symbol}'s ${m.maxLeverage}x maximum` };
  if (notional < m.minOrderUsd) return { reason: `${usd2(notional)} USD is under Pacifica's ${m.minOrderUsd} USD minimum order` };
  if (m.maxOrderUsd && notional > m.maxOrderUsd) return { reason: `${usd2(notional)} USD is above Pacifica ${m.symbol}'s ${m.maxOrderUsd} USD maximum order` };
  return { row: m };
}
function spotMint(ctx, i) {
  if (i.mint) return { mint: new PublicKey(i.mint).toBase58(), basis: "the mint the intent pinned" };
  const mint = ctx.spotMints?.[i.asset];
  if (!mint) return { reason: `no Jupiter-verified ${i.asset} token${sourceDown(ctx, "spot")}` };
  return { mint, basis: "Jupiter-verified mint, deepest liquidity for this ticker" };
}

const phoenixRoute = (p, i, basis) => ({ venue: "phoenix-perp", basis, symbol: p.row.market, side: p.side, collateralUsd: i.usd, leverage: i.leverage,
  notionalUsd: p.notional, markPrice: p.row.markPrice, approxLots: String(p.lots), takerFeeRate: p.row.takerFeeRate, estFeeUsd: p.notional * p.row.takerFeeRate });
const jupiterPerpsRoute = (i, side, j, basis) => ({ venue: "jupiter-perps", basis, symbol: i.asset, side, collateralUsd: i.usd, leverage: i.leverage,
  notionalUsd: i.usd * i.leverage, markPrice: j.row?.markPrice ?? null, maxLeverage: j.row?.maxLeverage ?? null });
const pacificaRoute = (i, side, p, basis) => ({ venue: "pacifica-perp", basis, symbol: p.row.symbol, side, collateralUsd: i.usd, leverage: i.leverage,
  notionalUsd: i.usd * i.leverage, lotSize: p.row.lotSize, minOrderUsd: p.row.minOrderUsd, maxLeverage: p.row.maxLeverage, isolatedOnly: p.row.isolatedOnly });
const spotRoute = (i, side, s, basis) => ({ venue: "jupiter-spot", basis, symbol: i.asset, mint: s.mint, side, usd: i.usd, notionalUsd: i.usd,
  inputMint: side === "buy" ? USDC : s.mint, outputMint: side === "buy" ? s.mint : USDC, mintBasis: s.basis });

/** The venue for one intent (see the table at the top). Pure. */
export function routeIntent(intent, ctx = {}) {
  const i = normalizeIntent(intent);
  if (i.error) return refuse(i.error);
  const now = ctx.now ?? Date.now();
  const names = namesOf(i.asset);

  if (i.kind === "prediction") {
    if (!PREDICTION_ASSETS.includes(i.asset)) return refuse(`Jupiter Prediction runs Up/Down rounds for ${PREDICTION_ASSETS.join(" and ")} only`);
    if (!i.minutes) return refuse("a prediction needs minutes: 5 or 15");
    if (i.leverage !== 1) return refuse("a prediction has no leverage");
    if (i.usd < PREDICTION_MIN_USD) return refuse(`a Jupiter Prediction order needs at least ${PREDICTION_MIN_USD} USDC`);
    const up = i.side === "long" || i.side === "buy";
    const r = (ctx.rounds ?? []).filter(x => x.asset === i.asset && x.minutes === i.minutes && x.closesAt > now + 30_000).sort((a, b) => a.closesAt - b.closesAt)[0];
    if (!r) return refuse(`no live ${i.asset} ${i.minutes}-minute Up/Down round with 30+ s left${sourceDown(ctx, "rounds")}`);
    const priceUsd = up ? r.upPriceUsd : r.downPriceUsd;
    return { venue: "jupiter-prediction", basis: `the live ${i.minutes}-minute ${i.asset} Up/Down round: "${up ? "Up" : "Down"}" settles on Chainlink at the window's start`,
      asset: i.asset, minutes: i.minutes, market: r.market, marketId: up ? r.upOutcome : r.downOutcome, outcome: up ? "up" : "down", title: r.title ?? null,
      depositUsd: i.usd, notionalUsd: i.usd, priceUsd: priceUsd ?? null, estShares: priceUsd > 0 ? i.usd / priceUsd : null, opensAt: r.opensAt, closesAt: r.closesAt };
  }

  if (i.kind === "spot") {
    if (i.side === "short") return refuse("spot can't short: sell tokens you hold, or ask for a perp");
    if (i.leverage !== 1) return refuse("spot has no leverage: ask for a perp");
    if (i.asset === "USDC" && !i.mint) return refuse("USDC is the quote currency");
    const side = i.side === "long" ? "buy" : i.side;
    const s = spotMint(ctx, i);
    if (s.reason) return refuse(s.reason);
    return spotRoute(i, side, s, `Jupiter spot ${side} of ${usd2(i.usd)} USD (Swap API v2, Metis routing)`);
  }

  // perps
  const side = i.side === "buy" ? "long" : i.side === "sell" ? "short" : i.side;
  const notional = i.usd * i.leverage, metal = !!METALS[i.asset];
  const why = [];
  if (i.venue === "jupiter-perps") {
    const j = jupiterPerpsFor(ctx, i.asset, i.leverage);
    return j.reason ? refuse(j.reason) : jupiterPerpsRoute(i, side, j, "Jupiter Perps, as asked");
  }
  if (i.venue === "pacifica-perp") {
    const p = pacificaFor(ctx, names, i.leverage, notional);
    return p.reason ? refuse(p.reason) : pacificaRoute(i, side, p, "Pacifica perps, as asked");
  }
  const ph = phoenixFor(ctx, names, side, i.usd, i.leverage);
  if (ph.row) return phoenixRoute(ph, i, `Phoenix ${ph.row.market} cross-margin perp, on-chain order book (${usd2(ph.row.takerFeeRate * 1e4)} bps taker)`);
  if (i.venue === "phoenix-perp") return refuse(ph.reason);
  why.push(ph.reason);

  const j = jupiterPerpsFor(ctx, i.asset, i.leverage);
  if (!j.reason) return jupiterPerpsRoute(i, side, j, `Jupiter Perps (${ph.reason})`);
  if (JUPITER_PERPS.includes(i.asset)) why.push(j.reason);

  if (!metal && side === "long" && i.leverage === 1) {
    const s = spotMint(ctx, i);
    if (s.mint) return spotRoute(i, "buy", s, `an unlevered long is the token itself: Jupiter spot buy (${ph.reason})`);
    why.push(s.reason);
  }
  if (side === "short" || metal || i.leverage > 1) {
    const p = pacificaFor(ctx, names, i.leverage, notional);
    if (p.row) return pacificaRoute(i, side, p, `Pacifica perps, off-chain book settled on Solana (${ph.reason})`);
    why.push(p.reason);
  }
  return refuse([...new Set(why)].join("; "));
}

// ---------------------------------------------------------------------------------------------------------------
// Live rows and builds (network). Mainnet reads use XORR_MAINNET_RPC, then PHOENIX_RPC / SOLANA_RPC, then the public
// endpoint; the URL is never printed.

let connCache;
export async function mainnetConnection() {
  const endpoint = process.env.XORR_MAINNET_RPC || process.env.PHOENIX_RPC || process.env.SOLANA_RPC || "https://api.mainnet-beta.solana.com";
  if (connCache?.endpoint === endpoint) return connCache.promise;
  const promise = (async () => {
    const c = new Connection(endpoint, { commitment: "confirmed", disableRetryOnRateLimit: true, fetch: (u, o) => fetch(u, { ...o, signal: AbortSignal.timeout(20000) }) });
    if ((await c.getGenesisHash()) !== MAINNET) throw new Error("the venue router needs a Solana mainnet RPC (XORR_MAINNET_RPC)");
    return c;
  })();
  connCache = { endpoint, promise };
  promise.catch(() => { if (connCache?.promise === promise) connCache = null; });
  return promise;
}

let verifiedCache;
/** Jupiter's verified token list as ticker -> mint (deepest liquidity per ticker, leading "$" dropped). */
export async function verifiedSpotMints() {
  if (verifiedCache && Date.now() - verifiedCache.at < 3600000) return verifiedCache.value;
  const r = await fetch("https://lite-api.jup.ag/tokens/v2/tag?query=verified", { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`Jupiter verified tokens HTTP ${r.status}`);
  const rows = await r.json();
  if (!Array.isArray(rows)) throw new Error("Jupiter verified tokens: unexpected response");
  const best = {};
  for (const t of rows) {
    const sym = String(t.symbol || "").toUpperCase().replace(/^\$/, "");
    if (!sym || !t.id) continue;
    if (!best[sym] || (t.liquidity ?? 0) > best[sym].liquidity) best[sym] = { mint: t.id, liquidity: t.liquidity ?? 0 };
  }
  const value = Object.fromEntries(Object.entries(best).map(([k, v]) => [k, v.mint]));
  verifiedCache = { at: Date.now(), value };
  return value;
}

let ctxCache;
/** The live rows routeIntent needs. A source that fails leaves its rows empty and its error in `errors`, so a refusal
 * names it. Cached 15 s. */
export async function liveContext({ fresh = false } = {}) {
  if (!fresh && ctxCache && Date.now() - ctxCache.at < 15000) return ctxCache.promise;
  const promise = (async () => {
    const [{ perpMarkets }, pac, jv, jp] = await Promise.all([import("./chains/phoenix.mjs"), import("./chains/pacifica.mjs"),
      import("./chains/jupiter-venue.mjs"), import("./chains/jupperps.mjs")]);
    const sources = {
      phoenix: perpMarkets().then(rows => rows.map(m => ({ market: m.market, status: m.status, isolatedOnly: !!m.isolatedOnly, markPrice: m.markPrice,
        maxLeverage: m.maxLeverage, leverageTiers: m.leverageTiers, baseLotsDecimals: m.baseLotsDecimals, takerFeeRate: m.takerFeeRate, assetClass: m.assetClass }))),
      pacifica: pac.markets(),
      rounds: jv.upDownRounds(),
      jupiterPerps: jp.perpMarkets().then(rows => rows.map(m => ({ market: m.market, markPrice: m.markPrice, maxLeverage: m.maxLeverage }))),
      spot: verifiedSpotMints(),
    };
    const keys = Object.keys(sources), settled = await Promise.allSettled(Object.values(sources));
    const ctx = { now: Date.now(), errors: {} };
    settled.forEach((s, n) => {
      const k = keys[n];
      if (s.status === "rejected") ctx.errors[k] = String(s.reason?.message || s.reason).slice(0, 200);
      const v = s.status === "fulfilled" ? s.value : k === "spot" ? {} : [];
      ctx[k === "spot" ? "spotMints" : k] = v;
    });
    return ctx;
  })();
  ctxCache = { at: Date.now(), promise };
  promise.catch(() => { if (ctxCache?.promise === promise) ctxCache = null; });
  return promise;
}

function ownerKey(owner) {
  if (!owner) throw Object.assign(new Error("owner (the signing wallet's public key) is required"), { status: 400 });
  let k;
  try { k = new PublicKey(owner); } catch { throw Object.assign(new Error("owner must be a Solana public key"), { status: 400 }); }
  if (!PublicKey.isOnCurve(k.toBytes())) throw Object.assign(new Error("owner must be an on-curve wallet public key"), { status: 400 });
  return k.toBase58();
}
/** simulateTransaction on mainnet with signature checks off: the programs run on live accounts, nothing is sent. */
export async function simulateOnMainnet(connection, tx) {
  if ((await connection.getGenesisHash()) !== MAINNET) throw new Error("simulation needs a mainnet RPC");
  const r = await connection.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" });
  return { ok: !r.value.err, err: r.value.err ?? null, unitsConsumed: r.value.unitsConsumed ?? null, slot: r.context.slot,
    logTail: (r.value.logs ?? []).filter(l => /Program log:|failed|error/i.test(l)).slice(-6) };
}
const b64 = tx => Buffer.from(tx.serialize()).toString("base64");
const fundsShort = sim => !sim.ok && sim.logTail.some(l => /insufficient (funds|lamports)/i.test(l));
const setupOf = e => (String(e?.message).startsWith("Setup required:") ? String(e.message) : null);

/** Build the routed trade for `owner` (unsigned) and simulate it on mainnet where the venue allows. Never signs or
 * sends. A missing account or wallet answers `setupRequired` ("Setup required: ...") instead of pretending. */
export async function buildRouted(route, { owner, connection } = {}) {
  if (!route || !VENUES.includes(route.venue)) throw Object.assign(new Error("route must come from routeIntent"), { status: 400 });
  if (route.venue === "refuse") return { venue: "refuse", signing: null, quote: null, notionalUsd: 0, feeUsd: null, reason: route.reason, setupRequired: null };
  owner = ownerKey(owner);
  const conn = connection ?? await mainnetConnection();

  if (route.venue === "phoenix-perp") {
    const px = await import("./chains/phoenix-trade.mjs");
    const { perpQuote } = await import("./chains/phoenix.mjs");
    const quote = await perpQuote({ market: route.symbol, side: route.side, usd: route.collateralUsd, leverage: route.leverage });
    const status = await px.traderStatus(owner);
    if (!status.registered) {
      const reg = await px.buildRegister({ authority: owner });
      const { tx } = await px.transaction({ connection: conn, payer: owner, instructions: reg.instructions, budget: false });
      return { venue: route.venue, signing: "phoenix-register-first", unsignedTx: b64(tx), quote, notionalUsd: quote.notionalUsd, feeUsd: quote.fee,
        simulation: await simulateOnMainnet(conn, tx), traderPda: reg.traderPda,
        setupRequired: "Setup required: a Phoenix trader for this wallet: sign this register transaction (Phoenix co-signs it as onboarder through send-register-ixs), deposit USDC, then build the order again" };
    }
    const env = px.flightFromEnv();
    let flight = null, flightInfo = { builder: null, applied: false };
    if (env) {
      const b = await px.builderState(conn, env.builderAuthority);
      if (b?.active) { flight = env; flightInfo = { builder: env.builderAuthority, applied: true, feeBps: b.feeBps }; }
      else flightInfo = { builder: env.builderAuthority, applied: false, reason: "XORR_PHOENIX_BUILDER is not an active Flight builder on mainnet yet (register it once with registerBuilder); the order carries no builder" };
    }
    const o = await px.orderInstruction({ authority: owner, market: route.symbol, side: route.side, type: "market", usd: route.collateralUsd, leverage: route.leverage, flight });
    const { tx, microLamports } = await px.transaction({ connection: conn, payer: owner, instructions: [o.instruction], cuLimit: 1400000 });
    const takerFee = o.notionalUsd * o.takerFeeRate, builderFee = flightInfo.applied ? o.notionalUsd * flightInfo.feeBps / 1e4 : 0;
    return { venue: route.venue, signing: "wallet", unsignedTx: b64(tx), quote: { ...quote, limitPrice: o.limitPrice, baseUnits: o.baseUnits },
      notionalUsd: o.notionalUsd, feeUsd: takerFee + builderFee, fees: { phoenixTakerUsd: takerFee, flightBuilderUsd: builderFee }, flight: flightInfo,
      priorityMicroLamports: microLamports, simulation: await simulateOnMainnet(conn, tx),
      setupRequired: status.collateralUsd < route.collateralUsd ? `Setup required: Phoenix collateral is ${usd2(status.collateralUsd)} USD; deposit at least ${usd2(route.collateralUsd)} USDC first` : null };
  }

  if (route.venue === "jupiter-perps") {
    const jp = await import("./chains/jupperps.mjs");
    const quote = await jp.perpQuote({ market: route.symbol, side: route.side, usd: route.collateralUsd, leverage: route.leverage });
    let built;
    try { built = await jp.buildOpen({ owner, market: route.symbol, side: route.side, usd: route.collateralUsd, leverage: route.leverage }); }
    catch (e) {
      const s = setupOf(e);
      if (!s) throw e;
      return { venue: route.venue, signing: "jupiter-execute", quote, notionalUsd: quote.notionalUsd, feeUsd: quote.fee, setupRequired: s.replace("JUPPERPS_AUTHORITY", "this owner") };
    }
    const tx = VersionedTransaction.deserialize(Buffer.from(built.unsignedTx, "base64"));
    return { venue: route.venue, signing: built.submit === "jupiter-execute" ? "jupiter-execute" : "wallet", unsignedTx: built.unsignedTx, quote, notionalUsd: quote.notionalUsd,
      feeUsd: quote.fee, executeAction: built.action, simulation: await simulateOnMainnet(conn, tx), setupRequired: null };
  }

  if (route.venue === "jupiter-spot") {
    const jv = await import("./chains/jupiter-venue.mjs");
    let amount;
    if (route.side === "buy") amount = BigInt(Math.round(route.usd * 1e6));
    else {
      const p = await jv.tokenPrice(route.mint);
      amount = BigInt(Math.floor(route.usd / p.usdPrice * 10 ** p.decimals));
    }
    const s = await jv.spotSwap({ connection: conn, taker: owner, inputMint: route.inputMint, outputMint: route.outputMint, amount, slippageBps: 100 });
    const sim = await simulateOnMainnet(conn, s.tx);
    return { venue: route.venue, signing: "wallet", unsignedTx: b64(s.tx), notionalUsd: route.usd, feeUsd: null,
      feeBasis: "no Jupiter platform fee is requested on /swap/v2/build; pool fees and price impact are inside the quoted output",
      quote: { inputMint: s.inputMint, outputMint: s.outputMint, inAmount: s.inAmount.toString(), outAmount: s.outAmount.toString(), minOut: s.minOut.toString(),
        slippageBps: s.slippageBps, priceImpactPct: s.priceImpactPct, route: s.route },
      simulation: sim, setupRequired: !fundsShort(sim) ? null : `Setup required: this wallet must hold the swap's input (${route.side === "buy" ? `${usd2(route.usd)} USDC` : `${route.symbol} worth ${usd2(route.usd)} USD`}) plus SOL for fees` };
  }

  if (route.venue === "pacifica-perp") {
    const pac = await import("./chains/pacifica.mjs");
    const quote = await pac.quote({ symbol: route.symbol, side: route.side, usd: route.notionalUsd, lotSize: route.lotSize });
    const acct = await pac.account(owner);
    return { venue: route.venue, signing: "pacifica-signature", notionalUsd: quote.notionalUsd, feeUsd: null,
      feeBasis: "Pacifica's taker fee depends on the account's fee tier; not assumed", quote,
      order: { type: "create_market_order", data: pac.marketOrderData({ symbol: route.symbol, side: route.side, amount: quote.amount }), leverage: route.leverage,
        note: "Pacifica's leverage is a per-market account setting (update_leverage); the order is matched off-chain, so it is priced on the live book, not simulated" },
      simulation: null, account: acct ? { exists: true } : { exists: false },
      setupRequired: acct ? null : "Setup required: a Pacifica account for this wallet (Pacifica takes orders only after the wallet's first deposit)" };
  }

  // jupiter-prediction
  const jv = await import("./chains/jupiter-venue.mjs");
  let o;
  try { o = await jv.predictionOrder({ owner, marketId: route.marketId, depositUsd: route.depositUsd }); }
  catch (e) {
    if (!/insufficient|balance/i.test(String(e.message))) throw e;
    return { venue: route.venue, signing: "jupiter-execute", notionalUsd: route.depositUsd, feeUsd: null, quote: null,
      setupRequired: `Setup required: ${usd2(route.depositUsd)} USDC in this wallet (${String(e.message).slice(0, 160)})` };
  }
  const sim = await simulateOnMainnet(conn, o.tx);
  return { venue: route.venue, signing: "jupiter-execute", unsignedTx: o.unsignedTx, notionalUsd: route.depositUsd, feeUsd: o.feeUsd,
    quote: { round: route.title, outcome: route.outcome, marketId: route.marketId, closesAt: route.closesAt, contracts: o.contracts, orderCostUsd: o.orderCostUsd,
      payoutUsd: o.payoutUsd, maxPriceUsd: o.maxPriceUsd, positionPubkey: o.positionPubkey },
    execute: o.execution, simulation: sim,
    setupRequired: !fundsShort(sim) ? null : `Setup required: ${usd2(route.depositUsd)} USDC and SOL for fees in this wallet` };
}
