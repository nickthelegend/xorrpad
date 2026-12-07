// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Inspired by trader.dev, validated by XORR: public trader.dev strategies for Solana-ecosystem pairs, re-expressed in
 * the desk's own runnable rule families (desk/main/trained-rules.mjs) with the AUTHOR'S published parameters (no refit),
 * then put through the same walk-forward test as train.mjs:
 *   Binance 1 h spot klines, 70/30 split, next-bar-open fills, 10 bps a side, flat $1,000 a trade;
 *   survive only if, out of sample: return > 0, Sharpe ≥ 0.30, ≥ 20 trades, max drawdown ≤ 25%, still positive at double
 *   cost, and positive out of sample on at least one other Solana-ecosystem asset.
 * The trader.dev engine's numbers are reported beside ours; they are not ours to vouch for.
 *
 *   node tools/train/validate-traderdev.mjs <cacheDir> <outDir> <ports.json>
 * ports.json: [{id, name, author, symbol, timeframe, url, spec, asset, logic, changes, traderdev: {...}}] */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { signals } from "../../desk/main/trained-rules.mjs";
import { bodyHash, SCHEMA } from "../../desk/main/strategy-files.mjs";

const [cacheDir, outDir, portsPath] = process.argv.slice(2);
if (!cacheDir || !outDir || !portsPath) { console.error("usage: validate-traderdev.mjs <cacheDir> <outDir> <ports.json>"); process.exit(2); }
const DAYS = 730, FEE = 0.001, STRESS = 0.002, SIZE = 1000, IS_FRACTION = 0.7, OTHERS = ["SOL", "BONK", "WIF", "JTO", "JUP", "RAY", "PYTH"];
const GATE = { minReturnPct: 0, minSharpe: 0.3, minTrades: 20, maxDdPct: 25 };
await mkdir(outDir, { recursive: true });

