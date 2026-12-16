// XOR end to end on a simulated badge, nothing faked: the badge app's own main.lua opens on the XOR
// tab -> the real XORR server (badge-signed) -> the REAL XOR Live running locally (CoinGecko live
// trades, Claude's call) -> SELECT takes the call -> Solana Pay QR -> a phone wallet pays a live
// Jupiter route to the call's token on a local validator holding copies of the mainnet accounts that
// route uses -> the badge shows the fill -> the server reports it to XOR Live -> the tab shows the position.
//
// Needs XOR Live (apps/xor-live) on XOR_LIVE_URL (default http://127.0.0.1:8790); without it the suite
// is skipped with a message. With it: SOLANA_RPC_URL (mainnet, to copy accounts from), XOR_FILL_TOKEN
// (XOR Live's fills bearer) and, when no call is open, XOR_LOOK_TOKEN or XOR_ADMIN_TOKEN (the bearer of
// XOR Live's POST /api/look, to ask XOR to look now).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair } from '@solana/web3.js';
import { Badge, svg } from './badge';
import { Wallet, rpcAt } from './fork';
import { routeAccounts, simPort, startValidator, type Validator } from './validator';
import { testBadge } from '../helpers';

const APP_DIR = join(import.meta.dir, '../../../app');
const HOST = 'xorr-badge.201-18-198-162.sslip.io';
const ORIGIN = `https://${HOST}`;
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const PORT = simPort();
const XOR = (process.env.XOR_LIVE_URL || 'http://127.0.0.1:8790').replace(/\/+$/, '');
// XOR_PROOF_OUT=<file.json>: also write what this run saw (the call, the local chain, the fill, what
// XOR Live recorded) there, with the badge's Filled screen as an SVG beside it. Nothing is asserted on it.
const PROOF_OUT = process.env.XOR_PROOF_OUT;
const proof: Record<string, any> = {};

const unreachable = await fetch(`${XOR}/api/badge`, { signal: AbortSignal.timeout(4_000) }).then(
  (r) => (r.ok ? null : `HTTP ${r.status}`),
  (e) => (e as Error).message,
);
if (unreachable) {
  console.warn(`\n[xor e2e] SKIPPED: XOR Live is not reachable at ${XOR}/api/badge (${unreachable}).\n` +
    `           Start apps/xor-live (port 8790) or set XOR_LIVE_URL, then run this suite again.\n`);
}

const getJson = async (path: string) => {
  const r = await fetch(`${XOR}${path}`, { signal: AbortSignal.timeout(8_000) });
  if (!r.ok) throw new Error(`XOR Live ${path}: HTTP ${r.status} ${(await r.text()).slice(0, 160)}`);
  return r.json() as Promise<any>;
};

/** XOR's open call; asks XOR to look now (POST /api/look) when there is none, and waits for it. */
async function openCall(): Promise<any> {
  let b = await getJson('/api/badge');
  if (b.call && b.call.exp > 240) return b.call;
  const token = process.env.XOR_LOOK_TOKEN || process.env.XOR_ADMIN_TOKEN;
  if (!token) throw new Error('Setup required: XOR has no open call with 4+ minutes left, and XOR_LOOK_TOKEN (or XOR_ADMIN_TOKEN) is not set to ask it to look');
  // XOR Live answers when it has decided (a Claude tool loop), or 202 when it scans first. With no
  // survivors from the last scan there is nothing to call, so ask for a fresh scan.
  const rescan = /(^|\D)0 survive/.test(String(b.note));
  const r = await fetch(`${XOR}/api/look`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(rescan ? { rescan: true } : {}), signal: AbortSignal.timeout(240_000) });
  if (!r.ok) throw new Error(`XOR Live /api/look: HTTP ${r.status} ${(await r.text()).slice(0, 160)}`);
  for (let i = 0; i < 100; i++) {
    await Bun.sleep(3_000);
    b = await getJson('/api/badge');
    if (b.call && b.call.exp > 240) return b.call;
  }
  throw new Error(`XOR looked and made no call within 5 minutes (it passes on most pools; state "${b.state}", note "${b.note}"). Run again later.`);
}

async function portFree(port: number) {
  for (let i = 0; i < 40; i++) {
    if (!(await rpcAt(`http://127.0.0.1:${port}`, 'getHealth').then(() => true, () => false))) return;
    await Bun.sleep(500);
  }
  throw new Error(`port ${port} is still taken by another validator`);
}

