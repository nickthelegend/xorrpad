// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Jupiter route for a long-tail call: one hop on the DEX CoinGecko surfaced.
 *
 * quote(): Jupiter's quote API restricted to that pool's DEX with onlyDirectRoutes. The scout records which pool
 * Jupiter picked (routePlan[0].ammKey); once a call is raised its pool is pinned, so the ✓ fill trades that pool.
 * build(): Jupiter's swap-instructions API, compiled into an unsigned v0 transaction against the RPC in use.
 *   - mainnet-beta: Jupiter's address lookup tables are loaded from chain.
 *   - local fork (localfork.mjs): no lookup tables (theirs live at mainnet slots the fork never reached); every
 *     account the swap reads must already be on the fork, i.e. snapshotted by tools/localfork/dump-longtail.mjs.
 *     A pool that is not there is refused with that reason instead of failing on chain.
 * Never signs, never sends. */
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
const require = createRequire(import.meta.url);
const { Connection, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction, ComputeBudgetProgram } = require("@solana/web3.js");
import { localForkActive } from "../localfork.mjs";

const JUP = () => (process.env.JUPITER_API || "https://lite-api.jup.ag").replace(/\/+$/, "");
export const JUPITER_PROGRAM = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
/** The exact-in Jupiter v6 instructions the desk's swap inspector (clear-sign.mjs inspectTrade) lets a wallet sign. */
const EXACT_IN = new Map(["route", "shared_accounts_route", "route_v2", "shared_accounts_route_v2"]
  .map(n => [createHash("sha256").update(`global:${n}`).digest().subarray(0, 8).toString("hex"), n]));
/** The swap instruction's name if it is one of those four; otherwise throws before anything is built or shown. */
export function exactInRoute(swapInstruction) {
  const head = Buffer.from(swapInstruction?.data || "", "base64").subarray(0, 8).toString("hex");
  if (swapInstruction?.programId !== JUPITER_PROGRAM || !EXACT_IN.has(head))
    throw new Error(`Jupiter returned a swap the desk will not sign (${swapInstruction?.programId === JUPITER_PROGRAM ? `instruction ${head}` : `program ${swapInstruction?.programId}`}): only an exact-in route is signed`);
  return EXACT_IN.get(head);
}
export const WSOL = "So11111111111111111111111111111111111111112";
export const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const QUOTES = Object.freeze({ [WSOL]: { symbol: "SOL", decimals: 9 }, [USDC]: { symbol: "USDC", decimals: 6 } });

/** CoinGecko on-chain dex id -> Jupiter's route label (GET /swap/v1/program-id-to-label). */
export const DEX_LABELS = Object.freeze({
  pumpswap: "Pump.fun Amm", "pump-fun": "Pump.fun", raydium: "Raydium", "raydium-clmm": "Raydium CLMM",
  "raydium-cp": "Raydium CP", "raydium-cpmm": "Raydium CP", "raydium-launchlab": "Raydium Launchlab",
  orca: "Whirlpool", meteora: "Meteora DLMM", "meteora-dlmm": "Meteora DLMM", "meteora-damm-v2": "Meteora DAMM v2",
  "meteora-damm": "Meteora", "meteora-dbc": "Meteora DBC",
});
export const jupiterLabel = dex => DEX_LABELS[String(dex || "").toLowerCase()] || null;
const BUILTIN = new Set(["11111111111111111111111111111111", "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", "ComputeBudget111111111111111111111111111111", "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
  "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo", "SysvarRent111111111111111111111111111111111", "SysvarC1ock11111111111111111111111111111111",
  "Sysvar1nstructions1111111111111111111111111", "SysvarRecentB1ockHashes11111111111111111111", "So11111111111111111111111111111111111111112"]);

async function jup(path, init) {
  let r;
  try { r = await fetch(JUP() + path, { ...init, headers: { "content-type": "application/json", accept: "application/json", ...(init?.headers || {}) }, signal: AbortSignal.timeout(20_000) }); }
  catch (e) { throw new Error(`Jupiter ${path.split("?")[0]}: network error`); }
  const j = await r.json().catch(() => null);
  if (!r.ok || !j) throw new Error(`Jupiter ${path.split("?")[0]}: HTTP ${r.status}${j?.error ? ` (${j.error})` : ""}`);
  return j;
}

/** Quote a BUY (quote token -> long-tail token) or a SELL (the other way) through one pool. */
export async function quote({ pool, dex, inputMint, outputMint, amountRaw, slippageBps = 300 }) {
  const label = jupiterLabel(dex);
  if (!label) throw new Error(`no Jupiter route label for CoinGecko dex "${dex}"`);
  const q = await jup(`/swap/v1/quote?${new URLSearchParams({ inputMint, outputMint, amount: String(amountRaw), slippageBps: String(slippageBps),
    onlyDirectRoutes: "true", dexes: label, swapMode: "ExactIn" })}`);
  const hop = q.routePlan?.[0]?.swapInfo;
  if (!hop || q.routePlan.length !== 1) throw new Error(`Jupiter has no direct ${label} route for this pair`);
  // With a pool pinned (an accepted call re-quoting) the route must stay in that pool.
  if (pool && hop.ammKey !== pool) throw new Error(`Jupiter now routes through ${hop.ammKey.slice(0, 8)}…, not the pool the call was made on (${pool.slice(0, 8)}…)`);
  return { raw: q, label, inAmount: q.inAmount, outAmount: q.outAmount, otherAmountThreshold: q.otherAmountThreshold,
    impactPct: Number(q.priceImpactPct || 0) * 100, slippageBps: q.slippageBps, ammKey: hop.ammKey };
}

