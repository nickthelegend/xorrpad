// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Train our own: a walk-forward search over the desk's runnable rule families (desk/main/trained-rules.mjs) on real
 * Binance hourly candles, keeping only what survives out of sample. The same code the desk runs is what is measured.
 *
 * Contract, after the first XORR's research loop (lab/research_loop.py) and gauntlet (backend/backtest/gauntlet.py):
 *   - data: Binance spot klines (public data-api.binance.vision), 1 h, the last `days` days, cached on disk;
 *   - split: the first 70% of bars is in-sample, the last 30% out-of-sample. The parameter sweep is handed ONLY the
 *     in-sample slice (sliced before the search, so the test set is absent, not ignored);
 *   - fills: a signal on a closed bar fills at the next bar's open; 10 bps fee+slippage a side (20 bps round trip),
 *     flat $1,000 per trade (no compounding to flatter a lucky start);
 *   - pick: the best in-sample Sharpe among settings with ≥ 30 in-sample trades and a positive in-sample return;
 *   - survive only if, out of sample, ONCE and unchanged: return > 0, Sharpe ≥ 0.30, ≥ 20 trades, max drawdown ≤ 25%,
 *     still positive at double cost (20 bps a side), and the same setting positive out of sample on at least one of the
 *     other assets. Everything else is reported as rejected, with the reason.
 *
 *   node tools/train/train.mjs <cacheDir> <outDir> [days=730]
 * Writes <outDir>/report.json and one xorrpad.strategy/v1 file per survivor (<outDir>/*.xorr-strategy.json). */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { signals } from "../../desk/main/trained-rules.mjs";
import { bodyHash, SCHEMA } from "../../desk/main/strategy-files.mjs";
import { coingeckoHourly } from "./coingecko-hourly.mjs";

// Reproduce a stated window: XORR_TRAIN_END=<ISO time> fixes the end (default now); XORR_TRAIN_SOURCE=coingecko reads
// CoinGecko hourly OHLC instead of Binance klines (a cross-check on another venue's prices).
const TRAIN_END = process.env.XORR_TRAIN_END ? Date.parse(process.env.XORR_TRAIN_END) : null;
if (process.env.XORR_TRAIN_END && !Number.isFinite(TRAIN_END)) { console.error("XORR_TRAIN_END must be an ISO time"); process.exit(2); }
const SOURCE = (process.env.XORR_TRAIN_SOURCE || "binance").toLowerCase();
if (!["binance", "coingecko"].includes(SOURCE)) { console.error("XORR_TRAIN_SOURCE must be binance or coingecko"); process.exit(2); }

const [cacheDir, outDir, daysArg] = process.argv.slice(2);
if (!cacheDir || !outDir) { console.error("usage: train.mjs <cacheDir> <outDir> [days]"); process.exit(2); }
const DAYS = Number(daysArg) || 730, ASSETS = ["SOL", "BTC", "ETH"], FEE = 0.001, STRESS = 0.002, SIZE = 1000, IS_FRACTION = 0.7;
const GATE = { minReturnPct: 0, minSharpe: 0.3, minTrades: 20, maxDdPct: 25 };
const GRID = {
  rsi: [7, 14, 21].flatMap(l => [20, 25, 30, 35].flatMap(b => [50, 55, 60, 65, 70].map(s => `rsi:${l}:${b}:${s}`))),
  ema: [12, 24, 48, 96, 168].flatMap(l => [1.5, 2, 3, 4, 6, 8].map(p => `ema:${l}:${p}`)),
  donchian: [24, 48, 96, 168, 336].flatMap(l => [12, 24, 48, 96].map(x => `donchian:${l}:${x}`)),
};
await mkdir(cacheDir, { recursive: true }); await mkdir(outDir, { recursive: true });

async function klines(asset) {
  const file = path.join(cacheDir, `${asset}USDT_1h_${DAYS}d${SOURCE === "binance" ? "" : "_" + SOURCE}${TRAIN_END ? "_" + new Date(TRAIN_END).toISOString().replace(/[:.]/g, "") : ""}.json`);
  try { const c = JSON.parse(await readFile(file, "utf8")); if (TRAIN_END || Date.now() - c.fetchedAt < 6 * 3.6e6) return c; } catch { /* fetch */ }
  const end = TRAIN_END ?? Date.now(), start = end - DAYS * 86400000, rows = [];
  if (SOURCE === "coingecko") {
    const candles = await coingeckoHourly(asset, { start, end });
    if (!candles.length) throw new Error(`CoinGecko sent no hourly candles for ${asset}`);
    const c = { asset, source: "CoinGecko Pro /coins/{id}/ohlc/range, hourly (no volume)", fetchedAt: Date.now(), from: new Date(candles[0].t).toISOString(), to: new Date(candles.at(-1).t + 3599999).toISOString(), candles };
    await writeFile(file, JSON.stringify(c));
    return c;
  }
  for (let t = start; t < end;) {
    const u = `https://data-api.binance.vision/api/v3/klines?symbol=${asset}USDT&interval=1h&startTime=${t}&limit=1000`;
    let r;
    for (let k = 0; ; k++) {
      try { r = await fetch(u, { signal: AbortSignal.timeout(20000) }); if (r.ok || k >= 4) break; }
      catch (e) { if (k >= 4) throw new Error(`Binance klines ${asset}: ${e.cause?.code || e.message}`); }
      await new Promise(res => setTimeout(res, 1500 * (k + 1)));
    }
    if (!r.ok) throw new Error(`Binance klines ${asset}: HTTP ${r.status}`);
    const page = await r.json(); if (!page.length) break;
    rows.push(...page); t = page.at(-1)[0] + 3600000;
    await new Promise(res => setTimeout(res, 150));
  }
  const candles = rows.filter(r => r[6] < end).map(r => ({ t: r[0], open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5] }));
  const c = { asset, source: "Binance spot klines (data-api.binance.vision), 1h", fetchedAt: Date.now(), from: new Date(candles[0].t).toISOString(), to: new Date(candles.at(-1).t + 3599999).toISOString(), candles };
  await writeFile(file, JSON.stringify(c));
  return c;
}

