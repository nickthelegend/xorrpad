// The server's built-in wallet, end to end, nothing faked on the chain: the badge app's own main.lua (Lua 5.5, badge
// limits) -> the real XORR server in wallet mode (badge-signed requests, the owner's badge only, the caps) -> live
// Jupiter prices and routes -> the server wallet signs and sends -> a local validator holding copies of the mainnet
// accounts and programs those routes use executes the real swap -> the badge shows "Sending…" then "Filled". No QR,
// no phone wallet.
//
// Five server-signed swaps: a Ticket buy, a Wallet-tab sell, an alert's buy on hit, taking XOR's call and closing
// XOR's position. XOR's call is a REAL call recorded from the hosted XOR Live (recorded-xor-call.json), replayed by a
// local stand-in for XOR Live's /api/badge, /api/call/:id and /api/fills (times re-stamped), because live calls are
// rare and short. Then an empty wallet's refusal, and the secret key in no answer and no log line.
//
//   cd badge/server && SOLANA_RPC_URL=<mainnet, to copy accounts from> SOLANA_TEST_VALIDATOR=<Agave 4.4+> \
//     [BADGE_SIM_PORT=20899] [WALLET_PROOF_OUT=proof.json] bun test test/sim/wallet.fork.test.ts --timeout 600000
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import bs58 from 'bs58';
import { Badge, svg } from './badge';
import { rpcAt } from './fork';
import { routeAccounts, simPort, startValidator, type Validator } from './validator';
import { testBadge } from '../helpers';
import { HotWallet } from '../../src/wallet';
import { Guard } from '../../src/guard';

const APP_DIR = join(import.meta.dir, '../../../app');
const HOST = 'xorr-badge.201-18-198-162.sslip.io';
const ORIGIN = `https://${HOST}`;
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const TSLAX = 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB';
const PORT = simPort();
const XOR_PORT = Number(process.env.BADGE_XOR_PORT || 8731);
const LAV = 0xab9ff2;
const RECORDED = JSON.parse(readFileSync(join(import.meta.dir, 'recorded-xor-call.json'), 'utf8'));
const CALL = RECORDED.call;
const PROOF_OUT = process.env.WALLET_PROOF_OUT;

const mainnet = process.env.BADGE_SIM_MAINNET || process.env.SOLANA_RPC_URL;
if (!mainnet || mainnet.includes('127.0.0.1')) throw new Error('Setup required: SOLANA_RPC_URL (a mainnet RPC) for the fork to copy accounts from');
// Route only over pools whose whole state lives in their accounts, so a copy of them trades as mainnet would. Venues
// priced by quotes their operators push every slot (BisonFi, HumidiFi, SolFi, …) refuse or pay zero on a frozen copy
// (seen here: BisonFi > Pump.fun Amm failed with pump-amm ZeroQuoteAmount). Two venues also keep Jupiter's pick steady
// between the copy and the trade: TSLAx trades on Orca Whirlpools, XOR's call on Whirlpool (USDC/SOL) and Pump.fun Amm
// (SOL/NOVA); with ten venues its route moved to pools the copy didn't hold within three minutes. On mainnet the server
// uses every venue.
process.env.JUPITER_DEXES ||= 'Whirlpool,Pump.fun Amm';

let fork: Validator;
let handler: (req: Request) => Promise<Response>;
let signer: Awaited<ReturnType<typeof testBadge>>;
let wallet: HotWallet;
let keyFile: string;
let xorStub: ReturnType<typeof Bun.serve> | undefined;
const badges: Badge[] = [];
const serverLog: string[] = [];
const answers: string[] = []; // every body the server answered
const answered: string[] = []; // the method and route of each answer, in the same order
const fills: any[] = []; // what XOR Live's /api/fills received
const proof: Record<string, any> = { swaps: [] as any[] };

// XOR Live's view after the badge took the call: the position, as XOR Live shows it once a fill is reported.
let xorPos: any = null;
function xorView() {
  const v = structuredClone(RECORDED.badge);
  v.at = Math.floor(Date.now() / 1000);
  v.handoff = null;
  if (xorPos) {
    v.call = null;
    v.state = 'filled';
    v.pos = xorPos;
  } else {
    v.call.exp = 540;
    v.call.age = 60;
  }
  return v;
}