const ix = j => new TransactionInstruction({ programId: new PublicKey(j.programId),
  keys: j.accounts.map(a => ({ pubkey: new PublicKey(a.pubkey), isSigner: a.isSigner, isWritable: a.isWritable })), data: Buffer.from(j.data, "base64") });

/** Every account the swap instructions name (owner and the owner's own token accounts are created by setup). */
export function swapAccounts(si) {
  const all = [...(si.setupInstructions || []), si.swapInstruction, si.cleanupInstruction, ...(si.otherInstructions || [])].filter(Boolean);
  const keys = new Set();
  for (const j of all) { keys.add(j.programId); for (const a of j.accounts) keys.add(a.pubkey); }
  return [...keys];
}
/** Pinned so the swap is the plain exact-in `route` the inspector decodes: no shared accounts, no token ledger, and no
 * dynamic slippage (which would sign another slippage than the quote the owner approved). */
export async function swapInstructions(quoteRaw, owner) {
  return jup("/swap/v1/swap-instructions", { method: "POST", body: JSON.stringify({ quoteResponse: quoteRaw, userPublicKey: owner,
    wrapAndUnwrapSol: true, dynamicComputeUnitLimit: false, dynamicSlippage: false, useSharedAccounts: false, useTokenLedger: false }) });
}
/** Accounts that the owner's own setup creates, which a snapshot cannot hold: the owner, and token accounts
 * the setup instructions create (ATA create idempotent: account index 1). */
export function createdBySetup(si, owner) {
  const made = new Set([owner]);
  for (const j of si.setupInstructions || []) if (j.programId === "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL") made.add(j.accounts[1].pubkey);
  return made;
}

/** Unsigned v0 transaction for the RPC the executor will send to. */
export async function build(q, owner, { endpoint = process.env.SOLANA_RPC || "https://api.mainnet-beta.solana.com" } = {}) {
  if (!owner) throw new Error("Setup required: an owner wallet for the long-tail swap");
  const connection = new Connection(endpoint, "confirmed");
  const si = await swapInstructions(q.raw, owner);
  const route = exactInRoute(si.swapInstruction);
  const fork = localForkActive(endpoint);
  const ixs = [ComputeBudgetProgram.setComputeUnitLimit({ units: Math.min(1_400_000, Math.max(200_000, Number(si.computeUnitLimit) || 400_000)) }),
    ...(fork ? [] : [ComputeBudgetProgram.setComputeUnitPrice({ microLamports: Math.min(200_000, Math.round(((Number(si.prioritizationFeeLamports) || 0) * 1e6) / 400_000)) })]),
    ...(si.setupInstructions || []).map(ix), ix(si.swapInstruction), ...(si.cleanupInstruction ? [ix(si.cleanupInstruction)] : [])];
  let tables = [];
  if (fork) {
    const made = createdBySetup(si, owner);
    const need = swapAccounts(si).filter(k => !made.has(k) && !BUILTIN.has(k));
    const infos = await connection.getMultipleAccountsInfo(need.map(k => new PublicKey(k)));
    let missing = need.filter((_, i) => !infos[i]);
    // An account absent on mainnet too is one the swap creates (a user PDA, an uninitialised oracle): not a gap.
    if (missing.length) {
      const main = new Connection(process.env.XORR_MAINNET_READ_RPC || process.env.XORR_MAINNET_RPC || "https://api.mainnet-beta.solana.com", "confirmed");
      const there = await main.getMultipleAccountsInfo(missing.map(k => new PublicKey(k)));
      missing = missing.filter((_, i) => there[i]);
    }
    if (missing.length) throw new Error(`local fork: this pool is not in the fork's snapshot (${missing.length} accounts missing, e.g. ${missing[0].slice(0, 8)}…). Snapshot it with tools/localfork/dump-longtail.mjs and restart the fork.`);
  } else {
    tables = (await Promise.all((si.addressLookupTableAddresses || []).map(a => connection.getAddressLookupTable(new PublicKey(a)).then(r => r.value)))).filter(Boolean);
  }
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const message = new TransactionMessage({ payerKey: new PublicKey(owner), recentBlockhash: blockhash, instructions: ixs }).compileToV0Message(tables);
  const tx = new VersionedTransaction(message);
  const bytes = tx.serialize();
  if (bytes.length > 1232) throw new Error(`long-tail swap transaction is ${bytes.length} bytes (limit 1232)`);
  return { unsignedTx: Buffer.from(bytes).toString("base64"), lastValidBlockHeight, cluster: "mainnet-beta", signWith: owner, fork, route,
    accounts: swapAccounts(si).length, note: "unsigned: the desk's session wallet signs it only after ✓ on the pad" };
}
