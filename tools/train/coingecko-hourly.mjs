// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Hourly OHLC from CoinGecko's Pro API (/coins/{id}/ohlc/range, interval=hourly, at most 31 days a request), shaped like
 * the trainer's Binance candles ({t: open ms, open, high, low, close, volume}). CoinGecko stamps each hourly row at the
 * close of its hour, so t = stamp - 1 h. CoinGecko's OHLC has no volume (volume 0): rules that read volume (vwapx, zrev)
 * are not comparable on it; the rsi/ema/donchian families the trainer searches read prices only.
 *
 * Used by train.mjs / train-portfolio.mjs with XORR_TRAIN_SOURCE=coingecko (needs COINGECKO_API_KEY, the Analyst key). */
export const COINGECKO_IDS = Object.freeze({ SOL: "solana", BTC: "bitcoin", ETH: "ethereum", JUP: "jupiter-exchange-solana", BONK: "bonk",
  WIF: "dogwifcoin", RAY: "raydium", JTO: "jito-governance-token", PYTH: "pyth-network" });
const HOUR = 3600000, CHUNK = 30 * 86400000;

export async function coingeckoHourly(asset, { start, end, key = process.env.COINGECKO_API_KEY, fetchImpl = fetch } = {}) {
  if (!key) throw new Error("Setup required: COINGECKO_API_KEY (CoinGecko Analyst key) for XORR_TRAIN_SOURCE=coingecko");
  const id = COINGECKO_IDS[asset];
  if (!id) throw new Error(`no CoinGecko id for ${asset}`);
  const rows = new Map();
  for (let from = start; from < end; from += CHUNK) {
    const to = Math.min(end, from + CHUNK);
    const u = `https://pro-api.coingecko.com/api/v3/coins/${id}/ohlc/range?vs_currency=usd&from=${Math.floor(from / 1000)}&to=${Math.floor(to / 1000)}&interval=hourly`;
    let r, j;
    for (let k = 0; ; k++) {
      try { r = await fetchImpl(u, { headers: { "x-cg-pro-api-key": key, accept: "application/json" }, signal: AbortSignal.timeout(30000) }); j = await r.json().catch(() => null); if (r.ok || k >= 4 || (r.status < 500 && r.status !== 429)) break; } // a refusal (401/403/404) is final
      catch (e) { if (k >= 4) throw new Error(`CoinGecko OHLC ${asset}: ${e.cause?.code || e.message}`); }
      await new Promise(res => setTimeout(res, 2000 * (k + 1)));
    }
    if (!r.ok || !Array.isArray(j)) throw new Error(`CoinGecko OHLC ${asset}: HTTP ${r.status}${j?.status?.error_message ? ` ${j.status.error_message}` : ""}`);
    for (const [stamp, o, h, l, c] of j) if (c > 0) rows.set(stamp - HOUR, { t: stamp - HOUR, open: +o, high: +h, low: +l, close: +c, volume: 0 });
    await new Promise(res => setTimeout(res, 150));
  }
  // Closed hours only, on the hour, inside [start, end).
  return [...rows.values()].filter(c => c.t % HOUR === 0 && c.t >= start && c.t + HOUR <= end).sort((a, b) => a.t - b.t);
}
