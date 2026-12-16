// The server wallet's last check before it signs: the Jupiter instruction decoded from its own bytes. Uses the real
// Jupiter v6 route the desk captured from Jupiter's mainnet API (firmware/test/fixtures/jupiter-route.json: 0.01 SOL to
// USDC, never signed or sent) and its real lookup tables, then tampers with one field at a time.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { AddressLookupTableAccount, PublicKey, VersionedTransaction } from '@solana/web3.js';
import { JUPITER_V6, RouteRefusal, checkRoute, type Limits } from '../../src/execute';
import type { Plan } from '../../src/trade';
import type { Quote } from '../../src/jupiter';

const f = JSON.parse(readFileSync(new URL('../../../../firmware/test/fixtures/jupiter-route.json', import.meta.url), 'utf8'));
const tables = f.tables.map((t: { table: string; data: string }) =>
  new AddressLookupTableAccount({ key: new PublicKey(t.table), state: AddressLookupTableAccount.deserialize(Buffer.from(t.data, 'hex')) }));
const WSOL = 'So11111111111111111111111111111111111111112', USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const limits: Limits = { maxSlippageBps: 300, maxImpactPct: 3, maxLossPct: 5, maxFeeLamports: 1_000_000 };
const plan: Plan = { inputMint: WSOL, outputMint: USDC, amount: 10_000_000n, pay: '0.01 SOL', payWith: 'SOL' };
const fresh = () => VersionedTransaction.deserialize(Buffer.from(f.unsignedTx, 'base64'));
const wallet = (tx: VersionedTransaction) => tx.message.staticAccountKeys[0];
const route = (tx: VersionedTransaction) => tx.message.compiledInstructions.find((ix) => tx.message.staticAccountKeys[ix.programIdIndex]?.toBase58() === JUPITER_V6)!;
const quoted = (tx: VersionedTransaction) => { const d = Buffer.from(route(tx).data); return d.readBigUInt64LE(d.length - 11); };
const quote = (tx: VersionedTransaction, over: Partial<Quote> = {}): Quote => ({ inputMint: WSOL, outputMint: USDC, inAmount: '10000000',
  outAmount: quoted(tx).toString(), otherAmountThreshold: '0', priceImpactPct: '0', slippageBps: 100, routePlan: [], ...over });
const refused = (fn: () => void, re: RegExp) => { try { fn(); } catch (e) { expect(e).toBeInstanceOf(RouteRefusal); expect((e as Error).message).toMatch(re); return; } throw new Error('not refused'); };
const patch = (fn: (d: Buffer, ix: { accountKeyIndexes: number[] }) => void) => {
  const tx = fresh(), ix = route(tx), d = Buffer.from(ix.data); fn(d, ix); ix.data = new Uint8Array(d); return tx;
};

test('the real Jupiter route passes: the wallet authorises it, the USDC lands in its own account, the quote\'s amount and output', () => {
  const tx = fresh();
  expect(() => checkRoute(tx, tables, wallet(tx), plan, limits, quote(tx))).not.toThrow();
});

test('a route that spends another amount, quotes less, allows more slippage or carries a fee is refused', () => {
  refused(() => { const tx = patch((d) => d.writeBigUInt64LE(20_000_000n, d.length - 19)); checkRoute(tx, tables, wallet(tx), plan, limits); }, /spends 20000000, the order 10000000/);
  const tx = fresh();
  refused(() => checkRoute(tx, tables, wallet(tx), plan, limits, quote(tx, { outAmount: (quoted(tx) + 1n).toString() })), /quotes less/);
  refused(() => checkRoute(tx, tables, wallet(tx), plan, limits, quote(tx, { slippageBps: 10 })), /allows 15 bps, the quote 10/);
  refused(() => { const t = patch((d) => d.writeUInt16LE(400, d.length - 3)); checkRoute(t, tables, wallet(t), plan, limits); }, /slippage 400 bps is over the bound/);
  refused(() => { const t = patch((d) => { d[d.length - 1] = 25; }); checkRoute(t, tables, wallet(t), plan, limits); }, /platform fee/);
});

test('a route whose output goes elsewhere, or that buys another token, is refused', () => {
  // Jupiter's optional destination_token_account (slot 4) set: the output would leave the wallet.
  refused(() => { const t = patch((_, ix) => { ix.accountKeyIndexes[4] = ix.accountKeyIndexes[2]; }); checkRoute(t, tables, wallet(t), plan, limits); }, /sends its output to/);
  // The user destination (slot 3) swapped for another account.
  refused(() => { const t = patch((_, ix) => { ix.accountKeyIndexes[3] = ix.accountKeyIndexes[2]; }); checkRoute(t, tables, wallet(t), plan, limits); }, /pays out somewhere other than the wallet/);
  const tx = fresh();
  refused(() => checkRoute(tx, tables, wallet(tx), { ...plan, outputMint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB' }, limits), /pays out somewhere other than the wallet/);
  refused(() => checkRoute(tx, tables, wallet(tx), { ...plan, inputMint: USDC }, limits), /sells another token/);
});
