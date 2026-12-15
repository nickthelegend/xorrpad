// XOR Live, the hosted XOR agent (docs/xor-live/CONTRACT.md in the xorrpad repo): the badge's XOR tab
// reads its small /api/badge view through here, an order for XOR's call is resolved with
// /api/call/:id, and a filled order is reported back with POST /api/fills.
import { PublicKey } from '@solana/web3.js';
import type { Market } from './markets';
import { RPC_URL } from './rpc';

export const XOR_DEFAULT = 'http://xor-live:8080';

export class XorOffline extends Error {}
export class XorRefusal extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export interface XorCall {
  id: string;
  market: Market;
  priceUsd: number | null;
  usd: number | null;
  expiresAt: number | null;
}

/** The XOR Live base URL, read when asked (so a test can point it elsewhere), no trailing slash. */
export function xorBase(explicit?: string): string {
  return (explicit || process.env.XOR_LIVE_URL || XOR_DEFAULT).replace(/\/+$/, '');
}

async function xfetch(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(5_000) });
  } catch (e) {
    throw new XorOffline(`XOR Live unreachable at ${new URL(url).origin}: ${(e as Error).message}`);
  }
}

// The badge reads json numbers as 32-bit: keep only what the tab draws, and keep it small.
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : v == null ? null : String(v).slice(0, max));
/** A signed percent as text (the badge's numbers are 32-bit integers): "+4.2" / "-1.0". */
const pct = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${(Math.round(v * 10) / 10).toFixed(1)}` : null);
const int = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(-2147483647, Math.min(2147483647, Math.round(v))) : null);

/** XOR Live's badge view, trimmed to what the tab shows. Throws XorOffline when it can't be read. */
export async function xorBadgeView(base: string) {
  const res = await xfetch(`${base}/api/badge`);
  if (!res.ok) throw new XorOffline(`XOR Live answered HTTP ${res.status}`);
  let b: any;
  try {
    b = await res.json();
  } catch {
    throw new XorOffline('XOR Live sent something that is not JSON');
  }
  const c = b?.call;
  const p = b?.pos;
  return {
    v: 1,
    at: int(b?.at),
    state: str(b?.state, 12) ?? 'watching',
    note: str(b?.note, 48) ?? '',
    call: c && typeof c === 'object' && typeof c.id === 'string'
      ? { id: str(c.id, 24), sym: str(c.sym, 12), usd: int(c.usd), why: str(c.why, 110), px: str(c.px, 16), conv: int(c.conv), trig: str(c.trig, 8), age: int(c.age), exp: int(c.exp) }
      : null,
    tapeSym: str(b?.tapeSym, 12),
    tape: Array.isArray(b?.tape)
      ? b.tape.slice(0, 8).map((t: any) => ({ s: t?.s === 's' ? 's' : 'b', usd: str(t?.usd, 8) ?? '?', age: int(t?.age), who: str(t?.who, 4) ?? '' }))
      : [],
    flow: b?.flow && typeof b.flow === 'object'
      ? { b: int(b.flow.b), s: int(b.flow.s), busd: str(b.flow.busd, 8), susd: str(b.flow.susd, 8), chg: str(b.flow.chg, 8) }
      : null,
    pos: p && typeof p === 'object'
      ? { sym: str(p.sym, 12), usd: int(p.usd), pnl: str(p.pnl, 10), via: str(p.via, 6), sig: str(p.sig, 12), mint: str(p.mint, 44), callId: str(p.callId, 24) }
      : null,
    record: b?.record && typeof b.record === 'object'
      ? {
          n: int(b.record.n) ?? 0, w: int(b.record.wins) ?? 0, l: int(b.record.losses) ?? 0, pnl: pct(b.record.pnlPct),
          last: Array.isArray(b.record.last)
            ? b.record.last.slice(0, 5).map((r: any) => ({ sym: str(r?.sym, 12) ?? '?', r: ['win', 'loss', 'open', 'flat'].includes(r?.result) ? r.result : 'flat', pnl: pct(r?.pnlPct), age: int(r?.ago) }))
            : [],
        }
      : null,
    handoff: b?.handoff && typeof b.handoff === 'object' && typeof b.handoff.id === 'string'
      ? { id: str(b.handoff.id, 24), side: b.handoff.side === 'sell' ? 'sell' : 'buy', sym: str(b.handoff.sym, 12), mint: str(b.handoff.mint, 44), usd: int(b.handoff.usd), note: str(b.handoff.note, 60) ?? '', age: int(typeof b.handoff.at === 'number' ? (Date.now() - b.handoff.at) / 1000 : Date.parse(b.handoff.at) ? (Date.now() - Date.parse(b.handoff.at)) / 1000 : null) }
      : null,
    last: b?.last && typeof b.last === 'object'
      ? { k: b.last.k === 'call' ? 'call' : 'pass', ...(str(b.last.sym, 12) ? { sym: str(b.last.sym, 12) } : {}), why: str(b.last.why, 110) ?? '', age: int(b.last.age) }
      : null,
    src: str(b?.src, 24) ?? 'Data by CoinGecko',
  };
}

/** One of XOR's calls, as a market the badge can buy. Refuses unknown and expired calls. */
export async function xorCall(base: string, id: string): Promise<XorCall> {
  if (!/^[A-Za-z0-9_-]{3,32}$/.test(id)) throw new XorRefusal('bad call id', 400);
  const res = await xfetch(`${base}/api/call/${encodeURIComponent(id)}`);
  if (res.status === 404) throw new XorRefusal('XOR has no such call', 404);
  if (res.status === 410) throw new XorRefusal('this call expired', 410);
  if (!res.ok) throw new XorOffline(`XOR Live answered HTTP ${res.status}`);
  const c: any = await res.json().catch(() => null);
  if (!c || typeof c !== 'object') throw new XorOffline('XOR Live sent something that is not JSON');
  const expiresAt = c.expiresAt ? Date.parse(c.expiresAt) : NaN;
  if (Number.isFinite(expiresAt) && expiresAt <= Date.now()) throw new XorRefusal('this call expired', 410);
  if (c.state && c.state !== 'open') throw new XorRefusal(`this call is ${String(c.state).slice(0, 12)}`, 410);
  try {
    new PublicKey(String(c.mint));
  } catch {
    throw new XorRefusal('the call has no valid mint', 502);
  }
  const decimals = Number(c.decimals);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) throw new XorRefusal('the call has no valid decimals', 502);
  const sym = String(c.symbol ?? '').replace(/[^\x20-\x7e]/g, '').slice(0, 12) || 'TOKEN';
  const px = Number(c.priceUsd);
  return {
    id: String(c.id ?? id),
    market: { sym, name: sym, mint: String(c.mint), decimals, kind: 'meme' },
    priceUsd: Number.isFinite(px) && px > 0 ? px : null,
    usd: Number.isFinite(Number(c.usd)) ? Number(c.usd) : null,
    expiresAt: Number.isFinite(expiresAt) ? expiresAt : null,
  };
}

/** "sim" when the server trades on a local validator, else "mainnet". */
export function network(rpcUrl = RPC_URL): 'mainnet' | 'sim' {
  try {
    const h = new URL(rpcUrl).hostname;
    return h === '127.0.0.1' || h === 'localhost' || h === '[::1]' || h === '::1' ? 'sim' : 'mainnet';
  } catch {
    return 'mainnet';
  }
}

export interface FillReport {
  callId: string;
  via: 'badge';
  side?: 'buy' | 'sell';
  network: 'mainnet' | 'sim';
  signature: string;
  outAmount?: string;
  usd?: number;
}

/** POSTs a fill to XOR Live. Returns what happened, for the log; throws only on a programming error. */
export async function reportFill(base: string, token: string | undefined, fill: FillReport): Promise<{ ok: boolean; why: string }> {
  if (!token) return { ok: false, why: 'XOR_FILL_TOKEN is not set, fill not reported' };
  try {
    const res = await xfetch(`${base}/api/fills`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(fill),
    });
    const text = (await res.text()).slice(0, 160);
    return res.ok ? { ok: true, why: `reported (${res.status})` } : { ok: false, why: `XOR Live answered HTTP ${res.status}: ${text}` };
  } catch (e) {
    return { ok: false, why: (e as Error).message };
  }
}

/** XOR Live's GET JSON at path (trending, strategies), or a thrown XorOffline. */
export async function xorGet(base: string, path: string): Promise<any> {
  const res = await xfetch(`${base}${path}`);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new XorRefusal(String(body?.error ?? `XOR Live answered HTTP ${res.status}`).slice(0, 100), res.status);
  return body;
}

/** POSTs JSON to XOR Live (backtest, handoff done), with the fill bearer when given; a long timeout for backtests. */
export async function xorPost(base: string, path: string, body: unknown, token?: string, timeoutMs = 5_000): Promise<any> {
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new XorOffline(`XOR Live unreachable at ${new URL(base).origin}: ${(e as Error).message}`);
  }
  const j = await res.json().catch(() => null);
  if (!res.ok) throw new XorRefusal(String(j?.error ?? `XOR Live answered HTTP ${res.status}`).slice(0, 100), res.status);
  return j;
}