describe.skipIf(!!unreachable)('XOR on a simulated badge: the agent\'s call, taken with a wallet', () => {
  let fork: Validator;
  let handler: (req: Request) => Promise<Response>;
  let wallet: Wallet;
  let badge: Badge;
  let call: any; // /api/badge's call
  let full: any; // /api/call/:id
  let signature = '';
  const serverLog: string[] = [];

  beforeAll(async () => {
    const mainnet = process.env.SOLANA_RPC_URL;
    if (!mainnet) throw new Error('Setup required: SOLANA_RPC_URL (a mainnet RPC) for the local validator to copy accounts from');
    if (!process.env.XOR_FILL_TOKEN) throw new Error('Setup required: XOR_FILL_TOKEN (XOR Live\'s bearer for POST /api/fills)');
    if (mainnet.includes('127.0.0.1')) throw new Error('SOLANA_RPC_URL must be a mainnet RPC, not the local validator');

    call = await openCall();
    full = await getJson(`/api/call/${call.id}`);
    Object.assign(proof, { xorLive: XOR, startedAt: new Date().toISOString(), badgeBefore: await getJson('/api/badge'), call: full });
    expect(full.mint).toBeTruthy();

    process.env.SOLANA_RPC_URL = `http://127.0.0.1:${PORT}`; // the server under test trades on the local chain
    const { quote, swapInstructions } = await import('../../src/jupiter');
    const kp = Keypair.generate();
    const me = kp.publicKey.toBase58();
    // Every amount the badge may pay, sampled for about a minute: Jupiter's pick drifts between quotes,
    // and a busy long-tail token is routed through many venues (each with its own lookup tables).
    const answers = [];
    for (let i = 0; i < 15; i++) {
      for (const usd of [call.usd, 5]) answers.push(await swapInstructions(await quote(USDC, full.mint, BigInt(Math.round(usd * 1e6)), 300), me));
      await Bun.sleep(1200);
    }
    await portFree(PORT);
    fork = await startValidator({ mainnet, route: await routeAccounts(mainnet, answers), wallet: me, usdc: 50_000_000n, port: PORT });
    proof.localValidator = { url: fork.url, genesisHash: await rpcAt(fork.url, 'getGenesisHash'), wallet: me, clonedFrom: new URL(mainnet).host };

    const { createApp } = await import('../../src/app');
    const { makeVerifier } = await import('../../src/badge');
    const signer = await testBadge('xorr');
    handler = createApp({
      origin: ORIGIN,
      verify: makeVerifier('xorr', signer.keys),
      appDir: APP_DIR,
      xorLive: XOR,
      xorFillToken: process.env.XOR_FILL_TOKEN,
      log: (l) => serverLog.push(l),
    }) as any;
    wallet = new Wallet(fork.url, handler, kp);
    const store = join(mkdtempSync(join(tmpdir(), 'xorr-store-')), 'storage.json');
    writeFileSync(store, '{}'); // a fresh badge opens on the XOR tab
    badge = new Badge({ appDir: APP_DIR, route: { [HOST]: handler }, sign: signer.sign, rpcUrl: fork.url, storage: store });
    await badge.boot();
  }, 900_000);

  afterAll(async () => {
    if (PROOF_OUT) {
      proof.finishedAt = new Date().toISOString();
      proof.serverLog = serverLog.filter((l) => l.startsWith('xor '));
      writeFileSync(PROOF_OUT, JSON.stringify(proof, null, 2) + '\n');
    }
    await badge?.quit();
    fork?.stop();
  });

  test('opens on the XOR tab: the call, the live tape, the 60 s flow, CoinGecko credit', async () => {
    await badge.until(`BUY $${call.usd} ${String(call.sym).slice(0, 8)}`, 20_000);
    expect(badge.has('Data by CoinGecko')).toBe(true);
    expect(badge.has(/^(live|scan|owner)  \d+:\d\d$/)).toBe(true); // the trigger (owner: a POST /api/look, as openCall makes) and the time left
    // Conviction as five bars beside the title: as many lavender as the call's conviction.
    const lit = badge.screen.objs.filter((o) => o.k === 'rect' && o.y > 50 && o.y < 80 && o.x >= 266 && o.c === 0xab9ff2).length;
    expect(lit).toBe(Number(call.conv));
    expect(badge.has(/ 60s \d+:\d+ in \$/)).toBe(true);
    expect(badge.has(/^[BS] \$\S+ \d+[sm] \S*$/)).toBe(true); // at least one live trade on the tape
    expect(badge.screen.hint).toContain('SELECT take');
    await badge.tick(1500);
    expect(badge.ledHistory.some((l) => l.every((v) => v !== 0))).toBe(true); // the new call: all eight pulse
    expect(badge.errors).toEqual([]);
  }, 60_000);

  test('SELECT takes the call: buy only, QR, the wallet pays, the chain executes, the badge shows the fill', async () => {
    await badge.press('select');
    expect(badge.has(`Buy ${call.sym}`)).toBe(true);
    expect(badge.has('XOR call')).toBe(true);
    await badge.press('right'); // no sell side on a call
    expect(badge.has(`Buy ${call.sym}`)).toBe(true);
    await badge.press('select');
    await badge.until(() => !!badge.qr(), 20_000);
    const link = badge.qr()!;
    expect(link).toStartWith(`solana:${ORIGIN}/pay/`);
    // Jupiter can re-route between copying the route's accounts and this request; the server then
    // refuses to build ("lookup table … not found") and a phone would simply scan the QR again.
    let paid: Awaited<ReturnType<Wallet['pay']>> | undefined;
    for (let attempt = 1; !paid; attempt++) {
      try { paid = await wallet.pay(link); } catch (e) {
        if (attempt >= 12 || !/lookup table \S+ not found/.test((e as Error).message)) throw e;
        (proof.rescans ??= []).push((e as Error).message);
        await Bun.sleep(5_000);
      }
    }
    signature = paid.sig;
    expect(paid.message).toContain(`of ${String(full.symbol).slice(0, 12)}`);
    const tx = await rpcAt<any>(fork.url, 'getTransaction', [paid.sig, { maxSupportedTransactionVersion: 0, encoding: 'json', commitment: 'confirmed' }]);
    expect((tx.meta.logMessages as string[]).some((l) => l.includes(`xorr xor ${call.id}`))).toBe(true);
    await badge.until('Filled', 60_000);
    proof.fill = { signature: paid.sig, walletMessage: paid.message, slot: tx.slot, logs: (tx.meta.logMessages as string[]).filter((l) => l.includes('xorr')), err: tx.meta.err };
    proof.filledScreen = badge.screen.objs.filter((o) => o.k === 'text').map((o) => o.t);
    if (PROOF_OUT) writeFileSync(PROOF_OUT.replace(/\.json$/, '') + '-filled.svg', svg(badge.screen));
    expect(badge.has(new RegExp(`^\\+[\\d.]+ ${String(full.symbol).slice(0, 12).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`))).toBe(true);
    expect(await wallet.tokenBalance(full.mint)).toBeGreaterThan(0);
    expect(badge.errors).toEqual([]);
  }, 180_000);

  test('the fill is reported to XOR Live, and the XOR tab shows the position', async () => {
    const line = serverLog.find((l) => l.startsWith('xor fill '));
    expect(line).toBeDefined();
    expect(line).toContain(`call=${call.id} reported`);
    await badge.press('select'); // done -> home, still on XOR
    // The position: its own card (HOLD, pnl), or next to the call if XOR keeps that call open.
    await badge.until((b) => b.has(/^HOLD \$\d+ /) || b.has(/  pos [+-?]/), 20_000);
    const live = await getJson('/api/badge');
    Object.assign(proof, { fillReport: line, badgeAfter: live, callAfter: await getJson(`/api/call/${call.id}`) });
    expect(live.pos?.via).toBe('badge');
    expect(signature.startsWith(String(live.pos?.sig).slice(0, 8))).toBe(true);
  }, 60_000);

  test('stays inside the badge server limits while polling XOR every 3 s', async () => {
    const perMinute = (list: { at: number }[]) => {
      let worst = 0;
      for (const c of list) worst = Math.max(worst, list.filter((d) => d.at >= c.at && d.at < c.at + 60_000).length);
      return worst;
    };
    await badge.tick(60_000, 500);
    expect(perMinute(badge.http)).toBeLessThanOrEqual(60);
    expect(perMinute(badge.rpcs)).toBeLessThanOrEqual(30);
    expect(badge.http.filter((h) => h.err)).toEqual([]);
    expect(badge.screen.n).toBeLessThanOrEqual(128);
    expect(badge.errors).toEqual([]);
  }, 300_000);
});
