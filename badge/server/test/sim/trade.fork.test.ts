// End to end, nothing faked and nothing spent: the badge app's own main.lua (Lua 5.5, badge limits)
// -> the real XORR server (badge-signed requests checked by the real verifier) -> live Jupiter
// prices and routes -> a phone wallet doing Solana Pay, signing and sending -> a local validator
// holding copies of the mainnet accounts and programs those routes use, executing the real swap ->
// the badge seeing the fill and checking it with its own rpc.
//
// Needs solana-test-validator and SOLANA_RPC_URL (a mainnet RPC, to copy accounts from):
//   SOLANA_RPC_URL=https://... bun test test/sim
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Badge } from './badge';
import { Keypair } from '@solana/web3.js';
import { Wallet } from './fork';
import { routeAccounts, simPort, startValidator, type Validator } from './validator';
import { testBadge } from '../helpers';

const APP_DIR = join(import.meta.dir, '../../../app');
const HOST = 'xorr-badge.201-18-198-162.sslip.io';
const ORIGIN = `https://${HOST}`;
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const TSLAX = 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB';

const mainnet = process.env.SOLANA_RPC_URL;
if (!mainnet) throw new Error('Setup required: SOLANA_RPC_URL (a mainnet RPC) for the fork to read from');

let fork: Validator;
let handler: (req: Request) => Promise<Response>;
let signer: Awaited<ReturnType<typeof testBadge>>;
let wallet: Wallet;
const badges: Badge[] = [];

// XOR is the first tab; these tests start from a badge last left on Stocks (tab 2).
function onStocks() {
  const file = join(mkdtempSync(join(tmpdir(), 'xorr-store-')), 'storage.json');
  writeFileSync(file, JSON.stringify({ tabk: 'stock' }));
  return file;
}

async function newBadge(extra: Partial<ConstructorParameters<typeof Badge>[0]> = {}) {
  if (!extra.storage) extra = { ...extra, storage: onStocks() };
  const b = new Badge({ appDir: APP_DIR, route: { [HOST]: handler }, sign: signer.sign, rpcUrl: fork.url, ...extra });
  badges.push(b);
  return b.boot();
}

beforeAll(async () => {
  const LOCAL = `http://127.0.0.1:${simPort()}`;
  process.env.SOLANA_RPC_URL = LOCAL; // the server under test reads and writes the local chain
  const { quote, swapInstructions } = await import('../../src/jupiter');
  const { prices } = await import('../../src/markets');
  const kp = Keypair.generate();
  const me = kp.publicKey.toBase58();

  // The routes this run will trade, asked of Jupiter now, so their accounts can be copied.
  const px = (await prices()).get(TSLAX)!.usd;
  // Jupiter's pick drifts between quotes, so sample each trade a few times and copy them all.
  const answers = [];
  for (let i = 0; i < 10; i++) {
    answers.push(await swapInstructions(await quote(USDC, TSLAX, 5_000_000n), me));
    answers.push(await swapInstructions(await quote(TSLAX, USDC, BigInt(Math.floor(((1.5 + i * 0.1) / px) * 1e8))), me));
    await Bun.sleep(1200);
  }
  fork = await startValidator({ mainnet, route: await routeAccounts(mainnet, answers), wallet: me, usdc: 50_000_000n });

  const { createApp } = await import('../../src/app');
  const { makeVerifier } = await import('../../src/badge');
  signer = await testBadge('xorr');
  handler = createApp({ origin: ORIGIN, verify: makeVerifier('xorr', signer.keys), appDir: APP_DIR, log: () => {} }) as any;
  wallet = new Wallet(fork.url, handler, kp);
}, 300_000);

afterAll(async () => {
  for (const b of badges) await b.quit();
  fork?.stop();
});

const LAV = 0xab9ff2;

