// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Phoenix Perps trading path: register a trader (Phoenix's no-referral onboarding route),
 * deposit USDC, place market / limit / post-only orders, close reduce-only, withdraw.
 * Everything here BUILDS unsigned transactions; the caller's wallet signs. `simulate()` runs a
 * built transaction against mainnet RPC with signature checks off, which is how the dry run
 * proves the instructions without money. */
import { createPhoenixClient, Side, OrderFlags, baseLotsToBaseUnits, baseUnitsToBaseLotsWithMarketParams, flight as Flight } from "@ellipsis-labs/rise";
import { PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction, ComputeBudgetProgram } from "@solana/web3.js";
import { API, PROGRAM, perpMarkets, perpQuote, simulationConnection } from "./phoenix.mjs";

export const USDC_DECIMALS = 6;
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";

/** Phoenix Flight, the builder-code proxy program: an order routed with a builder authority pays that builder its
 * fee (bps, set once with registerBuilder) on top of Phoenix's taker fee, into the builder's own Phoenix trader
 * account, in the fill transaction (docs.phoenix.trade/builder-codes). */
export const FLIGHT_PROGRAM = new PublicKey("F1ightu9cujFYo34k9CabifLrJT8qzfDVM2Q7BqhJn2W");

/** The desk's Flight builder from XORR_PHOENIX_BUILDER (a public address; absent = orders carry no builder). */
export function flightFromEnv(env = process.env) {
  const v = env.XORR_PHOENIX_BUILDER;
  if (!v) return null;
  let key;
  try { key = new PublicKey(v); } catch { throw new Error("XORR_PHOENIX_BUILDER must be a Solana public address"); }
  if (!PublicKey.isOnCurve(key.toBytes())) throw new Error("XORR_PHOENIX_BUILDER must be an on-curve wallet address");
  return { builderAuthority: key.toBase58() };
}
/** `flight` undefined = the env builder; null/false = no builder; { builderAuthority, feeBpsOverride? } = that one. */
function resolveFlight(flight) {
  if (flight === undefined) return flightFromEnv();
  if (!flight) return null;
  return { builderAuthority: new PublicKey(flight.builderAuthority).toBase58(), feeBpsOverride: flight.feeBpsOverride ?? null };
}

function client(flight) {
  return createPhoenixClient({ apiUrl: API, phoenixEnv: "prod", programAddress: PROGRAM.toBase58(),
    auth: false, ws: false, exchangeMetadata: { stream: false, rpc: { enabled: false } },
    timeout: 20000, rateLimitRetry: false, rateLimitCooldown: false,
    ...(flight ? { flight: { builderAuthority: flight.builderAuthority, feeBpsOverride: flight.feeBpsOverride ?? null } } : {}) });
}
async function using(fn, flight) { const c = client(flight); try { return await fn(c); } finally { c.dispose(); } }

const ALLOWED_PROGRAMS = new Set([PROGRAM.toBase58(), FLIGHT_PROGRAM.toBase58(),
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  "11111111111111111111111111111111", "ComputeBudget111111111111111111111111111111"]);
/** Kit-style instruction (programAddress, accounts[role], data) to web3.js. Only Phoenix, Ember, Flight
 * (builder codes) and the SPL/ATA/system programs are accepted, so a changed API cannot slip another program in. */
export function web3(ix, { ember } = {}) {
  const programId = ix.programAddress ?? ix.programId;
  if (!ALLOWED_PROGRAMS.has(programId) && programId !== ember) throw new Error(`unexpected program in a Phoenix instruction: ${programId}`);
  const keys = ix.keys
    ? ix.keys.map(k => ({ pubkey: new PublicKey(k.pubkey), isSigner: !!k.isSigner, isWritable: !!k.isWritable }))
    : ix.accounts.map(a => ({ pubkey: new PublicKey(a.address), isSigner: !!(a.role & 2), isWritable: !!(a.role & 1) }));
  return new TransactionInstruction({ programId: new PublicKey(programId), keys, data: Buffer.from(ix.data) });
}