function startXorStub() {
  return Bun.serve({
    port: XOR_PORT,
    hostname: '127.0.0.1',
    async fetch(req) {
      const u = new URL(req.url);
      if (req.method === 'GET' && u.pathname === '/api/badge') return Response.json(xorView());
      if (req.method === 'GET' && u.pathname === `/api/call/${CALL.id}`) {
        if (xorPos) return Response.json({ ...CALL, state: 'taken' }, { status: 410 });
        return Response.json({ ...CALL, at: new Date(Date.now() - 60_000).toISOString(), expiresAt: new Date(Date.now() + 540_000).toISOString(), state: 'open' });
      }
      if (req.method === 'POST' && u.pathname === '/api/fills') {
        if (req.headers.get('authorization') !== 'Bearer sim-fill-token') return Response.json({ error: 'bad token' }, { status: 401 });
        const f = await req.json();
        fills.push(f);
        if (f.side !== 'sell') xorPos = { sym: CALL.symbol, usd: 5, pnl: '+0.0%', via: 'badge', sig: String(f.signature).slice(0, 12), mint: CALL.mint, callId: CALL.id };
        return Response.json({ ok: true });
      }
      return Response.json({ error: 'not here' }, { status: 404 });
    },
  });
}

function store(data: object) {
  const f = join(mkdtempSync(join(tmpdir(), 'xorr-store-')), 'storage.json');
  writeFileSync(f, JSON.stringify(data));
  return f;
}

async function newBadge(data: object = { tabk: 'stock' }) {
  const b = new Badge({ appDir: APP_DIR, route: { [HOST]: handler }, sign: signer.sign, rpcUrl: fork.url, storage: store(data) });
  badges.push(b);
  return b.boot();
}

const sending = (b: Badge) => b.texts().includes('Sending');
const failedScreen = (b: Badge) => !sending(b) && !b.has('Filled') && /CANCEL home$/.test(b.screen.hint ?? '') && b.screen.hint !== 'CANCEL home (it still sends)';

/** Lets the badge's clock run with real time passing too (the server wallet works in real time), until `want`. */
async function waitReal(b: Badge, want: string | RegExp | ((b: Badge) => boolean), ms = 150_000) {
  const ok = () => (typeof want === 'function' ? want(b) : b.has(want));
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (ok()) return b;
    if (b.errors.length || b.exited) break;
    if (failedScreen(b)) throw new Error(`the trade failed on the badge: ${JSON.stringify(b.texts())}`);
    await b.tick(1000, 250);
    await Bun.sleep(600);
  }
  throw new Error(`badge never showed ${String(want)}; screen: ${JSON.stringify(b.texts())}; errors: ${b.errors.join(' | ')}`);
}

/**
 * SELECT on a ticket, then waits for "Filled". Jupiter quotes mainnet as it is now, and can re-route between copying
 * the route's accounts and the trade (a long-tail token like XOR's call is routed through many venues). The local copy
 * then lacks that venue ("lookup table … not found", or a pool account the copy never had), or holds its pools as they
 * were minutes ago (the node's preflight refuses the swap on slippage). Nothing is signed into a block in either case:
 * the server refuses before sending. Only those refusals are tried again (each is recorded in the proof): the failed
 * screen's Back goes home, and `again` opens the same ticket.
 */
const FORK_DRIFT = /lookup table \S+ not found|AccountNotInitialized|AccountOwnedByWrongProgram|ConstraintOwner|not initialized|slippage|Slippage|ExceededSlippage|Price moved/;
async function sendUntilFilled(b: Badge, again: () => Promise<void>) {
  for (let attempt = 1; ; attempt++) {
    const n = serverLog.length;
    await b.press('select');
    expect(b.qr()).toBeUndefined(); // no Solana Pay QR: the server wallet signs
    try {
      await waitReal(b, 'Filled');
      return;
    } catch (e) {
      const lines = serverLog.slice(n).filter((l) => / (refused|why): /.test(l));
      const drift = lines.some((l) => FORK_DRIFT.test(l));
      (proof.reroutes ??= []).push(...lines);
      // At most 7 tries: the server takes 10 orders a minute from one badge.
      if (!drift || attempt >= 7) throw new Error(`${(e as Error).message}; server: ${lines.join(' || ')}`);
      await b.press('select'); // Back -> home
      await Bun.sleep(8_000);
      await again();
    }
  }
}

