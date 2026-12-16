// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Jupiter on Solana mainnet for the venue router (venue-route.mjs):
 *   - spot swaps through Swap API v2 `/swap/v2/build`: the quote plus raw Metis instructions, compiled here into a
 *     v0 transaction for the taker (so it also runs on a mainnet fork), and a buy-then-sell round trip in ONE
 *     transaction (the sell spends the buy's guaranteed minimum);
 *   - Jupiter Prediction: the live crypto "Up or Down" rounds (BTC/ETH, 5 and 15 minutes), an order built by Jupiter
 *     as an unsigned transaction, the execute relay for the owner-signed order, and the claim after resolution.
 * Keyless use is limited to about 0.5 requests a second, so every call is spaced (2.2 s); JUPITER_API_KEY, read by
 * name only, lifts that to 4 a second. Builds and reads only: nothing here signs, and only `predictionExecute`
 * forwards a transaction the owner already signed. Docs: developers.jup.ag/docs (swap/build, prediction/*). */
import { AddressLookupTableAccount, ComputeBudgetProgram, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { assertVenuePrograms } from "../clear-sign.mjs";

export const API = "https://api.jup.ag";
export const PRICE_API = "https://lite-api.jup.ag/price/v3";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const PREDICTION_MIN_USD = 5;
/** Programs a Jupiter swap build may contain: Jupiter v6 (Metis), SPL Token, Token-2022, ATA, System, Compute Budget. */
const SWAP_PROGRAMS = new Set(["JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4", "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb", "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", "11111111111111111111111111111111",
  "ComputeBudget111111111111111111111111111111"]);

const spacing = () => (process.env.JUPITER_API_KEY ? 250 : 2200);
let queue = Promise.resolve(), last = 0;
/** One Jupiter request at a time, spaced for the keyless rate limit. */
function jup(url, init = {}) {
  const run = queue.then(async () => {
    const wait = last + spacing() - Date.now();
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    last = Date.now();
    const key = process.env.JUPITER_API_KEY;
    const r = await fetch(url.startsWith("http") ? url : `${API}${url}`, { ...init,
      headers: { "content-type": "application/json", ...(key ? { "x-api-key": key } : {}), ...(init.headers || {}) },
      signal: AbortSignal.timeout(20000) });
    const text = await r.text();
    if (r.status === 429) throw Object.assign(new Error(`Jupiter rate limit (HTTP 429) on ${url.split("?")[0]}: wait, or set JUPITER_API_KEY`), { status: 429 });
    if (!r.ok) throw Object.assign(new Error(`Jupiter ${url.split("?")[0]} HTTP ${r.status}: ${text.slice(0, 300)}`), { status: r.status >= 500 ? 502 : 400 });
    return JSON.parse(text);
  });
  queue = run.catch(() => {});
  return run;
}

const ix = i => {
  if (!SWAP_PROGRAMS.has(i.programId)) throw new Error(`unexpected program in a Jupiter swap build: ${i.programId}`);
  return new TransactionInstruction({ programId: new PublicKey(i.programId), data: Buffer.from(i.data, "base64"),
    keys: i.accounts.map(a => ({ pubkey: new PublicKey(a.pubkey), isSigner: !!a.isSigner, isWritable: !!a.isWritable })) });
};
const luts = b => Object.entries(b.addressesByLookupTableAddress ?? {}).map(([key, addrs]) => new AddressLookupTableAccount({ key: new PublicKey(key),
  state: { deactivationSlot: BigInt("18446744073709551615"), lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, addresses: addrs.map(a => new PublicKey(a)) } }));
const body = b => [...(b.setupInstructions ?? []).map(ix), ix(b.swapInstruction), ...(b.cleanupInstruction ? [ix(b.cleanupInstruction)] : []), ...(b.otherInstructions ?? []).map(ix)];
const labels = b => (b.routePlan ?? []).map(r => r.swapInfo?.label ?? r.label).filter(Boolean);

function amountOf(v) {
  const n = BigInt(v);
  if (n <= 0n) throw new Error("swap amount must be positive");
  return n;
}
/** Swap API v2 build: quote + raw instructions (Metis routing; no Jupiter platform fee is requested). */
export async function buildSwap({ taker, inputMint, outputMint, amount, slippageBps = 100, maxAccounts }) {
  if (!Number.isInteger(slippageBps) || slippageBps < 1 || slippageBps > 1000) throw new Error("slippageBps must be 1 to 1000");
  const q = new URLSearchParams({ inputMint: new PublicKey(inputMint).toBase58(), outputMint: new PublicKey(outputMint).toBase58(),
    amount: amountOf(amount).toString(), slippageBps: String(slippageBps), taker: new PublicKey(taker).toBase58(), ...(maxAccounts ? { maxAccounts: String(maxAccounts) } : {}) });
  return jup(`/swap/v2/build?${q}`);
}

/** Serialized size, or Infinity when the message doesn't fit a transaction at all. */
function sizeOf(tx) { try { return tx.serialize().length; } catch { return Infinity; } }
const MAX_TX = 1232, ACCOUNT_STEPS = [undefined, 40, 28, 20];

/** One swap as a v0 transaction for `taker` (fee payer and signer). Jupiter's route can exceed Solana's 1232-byte
 * limit, so a route that doesn't fit is rebuilt with fewer accounts (maxAccounts 40, 28, 20). */
export async function spotSwap({ connection, taker, inputMint, outputMint, amount, slippageBps = 100 }) {
  for (const maxAccounts of ACCOUNT_STEPS) {
    const b = await buildSwap({ taker, inputMint, outputMint, amount, slippageBps, maxAccounts });
    const instructions = [...(b.computeBudgetInstructions ?? []).map(ix), ...body(b)];
    if (!instructions.some(i => i.programId.equals(ComputeBudgetProgram.programId))) instructions.unshift(ComputeBudgetProgram.setComputeUnitLimit({ units: 800_000 }));
    const latest = await connection.getLatestBlockhash("confirmed");
    const message = new TransactionMessage({ payerKey: new PublicKey(taker), recentBlockhash: latest.blockhash, instructions }).compileToV0Message(luts(b));
    const tx = new VersionedTransaction(message), bytes = sizeOf(tx);
    if (bytes > MAX_TX) continue;
    return { tx, bytes, maxAccounts: maxAccounts ?? null, latest, inputMint: b.inputMint, outputMint: b.outputMint, inAmount: BigInt(b.inAmount), outAmount: BigInt(b.outAmount),
      minOut: BigInt(b.otherAmountThreshold), slippageBps: b.slippageBps, priceImpactPct: Number(b.priceImpactPct ?? 0), route: labels(b) };
  }
  throw new Error(`no Jupiter route for this swap fits one ${MAX_TX}-byte transaction, even at 20 accounts`);
}

/** Buy `mint` with `usdc` (6-dp units) then sell the buy's guaranteed minimum back to USDC, in ONE transaction: the
 * open and the close of a spot position proven together against live pools (each leg limited to 24, then 16, 12 accounts). */
export async function spotRoundTrip({ connection, taker, mint, usdc, slippageBps = 100 }) {
  for (const maxAccounts of [24, 16, 12]) {
    const buy = await buildSwap({ taker, inputMint: USDC_MINT, outputMint: mint, amount: usdc, slippageBps, maxAccounts });
    const minOut = BigInt(buy.otherAmountThreshold);
    const sell = await buildSwap({ taker, inputMint: mint, outputMint: USDC_MINT, amount: minOut, slippageBps, maxAccounts });
    const instructions = [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 10_000 }), ...body(buy), ...body(sell)];
    const latest = await connection.getLatestBlockhash("confirmed");
    const message = new TransactionMessage({ payerKey: new PublicKey(taker), recentBlockhash: latest.blockhash, instructions }).compileToV0Message([...luts(buy), ...luts(sell)]);
    const tx = new VersionedTransaction(message), bytes = sizeOf(tx);
    if (bytes > MAX_TX) continue;
    return { tx, latest, bytes, maxAccounts, buyOut: BigInt(buy.outAmount), boughtMin: minOut, sellOutUsdc: BigInt(sell.outAmount), route: [...labels(buy), ...labels(sell)] };
  }
  throw new Error(`no Jupiter round trip for this token fits one ${MAX_TX}-byte transaction, even at 12 accounts a leg`);
}

/** Jupiter's USD price and the mint's decimals (sizes a "sell $X of a token" swap). */
export async function tokenPrice(mint) {
  const id = new PublicKey(mint).toBase58();
  const d = await jup(`${PRICE_API}?ids=${id}`);
  const p = d[id];
  if (!p || !(Number(p.usdPrice) > 0) || !Number.isInteger(p.decimals)) throw new Error(`Jupiter has no USD price for ${id}`);
  return { mint: id, usdPrice: Number(p.usdPrice), decimals: p.decimals, liquidityUsd: p.liquidity ?? null };
}

/** The live Jupiter Prediction "Up or Down" rounds for BTC and ETH (5- and 15-minute clock windows; they settle on
 * Chainlink's price at the window's start). */
export async function upDownRounds() {
  const d = await jup("/prediction/v1/events?filter=live&category=crypto&includeMarkets=true");
  const events = d.data ?? d.events ?? d;
  if (!Array.isArray(events)) throw new Error("Jupiter Prediction events: unexpected response");
  const out = [];
  for (const e of events) {
    const tags = e.tags ?? [], title = e.metadata?.title ?? "";
    const minutes = tags.includes("5m") ? 5 : tags.includes("15m") ? 15 : 0;
    const asset = /^Bitcoin\b/i.test(title) ? "BTC" : /^Ethereum\b/i.test(title) ? "ETH" : null;
    if (!minutes || !asset || !/up or down/i.test(title)) continue;
    const up = e.markets?.find(m => /^up$/i.test(m.title)), down = e.markets?.find(m => /^down$/i.test(m.title));
    if (!up || !down || up.status !== "open" || down.status !== "open") continue;
    const closesAt = Number(up.closeTime) * 1000;
    const usd = v => (v == null ? null : Number(v) / 1e6);
    out.push({ market: e.eventId, asset, minutes, title, opensAt: closesAt - minutes * 60_000, closesAt, upOutcome: up.marketId, downOutcome: down.marketId,
      upPriceUsd: usd(up.pricing?.buyYesPriceUsd), downPriceUsd: usd(down.pricing?.buyYesPriceUsd), provider: up.provider ?? null });
  }
  return out.sort((a, b) => a.closesAt - b.closesAt);
}

/** Buy an outcome's YES shares with USDC (Jupiter's minimum is 5 USDC): Jupiter builds the unsigned transaction. */
export async function predictionOrder({ owner, marketId, depositUsd }) {
  const usd = Number(depositUsd);
  if (!(usd >= PREDICTION_MIN_USD) || usd > 1e6) throw new Error(`a Jupiter Prediction order needs at least ${PREDICTION_MIN_USD} USDC`);
  if (!/^[A-Za-z0-9-]{1,64}$/.test(String(marketId || ""))) throw new Error("invalid prediction marketId");
  const r = await jup("/prediction/v1/orders", { method: "POST", body: JSON.stringify({ ownerPubkey: new PublicKey(owner).toBase58(), marketId,
    isYes: true, isBuy: true, depositAmount: String(Math.round(usd * 1e6)), depositMint: USDC_MINT }) });
  const tx = VersionedTransaction.deserialize(Buffer.from(r.transaction, "base64"));
  if (!tx.message.staticAccountKeys.some(k => k.toBase58() === new PublicKey(owner).toBase58())) throw new Error("Jupiter Prediction order is not for this owner");
  if (tx.message.staticAccountKeys[0].toBase58() !== new PublicKey(owner).toBase58()) throw new Error("Jupiter Prediction order: the owner must pay the fee");
  // Jupiter Prediction programs plus the Jupiter swap it uses for the deposit; no approval or transfer of the owner's funds.
  assertVenuePrograms(tx, "jupiter-prediction", ["JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4"]);
  const o = r.order ?? {}, n = v => (v == null ? null : Number(v) / 1e6);
  return { tx, unsignedTx: r.transaction, order: o, execution: r.execution ?? null, requiredSigners: r.requiredSigners ?? null,
    contracts: o.contractsDecimal != null ? Number(o.contractsDecimal) : null, orderCostUsd: n(o.orderCostUsd), payoutUsd: n(o.payoutUsd),
    maxPriceUsd: n(o.maxBuyPriceUsd), feeUsd: n(o.estimatedTotalFeeUsd), positionPubkey: o.positionPubkey ?? null };
}

/** Forward an owner-signed prediction order to Jupiter's execute relay (Jupiter places it on the venue). */
export async function predictionExecute(signedTxBase64, context) {
  if (typeof signedTxBase64 !== "string" || !signedTxBase64) throw new Error("signedTransaction (base64) is required");
  return jup("/prediction/v1/execute", { method: "POST", body: JSON.stringify({ signedTransaction: signedTxBase64, context }) });
}
/** After the round resolves: the claim transaction for a winning position (unsigned; the owner signs it). */
export async function predictionClaim(owner, positionPubkey) {
  const r = await jup(`/prediction/v1/positions/${new PublicKey(positionPubkey).toBase58()}/claim`, { method: "POST",
    body: JSON.stringify({ ownerPubkey: new PublicKey(owner).toBase58() }) });
  return { tx: VersionedTransaction.deserialize(Buffer.from(r.transaction, "base64")), unsignedTx: r.transaction, execution:r.execution };
}

export async function predictionPositions(owner){
  owner=new PublicKey(owner).toBase58();
  const result=[];
  for(let start=0;;start+=100){
    const r=await jup("/prediction/v1/positions?"+new URLSearchParams({ownerPubkey:owner,start,end:start+100}));
    if(!Array.isArray(r.data))throw Error("Prediction positions unavailable");
    for(const p of r.data){
      if(p.ownerPubkey!==owner || !/^\d+$/.test(p.contractsMicro))throw Error("Prediction position changed");
      const shares=Number(p.contractsMicro)/1e6;
      if(!shares || p.claimed)continue;
      const usd=v=>v!=null && Number.isFinite(Number(v))?Number(v)/1e6:null;
      result.push({position:p.pubkey,market:p.marketId,name:[p.eventMetadata?.title,p.marketMetadata?.title].filter(Boolean).join(" / ") || p.marketId,side:p.isYes?"yes":"no",shares,
        avg:usd(p.avgPriceUsd),mark:usd(p.markPriceUsd),pnl:usd(p.pnlUsd),resolved:p.claimable===true || ["resolved","closed"].includes(p.marketMetadata?.status),claimable:p.claimable===true});
    }
    if(!r.pagination?.hasNext)return result;
    if(r.data.length!==100)throw Error("Incomplete prediction position page");
  }
}