export function usdcUnits(usd) {
  const n = Number(usd);
  if (!Number.isFinite(n) || n <= 0 || n > 1e7) throw new Error("USDC amount must be positive");
  return BigInt(Math.round(n * 10 ** USDC_DECIMALS));
}

/** Phoenix's documented no-referral onboarding (rise examples/10-builder-onboarding-tx.ts):
 * the API returns register + onboard instructions; the fee payer signs; `sendRegister` posts it and
 * Phoenix co-signs with its onboarder key, simulates and sends. */
export async function buildRegister({ authority, feePayer = authority, maxPositions = 32 }) {
  const body = { traderAuthority: new PublicKey(authority).toBase58(), txFeePayer: new PublicKey(feePayer).toBase58(), maxPositions };
  const r = await fetch(`${API}/v1/exchange/build-register-ixs`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  const text = await r.text();
  if (!r.ok) throw new Error(`Phoenix build-register-ixs HTTP ${r.status}: ${text.slice(0, 300)}`);
  const b = JSON.parse(text);
  const exchange = await exchangeKeys();
  const instructions = b.instructions.map(i => web3(i, exchange));
  return { ...body, instructions, traderPda: b.traderPda, traderOnboarder: b.traderOnboarder, includeRegisterTrader: b.includeRegisterTrader,
    signers: [...new Set(b.instructions.flatMap(i => i.keys.filter(k => k.isSigner).map(k => k.pubkey)))] };
}
export async function sendRegister({ transaction, authority, feePayer = authority, maxPositions = 32 }) {
  const r = await fetch(`${API}/v1/exchange/send-register-ixs`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ transaction, traderAuthority: authority, txFeePayer: feePayer, maxPositions, traderPdaIndex: 0, traderSubaccountIndex: 0 }),
    signal: AbortSignal.timeout(60000) });
  const text = await r.text();
  if (!r.ok) throw new Error(`Phoenix send-register-ixs HTTP ${r.status}: ${text.slice(0, 400)}`);
  return JSON.parse(text);
}

let keysCache;
/** Exchange addresses from Phoenix's snapshot (Ember converts USDC 1:1 into Phoenix's PhUSD collateral mint). */
export async function exchangeKeys() {
  if (keysCache && Date.now() - keysCache.at < 300000) return keysCache.value;
  const r = await fetch(`${API}/v1/exchange/snapshot`, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`Phoenix exchange snapshot HTTP ${r.status}`);
  const s = (await r.json()).exchange;
  if (s.programId !== PROGRAM.toBase58()) throw new Error("unexpected Phoenix exchange deployment");
  const value = { ember: null, canonicalMint: s.canonicalMint, usdcMint: s.usdcMint, gated: !!s.gated, active: !!s.active,
    withdrawalsAvailable: s.withdrawalsAvailable !== false, withdrawQueue: s.withdrawQueue };
  value.ember = await using(async c => { await c.exchange.ready(); return (await c.ixs.buildEmberDeposit({ authority: PROGRAM.toBase58(), amount: 1n })).programAddress; });
  keysCache = { at: Date.now(), value };
  return value;
}

export async function depositInstructions({ authority, usd, traderPdaIndex = 0 }) {
  const ex = await exchangeKeys();
  return using(async c => {
    await c.exchange.ready();
    const r = await c.ixs.buildDepositIxs({ authority: new PublicKey(authority).toBase58(), amount: usdcUnits(usd), traderPdaIndex });
    return r.instructions.map(i => web3(i, ex));
  });
}
export async function withdrawInstructions({ authority, usd, units, traderPdaIndex = 0 }) {
  const ex = await exchangeKeys();
  return using(async c => {
    await c.exchange.ready();
    const r = await c.ixs.buildWithdrawIxs({ authority: new PublicKey(authority).toBase58(), amount: units ?? usdcUnits(usd), traderPdaIndex });
    return r.instructions.map(i => web3(i, ex));
  });
}