/** The signature the server wallet sent for its last order, from the server's own log line. */
function lastSig(): string {
  const line = [...serverLog].reverse().find((l) => / sig [1-9A-HJ-NP-Za-km-z]{80,90}$/.test(l));
  if (!line) throw new Error('no sent signature in the server log');
  return line.split(' sig ')[1];
}

/** Reads the swap on the local chain and checks the server wallet alone signed and paid for it. */
async function onChain(what: string, sig: string, b: Badge) {
  const tx = await rpcAt<any>(fork.url, 'getTransaction', [sig, { maxSupportedTransactionVersion: 0, encoding: 'json', commitment: 'confirmed' }]);
  expect(tx).toBeTruthy();
  expect(tx.meta.err).toBeNull();
  expect(tx.transaction.signatures).toEqual([sig]);
  expect(tx.transaction.message.accountKeys[0]).toBe(wallet.address); // fee payer and only signer
  expect(tx.transaction.message.header.numRequiredSignatures).toBe(1);
  const memo = (tx.meta.logMessages as string[]).filter((l) => l.includes('Memo') && l.includes('"'));
  const entry = { what, signature: sig, slot: tx.slot, fee: tx.meta.fee, memo: memo.map((l) => l.replace(/^Program log: Memo \(len \d+\): /, '')), screen: b.texts() };
  proof.swaps.push(entry);
  if (PROOF_OUT) writeFileSync(PROOF_OUT.replace(/\.json$/, '') + `-${proof.swaps.length}.svg`, svg(b.screen));
  return tx;
}