describe('XORR on a simulated badge, trading on a local copy of mainnet', () => {
  let badge: Badge;
  let storageFile: string;

  test('boots to live prices, and the LEDs show the day', async () => {
    storageFile = onStocks();
    badge = await newBadge({ storage: storageFile });
    await badge.until(/^\$\d/, 20_000);
    expect(badge.has('TSLAx')).toBe(true);
    expect(badge.errors).toEqual([]);
    expect(badge.screen.hint).toContain('SELECT open');
    expect(badge.leds.slice(0, 6).some((v) => v !== 0)).toBe(true);
    expect(badge.leds.slice(6)).toEqual([0, 0]);
  }, 60_000);

  test('a market shows its price and its real day as a chart', async () => {
    await badge.press('select');
    expect(badge.label('TSLAx')).toBeTruthy();
    expect(badge.screen.hint).toContain('UP alert');
    await badge.until(() => (badge.canvas()?.painted ?? 0) > 200, 40_000);
    expect(badge.has(/^High \$[\d.]+$/)).toBe(true);
    expect(badge.has(/^Low \$[\d.]+$/)).toBe(true);
  }, 90_000);

  test('sets a price alert, changes it, and removes it', async () => {
    await badge.press('up');
    expect(badge.has('TSLAx goes above')).toBe(true);
    expect(badge.has(/^\+2% from \$/)).toBe(true);
    await badge.press('down', 'down', 'down'); // +2 -> +1 -> -1 (skips 0) -> -2
    expect(badge.has('TSLAx goes below')).toBe(true);
    expect(badge.has(/^-2% from \$/)).toBe(true);
    await badge.press('select');
    expect(badge.toasts.at(-1)).toBe('Alert set');
    expect(badge.has(/^Alert < \$[\d.]+$/)).toBe(true);
    await badge.press('up');
    expect(badge.has(/^Now set: below \$/)).toBe(true);
    await badge.press('left');
    expect(badge.toasts.at(-1)).toBe('Alert removed');
    expect(badge.has(/^Alert/)).toBe(false);
  }, 30_000);

  test('buys $5 of TSLAx: QR, wallet signs, the chain executes, the badge shows the fill', async () => {
    await badge.press('left');
    expect(badge.has('Buy TSLAx')).toBe(true);
    expect(badge.has('$5')).toBe(true);
    await badge.press('select');
    await badge.until(() => !!badge.qr(), 20_000);
    const link = badge.qr()!;
    expect(link).toStartWith(`solana:${ORIGIN}/pay/`);
    expect(link.length).toBeLessThanOrEqual(130); // 3 px squares at 180 px: scans from arm's length
    expect(badge.has(/^≈[\d.]+ TSLAx$/)).toBe(true);

    const paid = await wallet.pay(link);
    expect(paid.label).toBe('XORR');
    await badge.until('Filled', 60_000);
    expect(badge.has(/^\+[\d.]+ TSLAx$/)).toBe(true);
    expect(badge.has(/paid [\d.]+ USDC/)).toBe(true);
    await badge.until(/Confirmed on a local test chain, slot \d+/, 10_000); // the badge reads the genesis hash: never "mainnet" here
    expect(await wallet.tokenBalance(TSLAX)).toBeGreaterThan(0);
    expect(badge.errors).toEqual([]);
  }, 180_000);

  test('the trade is in the Trades tab, with its Solscan receipt', async () => {
    await badge.press('select'); // done -> home (Stocks)
    await badge.press('left', 'left', 'left', 'left'); // Stocks -> Trending -> Calls (added in d59843b) -> XOR -> Trades
    expect(badge.has('Buy TSLAx')).toBe(true);
    expect(badge.has(/^\+[\d.]+ TSLAx$/)).toBe(true);
    await badge.press('select');
    expect(badge.qr()).toMatch(/^https:\/\/solscan\.io\/tx\/[1-9A-HJ-NP-Za-km-z]{80,90}$/);
    await badge.press('back');
    expect(badge.screen.hint).toContain('SELECT receipt');
  }, 30_000);

  test('sells $2 of TSLAx straight from the Wallet tab', async () => {
    const before = await wallet.tokenBalance(TSLAX);
    await badge.press('left'); // Trades -> Wallet
    await badge.until('TSLAx', 20_000);
    for (let i = 0; i < 6 && badge.label('TSLAx')?.c !== LAV; i++) await badge.press('down');
    expect(badge.label('TSLAx')?.c).toBe(LAV);
    await badge.press('select');
    expect(badge.has('Sell TSLAx')).toBe(true);
    for (let i = 0; i < 6 && !badge.has('$2'); i++) await badge.press('down');
    if (!badge.has('$2')) await badge.press('up');
    expect(badge.has('$2')).toBe(true);
    await badge.press('select');
    await badge.until(() => !!badge.qr(), 20_000);
    await wallet.pay(badge.qr()!);
    await badge.until('Filled', 60_000);
    expect(badge.has(/^\+[\d.]+ USDC$/)).toBe(true);
    expect(await wallet.tokenBalance(TSLAX)).toBeLessThan(before);
  }, 180_000);

  test('stays inside the badge server limits the whole time', async () => {
    const perMinute = (list: { at: number }[]) => {
      let worst = 0;
      for (const c of list) worst = Math.max(worst, list.filter((d) => d.at >= c.at && d.at < c.at + 60_000).length);
      return worst;
    };
    expect(perMinute(badge.http)).toBeLessThanOrEqual(60);
    expect(perMinute(badge.rpcs)).toBeLessThanOrEqual(30);
    expect(badge.http.filter((h) => h.err)).toEqual([]);
    expect(badge.screen.n).toBeLessThanOrEqual(128);
  });

  test('after a relaunch the badge still has both trades and the wallet', async () => {
    await badge.quit();
    const again = await newBadge({ storage: storageFile });
    await again.until(/^\$\d/, 20_000);
    await again.press('left'); // the tab it was left on is remembered (Wallet): left is Strategies, Trades two to the right
    await again.press('right', 'right');
    const t = again.texts();
    expect(t).toContain('Sell TSLAx');
    expect(t).toContain('Buy TSLAx');
  }, 60_000);
});