const SIDE = { buy: "long", long: "long", sell: "short", short: "short" };
/** One order instruction. type: market (IOC with a price limit from the live book + slippage),
 * limit, or post (post-only, never takes). Size is in base lots (`lots`) or USD notional (`usd`).
 * `flight`: undefined routes through the env builder (XORR_PHOENIX_BUILDER), null sends no builder. */
export async function orderInstruction({ authority, market, side, type = "market", lots, usd, leverage = 1, price, slippageBps = 100,
  reduceOnly = false, traderPdaIndex = 0, subaccountIndex = 0, flight }) {
  const builder = resolveFlight(flight);
  side = SIDE[side];
  if (!side) throw new Error('side must be "buy" or "sell"');
  if (!["market", "limit", "post"].includes(type)) throw new Error("type must be market, limit or post");
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > 1000) throw new Error("slippageBps must be 0 to 1000");
  const m = (await perpMarkets()).find(x => x.market === String(market).toUpperCase());
  if (!m) throw new Error(`unknown Phoenix market: ${market}`);
  if (m.status !== "active" && !(m.status === "postOnly" && type === "post")) throw new Error(`Phoenix ${m.market} is ${m.status}`);
  if (m.isolatedOnly && subaccountIndex === 0) throw new Error(`Phoenix ${m.market} trades in an isolated subaccount only`);
  let baseUnits, limitPrice, quote = null;
  if (lots != null) {
    const n = BigInt(lots);
    if (n <= 0n) throw new Error("lots must be at least 1");
    baseUnits = baseLotsToBaseUnits(n, m.baseLotsDecimals);
  }
  if (type === "market") {
    quote = await perpQuote({ market: m.market, side, usd: usd ?? (baseUnits * m.markPrice) / leverage, leverage, ...(lots != null ? { lots } : {}) });
    baseUnits ??= quote.baseUnits;
    limitPrice = quote.worstPrice * (1 + (side === "long" ? 1 : -1) * slippageBps / 10000);
  } else {
    limitPrice = Number(price);
    if (!(limitPrice > 0)) throw new Error("limit and post-only orders need a price");
    baseUnits ??= (Number(usd) * leverage) / limitPrice;
  }
  if (!(baseUnits > 0)) throw new Error("order size rounds to zero");
  const decimals = m.baseLotsDecimals, size = baseUnits.toFixed(decimals);
  if (Number(size) <= 0) throw new Error("order size rounds below one base lot");
  return using(async c => {
    await c.exchange.ready();
    const orderFlags = reduceOnly ? OrderFlags.ReduceOnly : OrderFlags.None, phxSide = side === "long" ? Side.Bid : Side.Ask;
    const base = { authority: new PublicKey(authority).toBase58(), symbol: m.market, traderPdaIndex, traderSubaccountIndex: subaccountIndex };
    let ix;
    if (type === "market") {
      const orderPacket = await c.orderPackets.buildMarketOrderPacket({ symbol: m.market, side: phxSide, baseUnits: size, priceLimitUsd: String(limitPrice), orderFlags });
      ix = await c.ixs.buildPlaceMarketOrder({ ...base, orderPacket });
    } else {
      const limit = await c.orderPackets.buildLimitOrderPacket({ symbol: m.market, side: phxSide, priceUsd: String(limitPrice), baseUnits: size, orderFlags });
      ix = type === "limit" ? await c.ixs.buildPlaceLimitOrder({ ...base, orderPacket: limit })
        : await c.ixs.buildPlacePostOnlyOrder({ ...base, orderPacket: { side: limit.side, priceInTicks: limit.priceInTicks, numBaseLots: limit.numBaseLots,
          clientOrderId: 0n, slide: false, lastValidSlot: null, orderFlags, cancelExisting: false } });
    }
    return { instruction: web3(ix), market: m.market, side, type, baseUnits: Number(size), limitPrice, reduceOnly, quote,
      notionalUsd: Number(size) * (type === "market" ? quote.entryPrice : limitPrice), takerFeeRate: m.takerFeeRate,
      builder: builder?.builderAuthority ?? null };
  }, builder);
}
/** Reduce-only close of the trader's whole position in `market`, from a fresh (uncached) trader
 * snapshot, priced by walking the live book at that exact size. */
