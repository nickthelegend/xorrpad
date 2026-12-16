// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Train our own, portfolio mode: the first XORR judged its book on a portfolio of assets, not one chart, because a
 * selective rule fires too rarely on one asset to be measured. Same rule families, fills and costs as train.mjs; the
 * difference is the unit of judgement, declared here before running:
 *
 *   universe: SOL, BTC, ETH and five Solana ecosystem tokens with Binance spot history (JUP, BONK, WIF, RAY, JTO, PYTH)
 *   split:    first 70% of each asset's bars in-sample, last 30% out-of-sample; the sweep sees only in-sample bars
 *   pick:     best in-sample pooled Sharpe (summed hourly P&L across assets) with ≥ 60 pooled trades and a positive return
 *   survive:  out of sample, once and unchanged: pooled return > 0, pooled Sharpe ≥ 0.30, ≥ 30 pooled trades, pooled max
 *             drawdown ≤ 25%, still positive at double cost, and positive on at least half the assets
 *
 *   node tools/train/train-portfolio.mjs <cacheDir> <outDir> [days=730]
 * Writes <outDir>/report-portfolio.json and a strategy file per survivor for each desk-readable asset (SOL, BTC, ETH). */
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
if (!cacheDir || !outDir) { console.error("usage: train-portfolio.mjs <cacheDir> <outDir> [days]"); process.exit(2); }
const DAYS = Number(daysArg) || 730, FEE = 0.001, STRESS = 0.002, SIZE = 1000, IS_FRACTION = 0.7;
const UNIVERSE = ["SOL", "BTC", "ETH", "JUP", "BONK", "WIF", "RAY", "JTO", "PYTH"], DESK_ASSETS = ["SOL", "BTC", "ETH"];
const GATE = { minReturnPct: 0, minSharpe: 0.3, minTrades: 30, maxDdPct: 25, minPositiveShare: 0.5 };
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
/** Per-asset hourly P&L stream (flat $SIZE per trade) and closed-trade returns, for bars [from, to). */
function stream(sig, candles, from, to, fee) {
  let inPos = false, entry = 0, last = 0, pnl = 0; const hourly = [], trades = [];
  for (let i = from; i < to - 1; i++) {
    const s = sig[i], px = candles[i + 1].open;
    if (!inPos && s === "buy") { inPos = true; entry = px; }
    else if (inPos && s === "sell") { const r = px / entry - 1 - 2 * fee; trades.push(r); pnl += r * SIZE; inPos = false; }
    const eq = pnl + (inPos ? (candles[i + 1].close / entry - 1 - fee) * SIZE : 0);
    hourly.push(eq - last); last = eq;
  }
  if (inPos) { const r = candles[to - 1].close / entry - 1 - 2 * fee; trades.push(r); hourly.push((r * SIZE + pnl) - last); }
  return { hourly, trades };
}
function pooled(streams) {
  const n = Math.max(...streams.map(s => s.hourly.length)), sum = new Array(n).fill(0);
  for (const s of streams) s.hourly.forEach((v, i) => { sum[n - s.hourly.length + i] += v; });   // align on the latest bar
  let eq = 0, peak = 0, dd = 0; for (const v of sum) { eq += v; peak = Math.max(peak, eq); dd = Math.max(dd, (peak - eq) / (SIZE * streams.length + peak) * 100); }
  const mean = sum.reduce((a, b) => a + b, 0) / n, sd = Math.sqrt(sum.reduce((a, b) => a + (b - mean) ** 2, 0) / n);
  const trades = streams.flatMap(s => s.trades);
  return { returnPct: +(eq / (SIZE * streams.length) * 100).toFixed(2), trades: trades.length, winRatePct: trades.length ? +(trades.filter(r => r > 0).length / trades.length * 100).toFixed(1) : null,
    sharpe: sd > 0 ? +(mean / sd * Math.sqrt(8760)).toFixed(3) : 0, maxDdPct: +dd.toFixed(2), avgTradePct: trades.length ? +(trades.reduce((a, b) => a + b, 0) / trades.length * 100).toFixed(3) : null };
}
const data = {};
for (const a of UNIVERSE) { data[a] = await klines(a); console.log(`${a}: ${data[a].candles.length} bars ${data[a].from.slice(0, 10)} → ${data[a].to.slice(0, 10)}`); }
const split = a => Math.floor(data[a].candles.length * IS_FRACTION);
const results = [], survivors = [];
for (const [family, specs] of Object.entries(GRID)) {
  let best = null;
  for (const spec of specs) {
    // In-sample: each asset's in-sample bars only, sliced before the rule ever sees them.
    const st = UNIVERSE.map(a => { const is = data[a].candles.slice(0, split(a)); return stream(signals(spec, is), is, 0, is.length, FEE); });
    const m = pooled(st);
    if (m.trades >= 60 && m.returnPct > 0 && (!best || m.sharpe > best.is.sharpe)) best = { spec, is: m };
  }
  if (!best) { results.push({ family, survived: false, why: "no in-sample setting had ≥ 60 pooled trades and a positive return" }); console.log(`${family}: nothing in-sample`); continue; }
  const per = UNIVERSE.map(a => { const c = data[a].candles, s = signals(best.spec, c); return { asset: a, oos: stream(s, c, split(a), c.length, FEE), x2: stream(s, c, split(a), c.length, STRESS) }; });
  const oos = pooled(per.map(p => p.oos)), x2 = pooled(per.map(p => p.x2));
  const perAsset = per.map(p => ({ asset: p.asset, ...pooled([p.oos]) }));
  const positive = perAsset.filter(p => p.returnPct > 0).length;
  const fails = [];
  if (!(oos.returnPct > GATE.minReturnPct)) fails.push(`OOS return ${oos.returnPct}%`);
  if (!(oos.sharpe >= GATE.minSharpe)) fails.push(`OOS Sharpe ${oos.sharpe}`);
  if (!(oos.trades >= GATE.minTrades)) fails.push(`OOS trades ${oos.trades}`);
  if (!(oos.maxDdPct <= GATE.maxDdPct)) fails.push(`OOS drawdown ${oos.maxDdPct}%`);
  if (!(x2.returnPct > 0)) fails.push(`double cost ${x2.returnPct}%`);
  if (!(positive >= Math.ceil(UNIVERSE.length * GATE.minPositiveShare))) fails.push(`positive on ${positive} of ${UNIVERSE.length} assets`);
  const row = { family, spec: best.spec, inSample: best.is, outOfSample: oos, doubleCost: x2, perAsset, positiveAssets: positive, survived: !fails.length, failedOn: fails };
  results.push(row); if (row.survived) survivors.push(row);
  console.log(`${family.padEnd(8)} ${best.spec.padEnd(18)} IS ${best.is.returnPct}% S${best.is.sharpe} n${best.is.trades} | OOS ${oos.returnPct}% S${oos.sharpe} n${oos.trades} dd${oos.maxDdPct} | 2x ${x2.returnPct}% | +${positive}/${UNIVERSE.length} → ${row.survived ? "SURVIVES" : "rejected: " + fails.join("; ")}`);
}
const window = Object.fromEntries(UNIVERSE.map(a => [a, { from: data[a].from, split: new Date(data[a].candles[split(a)].t).toISOString(), to: data[a].to, bars: data[a].candles.length }]));
for (const s of survivors) for (const asset of DESK_ASSETS) {
  const pa = s.perAsset.find(p => p.asset === asset);
  const body = { kind: "spec", title: `Trained by XORR, Dec 2026: ${s.spec} (portfolio) on ${asset}`, author: "XORR (trained on this desk)", spec: s.spec, asset, usdPerTrade: 3, cooldownMin: 60,
    notes: `Judged on a ${UNIVERSE.length}-asset portfolio (${UNIVERSE.join(", ")}), ${SOURCE === "binance" ? "Binance 1h" : "CoinGecko hourly"}, ${window.SOL.from.slice(0, 10)} → ${window.SOL.to.slice(0, 10)}. Pooled out-of-sample: ${s.outOfSample.returnPct}% on flat $1,000 trades per asset, Sharpe ${s.outOfSample.sharpe}, ${s.outOfSample.trades} trades, max drawdown ${s.outOfSample.maxDdPct}%. ${asset} alone out of sample: ${pa.returnPct}% over ${pa.trades} trades. A backtest, not a track record.`,
    stats: { mode: "portfolio", universe: UNIVERSE, inSample: s.inSample, outOfSample: s.outOfSample, doubleCost: s.doubleCost, perAssetOutOfSample: s.perAsset, costs: "10 bps a side (20 bps round trip); double cost 20 bps a side", sizing: "flat $1,000 a trade per asset" },
    window, gates: GATE,
    source: { kind: "trained", name: "XORR trainer (tools/train/train-portfolio.mjs)", url: "https://github.com/nickthelegend/xorrpad/tree/main/tools/train", attribution: `Trained by XORR, Dec 2026, on ${SOURCE === "binance" ? "Binance public klines" : "CoinGecko Pro hourly OHLC"}`, license: "MIT" },
    createdAt: new Date().toISOString() };
  await writeFile(path.join(outDir, `trained-portfolio-${asset.toLowerCase()}-${s.spec.replace(/[:.]/g, "-")}.xorr-strategy.json`), JSON.stringify({ schema: SCHEMA, body, sha256: bodyHash(body) }, null, 2));
}
await writeFile(path.join(outDir, "report-portfolio.json"), JSON.stringify({ at: new Date().toISOString(), days: DAYS, universe: UNIVERSE, grid: Object.fromEntries(Object.entries(GRID).map(([k, v]) => [k, v.length])),
  costs: { feePerSide: FEE, stressPerSide: STRESS }, gates: GATE, isFraction: IS_FRACTION, window, results, survivors: survivors.map(s => ({ spec: s.spec, outOfSample: s.outOfSample })) }, null, 2));
console.log(`${survivors.length} of ${results.length} candidates survived`);
