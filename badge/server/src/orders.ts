// Orders a badge placed, kept in memory for an hour. Each has a random reference address that
// the wallet's transaction carries, so its fill is found on chain by that address alone.
import { Keypair, PublicKey } from '@solana/web3.js';
import { USDC, WSOL, fmtUnits, type Market } from './markets';
import { rpc } from './rpc';
import type { Side } from './trade';

// Solana Pay: waiting -> scanned -> sent -> filled. The server's wallet: sending (building, signing) -> sent -> filled.
export type State = 'waiting' | 'scanned' | 'sending' | 'sent' | 'filled' | 'failed' | 'expired';

export interface Order {
  id: string;
  badge: string;
  market: Market;
  side: Side;
  usd: number;
  reference: PublicKey;
  createdAt: number;
  state: State;
  wallet?: string;
  inputMint?: string;
  outputMint?: string;
  pay?: string;
  receive?: string;
  signature?: string;
  slot?: number;
  got?: string; // what the wallet received, from the confirmed transaction
  gave?: string;
  error?: string;
  checkedAt?: number;
  xorCall?: string; // the XOR Live call this order takes (market "xor"), or closes (side sell)
  all?: boolean; // sell every unit the wallet holds
  priceUsd?: number | null; // the token's price when the order was made (tokens outside MARKETS)
  handoff?: string; // the xorrpad handoff this order carries out
  outUnits?: string; // what the wallet received, in the output token's base units
  report?: 'sending' | 'done' | 'skipped' | 'failed';
  reportTries?: number;
  signer?: 'wallet' | 'solana-pay'; // who signs: the server's wallet, or the phone wallet that scans the QR
  step?: string; // what the server's wallet is doing now, for the badge ("Signing", "Landing on chain")
  errTitle?: string; // a short title for `error` on the badge ("Wallet empty")
}

export const PAY_WINDOW_MS = 5 * 60_000; // the wallet must fetch the transaction within this
const KEEP_MS = 60 * 60_000;

export class OrderBook {
  private orders = new Map<string, Order>();

  create(badge: string, market: Market, side: Side, usd: number, xorCall?: string, extra: Partial<Order> = {}): Order {
    this.sweep();
    const id = Buffer.from(crypto.getRandomValues(new Uint8Array(9))).toString('base64url');
    const o: Order = {
      id,
      badge,
      market,
      side,
      usd,
      reference: Keypair.generate().publicKey, // only its address is used; no key is kept
      createdAt: Date.now(),
      state: 'waiting',
      xorCall,
      ...extra,
    };
    this.orders.set(id, o);
    return o;
  }

  get(id: string): Order | undefined {
    this.sweep();
    return this.orders.get(id);
  }

  countRecent(badge: string, windowMs: number): number {
    const since = Date.now() - windowMs;
    let n = 0;
    for (const o of this.orders.values()) if (o.badge === badge && o.createdAt > since) n++;
    return n;
  }

  private sweep() {
    const now = Date.now();
    for (const [id, o] of this.orders) {
      if (now - o.createdAt > KEEP_MS) this.orders.delete(id);
      else if ((o.state === 'waiting' || o.state === 'scanned') && now - o.createdAt > PAY_WINDOW_MS + 90_000) o.state = 'expired';
    }
  }
}

/** Looks the order's reference up on chain and, once it lands, reads what the wallet got. */
export async function refresh(o: Order): Promise<Order> {
  if (o.state === 'filled' || o.state === 'failed' || o.state === 'expired') return o;
  if (o.checkedAt && Date.now() - o.checkedAt < 2_000) return o;
  o.checkedAt = Date.now();
  const sigs = await rpc<{ signature: string; err: unknown; slot: number; confirmationStatus?: string }[]>(
    'getSignaturesForAddress',
    [o.reference.toBase58(), { limit: 1, commitment: 'confirmed' }],
  );
  const s = sigs[0];
  if (!s) return o;
  o.signature = s.signature;
  o.slot = s.slot;
  if (s.err) {
    o.state = 'failed';
    o.error = 'Swap failed on chain';
    return o;
  }
  o.state = 'sent';
  return readFill(o, s.signature);
}

/** Reads a landed transaction: filled with what the wallet got and gave, or failed. Unchanged while not readable yet. */
export async function readFill(o: Order, signature: string): Promise<Order> {
  o.signature = signature;
  const tx = await rpc<any>('getTransaction', [
    signature,
    { maxSupportedTransactionVersion: 0, encoding: 'json', commitment: 'confirmed' },
  ]);
  if (!tx) return o;
  if (typeof tx.slot === 'number') o.slot = tx.slot;
  if (tx.meta?.err) {
    o.state = 'failed';
    o.error = 'Swap failed on chain';
    return o;
  }
  o.state = 'filled';
  const wallet = o.wallet ?? tx.transaction.message.accountKeys[0];
  const delta = (mint: string): bigint => {
    if (mint === WSOL) {
      // SOL: the wallet is the fee payer (index 0); add the fee back so the swap alone shows.
      return BigInt(tx.meta.postBalances[0]) - BigInt(tx.meta.preBalances[0]) + BigInt(tx.meta.fee);
    }
    const sum = (list: any[]) =>
      (list || [])
        .filter((b) => b.mint === mint && b.owner === wallet)
        .reduce<bigint>((acc, b) => acc + BigInt(b.uiTokenAmount.amount), 0n);
    return sum(tx.meta.postTokenBalances) - sum(tx.meta.preTokenBalances);
  };
  const dec = (mint: string) => (mint === USDC ? 6 : mint === WSOL ? 9 : o.market.decimals);
  const sym = (mint: string) => (mint === USDC ? 'USDC' : mint === WSOL ? 'SOL' : o.market.sym);
  if (o.outputMint) o.outUnits = delta(o.outputMint).toString();
  if (o.outputMint) o.got = `${fmtUnits(delta(o.outputMint), dec(o.outputMint), 4)} ${sym(o.outputMint)}`;
  if (o.inputMint) {
    const d = -delta(o.inputMint);
    o.gave = `${fmtUnits(d, dec(o.inputMint), 4)} ${sym(o.inputMint)}`;
  }
  return o;
}