export async function closeInstruction({ authority, market, slippageBps = 100, traderPdaIndex = 0, flight }) {
  const status = await traderStatus(authority, traderPdaIndex);
  const p = status.positions.find(x => x.market === String(market).toUpperCase());
  if (!p) throw new Error(`no open Phoenix position in ${market}`);
  const lots = BigInt(p.baseLots), magnitude = lots < 0n ? -lots : lots;
  return orderInstruction({ authority, market: p.market, side: lots > 0n ? "sell" : "buy", type: "market", lots: magnitude,
    leverage: 1, slippageBps, reduceOnly: true, traderPdaIndex, subaccountIndex: p.subaccountIndex, flight });
}

/** Register `authority` as a Flight builder charging `feeBps` (1 to 100) on top of Phoenix's fee on every order
 * routed with it; the fees land in `authority`'s own Phoenix trader account. One-time; built here, signed by
 * `authority` in its own wallet. */
export async function registerBuilder(authority, feeBps) {
  if (!Number.isInteger(feeBps) || feeBps < 1 || feeBps > 100) throw new Error("feeBps must be a whole number from 1 to 100");
  return web3(await Flight.buildRegisterBuilderIx({ traderAuthority: new PublicKey(authority).toBase58(), feeBps: BigInt(feeBps), phoenixEnv: "prod" }));
}
/** A builder's Flight state read from chain: null when `authority` never registered as a builder. */
export async function builderState(connection, authority) {
  const address = await Flight.getFlightBuilderStateAddress(new PublicKey(authority).toBase58(), PROGRAM.toBase58());
  const a = await connection.getAccountInfo(new PublicKey(address));
  if (!a) return null;
  if (!a.owner.equals(FLIGHT_PROGRAM)) throw new Error("Flight builder state is not owned by the Flight program");
  const b = Flight.decodeBuilderState(a.data);
  return { address, authority: b.authorityKey, feeCollectorTrader: b.traderKey, active: b.isActive, feeBps: Number(b.feeBps) };
}

/** Base lots for a USD notional at the live mark, rounded down to the market's lot size. */
export async function lotsFor(market, notionalUsd) {
  const m = (await perpMarkets()).find(x => x.market === String(market).toUpperCase().replace(/-PERP$/, ""));
  if (!m) throw new Error(`unknown Phoenix market: ${market}`);
  if (!(m.markPrice > 0)) throw new Error(`Phoenix ${m.market} has no mark price`);
  if (!(Number(notionalUsd) > 0)) throw new Error("notionalUsd must be positive");
  const lots = baseUnitsToBaseLotsWithMarketParams(Number(notionalUsd) / m.markPrice, m);
  return { market: m.market, lots, baseUnits: baseLotsToBaseUnits(lots, m.baseLotsDecimals), markPrice: m.markPrice };
}
/** Walk the live Phoenix book for `lots` base lots on one side: average fill, worst level touched, notional and fee. */
export async function bookQuote({ market, side, lots }) {
  side = SIDE[side];
  if (!side) throw new Error('side must be "buy" or "sell"');
  const m = (await perpMarkets()).find(x => x.market === String(market).toUpperCase().replace(/-PERP$/, ""));
  if (!m) throw new Error(`unknown Phoenix market: ${market}`);
  const n = BigInt(lots);
  if (n <= 0n) throw new Error("lots must be at least 1");
  const units = baseLotsToBaseUnits(n, m.baseLotsDecimals);
  const book = await using(c => c.api.orderbook().getOrderbook(m.market, { includeSplines: true }));
  const levels = (side === "long" ? book.asks : book.bids).slice().sort((a, b) => side === "long" ? a[0] - b[0] : b[0] - a[0]);
  let left = units, cost = 0, worst = 0;
  for (const [p, size] of levels) {
    if (!(p > 0) || !(size > 0)) continue;
    const take = Math.min(left, size); cost += take * p; left -= take; worst = p;
    if (left <= Math.max(1e-12, units * 1e-12)) break;
  }
  if (left > Math.max(1e-12, units * 1e-12) || !worst) throw new Error("not enough live Phoenix order-book depth for this size");
  return { market: m.market, side, lots: n.toString(), baseUnits: units, entryPrice: cost / units, worstPrice: worst, notionalUsd: cost,
    takerFeeUsd: cost * m.takerFeeRate, takerFeeRate: m.takerFeeRate, markPrice: m.markPrice, slot: book.slot };
}

