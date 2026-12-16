// What a badge order becomes for a given wallet: which token it pays with, how much, and the
// unsigned swap transaction. Reads the wallet's real balances first, so a wallet that can't pay
// gets a plain reason instead of a transaction that fails in the wallet.
import { PublicKey, VersionedTransaction, type AddressLookupTableAccount } from '@solana/web3.js';
import { quote, swapInstructions, type Quote } from './jupiter';
import { USDC, WSOL, bySym, fmtUnits, prices, type Market } from './markets';
import { rpc } from './rpc';
import { buildSwapTx, latestBlockhashInfo, lookupTables } from './tx';

export type Side = 'buy' | 'sell';

/** SOL the wallet keeps for fees and new token accounts (token-2022 accounts cost a little more rent). */
export const SOL_RESERVE = 15_000_000n; // 0.015 SOL

/** A trade the wallet can't make, with a reason a person can read. `code` names the empty-wallet cases. */
export class TradeRefusal extends Error {
  constructor(message: string, readonly code?: 'no-sol' | 'low-funds' | 'no-usdc') {
    super(message);
  }
}

export async function solBalance(owner: string): Promise<bigint> {
  const r = await rpc<{ value: number }>('getBalance', [owner, { commitment: 'confirmed' }]);
  return BigInt(r.value);
}

export async function tokenBalance(owner: string, mint: string): Promise<bigint> {
  const r = await rpc<{ value: { account: { data: { parsed: { info: { tokenAmount: { amount: string } } } } } }[] }>(
    'getTokenAccountsByOwner',
    [owner, { mint }, { encoding: 'jsonParsed', commitment: 'confirmed' }],
  );
  return r.value.reduce((s, a) => s + BigInt(a.account.data.parsed.info.tokenAmount.amount), 0n);
}

const toUnits = (usd: number, price: number, decimals: number) =>
  BigInt(Math.floor((usd / price) * 10 ** Math.min(decimals, 9))) * 10n ** BigInt(Math.max(0, decimals - 9));

export interface Plan {
  inputMint: string;
  outputMint: string;
  amount: bigint;
  pay: string; // "5 USDC" / "0.0841 SOL" / "0.0144 TSLAx"
  payWith: 'USDC' | 'SOL' | string;
}

/** Picks what the wallet pays with. Buys use USDC when it has enough, else SOL. */
export async function plan(market: Market, side: Side, usd: number, wallet: string, all = false, priceUsd?: number | null): Promise<Plan> {
  const px = await prices();
  const solPx = px.get(WSOL)?.usd;
  const mPx = px.get(market.mint)?.usd ?? priceUsd ?? undefined;
  // A buy is sized in USDC or by SOL's price, never by the token's own, so a long-tail token that
  // Jupiter's price API doesn't list (an XOR call) can still be bought.
  if (!solPx || (side === 'sell' && !all && !mPx)) throw new Error(`No live price for ${market.sym}`);

  const sol = await solBalance(wallet);
  if (sol < 5_000_000n) throw new TradeRefusal('This wallet needs a little SOL for fees', 'no-sol');

  if (side === 'buy') {
    const usdcNeed = BigInt(Math.round(usd * 1e6));
    if (market.mint !== USDC) {
      const usdc = await tokenBalance(wallet, USDC);
      if (usdc >= usdcNeed) {
        return { inputMint: USDC, outputMint: market.mint, amount: usdcNeed, pay: `${fmtUnits(usdcNeed, 6, 2)} USDC`, payWith: 'USDC' };
      }
    }
    if (market.mint === WSOL) throw new TradeRefusal(`Needs ${usd} USDC to buy SOL`, 'no-usdc');
    const lamports = toUnits(usd, solPx, 9);
    if (sol < lamports + SOL_RESERVE) throw new TradeRefusal(`Needs $${usd} of USDC or SOL`, 'low-funds');
    return { inputMint: WSOL, outputMint: market.mint, amount: lamports, pay: `${fmtUnits(lamports, 9, 4)} SOL`, payWith: 'SOL' };
  }

  // Sell: the market's token for USDC, at most what the wallet holds.
  if (market.mint === WSOL) {
    if (all) throw new TradeRefusal('Sell SOL by the dollar, not all of it');
    const lamports = toUnits(usd, solPx, 9);
    if (sol < lamports + SOL_RESERVE) throw new TradeRefusal('Not enough SOL to sell');
    return { inputMint: WSOL, outputMint: USDC, amount: lamports, pay: `${fmtUnits(lamports, 9, 4)} SOL`, payWith: 'SOL' };
  }
  const held = await tokenBalance(wallet, market.mint);
  if (held === 0n) throw new TradeRefusal(`No ${market.sym} in this wallet`);
  // "all" closes the position: every unit the wallet holds (how XOR's position is closed).
  let units = all ? held : toUnits(usd, mPx!, market.decimals);
  if (units > held) units = held; // sell what's there
  return {
    inputMint: market.mint,
    outputMint: USDC,
    amount: units,
    pay: `${fmtUnits(units, market.decimals, 4)} ${market.sym}`,
    payWith: market.sym,
  };
}

export interface Built {
  tx: VersionedTransaction;
  plan: Plan;
  quote: Quote;
  receive: string; // "≈0.0144 TSLAx"
  tables: AddressLookupTableAccount[];
  lastValidBlockHeight: number;
}

export async function buildOrderTx(args: {
  market: Market;
  side: Side;
  usd: number;
  wallet: string;
  reference: PublicKey;
  memo: string;
  all?: boolean;
  priceUsd?: number | null;
  /** The most slippage the swap may take (the server wallet's bound); memes ask 300 bps, the rest 100. */
  maxSlippageBps?: number;
  /** Checks the plan before anything is asked of Jupiter (the server wallet's caps on a sell of everything). */
  check?: (p: Plan) => void;
}): Promise<Built> {
  const p = await plan(args.market, args.side, args.usd, args.wallet, args.all, args.priceUsd);
  args.check?.(p);
  const want = args.market.kind === 'meme' ? 300 : 100;
  const q = await quote(p.inputMint, p.outputMint, p.amount, args.maxSlippageBps !== undefined ? Math.min(want, args.maxSlippageBps) : want);
  const ixs = await swapInstructions(q, args.wallet);
  const [tables, bh] = await Promise.all([lookupTables(ixs.addressLookupTableAddresses), latestBlockhashInfo()]);
  const blockhash = bh.blockhash;
  const tx = buildSwapTx({
    wallet: new PublicKey(args.wallet),
    swap: ixs,
    reference: args.reference,
    memo: args.memo,
    blockhash,
    tables,
  });
  const outDec = p.outputMint === USDC ? 6 : p.outputMint === WSOL ? 9 : args.market.decimals;
  const outSym = p.outputMint === USDC ? 'USDC' : p.outputMint === WSOL ? 'SOL' : args.market.sym;
  return { tx, plan: p, quote: q, receive: `≈${fmtUnits(BigInt(q.outAmount), outDec, 4)} ${outSym}`, tables, lastValidBlockHeight: bh.lastValidBlockHeight };
}

export { bySym };