/** Long-only replay: a signal on bar i fills at bar i+1's open. Flat $SIZE a trade, `fee` per side. */
export function replay(sig, candles, from, to, fee = FEE) {
  let inPos = false, entry = 0, pnl = 0, peak = 0, dd = 0; const trades = [], hourly = [];
  let lastEq = 0;
  for (let i = from; i < to - 1; i++) {
    const s = sig[i], px = candles[i + 1].open;
    if (!inPos && s === "buy") { inPos = true; entry = px; }
    else if (inPos && s === "sell") { const r = px / entry - 1 - 2 * fee; trades.push(r); pnl += r * SIZE; inPos = false; }
    const eq = pnl + (inPos ? (candles[i + 1].close / entry - 1 - fee) * SIZE : 0);
    hourly.push(eq - lastEq); lastEq = eq;
    peak = Math.max(peak, eq); dd = Math.max(dd, (peak - eq) / (SIZE + peak) * 100);
  }
  if (inPos) { const r = candles[to - 1].close / entry - 1 - 2 * fee; trades.push(r); pnl += r * SIZE; }
  const mean = hourly.reduce((a, b) => a + b, 0) / (hourly.length || 1), sd = Math.sqrt(hourly.reduce((a, b) => a + (b - mean) ** 2, 0) / (hourly.length || 1));
  const wins = trades.filter(r => r > 0).length;
  return { returnPct: +(pnl / SIZE * 100).toFixed(2), trades: trades.length, winRatePct: trades.length ? +(wins / trades.length * 100).toFixed(1) : null,
    sharpe: sd > 0 ? +(mean / sd * Math.sqrt(8760)).toFixed(3) : 0, maxDdPct: +dd.toFixed(2),
    avgTradePct: trades.length ? +(trades.reduce((a, b) => a + b, 0) / trades.length * 100).toFixed(3) : null };
}

