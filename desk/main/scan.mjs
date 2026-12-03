/**
 * scan.mjs — run the whole measured-edge book across every tradeable market.
 *
 * This is what the pad's BASE key does: pull real hourly candles for each
 * market in the verified book (SOL and the pinned xStocks, from their Solana
 * pools; candles.mjs marketCandles), evaluate all six strategies against each,
 * and return what fired, ranked. One market-wide trend gate is computed once
 * and shared, the way xorr does it — BTC above its 200-day mean or dip buying
 * is off entirely. Pool history is paced by its provider, so one SCAN reads
 * markets in order within SCAN_BUDGET_MS and names the ones it did not reach.
 *
 * A scan that finds nothing is the normal case and is reported as such. These
 * thresholds are strict on purpose; a book that fires constantly is a book with
 * no thresholds.
 */
import { MARKETS, VERIFIED_MARKETS } from "./markets.mjs";
import { marketCandles, marketUptrend, regimeOf } from "./candles.mjs";
import { runBook, ema, rsi, atrPct, relativeVolume, PROVENANCE } from "./strategies.mjs";

export const SCAN_BUDGET_MS = 40000;

// Complete cold reads in the background after the interactive budget expires. The
// history provider paces HTTP reads. Later SCAN presses reuse its completed bars.
const pendingHistory = new Map();
let historyTail = Promise.resolve();
export function warmScanHistory(symbols = VERIFIED_MARKETS, read = marketCandles) {
  for (const symbol of symbols) {
    if (pendingHistory.has(symbol)) continue;
    const job = historyTail.then(async () => {
      if (pendingHistory.get(symbol) !== job) return;
      try { await read(symbol); }
      catch { /* The next scan reports this market's own provider error. */ }
      finally { if (pendingHistory.get(symbol) === job) pendingHistory.delete(symbol); }
    });
    pendingHistory.set(symbol, job);
    historyTail = job;
  }
  return historyTail;
}
export function stopScanWarmup() {
  pendingHistory.clear();
  return historyTail;
}

/** Everything the book saw, per market — so a "nothing fired" is explainable. */
export async function scan({ symbols = VERIFIED_MARKETS, budgetMs = SCAN_BUDGET_MS } = {}) {
  // Without the BTC series the gate cannot say "uptrend", so the gated strategies stay off and the
  // reason is shown; the rest of the book still reads the markets.
  const gate = await marketUptrend().catch((e) => ({ uptrend: false,
    reason: `BTC trend gate unavailable (${String(e.message || e).slice(0, 60)}) — dip buying is switched off` }));
  const markets = [];
  const signals = [];
  const deadline = Date.now() + budgetMs;

  for (const sym of symbols) {
    const m = MARKETS[sym];
    if (!m) continue;
    try {
      const left = deadline - Date.now();
      if (left <= 0) throw Object.assign(new Error(`not read: the ${budgetMs / 1000}s scan budget ran out; the next SCAN continues from cache`), {code:"SCAN_BUDGET"});
      const { candles: c } = await marketCandles(sym, { budgetMs: left });
      if (c.length < 60) throw new Error(`only ${c.length} hourly candles for ${sym}; the book needs 60`);
      const closes = c.map((x) => x.close);
      const price = closes[closes.length - 1];
      const mean50 = ema(closes.slice(-60), 50);
      const regime = regimeOf(c);
      const ctx = { uptrend: gate.uptrend, regime, symbol: sym };
      const fired = runBook(c, ctx);

      markets.push({
        symbol: sym, label: m.label, class: m.class, price,
        rsi: +rsi(closes.slice(-40)).toFixed(1),
        emaGapPct: +(((price - mean50) / mean50) * 100).toFixed(2),
        relVol: +relativeVolume(c).toFixed(2),
        atrPct: +(atrPct(c) * 100).toFixed(2),
        regime, fired: fired.map((f) => f.strategy),
      });
      for (const f of fired) signals.push({ ...f, class: m.class, price, provenance: PROVENANCE[f.strategy] });
    } catch (e) {
      markets.push({ symbol: sym, label: m.label, class: m.class, ...(e.code === "SCAN_BUDGET" ? {loading:true} : {}), error: String(e.message || e).slice(0, 90) });
    }
  }

  if (Date.now() >= deadline) {
    const unread = markets.filter(m => m.error).map(m => m.symbol);
    if (unread.length) void warmScanHistory(unread);
  }
  signals.sort((a, b) => b.confidence - a.confidence);
  const read = markets.filter((m) => !m.error).length, of = `${read} of ${markets.length} markets`;
  return {
    at: new Date().toISOString(),
    gate,                       // { uptrend, px, sma200, reason }
    markets,
    signals,
    summary: signals.length
      ? `${signals.length} signal(s) across ${new Set(signals.map((s) => s.symbol)).size} market(s)`
      : !markets.some(m => !m.error)
        ? `market candles unavailable — ${markets[0]?.error ?? "no market to scan"}`
        : gate.uptrend
        ? `no setup on ${of} — none of the six conditions is met right now`
        : `no setup on ${of} — ${gate.reason}`,
  };
}

/** Prices only, straight from the same candles the strategies read. */
export async function prices(symbols = ["SPYx"]) {
  const { active } = await import("./chains/index.mjs");
  const out = { USDC: 1 };
  await Promise.all(symbols.map(async (s) => {
    try { out[s] = await active().price(s); } catch { /* unavailable, never invented */ }
  }));
  return out;
}
