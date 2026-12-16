// 24 hours of price for the badge's market screen, from GeckoTerminal's public API (no key; about
// 30 calls a minute, so pools are cached for a day and candles for 5 minutes). From 96 fifteen-minute
// candles the badge gets 48 closes scaled to 0..100 (small, and whole numbers survive its 32-bit json), plus high and low.
import { fmtPrice, type Market } from './markets';

const GT = process.env.GECKOTERMINAL_API || 'https://api.geckoterminal.com/api/v2';
const pools = new Map<string, { pool: string; side: 'base' | 'quote'; at: number }>();
const charts = new Map<string, { body: Chart; at: number }>();

// `at` is when the candles were read (unix seconds); `src` names the data source on the badge's chart screen.
export interface Chart { s: string; p: number[]; h: string; l: string; c: number | null; from: number; at: number; src: string }
/** A chart older than this is never served when GeckoTerminal fails: the badge says "No chart right now" instead. */
export const STALE_MAX_MS = 15 * 60_000;

// One call at a time, at least 2.5 s apart (24 a minute), with one retry after a 429.
let queue: Promise<unknown> = Promise.resolve();
let last = 0;
function gt(path: string): Promise<any> {
  const run = async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const wait = last + 2500 - Date.now();
      if (wait > 0) await Bun.sleep(wait);
      last = Date.now();
      const res = await fetch(GT + path, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
      if (res.status === 429 && attempt === 0) { await Bun.sleep(12_000); continue; }
      if (!res.ok) throw new Error(`GeckoTerminal ${res.status} for ${path.split('?')[0]}`);
      return res.json();
    }
  };
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}

const USDC_ID = 'solana_EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

/** The deepest USDC pool for a token (else the deepest pool), and which side the token is; cached a day. */
async function poolFor(mint: string) {
  const hit = pools.get(mint);
  if (hit && Date.now() - hit.at < 86_400_000) return hit;
  const body = await gt(`/networks/solana/tokens/${mint}/pools?page=1`);
  const list = (body.data ?? []).sort((a: any, b: any) => Number(b.attributes.reserve_in_usd) - Number(a.attributes.reserve_in_usd));
  const side = (p: any) => (p.relationships?.base_token?.data?.id === `solana_${mint}` ? 'base' : 'quote');
  const usdc = list.find((p: any) => [p.relationships?.base_token?.data?.id, p.relationships?.quote_token?.data?.id].includes(USDC_ID));
  const best = usdc ?? list[0];
  if (!best) throw new Error(`no pool for ${mint}`);
  const out = { pool: best.attributes.address as string, side: side(best) as 'base' | 'quote', at: Date.now() };
  pools.set(mint, out);
  return out;
}

export async function chart(m: Market): Promise<Chart> {
  const hit = charts.get(m.mint);
  if (hit && Date.now() - hit.at < 300_000) return hit.body;
  let body: any;
  try {
    const { pool, side } = await poolFor(m.mint);
    body = await gt(`/networks/solana/pools/${pool}/ohlcv/minute?aggregate=15&limit=96&currency=usd&token=${side}`);
  } catch (e) {
    if (hit && Date.now() - hit.at < STALE_MAX_MS) return hit.body; // a chart under 15 min old (its `at` says so) beats none
    throw e;
  }
  const rows: number[][] = (body.data?.attributes?.ohlcv_list ?? []).slice().sort((a: number[], b: number[]) => a[0] - b[0]);
  if (rows.length < 2) throw new Error(`no candles for ${m.sym}`);
  const closes = rows.filter((_, i) => (rows.length - 1 - i) % 2 === 0).map((r) => r[4]); // 48 of the 96, newest kept
  const hi = Math.max(...rows.map((r) => r[2]));
  const lo = Math.min(...rows.map((r) => r[3]));
  const span = hi - lo || 1;
  const out: Chart = {
    s: m.sym,
    p: closes.map((c) => Math.round(((c - lo) / span) * 100)),
    h: fmtPrice(hi),
    l: fmtPrice(lo),
    c: Math.round(((closes.at(-1)! - closes[0]) / closes[0]) * 10000) / 100,
    from: rows[0][0],
    at: Math.floor(Date.now() / 1000),
    src: 'GeckoTerminal',
  };
  charts.set(m.mint, { body: out, at: Date.now() });
  return out;
}
