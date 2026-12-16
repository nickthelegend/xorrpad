// The Breakpoint badge, simulated live in a browser: the app's own main.lua (under host.lua, with the badge's limits)
// runs in real time against the real XORR badge server and the real XOR Live agent. Its screen objects and 8 LEDs
// are drawn in the page; the page's buttons (or the keyboard) press the badge's keys.
//
// Trading (LIVE_SIGNER=wallet, the default): SELECT and the badge server's built-in wallet (a throwaway key here) signs
// and sends the real Jupiter swap on a local validator that holds copies of the mainnet accounts of the route
// (validator.ts) and gives that wallet 2 SOL and 50 USDC; the badge shows "Sending…" then "Filled". No QR.
// LIVE_SIGNER=solana-pay: the badge shows a Solana Pay QR instead, and the "phone wallet" panel in the page is a
// SIMULATED wallet that pays the real Solana Pay request the badge server built.
// A fill of XOR's call goes back to XOR Live as network "sim" only when XOR_FILL_TOKEN is set. Nothing on screen is
// drawn by hand.
//
//   cd badge/server && SOLANA_RPC_URL=<mainnet> [XOR_FILL_TOKEN=…] [XOR_LIVE_URL=http://127.0.0.1:8790] \
//     SOLANA_TEST_VALIDATOR=… bun test/sim/live.ts        -> http://127.0.0.1:8730 (LIVE_PORT)
// SOLANA_TEST_VALIDATOR must be Agave 4.x: Jupiter v6 on mainnet is an sBPF v3 program, and an older validator
// answers every swap with "Program is not deployed". POST /prepare?sym=TSLAx copies any badge market's route too.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair } from '@solana/web3.js';
import { Badge, type Screen } from './badge';
import { Wallet, rpcAt } from './fork';
import { routeAccounts, simPort, startValidator, type Validator } from './validator';
import { testBadge } from '../helpers';
import { MARKETS } from '../../src/markets';
// No rpc.ts in these two: it reads SOLANA_RPC_URL when first imported, which must be the local chain (set below).
import { HotWallet } from '../../src/wallet';
import { Guard } from '../../src/guard';
// @ts-ignore: plain CommonJS, MIT (kazuhikoarase/qrcode-generator), already in the repo's site/ dependencies
import qrcode from '../../../../site/node_modules/qrcode-generator/qrcode.js';

const APP_DIR = join(import.meta.dir, '../../../app');
const HOST = 'xorr-badge.201-18-198-162.sslip.io';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', SOL = 'So11111111111111111111111111111111111111112';
// LIVE_PAY=sol: the wallet holds no USDC, so the badge server's buys pay with SOL. A memecoin's SOL pool is then one
// hop, and Jupiter's route (and its lookup tables) changes far less between the copy and the swap than USDC → SOL → token.
const PAY_SOL = process.env.LIVE_PAY === 'sol';
const PORT = Number(process.env.LIVE_PORT || 8730), CHAIN = Number(process.env.LIVE_CHAIN_PORT || simPort());
const SERVER_WALLET = process.env.LIVE_SIGNER !== 'solana-pay';
const XOR = (process.env.XOR_LIVE_URL || 'http://127.0.0.1:8790').replace(/\/+$/, '');
const mainnet = process.env.SOLANA_RPC_URL;
if (!mainnet || mainnet.includes('127.0.0.1')) throw new Error('Setup required: SOLANA_RPC_URL (mainnet, to copy route accounts from)');
if (!SERVER_WALLET && !process.env.XOR_FILL_TOKEN) throw new Error('Setup required: XOR_FILL_TOKEN');
if (!process.env.SOLANA_TEST_VALIDATOR) throw new Error('Setup required: SOLANA_TEST_VALIDATOR (an Agave 4.x solana-test-validator; Jupiter v6 is sBPF v3)');

process.env.SOLANA_RPC_URL = `http://127.0.0.1:${CHAIN}`; // the badge server trades on the local chain
// Pools whose whole state is in their accounts, so the copy trades as mainnet would (operator-quoted venues like BisonFi
// or HumidiFi pay zero on a frozen copy), and few enough that Jupiter's pick holds between the copy and the trade.
// JUPITER_DEXES= (empty) lets Jupiter use every venue, as the server does on mainnet.
process.env.JUPITER_DEXES ??= 'Whirlpool,Pump.fun Amm';
const kp = Keypair.generate();
// The badge server's own wallet (a throwaway key file, mode 600, in a temp folder), funded by the local validator.
const hot = SERVER_WALLET ? HotWallet.loadOrCreate(join(mkdtempSync(join(tmpdir(), 'xorr-live-key-')), 'badge-wallet.json')).wallet : undefined;
const me = hot ? hot.address : kp.publicKey.toBase58();
const { createApp } = await import('../../src/app');
const { makeVerifier } = await import('../../src/badge');
const { quote, swapInstructions } = await import('../../src/jupiter');
const signer = await testBadge('xorr');
const handler = createApp({ origin: `https://${HOST}`, verify: makeVerifier('xorr', signer.keys), appDir: APP_DIR, xorLive: XOR,
  xorFillToken: process.env.XOR_FILL_TOKEN, log: (l: string) => events.push({ t: Date.now(), m: `server: ${l}` }),
  // testBadge signs as badge T3ST01: the owner of the server wallet here.
  ...(hot ? { wallet: hot, guard: new Guard({ owners: ['T3ST01'], maxTradeUsd: 25, dailyUsd: 100, perMinute: 4 }) } : { signer: 'solana-pay' as const }) }) as any;
