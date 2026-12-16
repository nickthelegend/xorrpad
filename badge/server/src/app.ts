// HTTP routes. /b/* answer the badge (through the Solana badge server, signed headers checked).
// Who signs a trade (XORR_BADGE_SIGNER):
// - "wallet" (the default): the server's built-in wallet (wallet.ts) signs and sends it for the owner's badge, inside
//   the guard rails (guard.ts, execute.ts). The badge itself never holds a key.
// - "solana-pay": /pay/* are the Solana Pay transaction request a phone wallet scans from the badge's QR code.
import { PublicKey } from '@solana/web3.js';
import { MARKETS, USDC, byMint, bySym, fmtPrice, prices } from './markets';
import { OrderBook, PAY_WINDOW_MS, refresh, type Order } from './orders';
import { portfolio } from './portfolio';
import { chart } from './chart';
import { TradeRefusal, buildOrderTx, type Side } from './trade';
import type { BadgeCaller } from './badge';
import { XorRefusal, network, reportFill, xorBadgeView, xorBase, xorCall, xorGet, xorPost } from './xor';
import { tokenInfos, tokenMarket } from './token';
import type { HotWallet } from './wallet';
import { Guard, GuardRefusal, guardConfigFromEnv } from './guard';
import { execute, limitsFromEnv, type Limits } from './execute';

/** The ticket's quick picks; any whole dollar from 1 to the server's maximum is accepted. */
export const AMOUNTS = [1, 2, 5, 10, 25, 50, 100];
const okUsd = (usd: number, max: number) => Number.isInteger(usd) && usd >= 1 && usd <= max;

export interface AppOptions {
  origin: string; // public https origin, e.g. https://xorr-badge.example.com
  verify: (method: string, url: string, headers: Headers, body: string) => Promise<{ ok: true; caller: BadgeCaller } | { ok: false; why: string }>;
  maxUsd?: number;
  icon?: Uint8Array<ArrayBuffer>;
  appDir?: string; // the badge app's folder, served read-only at /app/*
  log?: (line: string) => void;
  xorLive?: string; // XOR Live's base URL (else XOR_LIVE_URL, else http://xor-live:8080)
  xorFillToken?: string; // bearer for XOR Live's POST /api/fills (else XOR_FILL_TOKEN)
  brainUrl?: string; // the xorrpad brain, for its CoinGecko strategy calls (else XORR_BRAIN_URL)
  brainToken?: string; // its bearer (else XORR_BRAIN_TOKEN)
  /** Who signs: the server's wallet (default when `wallet` is given) or a phone wallet over Solana Pay. */
  signer?: 'wallet' | 'solana-pay';
  wallet?: HotWallet; // the server's built-in wallet (wallet.ts)
  guard?: Guard; // its limits (else from the XORR_BADGE_* env)
  limits?: Limits; // its route bounds (else from the XORR_BADGE_* env)
  extraMints?: string[]; // tokens the wallet may buy besides the listed, trending, XOR's and the xorrpad's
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
    t: o.errTitle ?? null,
    mode: o.signer ?? 'solana-pay',
    step: o.step ?? null,
  };
}

interface Job {
  at: number;
  done: boolean;
  promise: Promise<void>;
  result?: any;
  err?: Error;
}