async function klines(asset) {
  const file = path.join(cacheDir, `${asset}USDT_1h_${DAYS}d.json`);
  const c = JSON.parse(await readFile(file, "utf8"));     // written by train.mjs / train-portfolio.mjs
  return c;
}
function replay(sig, candles, from, to, fee = FEE) {
  let inPos = false, entry = 0, pnl = 0, peak = 0, dd = 0, last = 0; const trades = [], hourly = [];
  for (let i = from; i < to - 1; i++) {
    const s = sig[i], px = candles[i + 1].open;
    if (!inPos && s === "buy") { inPos = true; entry = px; }
    else if (inPos && s === "sell") { const r = px / entry - 1 - 2 * fee; trades.push(r); pnl += r * SIZE; inPos = false; }
    const eq = pnl + (inPos ? (candles[i + 1].close / entry - 1 - fee) * SIZE : 0);
    hourly.push(eq - last); last = eq; peak = Math.max(peak, eq); dd = Math.max(dd, (peak - eq) / (SIZE + peak) * 100);
  }
  if (inPos) { const r = candles[to - 1].close / entry - 1 - 2 * fee; trades.push(r); pnl += r * SIZE; }
  const mean = hourly.reduce((a, b) => a + b, 0) / (hourly.length || 1), sd = Math.sqrt(hourly.reduce((a, b) => a + (b - mean) ** 2, 0) / (hourly.length || 1));
  return { returnPct: +(pnl / SIZE * 100).toFixed(2), trades: trades.length, winRatePct: trades.length ? +(trades.filter(r => r > 0).length / trades.length * 100).toFixed(1) : null,
    sharpe: sd > 0 ? +(mean / sd * Math.sqrt(8760)).toFixed(3) : 0, maxDdPct: +dd.toFixed(2) };
}
const ports = JSON.parse(await readFile(portsPath, "utf8")), rows = [];
for (const p of ports) {
  const d = await klines(p.asset), c = d.candles, split = Math.floor(c.length * IS_FRACTION), sig = signals(p.spec, c);
  const is = replay(sig, c, 0, split), oos = replay(sig, c, split, c.length), x2 = replay(sig, c, split, c.length, STRESS);
  const cross = [];
  for (const a of OTHERS.filter(a => a !== p.asset)) { const cc = (await klines(a)).candles, s2 = Math.floor(cc.length * IS_FRACTION); cross.push({ asset: a, ...replay(signals(p.spec, cc), cc, s2, cc.length) }); }
  const fails = [];
  if (!(oos.returnPct > GATE.minReturnPct)) fails.push(`OOS return ${oos.returnPct}%`);
  if (!(oos.sharpe >= GATE.minSharpe)) fails.push(`OOS Sharpe ${oos.sharpe}`);
  if (!(oos.trades >= GATE.minTrades)) fails.push(`OOS trades ${oos.trades}`);
  if (!(oos.maxDdPct <= GATE.maxDdPct)) fails.push(`OOS drawdown ${oos.maxDdPct}%`);
  if (!(x2.returnPct > 0)) fails.push(`double cost ${x2.returnPct}%`);
  if (!cross.some(x => x.returnPct > 0)) fails.push("negative out of sample on every other asset");
  const row = { ...p, ours: { inSample: is, outOfSample: oos, doubleCost: x2, crossAsset: cross }, survived: !fails.length, failedOn: fails,
    window: { from: d.from, split: new Date(c[split].t).toISOString(), to: d.to, bars: c.length } };
  rows.push(row);
  console.log(`${p.name.slice(0, 34).padEnd(34)} ${p.spec.padEnd(22)} ${p.asset.padEnd(5)} IS ${is.returnPct}% | OOS ${oos.returnPct}% S${oos.sharpe} n${oos.trades} dd${oos.maxDdPct} | 2x ${x2.returnPct}% | +${cross.filter(x => x.returnPct > 0).length}/${cross.length} → ${row.survived ? "SURVIVES" : "rejected: " + fails.join("; ")}`);
  if (row.survived) {
    const body = { kind: "spec", title: `Inspired by trader.dev · ${p.name} · validated by XORR`, author: p.author, spec: p.spec, asset: p.asset, usdPerTrade: 3, cooldownMin: 60,
      notes: `Re-expressed from the public trader.dev strategy "${p.name}" (${p.symbol}, ${p.timeframe}) with the author's parameters, on 1 h bars. ${p.changes} Validated by XORR on Binance ${p.asset}USDT 1h ${row.window.from.slice(0, 10)} → ${row.window.to.slice(0, 10)} (out of sample from ${row.window.split.slice(0, 10)}): ${oos.returnPct}% on flat $1,000 trades, Sharpe ${oos.sharpe}, ${oos.trades} trades, max drawdown ${oos.maxDdPct}%. A backtest, not a track record.`,
      stats: { inSample: is, outOfSample: oos, doubleCost: x2, crossAsset: cross, traderdev: p.traderdev, costs: "10 bps a side (20 bps round trip); double cost 20 bps a side", sizing: "flat $1,000 a trade" },
      window: row.window, gates: GATE,
      source: { kind: "traderdev", name: "trader.dev", url: p.url, strategyId: p.id, attribution: `Inspired by ${p.author} on trader.dev ("${p.name}"); re-implemented and validated by XORR`, terms: "Idea re-implemented with attribution; no Pine source redistributed. trader.dev terms apply (https://trader.dev/terms)", license: "MIT (this re-implementation)" },
      createdAt: new Date().toISOString() };
    await writeFile(path.join(outDir, `traderdev-${p.asset.toLowerCase()}-${p.spec.replace(/[:.]/g, "-")}.xorr-strategy.json`), JSON.stringify({ schema: SCHEMA, body, sha256: bodyHash(body) }, null, 2));
  }
}
await writeFile(path.join(outDir, "report-traderdev.json"), JSON.stringify({ at: new Date().toISOString(), gates: GATE, costs: { feePerSide: FEE, stressPerSide: STRESS }, isFraction: IS_FRACTION, rows }, null, 2));
console.log(`${rows.filter(r => r.survived).length} of ${rows.length} trader.dev re-implementations survived`);