/** Phoenix trader readiness for an authority: uninitialized / registered, collateral (USD) and positions. */
export async function traderStatus(authority, traderPdaIndex = 0) {
  const state = await using(c => c.api.traders().getTraderStateSnapshot(new PublicKey(authority).toBase58(), { traderPdaIndex }));
  const subs = state.snapshot.subaccounts || [];
  return { authority, state: state.snapshot.capabilities.state, registered: state.snapshot.capabilities.state !== "uninitialized",
    collateralUsd: subs.reduce((n, s) => n + Number(s.collateral || 0), 0) / 1e6,
    positions: subs.flatMap(s => s.positions.filter(p => BigInt(p.basePositionLots)).map(p => ({ market: p.symbol, baseLots: p.basePositionLots, subaccountIndex: s.subaccountIndex }))),
    slot: state.slot };
}

/** A v0 transaction with a compute-unit limit and a priority fee from recent fees on its writable accounts. */
export async function transaction({ connection, payer, instructions, cuLimit = 600000, budget = true }) {
  if (!budget) {
    // Phoenix's register route takes the API's instructions as they are (rise example 10): no budget instructions.
    const latest = await connection.getLatestBlockhash("confirmed");
    const message = new TransactionMessage({ payerKey: new PublicKey(payer), recentBlockhash: latest.blockhash, instructions }).compileToV0Message();
    return { tx: new VersionedTransaction(message), latest, microLamports: 0, cuLimit: null };
  }
  const writable = [...new Set(instructions.flatMap(i => i.keys.filter(k => k.isWritable).map(k => k.pubkey.toBase58())))].slice(0, 128).map(k => new PublicKey(k));
  const fees = (await connection.getRecentPrioritizationFees({ lockedWritableAccounts: writable }).catch(() => [])).map(f => f.prioritizationFee).sort((a, b) => a - b);
  const microLamports = Math.min(200000, Math.max(1000, fees.length ? fees[Math.floor(fees.length * 0.75)] : 1000));
  const latest = await connection.getLatestBlockhash("confirmed");
  const message = new TransactionMessage({ payerKey: new PublicKey(payer), recentBlockhash: latest.blockhash,
    instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: cuLimit }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports }), ...instructions] }).compileToV0Message();
  return { tx: new VersionedTransaction(message), latest, microLamports, cuLimit };
}

/** simulateTransaction against mainnet with signature verification off: the program runs on live
 * accounts, nothing is signed or sent. */
export async function simulate(connection, tx) {
  if (await connection.getGenesisHash() !== MAINNET) throw new Error("Phoenix simulation needs a mainnet RPC");
  const r = await connection.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" });
  return { ok: !r.value.err, err: r.value.err, unitsConsumed: r.value.unitsConsumed, logs: r.value.logs, slot: r.context.slot };
}

export { simulationConnection, perpMarkets };