const wallet = new Wallet(`http://127.0.0.1:${CHAIN}`, handler, kp);
const store = join(mkdtempSync(join(tmpdir(), 'xorr-live-')), 'storage.json');
writeFileSync(store, '{}');
const badge = new Badge({ appDir: APP_DIR, route: { [HOST]: handler }, sign: signer.sign, rpcUrl: `http://127.0.0.1:${CHAIN}`, storage: store });
await badge.boot();

const events: { t: number; m: string }[] = [];
const note = (m: string) => { events.push({ t: Date.now(), m }); if (events.length > 40) events.shift(); console.log(m); };
let chain: { state: 'none' | 'starting' | 'ready' | 'failed'; mint?: string; error?: string; v?: Validator } = { state: 'none' };
let paying = false, lastSig = '';

/** Copy the live Jupiter route for the call's token into a local validator (about a minute). */
async function prepare(mint: string, usd: number, fresh = false) {
  if (chain.state === 'starting' || (!fresh && chain.state === 'ready' && chain.mint === mint)) return;
  chain.v?.stop();
  chain = { state: 'starting', mint };
  note(`chain: copying the live Jupiter route for ${mint.slice(0, 6)}… from mainnet`);
  try {
    const answers = [];
    // SOL's dollar price from Jupiter's own quote (1 SOL → USDC), to size the SOL-paid routes like the badge's dollars.
    const solUsd = PAY_SOL ? Number((await quote(SOL, USDC, 1_000_000_000n, 300)).outAmount) / 1e6 : 0;
    for (let i = 0; i < 5; i++) {
      for (const u of [...new Set([usd, 5, 10])]) answers.push(await swapInstructions(PAY_SOL
        ? await quote(SOL, mint, BigInt(Math.round((u / solUsd) * 1e9)), 300)
        : await quote(USDC, mint, BigInt(Math.round(u * 1e6)), 300), me));
      await Bun.sleep(1000);
    }
    for (let i = 0; i < 40 && (await rpcAt(`http://127.0.0.1:${CHAIN}`, 'getHealth').then(() => true, () => false)); i++) await Bun.sleep(500);
    chain.v = await startValidator({ mainnet: mainnet!, route: await routeAccounts(mainnet!, answers), wallet: me, usdc: PAY_SOL ? 0n : 50_000_000n, port: CHAIN });
    chain.state = 'ready';
    note(`chain: ready (local validator with the route's mainnet accounts; the wallet ${PAY_SOL ? 'pays with SOL' : 'holds 50 USDC'})`);
  } catch (e) { chain = { state: 'failed', mint, error: (e as Error).message }; note(`chain: failed: ${(e as Error).message}`); }
}

// Real time: the badge's clock runs at wall speed; each new XOR call starts its chain copy.
let lastCall = '', lock: Promise<unknown> = Promise.resolve();
const serial = <T,>(fn: () => Promise<T>) => { const p = lock.then(fn, fn); lock = p.catch(() => {}); return p; };
let ticking = false;
setInterval(() => { if (ticking) return; ticking = true; serial(() => badge.tick(100, 100)).finally(() => { ticking = false; }); }, 100);
setInterval(async () => {
  try {
    const b = await (await fetch(`${XOR}/api/badge`, { signal: AbortSignal.timeout(5000) })).json() as any;
    // LIVE_FOLLOW_CALLS=off keeps the chain copied with POST /prepare (a new call would otherwise restart it).
    if (b.call && b.call.id !== lastCall) { lastCall = b.call.id; note(`XOR call ${b.call.sym}: ${b.call.why}`); if (process.env.LIVE_FOLLOW_CALLS !== 'off') prepare(b.call.mint, b.call.usd); }
  } catch { /* XOR Live offline: the badge says so itself */ }
}, 3000);

