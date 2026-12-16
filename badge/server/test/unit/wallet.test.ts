// The server's built-in wallet and its guard rails, without a chain: the key file (made once, mode 600, never shown),
// the caps (per trade, per day across a restart, per minute, one at a time), only the owner's badge trading, and the
// secret key never appearing in any answer or log line, including the real server's boot output.
import { expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import bs58 from 'bs58';
import { createApp } from '../../src/app';
import { makeVerifier } from '../../src/badge';
import { Guard, GuardRefusal } from '../../src/guard';
import { HotWallet, WalletSetupError } from '../../src/wallet';
import { readable } from '../../src/execute';
import { RpcError } from '../../src/rpc';
import { TradeRefusal } from '../../src/trade';
import { testBadge } from '../helpers';

const ORIGIN = 'https://xorr-badge.test';
const NOBODY = 'http://127.0.0.1:8739'; // nothing listens here (XOR Live down)
const dir = () => mkdtempSync(join(tmpdir(), 'xorr-wallet-'));

/** Every way the secret key could be written out: the 64-byte key and its 32-byte seed, in each common encoding. */
function secretForms(keyFile: string): string[] {
  const bytes = Uint8Array.from(JSON.parse(readFileSync(keyFile, 'utf8')) as number[]);
  const out: string[] = [];
  for (const b of [bytes, bytes.slice(0, 32)]) {
    const buf = Buffer.from(b);
    out.push(bs58.encode(b), buf.toString('base64'), buf.toString('hex'), JSON.stringify(Array.from(b)), Array.from(b).join(','), Array.from(b).join(', '));
  }
  return out;
}

const leaks = (text: string, forms: string[]) => forms.filter((f) => text.includes(f));

test('the key file is made once with mode 600, and loading it again gives the same wallet', () => {
  const path = join(dir(), 'keys', 'badge-wallet.json');
  const a = HotWallet.loadOrCreate(path);
  expect(a.created).toBe(true);
  expect(statSync(path).mode & 0o777).toBe(0o600);
  const b = HotWallet.loadOrCreate(path);
  expect(b.created).toBe(false);
  expect(b.wallet.address).toBe(a.wallet.address);
});

test('a key file others can read is refused, and so is no path at all', () => {
  const path = join(dir(), 'badge-wallet.json');
  HotWallet.loadOrCreate(path);
  chmodSync(path, 0o644);
  expect(() => HotWallet.loadOrCreate(path)).toThrow(WalletSetupError);
  expect(() => HotWallet.loadOrCreate(path)).toThrow(/chmod 600/);
  expect(() => HotWallet.loadOrCreate('')).toThrow('Setup required: XORR_BADGE_WALLET_KEY');
  const bad = join(dir(), 'bad.json');
  writeFileSync(bad, '[1,2,3]', { mode: 0o600 });
  expect(() => HotWallet.loadOrCreate(bad)).toThrow(/64 numbers/);
});

test('the wallet shows only its address when printed, inspected or serialized', () => {
  const path = join(dir(), 'badge-wallet.json');
  const { wallet } = HotWallet.loadOrCreate(path);
  const forms = secretForms(path);
  const shown = [JSON.stringify(wallet), String(wallet), Bun.inspect(wallet), JSON.stringify({ wallet }), Bun.inspect({ wallet }), Object.keys(wallet).join(','), JSON.stringify(Object.entries(wallet))];
  for (const s of shown) expect(leaks(s, forms)).toEqual([]);
  expect(JSON.stringify(wallet)).toBe(JSON.stringify({ address: wallet.address }));
});

test('per-trade cap: $25 by default, $25 passes and $26 is refused', () => {
  const g = new Guard({ owners: ['B1'], maxTradeUsd: 25, dailyUsd: 100, perMinute: 10 });
  expect(() => g.reserve('a', 26)).toThrow('$26 is over the $25 per-trade cap');
  g.reserve('b', 25);
  g.spend('b');
  expect(g.used()).toBe(25);
});

test('daily cap: $100 over 24 hours, kept across a restart, released when a trade never leaves', () => {
  const ledger = join(dir(), 'spend.json');
  let now = Date.parse('2026-12-16T00:00:00Z');
  const cfg = { owners: ['B1'], maxTradeUsd: 25, dailyUsd: 100, perMinute: 100, ledgerPath: ledger, now: () => now };
  const g = new Guard(cfg);
  for (let i = 0; i < 4; i++) {
    g.reserve(`t${i}`, 25);
    g.spend(`t${i}`);
    now += 61_000;
  }
  expect(g.left()).toBe(0);
  expect(() => g.reserve('t5', 1)).toThrow('Daily cap: $0 of $100 left today');
  // A restart reads the ledger: still nothing left.
  const again = new Guard(cfg);
  expect(again.used()).toBe(100);
  expect(() => again.reserve('t6', 1)).toThrow(GuardRefusal);
  // A day after the first trade, its $25 is free again.
  now = Date.parse('2026-12-17T00:00:30Z');
  again.reserve('t7', 25);
  // Released (refused before sending): its allowance comes back.
  again.release('t7');
  expect(again.left()).toBe(25);
});

test('rate: at most N trades a minute, and one at a time', () => {
  let now = 1_000_000;
  const g = new Guard({ owners: ['B1'], maxTradeUsd: 25, dailyUsd: 1000, perMinute: 2, now: () => now });
  g.reserve('a', 1);
  expect(() => g.reserve('b', 1)).toThrow('The last trade is still sending');
  g.spend('a');
  g.reserve('b', 1);
  g.spend('b');
  expect(() => g.reserve('c', 1)).toThrow('At most 2 trades a minute');
  now += 60_001;
  g.reserve('c', 1);
});

test('a sell of everything is resized to its dollar value inside the caps', () => {
  const g = new Guard({ owners: ['B1'], maxTradeUsd: 25, dailyUsd: 30, perMinute: 10 });
  g.reserve('x', 0);
  expect(() => g.resize('x', 40)).toThrow('per-trade cap');
  g.resize('x', 20);
  g.spend('x');
  g.reserve('y', 0);
  expect(() => g.resize('y', 15)).toThrow('Daily cap: $10 of $30 left today');
});

async function walletApp(owners: string[], extra: { ledger?: string } = {}) {
  const b = await testBadge();
  const path = join(dir(), 'badge-wallet.json');
  const { wallet } = HotWallet.loadOrCreate(path);
  const lines: string[] = [];
  const guard = new Guard({ owners, maxTradeUsd: 25, dailyUsd: 100, perMinute: 4, ledgerPath: extra.ledger });
  const app = createApp({ origin: ORIGIN, verify: makeVerifier('xorr', b.keys), xorLive: NOBODY, log: (l) => lines.push(l), wallet, guard });
  const bodies: string[] = [];
  const call = async (method: string, path: string, body = '', over: Record<string, string> = {}) => {
    const res = await app(new Request(ORIGIN + path, { method, headers: await b.sign(method, ORIGIN + path, body, over), body: body || undefined }));
    const text = await res.text();
    bodies.push(text);
    return { status: res.status, body: JSON.parse(text) as any };
  };
  return { call, lines, bodies, wallet, forms: secretForms(path), app };
}

test('only the owner\'s badge may trade with the wallet; any other badge is refused before anything is built', async () => {
  const { call, lines } = await walletApp(['OWNER1']);
  // testBadge signs as badge T3ST01: not the owner.
  const r = await call('POST', '/b/order', JSON.stringify({ m: 'TSLAx', side: 'buy', usd: 5 }));
  expect(r).toEqual({ status: 403, body: { err: "Badge T3ST01 doesn't own XORR's wallet", t: 'Not your wallet' } });
  const x = await call('POST', '/b/order', JSON.stringify({ market: 'xor', callId: 'c7f3a1', side: 'buy', usd: 5 }));
  expect(x.status).toBe(403);
  expect(lines.some((l) => l.includes('order refused for badge=T3ST01'))).toBe(true);
  // The owner may be named by the badge's user too.
  const me = await call('GET', '/b/me');
  expect(me.body.own).toBe(false);
  expect(me.body.mode).toBe('wallet');
});

test('with no owner set, every trade is refused with what to set up', async () => {
  const { call } = await walletApp([]);
  const r = await call('POST', '/b/order', JSON.stringify({ m: 'TSLAx', side: 'buy', usd: 5 }));
  expect(r).toEqual({ status: 503, body: { err: 'Setup required: XORR_BADGE_OWNERS (this badge is T3ST01)', t: 'Setup required' } });
  expect((await call('GET', '/b/me')).body.setup).toBe('XORR_BADGE_OWNERS');
});

test('the owner\'s badge is held to the caps: over $25 refused, a spent day refused, a malformed signature refused', async () => {
  const ledger = join(dir(), 'spend.json');
  writeFileSync(ledger, JSON.stringify([{ id: 'earlier', at: Date.now() - 3600_000, usd: 100 }]));
  const { call, app } = await walletApp(['T3ST01'], { ledger });
  expect(await call('POST', '/b/order', JSON.stringify({ m: 'TSLAx', side: 'buy', usd: 26 }))).toEqual({ status: 400, body: { err: '$26 is over the $25 per-trade cap', t: 'Over the cap' } });
  expect(await call('POST', '/b/order', JSON.stringify({ m: 'TSLAx', side: 'buy', usd: 5 }))).toEqual({ status: 400, body: { err: 'Daily cap: $0 of $100 left today', t: 'Daily cap reached' } });
  // An unknown token (not listed, not trending, not from XOR) is refused before anything is built.
  expect((await call('POST', '/b/order', JSON.stringify({ m: 'NOPE', side: 'buy', usd: 5 }))).body.err).toBe('unknown market');
  const me = await call('GET', '/b/me');
  expect(me.body).toMatchObject({ own: true, cap: 25, day: 100, left: 0, mode: 'wallet' });
  // A request the badge server didn't sign (here: another key claiming the owner's badge id) never reaches the wallet.
  const other = await testBadge();
  const body = JSON.stringify({ m: 'TSLAx', side: 'buy', usd: 5 });
  const forged = await app(new Request(`${ORIGIN}/b/order`, { method: 'POST', headers: await other.sign('POST', `${ORIGIN}/b/order`, body), body }));
  expect(forged.status).toBe(403);
  expect(((await forged.json()) as any).err).toBe('not from a badge (bad signature)');
});

test('Solana Pay is off while the server wallet signs', async () => {
  const { app } = await walletApp(['T3ST01']);
  const res = await app(new Request(`${ORIGIN}/pay/abcdefgh`, { method: 'POST', body: JSON.stringify({ account: '11111111111111111111111111111111' }) }));
  expect(res.status).toBe(404);
  expect(((await res.json()) as any).error).toContain('Solana Pay is off');
});

test('the secret key is in no answer and no log line, on every route the badge and a wallet can reach', async () => {
  const { call, lines, bodies, forms, wallet, app } = await walletApp(['T3ST01']);
  await call('GET', '/b/me');
  await call('GET', '/b/xor');
  await call('GET', '/b/trending');
  await call('POST', '/b/order', JSON.stringify({ m: 'TSLAx', side: 'buy', usd: 99 }));
  await call('POST', '/b/order', JSON.stringify({ mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', side: 'buy', usd: 0 }));
  await call('POST', '/b/order', JSON.stringify({ market: 'xor', callId: 'c7f3a1', side: 'buy', usd: 5 }));
  await call('GET', '/b/order/nosuchorder');
  await call('GET', `/b/wallet/${wallet.address}x`);
  for (const p of ['/health', '/', '/pay/abcdefgh', '/nope']) bodies.push(await (await app(new Request(ORIGIN + p))).text());
  expect(bodies.length).toBeGreaterThan(10);
  expect(bodies.some((b) => b.includes(wallet.address))).toBe(true); // the address is shown (to fund it)
  expect(leaks(bodies.join('\n'), forms)).toEqual([]);
  expect(leaks(lines.join('\n'), forms)).toEqual([]);
});

test('the real server\'s boot output names the wallet\'s address and never its key', async () => {
  const d = dir();
  const keyPath = join(d, 'badge-wallet.json');
  const proc = Bun.spawn({
    cmd: ['bun', join(import.meta.dir, '../../src/server.ts')],
    env: { ...process.env, PUBLIC_ORIGIN: 'https://xorr-badge.test', PORT: '8738', XORR_BADGE_WALLET_KEY: keyPath, XORR_BADGE_OWNERS: 'OWNER1', XOR_LIVE_URL: NOBODY },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  let out = '';
  try {
    for (let i = 0; i < 50; i++) {
      await Bun.sleep(100);
      const ok = await fetch('http://127.0.0.1:8738/health').then((r) => r.ok, () => false);
      if (ok) break;
    }
    const answers = await Promise.all(['/health', '/', '/b/me', '/pay/abcdefgh'].map((p) => fetch(`http://127.0.0.1:8738${p}`).then((r) => r.text())));
    proc.kill();
    out = (await new Response(proc.stdout).text()) + (await new Response(proc.stderr).text()) + answers.join('\n');
  } finally {
    proc.kill();
  }
  const { wallet } = HotWallet.loadOrCreate(keyPath);
  expect(statSync(keyPath).mode & 0o777).toBe(0o600);
  expect(out).toContain(`wallet created: ${wallet.address}`);
  expect(out).toContain('$25 a trade, $100 a day');
  expect(leaks(out, secretForms(keyPath))).toEqual([]);
}, 20_000);

test('a refused trade reads plainly: empty wallet with its address, slippage, a program error by name', () => {
  const addr = 'Et6LLDUcdya2tLiVJ2fogTQsNL4BQq4zmj9iBqen5Rgn';
  expect(readable(new TradeRefusal('no SOL for fees', 'no-sol'), addr)).toEqual({ err: `Wallet empty: send SOL to ${addr}`, title: 'Wallet empty' });
  expect(readable(new GuardRefusal('$26 is over the $25 per-trade cap', 400, 'Over the cap'), addr).title).toBe('Over the cap');
  const sim = (code: string) => new RpcError('RPC sendTransaction: Transaction simulation failed: Error processing Instruction 4: custom program error: 0x1772', -32002,
    ['Program log: Instruction: Swap', `Program log: AnchorError thrown in x.rs:753. Error Code: ${code}. Error Number: 6002. Error Message: ${code}.`]);
  expect(readable(sim('ZeroQuoteAmount'), addr)).toEqual({ err: 'Not sent: the swap failed its check (ZeroQuoteAmount). Nothing was taken', title: 'Not sent' });
  expect(readable(sim('ExceededSlippage'), addr).title).toBe('Price moved');
  expect(readable(new Error('RPC sendTransaction: custom program error: 0x1771'), addr).title).toBe('Price moved');
});
