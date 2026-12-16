// Turns Jupiter's swap instructions into one unsigned v0 transaction for the wallet to sign,
// with the order's reference among its accounts (so the badge finds it on chain) and an
// SPL memo naming the order.
import {
  AddressLookupTableAccount,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js';
import type { JupIx, SwapIxs } from './jupiter';
import { rpc } from './rpc';

export const MEMO_PROGRAM = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
export const COMPUTE_BUDGET = new PublicKey('ComputeBudget111111111111111111111111111111');
/** Compute units added to Jupiter's limit for the memo instruction. */
export const MEMO_UNITS = 40_000;

export function toIx(ix: JupIx): TransactionInstruction {
  return new TransactionInstruction({
    programId: new PublicKey(ix.programId),
    keys: ix.accounts.map((a) => ({ pubkey: new PublicKey(a.pubkey), isSigner: a.isSigner, isWritable: a.isWritable })),
    data: Buffer.from(ix.data, 'base64'),
  });
}

/** Lookup tables by address, read from chain (base64 account data). */
export async function lookupTables(addresses: string[]): Promise<AddressLookupTableAccount[]> {
  if (addresses.length === 0) return [];
  const out: AddressLookupTableAccount[] = [];
  for (let i = 0; i < addresses.length; i += 100) {
    const chunk = addresses.slice(i, i + 100);
    const res = await rpc<{ value: ({ data: [string, string] } | null)[] }>('getMultipleAccounts', [
      chunk,
      { encoding: 'base64', commitment: 'confirmed' },
    ]);
    res.value.forEach((acc, j) => {
      if (!acc) throw new Error(`lookup table ${chunk[j]} not found`);
      out.push(
        new AddressLookupTableAccount({
          key: new PublicKey(chunk[j]),
          state: AddressLookupTableAccount.deserialize(Buffer.from(acc.data[0], 'base64')),
        }),
      );
    });
  }
  return out;
}

export async function latestBlockhash(): Promise<string> {
  return (await latestBlockhashInfo()).blockhash;
}

/** The blockhash, and the last block height a transaction made with it can land at. */
export async function latestBlockhashInfo(): Promise<{ blockhash: string; lastValidBlockHeight: number }> {
  const r = await rpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>('getLatestBlockhash', [{ commitment: 'confirmed' }]);
  return r.value;
}

export interface BuildArgs {
  wallet: PublicKey;
  swap: SwapIxs;
  reference: PublicKey;
  memo: string;
  blockhash: string;
  tables: AddressLookupTableAccount[];
}

/**
 * The reference rides as a read-only, non-signing account on the compute-unit-price
 * instruction: the Compute Budget program reads only its data, and every account key in a
 * transaction is indexed by getSignaturesForAddress, which is how the badge finds the fill.
 */
export function buildSwapTx(a: BuildArgs): VersionedTransaction {
  const budget = a.swap.computeBudgetInstructions.map(toIx);
  // Jupiter sizes the compute-unit limit for its own instructions; the memo needs room too.
  for (const ix of budget) {
    if (ix.data.length === 5 && ix.data[0] === 2) {
      const limit = Math.min(1_400_000, ix.data.readUInt32LE(1) + MEMO_UNITS);
      const data = Buffer.alloc(5);
      data[0] = 2;
      data.writeUInt32LE(limit, 1);
      ix.data = data;
    }
  }
  if (budget.length === 0) {
    // Jupiter always sends at least the CU limit; keep the reference attachable regardless.
    budget.push(new TransactionInstruction({ programId: COMPUTE_BUDGET, keys: [], data: Buffer.from([3, 0, 0, 0, 0, 0, 0, 0, 0]) }));
  }
  budget[budget.length - 1].keys.push({ pubkey: a.reference, isSigner: false, isWritable: false });

  const ixs: TransactionInstruction[] = [
    ...budget,
    ...a.swap.setupInstructions.map(toIx),
    toIx(a.swap.swapInstruction),
    ...(a.swap.cleanupInstruction ? [toIx(a.swap.cleanupInstruction)] : []),
    ...(a.swap.otherInstructions || []).map(toIx),
    new TransactionInstruction({
      programId: MEMO_PROGRAM,
      keys: [{ pubkey: a.wallet, isSigner: true, isWritable: false }],
      data: Buffer.from(a.memo, 'utf8'),
    }),
  ];
  const msg = new TransactionMessage({
    payerKey: a.wallet,
    recentBlockhash: a.blockhash,
    instructions: ixs,
  }).compileToV0Message(a.tables);
  return new VersionedTransaction(msg);
}

/** Every static and looked-up account key of a v0 transaction, as base58. */
export function accountKeys(tx: VersionedTransaction, tables: AddressLookupTableAccount[]): string[] {
  const keys = tx.message.getAccountKeys({ addressLookupTableAccounts: tables });
  const out: string[] = [];
  for (let i = 0; i < keys.length; i++) out.push(keys.get(i)!.toBase58());
  return out;
}