async function balance(mint: string) {
  const r = await rpcAt<any>(fork.url, 'getTokenAccountsByOwner', [wallet.address, { mint }, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
  return r.value.reduce((a: number, v: any) => a + Number(v.account.data.parsed.info.tokenAmount.uiAmountString), 0);
}

beforeAll(async () => {
  for (let i = 0; i < 40 && (await rpcAt(`http://127.0.0.1:${PORT}`, 'getHealth').then(() => true, () => false)); i++) await Bun.sleep(500);
  process.env.SOLANA_RPC_URL = `http://127.0.0.1:${PORT}`; // the server under test reads and writes the local chain
  const { quote, swapInstructions } = await import('../../src/jupiter');
  const { prices } = await import('../../src/markets');
  keyFile = join(mkdtempSync(join(tmpdir(), 'xorr-hot-')), 'badge-wallet.json');
  wallet = HotWallet.loadOrCreate(keyFile).wallet;
  const me = wallet.address;

  // The routes this run trades, asked of Jupiter now so their accounts can be copied; Jupiter's pick drifts between
  // quotes, so each trade is sampled several times.
  const px = (await prices()).get(TSLAX)!.usd;
  const novaUnits = (usd: number) => BigInt(Math.floor((usd / CALL.priceUsd) * 10 ** CALL.decimals));
  const ixs: any[] = [];
  for (let i = 0; i < 8; i++) {
    ixs.push(await swapInstructions(await quote(USDC, TSLAX, 5_000_000n), me));
    ixs.push(await swapInstructions(await quote(USDC, TSLAX, 2_000_000n), me));
    ixs.push(await swapInstructions(await quote(TSLAX, USDC, BigInt(Math.floor(((1.6 + i * 0.1) / px) * 1e8))), me));
    ixs.push(await swapInstructions(await quote(USDC, CALL.mint, 5_000_000n, 300), me));
    ixs.push(await swapInstructions(await quote(CALL.mint, USDC, novaUnits(3.5 + i * 0.4), 300), me));
    await Bun.sleep(1500);
  }
  // XOR's call is a long-tail token routed through many venues (each with its own lookup tables): sample it longer.
  for (let i = 0; i < 12; i++) {
    ixs.push(await swapInstructions(await quote(USDC, CALL.mint, 5_000_000n, 300), me));
    ixs.push(await swapInstructions(await quote(CALL.mint, USDC, novaUnits(4 + (i % 4) * 0.5), 300), me));
    await Bun.sleep(1200);
  }
  fork = await startValidator({ mainnet: mainnet!, route: await routeAccounts(mainnet!, ixs), wallet: me, usdc: 50_000_000n, port: PORT });
  proof.localValidator = { url: fork.url, genesisHash: await rpcAt(fork.url, 'getGenesisHash'), clonedFrom: new URL(mainnet!).host, startedAt: new Date().toISOString(), jupiterDexes: process.env.JUPITER_DEXES };
  proof.wallet = me;

  xorStub = startXorStub();
  const { createApp } = await import('../../src/app');
  const { makeVerifier } = await import('../../src/badge');
  signer = await testBadge('xorr'); // signs as badge T3ST01, the owner below
  const app = createApp({
    origin: ORIGIN,
    verify: makeVerifier('xorr', signer.keys),
    appDir: APP_DIR,
    wallet,
    guard: new Guard({ owners: ['T3ST01'], maxTradeUsd: 25, dailyUsd: 100, perMinute: 6, ledgerPath: join(mkdtempSync(join(tmpdir(), 'xorr-ledger-')), 'spend.json') }),
    xorLive: `http://127.0.0.1:${XOR_PORT}`,
    xorFillToken: 'sim-fill-token',
    log: (l) => serverLog.push(l),
  });
  handler = async (req) => {
    const res = await app(req);
    answers.push(await res.clone().text());
    answered.push(`${req.method} ${new URL(req.url).pathname.replace(/^(\/b\/order)\/.+$/, '$1/:id')}`);
    return res;
  };
}, 600_000);

afterAll(async () => {
  for (const b of badges) await b.quit();
  xorStub?.stop(true);
  fork?.stop();
  if (PROOF_OUT) {
    proof.finishedAt = new Date().toISOString();
    proof.xorFills = fills;
    proof.serverLog = serverLog.filter((l) => l.startsWith('wallet ') || l.startsWith('xor fill '));
    writeFileSync(PROOF_OUT, JSON.stringify(proof, null, 2) + '\n');
  }
});

describe('the server wallet trades for the badge: SELECT, no QR, Filled', () => {
  let badge: Badge;

  test('1. Ticket buy: $5 of TSLAx, signed and sent by the server wallet', async () => {
    badge = await newBadge();
    await badge.until(/^\$\d/, 20_000);
    await badge.press('select'); // TSLAx
    await badge.press('left'); // buy ticket
    expect(badge.has('Buy TSLAx')).toBe(true);
    expect(badge.has('$5')).toBe(true);
    await badge.press('select');
    expect(badge.qr()).toBeUndefined(); // no Solana Pay QR
    expect(badge.texts()).toContain('Sending');
    expect(badge.has('Buy $5 TSLAx')).toBe(true);
    expect(badge.screen.hint).toContain("XORR's wallet signs");
    await waitReal(badge, 'Filled');
    expect(badge.has(/^\+[\d.]+ TSLAx$/)).toBe(true);
    expect(badge.has(/^paid 5 USDC$/)).toBe(true);
    await waitReal(badge, /Confirmed on a local test chain, slot \d+/, 20_000);
    await badge.tick(600);
    expect(badge.ledHistory.some((l) => l.filter((v) => v !== 0).length === 1 && l.includes(0x00b45a))).toBe(true); // the green chase
    const tx = await onChain('Ticket buy $5 TSLAx', lastSig(), badge);
    expect(JSON.stringify(tx.meta.logMessages)).toContain('XORR badge T3ST01 buy TSLAx');
    expect(await balance(TSLAX)).toBeGreaterThan(0);
    await badge.press('left'); // the receipt
    expect(badge.qr()).toMatch(/^https:\/\/solscan\.io\/tx\/[1-9A-HJ-NP-Za-km-z]{80,90}$/);
    await badge.press('back');
    expect(badge.errors).toEqual([]);
  }, 300_000);

  test('2. Wallet tab: the server wallet\'s address as a QR, its balances, and a $2 TSLAx sell', async () => {
    await badge.press('select'); // done -> Stocks
    await badge.press('right', 'right', 'right', 'right'); // Stocks -> Crypto -> Memes -> Strategies -> Wallet
    await waitReal(badge, 'TSLAx', 30_000);
    expect(badge.has(`XORR wallet ${wallet.address.slice(0, 4)}..${wallet.address.slice(-4)}`)).toBe(true);
    expect(badge.qr()).toBe(`solana:${wallet.address}`);
    expect(badge.has(/^\$\d+ of \$100 left today$/)).toBe(true);
    expect(badge.has('USDC')).toBe(true);
    for (let i = 0; i < 6 && badge.label('TSLAx')?.c !== LAV; i++) await badge.press('down');
    expect(badge.label('TSLAx')?.c).toBe(LAV);
    const before = await balance(TSLAX);
    await badge.press('select');
    expect(badge.has('Sell TSLAx')).toBe(true);
    for (let i = 0; i < 6 && !badge.has('$2'); i++) await badge.press('down');
    expect(badge.has('$2')).toBe(true);
    await badge.press('select');
    expect(badge.qr()).toBeUndefined();
    await waitReal(badge, 'Filled');
    expect(badge.has(/^\+[\d.]+ USDC$/)).toBe(true);
    expect(badge.has(/^paid [\d.]+ TSLAx$/)).toBe(true);
    await onChain('Wallet-tab sell $2 TSLAx', lastSig(), badge);
    expect(await balance(TSLAX)).toBeLessThan(before);
  }, 300_000);

  test('3. An alert armed to buy: it fires on the price and the server wallet buys $2 by itself', async () => {
    await badge.quit();
    const b = await newBadge({ tabk: 'stock', alerts: [{ s: 'TSLAx', above: true, px: '1.00', buy: 2 }] });
    await waitReal(b, 'Filled');
    expect(b.toasts.some((t) => t === 'TSLAx above $1.00: buying $2')).toBe(true);
    expect(b.has(/^\+[\d.]+ TSLAx$/)).toBe(true);
    expect(b.has(/^paid 2 USDC$/)).toBe(true);
    await onChain('Alert buy on hit $2 TSLAx', lastSig(), b);
    expect(JSON.parse(readFileSync(b.storageFile, 'utf8')).alerts).toEqual([]);
    badge = b;
  }, 300_000);

  test('4. XOR\'s call: SELECT takes it, the server wallet buys, the fill is reported to XOR', async () => {
    await badge.quit();
    const b = await newBadge({}); // a fresh badge opens on the XOR tab
    await waitReal(b, `BUY $5 ${CALL.symbol}`, 20_000);
    expect(b.screen.hint).toContain('SELECT take');
    await b.press('select');
    expect(b.has(`Buy ${CALL.symbol}`)).toBe(true);
    expect(b.has('XOR call')).toBe(true);
    await sendUntilFilled(b, async () => {
      await waitReal(b, `BUY $5 ${CALL.symbol}`, 20_000);
      await b.press('select');
    });
    expect(b.has(new RegExp(`^\\+[\\d.]+ ${CALL.symbol}$`))).toBe(true);
    const tx = await onChain(`XOR call take $5 ${CALL.symbol} (recorded call ${CALL.id})`, lastSig(), b);
    expect(JSON.stringify(tx.meta.logMessages)).toContain(`xorr xor ${CALL.id}`);
    await waitReal(b, () => fills.length > 0, 20_000);
    expect(fills[0]).toMatchObject({ callId: CALL.id, via: 'badge', side: 'buy', network: 'sim', usd: 5 });
    expect(fills[0].signature).toBe(proof.swaps.at(-1).signature);
    expect(await balance(CALL.mint)).toBeGreaterThan(0);
    badge = b;
  }, 300_000);

  test('5. XOR\'s position: SELECT on the XOR tab closes it, selling all of it for USDC', async () => {
    await badge.press('select'); // done -> home (XOR tab)
    await waitReal(badge, new RegExp(`^HOLD \\$5 ${CALL.symbol}`), 20_000);
    expect(badge.screen.hint).toContain('SELECT close it');
    await badge.press('select');
    expect(badge.has(`Sell ${CALL.symbol}`)).toBe(true);
    expect(badge.has('Close XOR')).toBe(true);
    await sendUntilFilled(badge, async () => {
      await waitReal(badge, new RegExp(`^HOLD \\$5 ${CALL.symbol}`), 20_000);
      await badge.press('select');
    });
    expect(badge.has(/^\+[\d.]+ USDC$/)).toBe(true);
    const tx = await onChain(`XOR position close: all ${CALL.symbol}`, lastSig(), badge);
    expect(JSON.stringify(tx.meta.logMessages)).toContain(`xorr xor exit ${CALL.id}`);
    expect(await balance(CALL.mint)).toBe(0);
    await waitReal(badge, () => fills.length > 1, 20_000);
    expect(fills[1]).toMatchObject({ callId: CALL.id, side: 'sell', network: 'sim' });
  }, 300_000);

  test('the trades are in the Trades tab, kept on the badge', async () => {
    await badge.press('select'); // done -> XOR
    await badge.press('left'); // XOR -> Trades
    const t = badge.texts();
    expect(t).toContain(`Sell ${CALL.symbol}`);
    expect(t).toContain(`Buy ${CALL.symbol}`);
    expect(badge.errors).toEqual([]);
  }, 60_000);
});

describe('what the server wallet refuses', () => {
  test('an empty wallet: "Wallet empty: send SOL to <address>", and the badge offers the funding QR', async () => {
    const { createApp } = await import('../../src/app');
    const { makeVerifier } = await import('../../src/badge');
    const empty = HotWallet.loadOrCreate(join(mkdtempSync(join(tmpdir(), 'xorr-empty-')), 'k.json')).wallet;
    const logs: string[] = [];
    const app = createApp({ origin: ORIGIN, verify: makeVerifier('xorr', signer.keys), appDir: APP_DIR, wallet: empty, xorLive: `http://127.0.0.1:${XOR_PORT}`,
      guard: new Guard({ owners: ['T3ST01'], maxTradeUsd: 25, dailyUsd: 100, perMinute: 4 }), log: (l) => logs.push(l) });
    const b = new Badge({ appDir: APP_DIR, route: { [HOST]: app }, sign: signer.sign, rpcUrl: fork.url, storage: store({ tabk: 'stock' }) });
    badges.push(b);
    await b.boot();
    await b.until(/^\$\d/, 20_000);
    await b.press('select', 'left', 'select');
    await waitReal(b, 'Wallet empty', 60_000).catch((e) => { if (!b.has('Wallet empty')) throw e; return b; });
    expect(b.has(`Send SOL to ${empty.address.slice(0, 4)}..${empty.address.slice(-4)}`)).toBe(true);
    expect(b.screen.hint).toContain('SELECT fund');
    await b.press('select');
    expect(b.qr()).toBe(`solana:${empty.address}`);
    expect(logs.some((l) => l.endsWith(`refused: Wallet empty: send SOL to ${empty.address}`))).toBe(true);
    proof.emptyWallet = { address: empty.address, log: logs.filter((l) => l.includes('refused')) };
  }, 120_000);

  test('the secret key is in no answer the server gave and no line it logged, across every trade above', () => {
    const bytes = Uint8Array.from(JSON.parse(readFileSync(keyFile, 'utf8')) as number[]);
    const forms: string[] = [];
    for (const k of [bytes, bytes.slice(0, 32)]) {
      const buf = Buffer.from(k);
      forms.push(bs58.encode(k), buf.toString('base64'), buf.toString('hex'), JSON.stringify(Array.from(k)), Array.from(k).join(','));
    }
    // Every answer of the run (markets, prices, /b/me, orders, polls of each order) and every line logged around 5 trades.
    // Coverage, not a raw count (fast fills mean fewer polls): the answers include the markets, the owner's /b/me, every
    // order placed (5 trades) and the order polls, so the leak check below reads what each trade route answered.
    const routes = new Set(answered);
    for (const r of ['GET /b/markets', 'GET /b/me', 'POST /b/order']) expect(routes.has(r)).toBe(true);
    expect(answered.filter((r) => r === 'POST /b/order').length).toBeGreaterThanOrEqual(5);
    expect(serverLog.filter((l) => / sent (buy|sell) .* sig /.test(l)).length).toBeGreaterThanOrEqual(5);
    const all = answers.join('\n') + serverLog.join('\n');
    expect(all).toContain(wallet.address);
    expect(forms.filter((f) => all.includes(f))).toEqual([]);
    proof.keyCheck = { answers: answers.length, routes: [...routes].sort(), logLines: serverLog.length, secretFound: false };
  });
});
