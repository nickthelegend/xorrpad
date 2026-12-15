// HTTP routes. /b/* answer the badge (through the Solana badge server, signed headers checked);
// /pay/* are the Solana Pay transaction request the wallet scans from the badge's QR code.
import { PublicKey } from '@solana/web3.js';
import { MARKETS, bySym, fmtPrice, prices } from './markets';
import { OrderBook, PAY_WINDOW_MS, refresh, type Order } from './orders';
import { portfolio } from './portfolio';
import { chart } from './chart';
import { TradeRefusal, buildOrderTx, type Side } from './trade';
import type { BadgeCaller } from './badge';
import { XorRefusal, network, reportFill, xorBadgeView, xorBase, xorCall } from './xor';

export const AMOUNTS = [1, 2, 5, 10, 25, 50, 100];

export interface AppOptions {
  origin: string; // public https origin, e.g. https://xorr-badge.example.com
  verify: (method: string, url: string, headers: Headers, body: string) => Promise<{ ok: true; caller: BadgeCaller } | { ok: false; why: string }>;
  maxUsd?: number;
  icon?: Uint8Array<ArrayBuffer>;
  appDir?: string; // the badge app's folder, served read-only at /app/*
  log?: (line: string) => void;
  xorLive?: string; // XOR Live's base URL (else XOR_LIVE_URL, else http://xor-live:8080)
  xorFillToken?: string; // bearer for XOR Live's POST /api/fills (else XOR_FILL_TOKEN)
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
};

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...extra } });

function badgeView(o: Order) {
  return {
    id: o.id,
    st: o.state,
    m: o.market.sym,
    side: o.side,
    usd: o.usd,
    pay: o.pay ?? null,
    est: o.receive ?? null,
    got: o.got ?? null,
    gave: o.gave ?? null,
    sig: o.signature ?? null,
    slot: o.slot ?? null,
    w: o.wallet ?? null,
    err: o.error ?? null,
  };
}