const data = {};
for (const a of ASSETS) { data[a] = await klines(a); console.log(`${a}: ${data[a].candles.length} bars ${data[a].from.slice(0, 10)} → ${data[a].to.slice(0, 10)}`); }
const results = [], survivors = [];
for (const asset of ASSETS) {
  const c = data[asset].candles, split = Math.floor(c.length * IS_FRACTION);
  const inSample = c.slice(0, split);              // the sweep sees ONLY these bars
  for (const [family, specs] of Object.entries(GRID)) {
    let best = null;
    for (const spec of specs) {
      const m = replay(signals(spec, inSample), inSample, 0, inSample.length);
      if (m.trades >= 30 && m.returnPct > 0 && (!best || m.sharpe > best.is.sharpe)) best = { spec, is: m };
    }
    if (!best) { results.push({ asset, family, survived: false, why: "no in-sample setting had ≥ 30 trades and a positive return" }); continue; }
    // One run, unchanged, on the out-of-sample bars (signals computed on the full series so indicators are warm).
    const all = signals(best.spec, c);
    const oos = replay(all, c, split, c.length), stress = replay(all, c, split, c.length, STRESS);
    const cross = ASSETS.filter(x => x !== asset).map(x => { const cc = data[x].candles, s2 = Math.floor(cc.length * IS_FRACTION); return { asset: x, ...replay(signals(best.spec, cc), cc, s2, cc.length) }; });
    const fails = [];
    if (!(oos.returnPct > GATE.minReturnPct)) fails.push(`OOS return ${oos.returnPct}%`);
    if (!(oos.sharpe >= GATE.minSharpe)) fails.push(`OOS Sharpe ${oos.sharpe}`);
    if (!(oos.trades >= GATE.minTrades)) fails.push(`OOS trades ${oos.trades}`);
    if (!(oos.maxDdPct <= GATE.maxDdPct)) fails.push(`OOS drawdown ${oos.maxDdPct}%`);
    if (!(stress.returnPct > 0)) fails.push(`double cost ${stress.returnPct}%`);
    if (!cross.some(x => x.returnPct > 0)) fails.push("negative out of sample on every other asset");
    const row = { asset, family, spec: best.spec, inSample: best.is, outOfSample: oos, doubleCost: stress, crossAsset: cross, survived: !fails.length, failedOn: fails,
      window: { from: data[asset].from, split: new Date(c[split].t).toISOString(), to: data[asset].to, bars: c.length, inSampleBars: split } };
    results.push(row);
    if (row.survived) survivors.push(row);
    console.log(`${asset} ${family.padEnd(8)} ${best.spec.padEnd(18)} IS ${best.is.returnPct}% S${best.is.sharpe} | OOS ${oos.returnPct}% S${oos.sharpe} n${oos.trades} dd${oos.maxDdPct} | 2x ${stress.returnPct}% → ${row.survived ? "SURVIVES" : "rejected: " + fails.join("; ")}`);
  }
}
for (const s of survivors) {
  const body = { kind: "spec", title: `Trained by XORR, Dec 2026: ${s.asset} ${s.spec}`, author: "XORR (trained on this desk)", spec: s.spec, asset: s.asset, usdPerTrade: 3, cooldownMin: 60,
    notes: `Walk-forward on ${SOURCE === "binance" ? `Binance ${s.asset}USDT 1h` : `CoinGecko ${s.asset}/USD hourly`}, ${s.window.from.slice(0, 10)} → ${s.window.to.slice(0, 10)}; in-sample to ${s.window.split.slice(0, 10)}. Out-of-sample: ${s.outOfSample.returnPct}% on flat $1,000 trades, Sharpe ${s.outOfSample.sharpe}, ${s.outOfSample.trades} trades, max drawdown ${s.outOfSample.maxDdPct}%. A backtest, not a track record.`,
    stats: { inSample: s.inSample, outOfSample: s.outOfSample, doubleCost: s.doubleCost, crossAsset: s.crossAsset, costs: "10 bps a side (20 bps round trip); double cost 20 bps a side", sizing: "flat $1,000 a trade" },
    window: s.window, gates: GATE,
    source: { kind: "trained", name: "XORR trainer (tools/train/train.mjs)", url: "https://github.com/nickthelegend/xorrpad/tree/main/tools/train", attribution: `Trained by XORR, Dec 2026, on ${SOURCE === "binance" ? "Binance public klines" : "CoinGecko Pro hourly OHLC"}`, license: "MIT" },
    createdAt: new Date().toISOString() };
  const file = { schema: SCHEMA, body, sha256: bodyHash(body) };
  await writeFile(path.join(outDir, `trained-${s.asset.toLowerCase()}-${s.spec.replace(/[:.]/g, "-")}.xorr-strategy.json`), JSON.stringify(file, null, 2));
}
await writeFile(path.join(outDir, "report.json"), JSON.stringify({ at: new Date().toISOString(), days: DAYS, assets: ASSETS, grid: Object.fromEntries(Object.entries(GRID).map(([k, v]) => [k, v.length])),
  costs: { feePerSide: FEE, stressPerSide: STRESS }, gates: GATE, isFraction: IS_FRACTION, data: Object.fromEntries(ASSETS.map(a => [a, { source: data[a].source, from: data[a].from, to: data[a].to, bars: data[a].candles.length }])),
  results, survivors: survivors.map(s => ({ asset: s.asset, spec: s.spec, outOfSample: s.outOfSample })) }, null, 2));
console.log(`${survivors.length} of ${results.length} candidates survived`);
