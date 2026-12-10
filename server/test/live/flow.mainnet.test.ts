// The whole flow on Solana mainnet, nothing spent: real Jupiter prices and routes, real wallets
// found on chain, and every transaction the server hands a wallet is simulated by a mainnet node
// (sigVerify off, since only the wallet can sign). Needs SOLANA_RPC_URL (the public endpoint
// rate-limits the reads this does).
import { Keypair, PublicKey, VersionedTransaction } from '@solana/web3.js';
import { beforeAll, expect, test } from 'bun:test';
import { createApp } from '../../src/app';
import { makeVerifier } from '../../src/badge';
import { USDC } from '../../src/markets';
import { rpc } from '../../src/rpc';
import { solBalance, tokenBalance } from '../../src/trade';
import { testBadge } from '../helpers';

const ORIGIN = 'https://xorr-badge.test';
let app: ReturnType<typeof createApp>;
let badge: Awaited<ReturnType<typeof testBadge>>;

async function call(method: string, path: string, body?: unknown) {
  const text = body === undefined ? '' : JSON.stringify(body);
  const headers = await badge.sign(method, ORIGIN + path, text);
  if (text) headers['content-type'] = 'application/json';
  const res = await app(new Request(ORIGIN + path, { method, headers, body: text || undefined }));
  return { status: res.status, body: (await res.json()) as any };
}

async function walletPost(id: string, account: string) {
  const res = await app(
    new Request(`${ORIGIN}/pay/${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ account }) }),
  );
  return { status: res.status, body: (await res.json()) as any };
}

async function simulate(b64: string) {
  const r = await rpc<any>('simulateTransaction', [
    b64,
    { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' },
  ]);
  return r.value as { err: unknown; logs: string[]; unitsConsumed: number };
}

/** A wallet seen paying for a recent transaction of `mint`, holding at least `minUnits` of it and some SOL. */
async function findHolder(mint: string, minUnits: bigint): Promise<string> {
  const sigs = await rpc<{ signature: string }[]>('getSignaturesForAddress', [mint, { limit: 25 }]);
  for (const s of sigs) {
    let tx: any;
    try {
      tx = await rpc<any>('getTransaction', [s.signature, { maxSupportedTransactionVersion: 0, encoding: 'json' }]);
    } catch {
      continue; // newer transaction versions
    }
    const payer = tx?.transaction?.message?.accountKeys?.[0];
    if (!payer || !PublicKey.isOnCurve(new PublicKey(payer).toBytes())) continue;
    if ((await solBalance(payer)) < 200_000_000n) continue;
    if ((await tokenBalance(payer, mint)) >= minUnits) return payer;
  }
  throw new Error(`no on-chain holder of ${mint} found in recent transactions`);
}

beforeAll(async () => {
  if (!process.env.SOLANA_RPC_URL) throw new Error('Setup required: SOLANA_RPC_URL (a mainnet RPC)');
  const genesis = await rpc<string>('getGenesisHash');
  expect(genesis).toBe('5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'); // mainnet-beta
  badge = await testBadge();
  app = createApp({ origin: ORIGIN, verify: makeVerifier('xorr', badge.keys), log: () => {} });
});

test('markets come back with live prices, small enough for the badge', async () => {
  const r = await call('GET', '/b/markets');
  expect(r.status).toBe(200);
  expect(r.body.m.length).toBeGreaterThanOrEqual(10);
  const sol = r.body.m.find((m: any) => m.s === 'SOL');
  expect(Number(sol.p)).toBeGreaterThan(1);
  expect(JSON.stringify(r.body).length).toBeLessThan(3500);
});

test('an unsigned request is refused', async () => {
  const res = await app(new Request(`${ORIGIN}/b/markets`));
  expect(res.status).toBe(403);
});

test('buy $5 of TSLAx: the wallet gets a mainnet transaction that simulates clean and carries the reference', async () => {
  const o = await call('POST', '/b/order', { m: 'TSLAx', side: 'buy', usd: 5 });
  expect(o.status).toBe(200);
  expect(o.body.url).toBe(`solana:${ORIGIN}/pay/${o.body.id}`);

  const label = await app(new Request(`${ORIGIN}/pay/${o.body.id}`));
  expect(((await label.json()) as any).label).toBe('XORR');

  const wallet = await findHolder(USDC, 10_000_000n);
  const p = await walletPost(o.body.id, wallet);
  expect(p.status).toBe(200);
  expect(p.body.message).toContain('TSLAx');

  const tx = VersionedTransaction.deserialize(Buffer.from(p.body.transaction, 'base64'));
  expect(tx.message.staticAccountKeys[0].toBase58()).toBe(wallet); // the wallet pays and signs
  expect(tx.message.header.numRequiredSignatures).toBe(1);
  expect(tx.message.staticAccountKeys.map((k) => k.toBase58())).toContain(o.body.ref);

  const sim = await simulate(p.body.transaction);
  expect(sim.err).toBeNull();
  expect(sim.logs.join('\n')).toContain('XORR badge T3ST01 buy TSLAx');

  const st = await call('GET', `/b/order/${o.body.id}`);
  expect(st.body.st).toBe('scanned');
  expect(st.body.w).toBe(wallet);
  expect(st.body.pay).toMatch(/USDC|SOL/);
}, 90_000);

test('sell $5 of SOL for USDC simulates clean', async () => {
  const o = await call('POST', '/b/order', { m: 'SOL', side: 'sell', usd: 5 });
  const wallet = await findHolder(USDC, 1n);
  const p = await walletPost(o.body.id, wallet);
  expect(p.status).toBe(200);
  expect((await simulate(p.body.transaction)).err).toBeNull();
}, 90_000);

test('a wallet that cannot pay gets a plain reason, not a failing transaction', async () => {
  const o = await call('POST', '/b/order', { m: 'NVDAx', side: 'buy', usd: 10 });
  const empty = Keypair.generate().publicKey.toBase58();
  const p = await walletPost(o.body.id, empty);
  expect(p.status).toBe(400);
  expect(p.body.error).toBe('This wallet needs a little SOL for fees');
});

test('the badge cannot pick an amount or market outside the menu', async () => {
  expect((await call('POST', '/b/order', { m: 'TSLAx', side: 'buy', usd: 7 })).status).toBe(400);
  expect((await call('POST', '/b/order', { m: 'TSLAx', side: 'buy', usd: 500 })).status).toBe(400);
  expect((await call('POST', '/b/order', { m: 'DOGE', side: 'buy', usd: 5 })).status).toBe(400);
  expect((await call('POST', '/b/order', { m: 'SOL', side: 'short', usd: 5 })).status).toBe(400);
});

test('a second wallet cannot take an order another wallet scanned', async () => {
  const o = await call('POST', '/b/order', { m: 'JUP', side: 'buy', usd: 1 });
  const w1 = await findHolder(USDC, 2_000_000n);
  expect((await walletPost(o.body.id, w1)).status).toBe(200);
  const r = await walletPost(o.body.id, Keypair.generate().publicKey.toBase58());
  expect(r.status).toBe(409);
}, 90_000);

test('portfolio values a real wallet at live prices', async () => {
  const wallet = await findHolder(USDC, 1_000_000n);
  const r = await call('GET', `/b/wallet/${wallet}`);
  expect(r.status).toBe(200);
  expect(Number(r.body.t)).toBeGreaterThan(0);
  expect(r.body.r.find((x: any) => x.s === 'USDC')).toBeTruthy();
  expect(JSON.stringify(r.body).length).toBeLessThan(3500);
}, 60_000);