export function createApp(opts: AppOptions) {
  const book = new OrderBook();
  const jobs = new Map<string, Job>();
  const maxUsd = opts.maxUsd ?? 100;
  const log = opts.log ?? ((l: string) => console.log(l));
  const xorUrl = () => xorBase(opts.xorLive);
  const walletMode = (opts.signer ?? (opts.wallet ? 'wallet' : 'solana-pay')) === 'wallet';
  if (walletMode && !opts.wallet) throw new Error('Setup required: XORR_BADGE_WALLET_KEY (the server wallet signs every trade)');
  const hot = opts.wallet;
  const guard = opts.guard ?? new Guard(guardConfigFromEnv());
  const limits = opts.limits ?? limitsFromEnv();
  const trendSeen = new Map<string, number>(); // mints this server showed in /b/trending, and when
  const refuse = (e: GuardRefusal) => json({ err: e.message, t: e.title }, e.status);

  /**
   * Whether the server's wallet may buy `mint`: a listed market, a token this server showed as trending in the last
   * 30 minutes (or trending now), the xorrpad's handoff naming it, or XORR_BADGE_EXTRA_MINTS. Selling needs none of
   * that: the wallet sells only what it holds. Returns a refusal, or null.
   */
  async function unknownToken(mint: string, side: Side, handoff?: string): Promise<string | null> {
    if (side === 'sell' || byMint(mint) || mint === USDC || opts.extraMints?.includes(mint)) return null;
    const seen = trendSeen.get(mint);
    if (seen && Date.now() - seen < 30 * 60_000) return null;
    try {
      if (handoff) {
        const h = (await xorGet(xorUrl(), '/api/badge'))?.handoff;
        if (h && h.id === handoff && h.mint === mint) return null;
      }
      const t = await xorGet(xorUrl(), '/api/trending');
      if ((Array.isArray(t?.pools) ? t.pools : []).some((p: any) => p?.mint === mint)) return null;
    } catch (e) {
      log(`known token ${mint}: ${(e as Error).message}`);
      return 'XOR offline: can\'t check this token';
    }
    return 'Unknown token: not listed, trending or from XOR';
  }

  /**
   * Starts an order: with Solana Pay, the QR link for a phone wallet; with the server's wallet, the guard holds the
   * order's dollars and the wallet builds, signs and sends it while the badge watches GET /b/order/:id.
   */
  function launch(o: Order, extra: Record<string, unknown>): Response {
    if (!walletMode || !hot) return json({ id: o.id, url: `solana:${opts.origin}/pay/${o.id}`, ref: o.reference.toBase58(), ...extra });
    o.signer = 'wallet';
    o.wallet = hot.address;
    try {
      guard.reserve(o.id, o.all ? 0 : o.usd);
    } catch (e) {
      o.state = 'failed';
      o.error = (e as Error).message;
      log(`order ${o.id} refused: ${o.error}`);
      if (e instanceof GuardRefusal) return refuse(e);
      throw e;
    }
    o.state = 'sending';
    o.step = 'Pricing the route';
    void execute(o, { wallet: hot, guard, limits, log, onFilled: reportXorFill });
    return json({ id: o.id, mode: 'wallet', w: hot.address, ...extra });
  }

  /** Tells XOR Live a badge took its call. Once per order; a failed report is tried again on the next poll (3 tries). */
  async function reportXorFill(o: Order) {
    if (!o.xorCall || o.state !== 'filled' || !o.signature || o.report === 'done' || o.report === 'skipped' || o.report === 'sending') return;
    if ((o.reportTries ?? 0) >= 3) return;
    o.report = 'sending';
    o.reportTries = (o.reportTries ?? 0) + 1;
    const r = await reportFill(xorUrl(), opts.xorFillToken ?? process.env.XOR_FILL_TOKEN, {
      callId: o.xorCall,
      via: 'badge',
      side: o.side,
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
    if (!okUsd(usd, maxUsd)) return json({ err: `amount must be a whole $1 to $${maxUsd}` }, 400);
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
    o.priceUsd = call.priceUsd;
    log(`order ${o.id} badge=${caller.badge} buy $${usd} ${call.market.sym} xor call ${call.id}`);
    return launch(o, { est, px: call.priceUsd ? fmtPrice(call.priceUsd) : null });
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

    // Who signs this badge's trades: the server's wallet (its public address, the caps, whether this badge owns it),
    // or the badge player's phone wallet over Solana Pay.
    if (req.method === 'GET' && path === '/b/me') {
      if (!walletMode || !hot) return json({ b: caller.badge, mode: 'solana-pay', own: true, w: null, cap: maxUsd });
      return json({
        b: caller.badge,
        mode: 'wallet',
        own: guard.isOwner(caller),
        setup: guard.cfg.owners.length === 0 ? 'XORR_BADGE_OWNERS' : null,
        w: hot.address,
        cap: guard.cfg.maxTradeUsd,
        day: guard.cfg.dailyUsd,
        left: guard.left(),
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
      let input: { m?: string; market?: string; callId?: string; side?: string; usd?: number; mint?: string; all?: boolean; handoff?: string } = {};
      try {
        input = JSON.parse(body || '{}');
      } catch {}
      const side = input.side === 'sell' ? 'sell' : input.side === 'buy' ? 'buy' : null;
      const all = input.all === true && side === 'sell';
      // The server's wallet trades for its owner's badge only.
      if (walletMode) {
        try {
          guard.owner(caller);
        } catch (e) {
          log(`order refused for badge=${caller.badge} user=${caller.user}: ${(e as Error).message}`);
          return refuse(e as GuardRefusal);
        }
      }
      // Closing XOR's position: a sell of all of its token, reported back to XOR as the exit.
      if ((input.market === 'xor' || input.m === 'xor') && !(side === 'sell' && all)) return await xorOrder(caller, input);
      const xorExit = (input.market === 'xor' || input.m === 'xor') ? String(input.callId ?? '').slice(0, 32) || undefined : undefined;
      const usd = all ? 0 : Number(input.usd);
      if (!side) return json({ err: 'side must be buy or sell' }, 400);
      if (!all && !okUsd(usd, maxUsd)) return json({ err: `amount must be a whole $1 to $${maxUsd}` }, 400);
      if (book.countRecent(caller.badge, 60_000) >= 10) return json({ err: 'too many orders, wait a minute' }, 429);
      // A listed market by symbol, or any token by mint (trending, an xorrpad handoff, XOR's position).
      let market = input.mint ? undefined : bySym(String(input.m ?? ''));
      let priceUsd: number | null = null;
      if (!market && input.mint) {
        try {
          const t = await tokenMarket(String(input.mint));
          market = t.market;
          priceUsd = t.priceUsd;
        } catch (e) {
          return json({ err: (e as Error).message.slice(0, 60) }, 400);
        }
      }
      if (!market) return json({ err: 'unknown market' }, 400);
      if (priceUsd === null) priceUsd = (await prices()).get(market.mint)?.usd ?? null;
      if (!priceUsd && !all && side === 'sell') return json({ err: `no live price for ${market.sym}` }, 503);
      const handoff = typeof input.handoff === 'string' && /^[A-Za-z0-9_-]{3,32}$/.test(input.handoff) ? input.handoff : undefined;
      if (walletMode) {
        const why = await unknownToken(market.mint, side as Side, handoff);
        if (why) return json({ err: why, t: 'Token refused' }, why.startsWith('XOR offline') ? 503 : 400);
      }
      const o = book.create(caller.badge, market, side as Side, usd, xorExit, { all, priceUsd, handoff });
      const est = all ? `all your ${market.sym}` : side === 'buy' ? (priceUsd ? `≈${fmtUnitsFloat(usd / priceUsd)} ${market.sym}` : `$${usd} of ${market.sym}`) : `≈${usd} USDC`;
      o.receive = est;
      log(`order ${o.id} badge=${caller.badge} ${side} ${all ? 'all' : `$${usd}`} ${market.sym}${xorExit ? ` closes xor ${xorExit}` : ''}${handoff ? ` handoff ${handoff}` : ''}`);
      return launch(o, { est, px: priceUsd ? fmtPrice(priceUsd) : null, s: market.sym });
    }

    const om = path.match(/^\/b\/order\/([A-Za-z0-9_-]{6,20})$/);
    if (req.method === 'GET' && om) {
      const o = book.get(om[1]);
      if (!o || o.badge !== caller.badge) return json({ err: 'no such order' }, 404);
      // The server's wallet reports its own progress; a Solana Pay order is looked up on chain by its reference.
      if (o.signer !== 'wallet') {
        try {
          await refresh(o);
        } catch (e) {
          log(`refresh ${o.id}: ${(e as Error).message}`);
        }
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

    // CoinGecko's trending Solana pools, through XOR Live (which holds the CoinGecko key).
    if (req.method === 'GET' && path === '/b/trending') {
      try {
        const t = await xorGet(xorUrl(), '/api/trending');
        const pools = (Array.isArray(t?.pools) ? t.pools : []).slice(0, 10).filter((p: any) => typeof p?.mint === 'string' && p.mint.length <= 44);
        for (const [m, at] of trendSeen) if (Date.now() - at > 30 * 60_000) trendSeen.delete(m);
        for (const p of pools) trendSeen.set(p.mint, Date.now()); // the server's wallet may buy what it showed
        return json({
          src: 'Data by CoinGecko',
          r: pools.map((p: any) => ({
            s: String(p.sym ?? '?').replace(/[^\x20-\x7e]/g, '').slice(0, 10),
            n: String(p.name ?? '').replace(/[^\x20-\x7e]/g, '').slice(0, 22),
            m: p.mint,
            p: Number(p.priceUsd) > 0 ? fmtPrice(Number(p.priceUsd)) : null,
            c: Number.isFinite(Number(p.change24h)) ? Math.round(Number(p.change24h) * 10) / 10 : null,
            v: compactUsd(p.volume24h),
            l: compactUsd(p.liquidityUsd),
          })),
        });
      } catch (e) {
        log(`trending: ${(e as Error).message}`);
        return json({ err: e instanceof XorRefusal ? e.message.slice(0, 60) : 'XOR offline' }, 503);
      }
    }

    // The xorrpad brain's strategy calls (its scanner reads CoinGecko), the same calls the pad lights up for.
    if (req.method === 'GET' && path === '/b/calls') {
      const base = (opts.brainUrl ?? process.env.XORR_BRAIN_URL ?? '').replace(/\/+$/, '');
      const token = opts.brainToken ?? process.env.XORR_BRAIN_TOKEN;
      if (!base || !token) return json({ err: 'Calls not set up' }, 503);
      try {
        const res = await fetch(`${base}/v1/calls/latest`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
        if (!res.ok) throw new Error(`brain answered HTTP ${res.status}`);
        const body: any = await res.json();
        const now = Date.now(), txt = (v: unknown, n: number) => String(v ?? '').replace(/[^\x20-\x7e]/g, '').slice(0, n);
        const secs = (v: unknown) => { const t = Date.parse(String(v ?? '')); return Number.isFinite(t) ? Math.round((t - now) / 1000) : null; };
        // The brain's list carries recent history marked expired; the badge only shows calls still open.
        const calls = (Array.isArray(body?.calls) ? body.calls : []).filter((c: any) => typeof c?.asset === 'string' && c.expired !== true && Date.parse(String(c.expiresAt ?? '')) > now).slice(0, 8);
        return json({
          src: 'Data by CoinGecko',
          r: calls.map((c: any) => ({
            a: txt(c.asset, 10),
            d: c.direction === 'down' ? 'down' : 'up',
            s: txt(c.strategy, 14),
            w: txt(c.window, 10),
            why: txt(c.reason, 90),
            p: Number(c.price) > 0 ? fmtPrice(Number(c.price)) : null,
            c: Number.isFinite(Number(c.change)) ? Math.round(Number(c.change) * 100) / 100 : null,
            age: (() => { const t = secs(c.at); return t === null ? null : Math.max(0, -t); })(),
            exp: secs(c.expiresAt),
          })),
        });
      } catch (e) {
        log(`calls: ${(e as Error).message}`);
        return json({ err: 'Calls offline' }, 503);
      }
    }

    // The strategy book and its backtests, run by XOR Live on real candles.
    if (req.method === 'GET' && path === '/b/strategies') {
      try {
        const t = await xorGet(xorUrl(), '/api/strategies');
        return json({ r: (Array.isArray(t?.strategies) ? t.strategies : []).slice(0, 16).map((x: any) => ({ n: String(x.name).slice(0, 32), a: String(x.about ?? '').slice(0, 90) })) });
      } catch (e) {
        log(`strategies: ${(e as Error).message}`);
        return json({ err: 'XOR offline' }, 503);
      }
    }
    if (req.method === 'POST' && path === '/b/backtest') {
      let input: { s?: string; n?: string; d?: number } = {};
      try {
        input = JSON.parse(body || '{}');
      } catch {}
      // The badge waits at most 6 s for an answer, and a backtest can take longer: it runs as a job, and the
      // badge asks again (same body) until the job has its result. Jobs are kept 10 minutes.
      const args = { symbol: String(input.s ?? 'SOL').slice(0, 12), strategy: String(input.n ?? 'all').slice(0, 40), days: Number(input.d ?? 30) };
      const key = `${args.symbol}|${args.strategy}|${args.days}`;
      for (const [k, j] of jobs) if (Date.now() - j.at > 10 * 60_000) jobs.delete(k);
      let job = jobs.get(key);
      if (!job || job.err) {
        job = { at: Date.now(), done: false } as Job;
        const j = job;
        // XOR Live answers 504 past 150 s and keeps running; asking again returns the finished run. Ask until it
        // answers, for at most 8 minutes.
        j.promise = (async () => {
          for (;;) {
            try {
              j.result = await xorPost(xorUrl(), '/api/backtest', args, undefined, 170_000);
              return;
            } catch (e) {
              const again = (e instanceof XorRefusal && (e as any).status === 504) || (e instanceof Error && /timed? ?out|abort/i.test(e.message));
              if (!again || Date.now() - j.at > 8 * 60_000) { j.err = e as Error; return; }
            }
          }
        })().finally(() => { j.done = true; });
        jobs.set(key, job);
      }
      if (!job.done) await Promise.race([job.promise, Bun.sleep(4_000)]);
      if (!job.done) return json({ st: 'running', s: args.symbol, sec: Math.round((Date.now() - job.at) / 1000) });
      if (job.err) {
        const e = job.err;
        log(`backtest: ${e.message}`);
        return json({ err: e instanceof XorRefusal ? e.message.slice(0, 60) : 'XOR offline' }, e instanceof XorRefusal ? 400 : 503);
      }
      try {
        const r = job.result;
        const f = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? `${v >= 0 && v !== 0 ? '+' : ''}${(Math.round(v * 10) / 10).toFixed(1)}` : '-');
        const rows = (Array.isArray(r?.results) ? r.results : []).slice().sort((a: any, b: any) => (b.returnPct ?? -1e9) - (a.returnPct ?? -1e9));
        return json({
          st: 'done', s: String(r?.symbol ?? input.s).slice(0, 10), d: Number(r?.days) || 30, src: String(r?.source ?? '').slice(0, 30),
          r: rows.slice(0, 8).map((x: any) => ({ n: String(x.strategy).slice(0, 24), ret: f(x.returnPct), win: typeof x.winRate === 'number' ? Math.round(x.winRate) : null, t: Number.isFinite(x.trades) ? x.trades : null, dd: f(x.maxDrawdownPct) })),
        });
      } catch (e) {
        log(`backtest: ${(e as Error).message}`);
        return json({ err: 'bad backtest answer' }, 502);
      }
    }

    // The badge signed what the xorrpad sent it (or dismissed it): XOR Live forgets that handoff.
    const hm = path.match(/^\/b\/handoff\/([A-Za-z0-9_-]{3,32})\/done$/);
    if (req.method === 'POST' && hm) {
      try {
        await xorPost(xorUrl(), `/api/handoff/${hm[1]}/done`, {}, opts.xorFillToken ?? process.env.XOR_FILL_TOKEN);
        return json({ ok: true });
      } catch (e) {
        log(`handoff done ${hm[1]}: ${(e as Error).message}`);
        return json({ err: 'XOR offline' }, 503);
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
      return json({ t: p.total.toFixed(2), r: p.rows.slice(0, 8).map((r) => ({ s: r.sym, a: r.amount, v: r.usd.toFixed(2), m: r.mint })) });
    }

    return json({ err: 'not found' }, 404);
  }

  async function payRoute(req: Request, id: string): Promise<Response> {
    // With the server's wallet signing, there is nothing for a phone wallet to scan or sign.
    if (walletMode) return json({ error: 'Solana Pay is off on this server: XORR\'s own wallet signs badge trades.' }, 404, CORS);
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
    if (o.xorCall && o.side === 'buy') {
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
        memo: o.xorCall ? `xorr xor ${o.side === 'sell' ? 'exit ' : ''}${o.xorCall}` : `XORR badge ${o.badge} ${o.side} ${o.market.sym} #${o.id}`,
        all: o.all,
        priceUsd: o.priceUsd,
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
          message: o.all ? `Sell all your ${o.market.sym}: pay ${built.plan.pay}, get ${built.receive}` : `${verb} $${o.usd} of ${o.market.sym}: pay ${built.plan.pay}, get ${built.receive}`,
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

/** "$1.2M" / "$34k" / "$512": dollars for a 320 px row. */
function compactUsd(v: unknown): string | null {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return null;
  if (n >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${Math.round(n / 1e3)}k`;
  return `$${Math.round(n)}`;
}