export function createApp(opts: AppOptions) {
  const book = new OrderBook();
  const maxUsd = opts.maxUsd ?? 100;
  const log = opts.log ?? ((l: string) => console.log(l));
  const xorUrl = () => xorBase(opts.xorLive);

  /** Tells XOR Live a badge took its call. Once per order; a failed report is tried again on the next poll (3 tries). */
  async function reportXorFill(o: Order) {
    if (!o.xorCall || o.state !== 'filled' || !o.signature || o.report === 'done' || o.report === 'skipped' || o.report === 'sending') return;
    if ((o.reportTries ?? 0) >= 3) return;
    o.report = 'sending';
    o.reportTries = (o.reportTries ?? 0) + 1;
    const r = await reportFill(xorUrl(), opts.xorFillToken ?? process.env.XOR_FILL_TOKEN, {
      callId: o.xorCall,
      via: 'badge',
      network: network(),
      signature: o.signature,
      outAmount: o.outUnits,
      usd: o.usd,
    });
    o.report = r.ok ? 'done' : r.why.startsWith('XOR_FILL_TOKEN') ? 'skipped' : 'failed';
    log(`xor fill ${o.id} call=${o.xorCall} ${r.ok ? 'reported' : 'not reported'}: ${r.why}`);
  }

  /** An order for XOR's open call: buy only, the amount from the menu, the token from XOR Live. */
  async function xorOrder(caller: BadgeCaller, input: { callId?: string; side?: string; usd?: number }): Promise<Response> {
    const usd = Number(input.usd);
    if (input.side && input.side !== 'buy') return json({ err: 'XOR calls are buy only' }, 400);
    if (!AMOUNTS.includes(usd) || usd > maxUsd) return json({ err: `amount must be one of ${AMOUNTS.filter((a) => a <= maxUsd).join(', ')}` }, 400);
    if (book.countRecent(caller.badge, 60_000) >= 10) return json({ err: 'too many orders, wait a minute' }, 429);
    let call;
    try {
      call = await xorCall(xorUrl(), String(input.callId ?? ''));
    } catch (e) {
      if (e instanceof XorRefusal) return json({ err: e.message }, e.status === 502 ? 502 : 400);
      log(`xor order: ${(e as Error).message}`);
      return json({ err: 'XOR offline' }, 503);
    }
    const o = book.create(caller.badge, call.market, 'buy', usd, call.id);
    const est = call.priceUsd ? `≈${fmtUnitsFloat(usd / call.priceUsd)} ${call.market.sym}` : `$${usd} of ${call.market.sym}`;
    o.receive = est;
    log(`order ${o.id} badge=${caller.badge} buy $${usd} ${call.market.sym} xor call ${call.id}`);
    return json({ id: o.id, url: `solana:${opts.origin}/pay/${o.id}`, ref: o.reference.toBase58(), est, px: call.priceUsd ? fmtPrice(call.priceUsd) : null });
  }

  async function badgeRoute(req: Request, path: string, body: string): Promise<Response> {
    const url = new URL(req.url);
    const publicUrl = opts.origin + url.pathname + url.search;
    const v = await opts.verify(req.method, publicUrl, req.headers, body);
    if (!v.ok) return json({ err: `not from a badge (${v.why})` }, 403);
    const caller = v.caller;

    if (req.method === 'GET' && path === '/b/markets') {
      const px = await prices();
      return json({
        t: Date.now(),
        m: MARKETS.filter((m) => px.has(m.mint)).map((m) => {
          const p = px.get(m.mint)!;
          return { s: m.sym, n: m.name, k: m.kind, p: fmtPrice(p.usd), c: p.change24h === null ? null : Math.round(p.change24h * 100) / 100 };
        }),
      });
    }

    if (req.method === 'GET' && path === '/b/xor') {
      try {
        return json(await xorBadgeView(xorUrl()));
      } catch (e) {
        log(`xor: ${(e as Error).message}`);
        return json({ err: 'XOR offline' }, 503);
      }
    }

    if (req.method === 'POST' && path === '/b/order') {
      let input: { m?: string; market?: string; callId?: string; side?: string; usd?: number } = {};
      try {
        input = JSON.parse(body || '{}');
      } catch {}
      if (input.market === 'xor' || input.m === 'xor') return await xorOrder(caller, input);
      const market = bySym(String(input.m ?? ''));
      const side = input.side === 'sell' ? 'sell' : input.side === 'buy' ? 'buy' : null;
      const usd = Number(input.usd);
      if (!market) return json({ err: 'unknown market' }, 400);
      if (!side) return json({ err: 'side must be buy or sell' }, 400);
      if (!AMOUNTS.includes(usd) || usd > maxUsd) return json({ err: `amount must be one of ${AMOUNTS.filter((a) => a <= maxUsd).join(', ')}` }, 400);
      if (book.countRecent(caller.badge, 60_000) >= 10) return json({ err: 'too many orders, wait a minute' }, 429);
      const px = (await prices()).get(market.mint);
      if (!px) return json({ err: `no live price for ${market.sym}` }, 503);
      const o = book.create(caller.badge, market, side as Side, usd);
      const est = side === 'buy' ? `≈${fmtUnitsFloat(usd / px.usd)} ${market.sym}` : `≈${usd} USDC`;
      o.receive = est;
      log(`order ${o.id} badge=${caller.badge} ${side} $${usd} ${market.sym}`);
      return json({ id: o.id, url: `solana:${opts.origin}/pay/${o.id}`, ref: o.reference.toBase58(), est, px: fmtPrice(px.usd) });
    }

    const om = path.match(/^\/b\/order\/([A-Za-z0-9_-]{6,20})$/);
    if (req.method === 'GET' && om) {
      const o = book.get(om[1]);
      if (!o || o.badge !== caller.badge) return json({ err: 'no such order' }, 404);
      try {
        await refresh(o);
      } catch (e) {
        log(`refresh ${o.id}: ${(e as Error).message}`);
      }
      await reportXorFill(o);
      return json(badgeView(o));
    }

    const cm = path.match(/^\/b\/chart\/([A-Za-z0-9]{2,12})$/);
    if (req.method === 'GET' && cm) {
      const market = bySym(cm[1]);
      if (!market) return json({ err: 'unknown market' }, 404);
      try {
        return json(await chart(market));
      } catch (e) {
        log(`chart ${market.sym}: ${(e as Error).message}`);
        return json({ err: 'no chart right now' }, 503);
      }
    }

    const wm = path.match(/^\/b\/wallet\/([1-9A-HJ-NP-Za-km-z]{32,44})$/);
    if (req.method === 'GET' && wm) {
      try {
        new PublicKey(wm[1]);
      } catch {
        return json({ err: 'bad address' }, 400);
      }
      const p = await portfolio(wm[1]);
      return json({ t: p.total.toFixed(2), r: p.rows.slice(0, 8).map((r) => ({ s: r.sym, a: r.amount, v: r.usd.toFixed(2) })) });
    }

    return json({ err: 'not found' }, 404);
  }

  async function payRoute(req: Request, id: string): Promise<Response> {
    const o = book.get(id);
    if (req.method === 'GET') {
      if (!o) return json({ error: 'expired' }, 404, CORS);
      return json({ label: 'XORR', icon: `${opts.origin}/icon.png` }, 200, CORS);
    }
    let account = '';
    try {
      account = String((await req.json()).account ?? '');
    } catch {}
    if (!o) return json({ error: 'This order expired. Make a new one on the badge.' }, 404, CORS);
    if (Date.now() - o.createdAt > PAY_WINDOW_MS) return json({ error: 'This order expired. Make a new one on the badge.' }, 410, CORS);
    if (o.state !== 'waiting' && o.state !== 'scanned') return json({ error: 'This order is already done.' }, 410, CORS);
    let wallet: PublicKey;
    try {
      wallet = new PublicKey(account);
    } catch {
      return json({ error: 'Bad wallet address' }, 400, CORS);
    }
    if (o.wallet && o.wallet !== wallet.toBase58()) return json({ error: 'Another wallet already took this order.' }, 409, CORS);
    if (o.xorCall) {
      try {
        await xorCall(xorUrl(), o.xorCall);
      } catch (e) {
        const msg = e instanceof XorRefusal ? `XOR: ${e.message}. Make a new order on the badge.` : 'XOR is offline right now. Try again soon.';
        log(`pay ${o.id} refused: ${(e as Error).message}`);
        return json({ error: msg }, e instanceof XorRefusal ? 410 : 503, CORS);
      }
    }
    try {
      const built = await buildOrderTx({
        market: o.market,
        side: o.side,
        usd: o.usd,
        wallet: wallet.toBase58(),
        reference: o.reference,
        memo: o.xorCall ? `xorr xor ${o.xorCall}` : `XORR badge ${o.badge} ${o.side} ${o.market.sym} #${o.id}`,
      });
      o.wallet = wallet.toBase58();
      o.state = 'scanned';
      o.inputMint = built.plan.inputMint;
      o.outputMint = built.plan.outputMint;
      o.pay = built.plan.pay;
      o.receive = built.receive;
      log(`pay ${o.id} wallet=${o.wallet} ${built.plan.pay} -> ${built.receive}`);
      const verb = o.side === 'buy' ? 'Buy' : 'Sell';
      return json(
        {
          transaction: Buffer.from(built.tx.serialize()).toString('base64'),
          message: `${verb} $${o.usd} of ${o.market.sym}: pay ${built.plan.pay}, get ${built.receive}`,
        },
        200,
        CORS,
      );
    } catch (e) {
      const msg = e instanceof TradeRefusal ? e.message : `Could not build the swap: ${(e as Error).message}`;
      log(`pay ${o.id} refused: ${msg}`);
      return json({ error: msg.slice(0, 160) }, e instanceof TradeRefusal ? 400 : 502, CORS);
    }
  }

  return async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    try {
      if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
      if (path === '/health') return json({ ok: true, markets: MARKETS.length });
      if (path === '/icon.png' && opts.icon) return new Response(opts.icon, { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' } });
      if (path.startsWith('/b/')) {
        const body = req.method === 'GET' || req.method === 'HEAD' ? '' : await req.text();
        return await badgeRoute(req, path, body);
      }
      const pm = path.match(/^\/pay\/([A-Za-z0-9_-]{6,20})$/);
      if (pm && (req.method === 'GET' || req.method === 'POST')) return await payRoute(req, pm[1]);
      // The badge app's own source (public anyway: the store shows it), so the emulator and the
      // console loader can fetch the exact files that run on the badge.
      const am = path.match(/^\/app\/((?:lib\/|art\/)?[a-z0-9_-]+\.(lua|json|png))$/);
      if (am && opts.appDir && req.method === 'GET') {
        const f = Bun.file(`${opts.appDir}/${am[1]}`);
        if (!(await f.exists())) return json({ err: 'not found' }, 404, CORS);
        const type = am[2] === 'png' ? 'image/png' : 'text/plain; charset=utf-8';
        return new Response(f, { headers: { 'content-type': type, 'cache-control': 'no-store', ...CORS } });
      }
      if (path === '/') return json({ name: 'XORR badge server', docs: 'https://github.com/nickthelegend/xorr-badge' });
      return json({ err: 'not found' }, 404);
    } catch (e) {
      log(`error ${req.method} ${path}: ${(e as Error).stack ?? e}`);
      return json({ err: (e as Error).message.slice(0, 120) }, 502);
    }
  };
}

function fmtUnitsFloat(x: number): string {
  if (x >= 1000) return x.toFixed(0);
  if (x >= 1) return x.toFixed(2);
  const digits = Math.min(10, Math.max(4, Math.ceil(-Math.log10(x)) + 3));
  return x.toFixed(digits).replace(/0+$/, '');
}
