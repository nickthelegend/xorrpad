/**
 * candles.mjs — real hourly OHLCV, because the strategies need it.
 *
 * The ported strategies read EMAs, RSI, ATR and relative volume. None of that
 * can be computed from a spot quote. A market's own candles come from the
 * desk's pool history (history.mjs: the market's largest USDC/USDT Solana pool
 * on GeckoTerminal, Pyth Benchmarks secondary), the same source backtests and
 * the agent keys read; no key is needed. Binance's public klines (no key, no
 * auth) still supply the BTC daily series for the market-wide trend gate.
 *
 * Cached for the length of a candle — a strategy pass must not fire off eight
 * HTTP requests every tick.
 */
import { mkdir, readFile, writeFile, rename, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { History, HistoryUnavailable, historyRequest, barMaySettle } from "./history.mjs";
import { appDataDir } from "./permissions.mjs";

const BASE = "https://api.binance.com/api/v3/klines";
const TTL_MS = 5 * 60e3;
const cache = new Map();

/** @typedef {{t:number,open:number,high:number,low:number,close:number,volume:number}} Candle */

/** Hourly candles for a Binance symbol, newest last. */
export async function klines(binanceSymbol, { interval = "1h", limit = 300 } = {}) {
  const key = `${binanceSymbol}:${interval}:${limit}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.rows;

  const url = `${BASE}?symbol=${binanceSymbol}&interval=${interval}&limit=${limit}`;
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`binance ${binanceSymbol}: HTTP ${r.status}`);
  const raw = await r.json();
  if (!Array.isArray(raw)) throw new Error(`binance ${binanceSymbol}: unexpected payload`);

  const rows = raw.map((k) => ({
    t: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5],
    tClose: k[6],           // when this bar's period ends — see closedBars()
  }));
  cache.set(key, { at: Date.now(), rows });
  return rows;
}

/**
 * Completed hourly candles for a desk market (SOL, an xStock, a catalog ticker), newest last, from
 * the desk's pool history. `budgetMs` bounds the wait: GeckoTerminal paces public requests (about 30
 * a minute), and an answer later than the budget is reported, never waited out. The request keeps
 * running and lands in the history cache, so the next read is immediate.
 */
export async function marketCandles(symbol, { hours = 300, budgetMs } = {}) {
  const to = Math.floor(Date.now() / 3600000) * 3600;
  // SOL, BTC, ETH and JUP read their most-traded pools, the same candles the strategies, bots and backtests use
  // (backtest.mjs MostTradedHistory, imported here at call time: backtest.mjs imports this module).
  const { MostTradedHistory } = await import("./backtest.mjs");
  const job = new MostTradedHistory().get({ symbol, from: to - hours * 3600, to, resolution: "60" });
  let timer;
  const h = !budgetMs ? await job : await Promise.race([job, new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(`${symbol} pool history did not answer within ${budgetMs / 1000}s`), {code:"SCAN_BUDGET"})), budgetMs);
    timer.unref?.();
  })]).finally(() => clearTimeout(timer));
  job.catch(() => {});
  return { candles: h.candles, source: h.source || h.provider };
}

/**
 * The bars whose period has actually elapsed.
 *
 * Binance always returns the bar currently being written as its last row. At
 * five past the hour that bar holds five minutes of volume and a high-low range
 * five minutes wide. Any measurement defined over a *completed* period — a mean
 * volume, an average true range, a 200-day mean — has to drop it, or the
 * threshold it feeds quietly means something different at :05 than at :55.
 *
 * Measurements of *now* — price, RSI, the distance from an EMA — should keep it.
 * That is the whole distinction; everything else here follows from it.
 *
 * A constructed series whose bars cannot say when they end is returned
 * untouched: the suite builds those by hand, and a bar with no close time is
 * taken at face value.
 */
export function closedBars(candles, now = Date.now()) {
  const last = candles[candles.length - 1];
  if (!Number.isFinite(last?.tClose)) return candles;
  return last.tClose <= now ? candles : candles.slice(0, -1);
}

/**
 * The market-wide trend gate.
 *
 * xorr measured this as the single most important filter in the book: buying a
 * >=6% dislocation returns +0.946%/trade while BTC is above its 200-day average
 * and -0.022% while it is below. Same signal, same instruments. So the pad asks
 * the same question, from the same kind of data — a 200-day SMA of daily closes,
 * entirely of bars that have already printed, so there is no lookahead.
 */
export async function marketUptrend() {
  const daily = await klines("BTCUSDT", { interval: "1d", limit: 220 });
  // Today's bar is still being written, so it is not one of the 200 printed
  // days the mean is defined over -- but it IS the price we are comparing.
  const printed = closedBars(daily);
  if (printed.length < 200) return { uptrend: false, reason: "not enough BTC history" };
  const closes = printed.map((c) => c.close);
  const sma200 = closes.slice(-200).reduce((a, b) => a + b, 0) / 200;
  const px = daily[daily.length - 1].close;
  return {
    uptrend: px > sma200,
    px, sma200,
    reason: px > sma200
      ? `BTC $${Math.round(px).toLocaleString()} is above its 200-day mean $${Math.round(sma200).toLocaleString()}`
      : `BTC $${Math.round(px).toLocaleString()} is below its 200-day mean $${Math.round(sma200).toLocaleString()} — dip buying is switched off`,
  };
}

/**
 * Regime, for the strategies that only fire in a range.
 *
 * ADX-free and deliberately simple: compare how far price actually travelled
 * over the window against how far it wandered. A high ratio is a trend, a low
 * one is chop.
 */
export function regimeOf(candles, window = 48) {
  if (candles.length < window + 1) return "UNKNOWN";
  const seg = candles.slice(-window);
  const net = Math.abs(seg[seg.length - 1].close - seg[0].close);
  let path = 0;
  for (let i = 1; i < seg.length; i++) path += Math.abs(seg[i].close - seg[i - 1].close);
  if (path <= 0) return "CHOP";
  const efficiency = net / path;            // Kaufman's efficiency ratio
  if (efficiency > 0.35) return seg[seg.length - 1].close >= seg[0].close ? "TREND_UP" : "RISK_OFF";
  return "CHOP";
}

/**
 * Completed candles per symbol and timeframe, kept in memory and on disk (the desk data dir) and topped up, never
 * fetched twice: a closed bar does not change. A request inside what is held costs no request; otherwise only the
 * missing newer or older span is fetched, with its edges on bar boundaries, so the provider's own page cache sees
 * the same URL all hour. (Dec 16: the public GeckoTerminal API paces requests ~2 s apart and answers bursts with
 * 30–60 s back-offs, and every backtest carried a new `to`, so a repeat "backtest SOL" took 99 s like a cold one.)
 * A series the public API cuts short (HTTP 401 past its history depth) is kept with its "coverage is partial" note,
 * which is what a re-fetch would return too. Pyth fallbacks are served as they come, never cached.
 */
const CANDLE_CAP = 20000;
const RECOMPUTED = ["No-swap intervals are omitted, never filled or interpolated.", "Requested start predates the available pool history."];
export class CandleCache {
  constructor({ history, dir } = {}) { Object.assign(this, { history, dir, memory: new Map(), tails: new Map() }); }
  get(input) {
    const req = historyRequest(input), dir = this.dir || path.join(appDataDir(), "history", "candles-v1");
    const perp = input.kind === "perp" || ["phoenix", "jupperps"].includes(input.venue);
    const key = `${req.symbol}|${req.resolution}|${perp ? "perp" : "spot"}`;
    // One fetch per series at a time: a second reader of the same series waits and is then served from memory.
    const job = (this.tails.get(dir + key) || Promise.resolve()).then(() => this.#get(dir, key, req, input));
    this.tails.set(dir + key, job.catch(() => {}));
    return job;
  }
  async #get(dir, key, req, input) {
    const history = this.history || new History();
    const from = Math.floor(req.from / req.step) * req.step, to = Math.floor(req.to / req.step) * req.step;
    if (to <= from) return history.get(input);
    const file = path.join(dir, encodeURIComponent(key) + ".json");
    let held = this.memory.get(file) ?? await readFile(file, "utf8").then(JSON.parse).catch(() => null);
    if (held && (!Array.isArray(held.bars) || held.key !== key || !(held.from < held.to))) held = null;
    if (held && (from > held.to || to < held.from)) held = null;          // disjoint: start a fresh series
    const had = !!held, spans = !held ? [[from, to]] : [...(from < held.from ? [[from, held.from]] : []), ...(to > held.to ? [[held.to, to]] : [])];
    let networkRequests = 0, cacheHits = 0;
    for (const [f, t] of spans) {
      const h = await history.get({ ...input, from: f, to: t });
      networkRequests += h.networkRequests || 0; cacheHits += h.cacheHits || 0;
      if (h.provider !== "geckoterminal" || (held && held.meta.pool?.address !== h.pool?.address)) return h;   // not a series to keep
      const bars = new Map((held?.bars || []).map(b => [b.t, b]));
      for (const b of h.candles) bars.set(b.t, b);
      const { candles, networkRequests: _n, cacheHits: _c, complete, coverage, from: _f, to: _t, warnings, ...meta } = h;
      const partial = w => /coverage is partial/.test(w);
      held = { key, meta: { ...meta, warnings: (warnings || []).filter(w => !RECOMPUTED.includes(w) && !partial(w)) },
        limits: [...new Set([...(held?.limits || []), ...(warnings || []).filter(partial)])],
        from: Math.min(f, held?.from ?? f), to: Math.max(t, held?.to ?? t), bars: [...bars.values()].sort((a, b) => a.t - b.t) };
      if (held.bars.length > CANDLE_CAP) { held.bars = held.bars.slice(-CANDLE_CAP); held.from = held.bars[0].t / 1000; }
    }
    // A bar that closed inside the provider's settle window may still change (history.mjs SETTLE_S): this read gets it, but
    // the held series ends before it, so the next read fetches it again instead of keeping it forever.
    if (spans.length && barMaySettle(held.to) && held.to - req.step > held.from) held.to -= req.step;
    this.memory.set(file, held);
    if (spans.length) await mkdir(dir, { recursive: true, mode: 0o700 }).then(async () => {
      const tmp = file + "." + randomUUID() + ".tmp";
      try { await writeFile(tmp, JSON.stringify(held), { mode: 0o600 }); await rename(tmp, file); }
      finally { await unlink(tmp).catch(() => {}); }
    }).catch(() => {});                                                   // the memory copy still serves this desk
    const candles = held.bars.filter(b => b.t >= req.from * 1000 && b.tClose <= req.to * 1000);
    if (!candles.length) throw new HistoryUnavailable(`GeckoTerminal: no completed candles for ${req.symbol} in requested range`);
    const gaps = candles.slice(1).filter((c, i) => c.t !== candles[i].tClose).length;
    return { ...held.meta, symbol: req.symbol, resolution: req.resolution, from: req.from, to: req.to, networkRequests,
      cacheHits: cacheHits + (spans.length ? 0 : 1), candleCache: !spans.length ? "hit" : had ? "topped up" : "fetched",
      volumeAvailable: candles.some(c => c.volume > 0),
      complete: !held.limits?.length && !gaps && candles[0].t === req.from * 1000 && candles.at(-1).tClose === req.to * 1000,
      coverage: { firstOpen: candles[0].t, lastClose: candles.at(-1).tClose, gaps, requestedBars: Math.floor((req.to - req.from) / req.step), returnedBars: candles.length },
      warnings: [...held.meta.warnings, ...(held.limits || []), ...(gaps ? [RECOMPUTED[0]] : []), ...(candles[0].t > req.from * 1000 ? [RECOMPUTED[1]] : [])],
      candles };
  }
}
/** The desk's shared candle cache (backtests and their BTC trend gate). */
export const candleCache = new CandleCache();