describe('what the badge shows when it cannot trade', () => {
  for (const [refuse, title] of [['offline', 'Offline'], ['not linked', 'Badge not claimed'], ['denied', 'Not allowed yet']] as const) {
    test(`${refuse} -> "${title}", and Retry recovers`, async () => {
      const b = await newBadge({ refuse });
      await b.until(title, 5_000);
      expect(b.has('Retry')).toBe(true);
      b.refuse = undefined;
      await b.press('select');
      await b.until(/^\$\d/, 20_000);
      expect(b.errors).toEqual([]);
    }, 60_000);
  }

  test('a host the app did not list is refused by the badge server', async () => {
    const b = await newBadge({ hosts: ['elsewhere.example.com'] });
    await b.until('Not allowed yet', 5_000);
  }, 30_000);

  test('a request the server cannot verify is refused', async () => {
    const other = await testBadge('xorr');
    const b = await newBadge({ sign: other.sign });
    await b.until('Server said no', 10_000);
  }, 30_000);
});

describe('price alerts fire on the badge', () => {
  test('a crossed alert flashes the LEDs, shows the price, and SELECT opens a trade on it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'xorr-store-'));
    const file = join(dir, 'storage.json');
    writeFileSync(file, JSON.stringify({ tabk: 'stock', alerts: [{ s: 'NVDAx', above: true, px: '1.00' }] }));
    const b = await newBadge({ storage: file });
    await b.until('NVDAx above $1.00', 20_000);
    expect(b.has(/^Now \$[\d.]+$/)).toBe(true);
    await b.tick(600);
    expect(b.ledHistory.some((l) => l.every((v) => v !== 0))).toBe(true); // all eight lit
    expect(b.has('Trade')).toBe(true);
    await b.press('select');
    expect(b.has('Buy NVDAx')).toBe(true);
    expect(b.screen.hint).toContain('SELECT go');
    expect(JSON.parse(readFileSync(file, 'utf8')).alerts).toEqual([]);
  }, 60_000);
});
