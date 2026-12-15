// The badge's newer features on a simulated badge, against the REAL hosted XOR Live (CoinGecko's trending pools,
// the strategy book, real backtests, XOR's record, the xorrpad's handoff) and the real XORR server code. Nothing
// is signed or sent on chain here: each flow runs up to the Solana Pay QR (trade.fork.test.ts pays one end to end).
//
// Needs XOR_LIVE_URL (XOR Live with /api/trending, /api/strategies, /api/backtest, /api/handoff), XOR_FILL_TOKEN
// (its bearer, for the handoff) and SOLANA_RPC_URL (mainnet, read only). Skipped with a message without XOR Live.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Badge } from './badge';
import { testBadge } from '../helpers';

const APP_DIR = join(import.meta.dir, '../../../app');
const HOST = 'xorr-badge.201-18-198-162.sslip.io';
const ORIGIN = `https://${HOST}`;
const XOR = (process.env.XOR_LIVE_URL || 'http://127.0.0.1:8790').replace(/\/+$/, '');
const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';

const missing = await fetch(`${XOR}/api/trending`, { signal: AbortSignal.timeout(8_000) }).then(
  (r) => (r.ok ? null : `HTTP ${r.status}`),
  (e) => (e as Error).message,
);
if (missing) console.warn(`\n[features] SKIPPED: XOR Live has no /api/trending at ${XOR} (${missing}).\n`);

describe.skipIf(!!missing)('the badge\'s newer features, on the real XOR Live', () => {
  let handler: (req: Request) => Promise<Response>;
  let signer: Awaited<ReturnType<typeof testBadge>>;
  const badges: Badge[] = [];
  const serverLog: string[] = [];

  const store = (data: object) => {
    const f = join(mkdtempSync(join(tmpdir(), 'xorr-store-')), 'storage.json');
    writeFileSync(f, JSON.stringify(data));
    return f;
  };
  const newBadge = async (data: object) => {
    const b = new Badge({ appDir: APP_DIR, route: { [HOST]: handler }, sign: signer.sign, rpcUrl: process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com', storage: store(data) });
    badges.push(b);
    return b.boot();
  };

  beforeAll(async () => {
    // A handoff left by an earlier run would show over every screen here: mark any waiting one done first.
    const token = process.env.XOR_FILL_TOKEN;
    for (let i = 0; token && i < 20; i++) {
      const h = ((await (await fetch(`${XOR}/api/badge`)).json()) as any).handoff;
      if (!h) break;
      await fetch(`${XOR}/api/handoff/${h.id}/done`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
    }
    const { createApp } = await import('../../src/app');
    const { makeVerifier } = await import('../../src/badge');
    signer = await testBadge('xorr');
    handler = createApp({ origin: ORIGIN, verify: makeVerifier('xorr', signer.keys), appDir: APP_DIR, xorLive: XOR, xorFillToken: process.env.XOR_FILL_TOKEN, log: (l) => serverLog.push(l) }) as any;
  });

  afterAll(async () => {
    for (const b of badges) await b.quit();
  });

  test('Trending: CoinGecko\'s pools, and SELECT buys any of them by mint up to the QR', async () => {
    const b = await newBadge({ tabk: 'trend' });
    await b.until(/^\$[\d.]+$/, 30_000);
    expect(b.has('Data by CoinGecko')).toBe(true);
    expect(b.has(/^Vol \$/)).toBe(true);
    await b.press('select');
    expect(b.has(/^Buy /)).toBe(true);
    await b.press('select');
    await b.until(() => !!b.qr(), 20_000);
    expect(b.qr()).toStartWith(`solana:${ORIGIN}/pay/`);
    expect(b.errors).toEqual([]);
  }, 90_000);

  test('Strategies: the book, a real backtest on SOL, ranked by return', async () => {
    const b = await newBadge({ tabk: 'strat' });
    await b.until('All strategies', 20_000);
    await b.press('down');
    expect(b.screen.hint).toContain('SELECT backtest');
    await b.press('select');
    expect(b.has('Backtest')).toBe(true);
    expect(b.has('SOL')).toBe(true);
    await b.press('select');
    await b.until(/^SOL, 30 days$/, 480_000, 3_000); // XOR Live can take minutes on a cold cache
    expect(b.texts().some((t) => /^[+-]?\d+\.\d%$/.test(t)) || b.has('No trades in this window')).toBe(true);
    expect(b.errors).toEqual([]);
  }, 600_000);

  test('XOR: DOWN shows its graded record (or says there is none yet)', async () => {
    const b = await newBadge({});
    await b.until(/Data by CoinGecko/, 20_000);
    await b.press('down');
    expect(b.has("XOR's record")).toBe(true);
    expect(b.has('No graded calls yet') || b.has(/ won, \d+ lost, \d+ graded$/)).toBe(true);
    await b.press('back');
    expect(b.has("XOR's record")).toBe(false);
  }, 60_000);

  test('xorrpad handoff: said on the pad, shown on the badge, signed from its QR, then cleared', async () => {
    const token = process.env.XOR_FILL_TOKEN;
    if (!token) throw new Error('Setup required: XOR_FILL_TOKEN (XOR Live\'s bearer, also used for /api/handoff)');
    const b = await newBadge({ tabk: 'stock' });
    await b.until(/^\$\d/, 20_000);
    const r = await fetch(`${XOR}/api/handoff`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ side: 'buy', sym: 'BONK', mint: BONK, usd: 3, note: 'test run: features.live.test.ts' }),
    });
    expect(r.ok).toBe(true);
    const { id } = (await r.json()) as { id: string };
    await b.until('From your xorrpad', 20_000);
    expect(b.has('Buy $3 BONK')).toBe(true);
    await b.press('select');
    await b.until(() => !!b.qr(), 20_000);
    expect(b.has('Buy $3')).toBe(true);
    // The badge told XOR Live the handoff was taken: it's no longer offered.
    for (let i = 0; i < 10; i++) {
      const v = (await (await fetch(`${XOR}/api/badge`)).json()) as any;
      if (!v.handoff || v.handoff.id !== id) return;
      await Bun.sleep(1_000);
    }
    throw new Error('the handoff was still offered after the badge took it');
  }, 90_000);

  test('an alert armed to buy goes straight to the order and its QR when it hits', async () => {
    const b = await newBadge({ tabk: 'stock', alerts: [{ s: 'NVDAx', above: true, px: '1.00', buy: 2 }] });
    await b.until(() => !!b.qr(), 40_000);
    expect(b.has('Buy $2')).toBe(true);
    expect(b.has('NVDAx')).toBe(true);
  }, 60_000);

  test('mesh: a call from a nearby badge can be taken; SELECT opens it as XOR\'s call', async () => {
    const b = await newBadge({ tabk: 'stock' });
    await b.until(/^\$\d/, 20_000);
    await b.meshFrom('7K2Q9M', '@ana', { t: 'xc', id: 'c0ffee', s: 'BONK', u: 5 });
    expect(b.has('@ana shared a call')).toBe(true);
    expect(b.has('XOR: BUY $5 BONK')).toBe(true);
    await b.press('select');
    expect(b.has('Buy BONK')).toBe(true);
    expect(b.has('XOR call')).toBe(true);
    // A malformed message is ignored.
    await b.press('back');
    await b.meshFrom('7K2Q9M', '@ana', { t: 'xc', id: '../../x', s: 'BONK' });
    expect(b.has('shared a call')).toBe(false);
  }, 60_000);
});
