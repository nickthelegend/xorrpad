// Any SPL token as a market, looked up by mint in Jupiter's token API (symbol, decimals, live price), so the badge
// can trade CoinGecko's trending long tail, an xorrpad handoff or XOR's position, not only the 12 listed markets.
import { PublicKey } from '@solana/web3.js';
import { JUP_BASE, byMint, jupHeaders, type Market } from './markets';

export interface TokenInfo {
  market: Market;
  priceUsd: number | null;
}

const cache = new Map<string, { at: number; info: TokenInfo }>();
const KEEP_MS = 30_000;

const clean = (s: unknown, max: number) => String(s ?? '').replace(/[^\x20-\x7e]/g, '').trim().slice(0, max);

/** Every mint's info, from one Jupiter request (up to 100 mints). Unknown mints are left out. */
export async function tokenInfos(mints: string[]): Promise<Map<string, TokenInfo>> {
  const out = new Map<string, TokenInfo>();
  const need: string[] = [];
  for (const m of new Set(mints)) {
    const c = cache.get(m);
    if (c && Date.now() - c.at < KEEP_MS) out.set(m, c.info);
    else need.push(m);
  }
  for (let i = 0; i < need.length; i += 100) {
    const batch = need.slice(i, i + 100);
    const res = await fetch(`${JUP_BASE}/tokens/v2/search?query=${batch.join(',')}`, { headers: jupHeaders(), signal: AbortSignal.timeout(8_000) });
    if (!res.ok) throw new Error(`Jupiter token API: HTTP ${res.status}`);
    const rows = (await res.json()) as { id?: string; symbol?: string; name?: string; decimals?: number; usdPrice?: number }[];
    for (const r of Array.isArray(rows) ? rows : []) {
      if (!r?.id || !batch.includes(r.id) || !Number.isInteger(r.decimals) || r.decimals! < 0 || r.decimals! > 18) continue;
      const listed = byMint(r.id);
      const sym = listed?.sym ?? (clean(r.symbol, 12) || r.id.slice(0, 4));
      const info: TokenInfo = {
        market: listed ?? { sym, name: clean(r.name, 24) || sym, mint: r.id, decimals: r.decimals!, kind: 'meme' },
        priceUsd: typeof r.usdPrice === 'number' && r.usdPrice > 0 ? r.usdPrice : null,
      };
      cache.set(r.id, { at: Date.now(), info });
      out.set(r.id, info);
    }
  }
  return out;
}

/** One token by mint. Throws a plain reason when the mint is malformed or Jupiter doesn't know it. */
export async function tokenMarket(mint: string): Promise<TokenInfo> {
  try {
    if (new PublicKey(mint).toBase58() !== mint) throw new Error();
  } catch {
    throw new Error('bad mint');
  }
  const info = (await tokenInfos([mint])).get(mint);
  if (!info) throw new Error('Jupiter does not list this token');
  return info;
}
