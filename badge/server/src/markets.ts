// The markets the badge trades: real mainnet mints, priced live by Jupiter's price API.
export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const WSOL = 'So11111111111111111111111111111111111111112';

export type Kind = 'crypto' | 'stock' | 'meme';
export interface Market {
  sym: string;
  name: string;
  mint: string;
  decimals: number;
  kind: Kind;
}

export const MARKETS: Market[] = [
  { sym: 'SOL', name: 'Solana', mint: WSOL, decimals: 9, kind: 'crypto' },
  { sym: 'JUP', name: 'Jupiter', mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', decimals: 6, kind: 'crypto' },
  { sym: 'TSLAx', name: 'Tesla', mint: 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB', decimals: 8, kind: 'stock' },
  { sym: 'NVDAx', name: 'NVIDIA', mint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh', decimals: 8, kind: 'stock' },
  { sym: 'AAPLx', name: 'Apple', mint: 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp', decimals: 8, kind: 'stock' },
  { sym: 'GOOGLx', name: 'Alphabet', mint: 'XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN', decimals: 8, kind: 'stock' },
  { sym: 'COINx', name: 'Coinbase', mint: 'Xs7ZdzSHLU9ftNJsii5fCeJhoRWSC32SQGzGQtePxNu', decimals: 8, kind: 'stock' },
  { sym: 'MSTRx', name: 'Strategy', mint: 'XsP7xzNPvEHS1m6qfanPUGjNmdnmsLKEoNAnHjdxxyZ', decimals: 8, kind: 'stock' },
  { sym: 'SPYx', name: 'S&P 500', mint: 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W', decimals: 8, kind: 'stock' },
  { sym: 'QQQx', name: 'Nasdaq 100', mint: 'Xs8S1uUs1zvS2p7iwtsG3b6fkhpvmwz4GYU3gWAmWHZ', decimals: 8, kind: 'stock' },
  { sym: 'BONK', name: 'Bonk', mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', decimals: 5, kind: 'meme' },
  { sym: 'WIF', name: 'dogwifhat', mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', decimals: 6, kind: 'meme' },
];

export const bySym = (sym: string) => MARKETS.find((m) => m.sym.toLowerCase() === String(sym).toLowerCase());
export const byMint = (mint: string) => MARKETS.find((m) => m.mint === mint);

export const JUP_BASE = process.env.JUPITER_API_BASE || 'https://lite-api.jup.ag';
const JUP_KEY = process.env.JUPITER_API_KEY;
export const jupHeaders = (): Record<string, string> => (JUP_KEY ? { 'x-api-key': JUP_KEY } : {});

export interface Price {
  usd: number;
  change24h: number | null;
}

let cache: { at: number; prices: Map<string, Price> } | null = null;
let inflight: Promise<Map<string, Price>> | null = null;

/** Live USD prices for every market (and USDC), cached 15 s. Throws when Jupiter can't answer. */
export async function prices(): Promise<Map<string, Price>> {
  if (cache && Date.now() - cache.at < 15_000) return cache.prices;
  if (inflight) return inflight;
  inflight = (async () => {
    const ids = [...MARKETS.map((m) => m.mint), USDC].join(',');
    const res = await fetch(`${JUP_BASE}/price/v3?ids=${ids}`, {
      headers: jupHeaders(),
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) throw new Error(`Jupiter price API: HTTP ${res.status}`);
    const body = (await res.json()) as Record<string, { usdPrice?: number; priceChange24h?: number }>;
    const out = new Map<string, Price>();
    for (const [mint, v] of Object.entries(body)) {
      if (v && typeof v.usdPrice === 'number' && v.usdPrice > 0) {
        out.set(mint, { usd: v.usdPrice, change24h: typeof v.priceChange24h === 'number' ? v.priceChange24h : null });
      }
    }
    cache = { at: Date.now(), prices: out };
    return out;
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

/** A price shown on a 320 px screen: 4-6 significant digits, no exponent. */
export function fmtPrice(usd: number): string {
  if (usd >= 1000) return usd.toFixed(0);
  if (usd >= 1) return usd.toFixed(2);
  if (usd >= 0.01) return usd.toFixed(4);
  // Tiny meme prices: keep 3 significant digits.
  const digits = Math.min(12, Math.ceil(-Math.log10(usd)) + 2);
  return usd.toFixed(digits);
}

/** A token amount in its base units as a human string, trimmed. */
export function fmtUnits(units: bigint, decimals: number, maxFrac = 6): string {
  const neg = units < 0n;
  const u = neg ? -units : units;
  const base = 10n ** BigInt(decimals);
  const whole = u / base;
  let frac = (u % base).toString().padStart(decimals, '0');
  // Keep at least 2 significant fractional digits for tiny amounts.
  const firstSig = frac.search(/[1-9]/);
  const keep = whole === 0n && firstSig >= 0 ? Math.max(maxFrac, firstSig + 2) : maxFrac;
  frac = frac.slice(0, Math.min(decimals, keep)).replace(/0+$/, '');
  return (neg ? '-' : '') + whole.toString() + (frac ? '.' + frac : '');
}