/** The QR's modules as rows of 0/1, so the page draws the same code on the badge's own screen. */
function qrRows(text: string) { const q = qrcode(0, 'M'); q.addData(text); q.make(); const n = q.getModuleCount(); return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => (q.isDark(r, c) ? '1' : '0')).join('')); }
function qrSvg(text: string) { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); }
function view() {
  const s: Screen = badge.screen, link = badge.qr();
  return { screen: s, meshSent: badge.meshSent.slice(-3), leds: badge.leds, qr: link ? qrSvg(link) : null, qrRows: link ? qrRows(link) : null, link, chain: { state: chain.state, error: chain.error }, wallet: me, mode: hot ? 'wallet' : 'solana-pay', paying, lastSig, events: events.slice(-8), errors: badge.errors.slice(-3) };
}

Bun.serve({
  port: PORT, hostname: '127.0.0.1', idleTimeout: 0,
  async fetch(req) {
    const u = new URL(req.url);
    if (u.pathname === '/') return new Response(Bun.file(join(import.meta.dir, 'live.html')));
    if (u.pathname.startsWith('/app/') && !u.pathname.includes('..')) return new Response(Bun.file(join(APP_DIR, u.pathname.slice(5))));
    if (u.pathname === '/state') return Response.json(view());
    // Any badge market (a Stocks or Crypto buy, not only XOR's call): copy its live Jupiter route the same way.
    if (u.pathname === '/prepare' && req.method === 'POST') {
      // ?mint= copies any token's route (a trending one, an xorrpad handoff), ?sym= one of the badge's markets.
      const mint = u.searchParams.get('mint');
      if (mint && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) { prepare(mint, Number(u.searchParams.get('usd') || 5), true); return Response.json({ ok: true, mint }); }
      const m = MARKETS.find(x => x.sym.toLowerCase() === (u.searchParams.get('sym') || '').toLowerCase());
      if (!m) return Response.json({ error: `unknown market; one of ${MARKETS.map(x => x.sym).join(', ')}, or ?mint=` }, { status: 400 });
      prepare(m.mint, Number(u.searchParams.get('usd') || 5), true);
      return Response.json({ ok: true, sym: m.sym, mint: m.mint });
    }
    // Another badge running XORR, over the mesh: POST /mesh?from=7K2Q9M&name=@ana with the message as the body.
    if (u.pathname === '/mesh' && req.method === 'POST') {
      const from = (u.searchParams.get('from') || 'B4DGE2').replace(/\W/g, '').slice(0, 8), name = (u.searchParams.get('name') || '@friend').replace(/\s/g, '').slice(0, 20);
      const msg = await req.json().catch(() => null);
      if (!msg) return Response.json({ error: 'body must be JSON' }, { status: 400 });
      await serial(() => badge.meshFrom(from, name, msg));
      return Response.json({ ok: true });
    }
    if (u.pathname === '/key' && req.method === 'POST') { const k = u.searchParams.get('k') || ''; if (/^(up|down|left|right|select|back)$/.test(k)) await serial(() => badge.press(k)); return Response.json({ ok: true }); }
    if (u.pathname === '/pay' && req.method === 'POST') {
      const link = badge.qr();
      if (!link) return Response.json({ error: 'the badge shows no QR' }, { status: 400 });
      if (chain.state !== 'ready') return Response.json({ error: `the local chain is ${chain.state}${chain.error ? ': ' + chain.error : ''}` }, { status: 409 });
      paying = true;
      try {
        let r;
        try { r = await wallet.pay(link); }
        catch (e) {
          // Jupiter can route the same pair through other pools a minute later: an account or lookup table the copy
          // doesn't hold. Copy the route Jupiter picks now, once, and pay again (the badge's QR is still the same order).
          const msg = (e as Error).message;
          if (!/not found|not deployed|Unsupported program|AccountNotFound/i.test(msg) || !chain.mint) throw e;
          note(`wallet: ${msg.split('\n')[0]}; the route changed, copying the one Jupiter picks now`);
          await prepare(chain.mint, 5, true);
          if (chain.state !== 'ready') throw new Error(`the local chain is ${chain.state}${chain.error ? ': ' + chain.error : ''}`);
          r = await wallet.pay(link);
        }
        lastSig = r.sig; note(`wallet: signed and sent ${lastSig.slice(0, 8)}… (${r.label})`); return Response.json({ signature: lastSig });
      }
      catch (e) { note(`wallet: ${(e as Error).message.split('\n')[0]}`); return Response.json({ error: (e as Error).message.split('\n')[0] }, { status: 500 }); }
      finally { paying = false; }
    }
    return new Response('not found', { status: 404 });
  },
});
console.log(`badge simulator on http://127.0.0.1:${PORT} · XOR Live ${XOR} · wallet ${me}`);
const stop = async () => { chain.v?.stop(); await badge.quit(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
