// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Rule families the trainer (tools/train/train.mjs) searches and the desk runs. One implementation serves both, so the
 * rule a walk-forward test measured is exactly the rule the pad later acts on.
 *
 *   rsi:<len>:<buyBelow>:<sellAbove>   buy when Wilder RSI(len) closes below buyBelow; sell when it closes above sellAbove
 *   ema:<len>:<stretchPct>             buy when the close is stretchPct% or more under EMA(len); sell when it closes back above
 *   donchian:<len>:<exitLen>           buy a close above the prior len-bar high; sell a close below the prior exitLen-bar low
 *   connors:<rsiLen>:<buyBelow>:<trendLen>:<exitLen>   buy RSI(rsiLen) < buyBelow while the close is above SMA(trendLen);
 *                                      sell a close above SMA(exitLen)   (Connors RSI(2) pullback in an uptrend)
 *   brk:<len>:<trendLen>:<exitLen>     buy a close above the prior len-bar high while above EMA(trendLen); sell a close
 *                                      below the prior exitLen-bar low   (volatility breakout with a trend filter)
 *   vwapx:<fast>:<trendLen>:<adxMin>   buy EMA(fast) crossing above the UTC-day VWAP while above SMA(trendLen) and
 *                                      ADX(14) > adxMin; sell EMA(fast) crossing back below the VWAP
 *   zrev:<len>:<z>:<rsiMax>            buy a close z standard deviations under VWMA(len) with RSI(2) ≤ rsiMax; sell back
 *                                      at the mean (z-score mean reversion)
 *   mom:<a>:<b>:<c>                    buy while the close is above its close a, b or c bars ago; sell when it is above none
 *
 * Long-only spot rules on closed hourly bars. `signals()` returns, per bar, "buy", "sell" or null. */

export const FAMILIES = Object.freeze(["rsi", "ema", "donchian", "connors", "brk", "vwapx", "zrev", "mom"]);

export function parseTrained(spec) {
  const [type, ...args] = String(spec).split(":"), n = args.map(Number);
  if (!FAMILIES.includes(type) || n.some(v => !Number.isFinite(v))) return null;
  if (type === "rsi" && n.length === 3 && n[0] >= 2 && n[0] <= 100 && n[1] > 0 && n[1] < n[2] && n[2] < 100) return { type, len: n[0], buyBelow: n[1], sellAbove: n[2], spec };
  if (type === "ema" && n.length === 2 && n[0] >= 2 && n[0] <= 500 && n[1] > 0 && n[1] < 50) return { type, len: n[0], stretchPct: n[1], spec };
  if (type === "connors" && n.length === 4 && n[0] >= 2 && n[1] > 0 && n[1] < 50 && n[2] >= 5 && n[3] >= 2) return { type, rsiLen: n[0], buyBelow: n[1], trendLen: n[2], exitLen: n[3], spec };
  if (type === "brk" && n.length === 3 && n[0] >= 2 && n[1] >= 5 && n[2] >= 2) return { type, len: n[0], trendLen: n[1], exitLen: n[2], spec };
  if (type === "vwapx" && n.length === 3 && n[0] >= 2 && n[1] >= 5 && n[2] >= 0 && n[2] < 100) return { type, fast: n[0], trendLen: n[1], adxMin: n[2], spec };
  if (type === "zrev" && n.length === 3 && n[0] >= 5 && n[1] > 0 && n[1] < 5 && n[2] > 0 && n[2] < 100) return { type, len: n[0], z: n[1], rsiMax: n[2], spec };
  if (type === "mom" && n.length === 3 && n.every(v => Number.isInteger(v) && v >= 1 && v <= 500)) return { type, lags: n, spec };
  if (type === "donchian" && n.length === 2 && n[0] >= 2 && n[0] <= 1000 && n[1] >= 2 && n[1] <= 1000) return { type, len: n[0], exitLen: n[1], spec };
  return null;
}

export function rsiSeries(close, len) {
  const out = new Array(close.length).fill(null);
  let gain = 0, loss = 0;
  for (let i = 1; i < close.length; i++) {
    const d = close[i] - close[i - 1], g = Math.max(d, 0), l = Math.max(-d, 0);
    if (i <= len) { gain += g / len; loss += l / len; if (i === len) out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss); continue; }
    gain = (gain * (len - 1) + g) / len; loss = (loss * (len - 1) + l) / len;
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}
export function emaSeries(close, len) {
  const out = new Array(close.length).fill(null), k = 2 / (len + 1);
  let e = null;
  for (let i = 0; i < close.length; i++) { e = e === null ? close[i] : (close[i] - e) * k + e; if (i >= len - 1) out[i] = e; }
  return out;
}

export const smaSeries = (x, len) => { const out = new Array(x.length).fill(null); let sum = 0; for (let i = 0; i < x.length; i++) { sum += x[i]; if (i >= len) sum -= x[i - len]; if (i >= len - 1) out[i] = sum / len; } return out; };
/** Wilder ADX(len). */
export function adxSeries(c, len = 14) {
  const out = new Array(c.length).fill(null); let tr = 0, pdm = 0, ndm = 0, adx = null; const dx = [];
  for (let i = 1; i < c.length; i++) {
    const up = c[i].high - c[i - 1].high, dn = c[i - 1].low - c[i].low;
    const t = Math.max(c[i].high - c[i].low, Math.abs(c[i].high - c[i - 1].close), Math.abs(c[i].low - c[i - 1].close));
    const p = up > dn && up > 0 ? up : 0, m = dn > up && dn > 0 ? dn : 0;
    if (i <= len) { tr += t; pdm += p; ndm += m; if (i < len) continue; }
    else { tr = tr - tr / len + t; pdm = pdm - pdm / len + p; ndm = ndm - ndm / len + m; }
    const pdi = tr ? 100 * pdm / tr : 0, ndi = tr ? 100 * ndm / tr : 0, d = pdi + ndi ? 100 * Math.abs(pdi - ndi) / (pdi + ndi) : 0;
    dx.push(d);
    if (dx.length === len) adx = dx.reduce((a, b) => a + b, 0) / len; else if (dx.length > len) adx = (adx * (len - 1) + d) / len;
    if (adx !== null) out[i] = adx;
  }
  return out;
}
/** VWAP anchored at each UTC day (typical price × volume). */
export function dayVwapSeries(c) {
  const out = new Array(c.length).fill(null); let day = null, pv = 0, v = 0;
  for (let i = 0; i < c.length; i++) {
    const d = Math.floor((c[i].t ?? i * 3600000) / 86400000);
    if (d !== day) { day = d; pv = 0; v = 0; }
    const tp = (c[i].high + c[i].low + c[i].close) / 3, vol = c[i].volume || 0;
    pv += tp * vol; v += vol; out[i] = v > 0 ? pv / v : tp;
  }
  return out;
}

/** Per-bar signals for `spec` over candles [{open, high, low, close}]. Index i uses bars 0..i only. */
export function signals(spec, candles) {
  const r = typeof spec === "string" ? parseTrained(spec) : spec;
  if (!r) throw new Error(`unknown trained rule ${spec}`);
  const close = candles.map(c => c.close), out = new Array(candles.length).fill(null);
  if (r.type === "rsi") {
    const s = rsiSeries(close, r.len);
    for (let i = 0; i < s.length; i++) if (s[i] !== null) out[i] = s[i] < r.buyBelow ? "buy" : s[i] > r.sellAbove ? "sell" : null;
  } else if (r.type === "ema") {
    const e = emaSeries(close, r.len);
    for (let i = 0; i < e.length; i++) if (e[i] !== null) out[i] = close[i] <= e[i] * (1 - r.stretchPct / 100) ? "buy" : close[i] >= e[i] ? "sell" : null;
  } else if (r.type === "connors") {
    const rs = rsiSeries(close, r.rsiLen), tr = smaSeries(close, r.trendLen), ex = smaSeries(close, r.exitLen);
    for (let i = 0; i < close.length; i++) if (rs[i] !== null && tr[i] !== null && ex[i] !== null)
      out[i] = rs[i] < r.buyBelow && close[i] > tr[i] ? "buy" : close[i] > ex[i] ? "sell" : null;
  } else if (r.type === "brk") {
    const e = emaSeries(close, r.trendLen);
    for (let i = Math.max(r.len, r.exitLen, r.trendLen); i < candles.length; i++) {
      let hi = -Infinity, lo = Infinity;
      for (let j = i - r.len; j < i; j++) hi = Math.max(hi, candles[j].high);
      for (let j = i - r.exitLen; j < i; j++) lo = Math.min(lo, candles[j].low);
      out[i] = close[i] > hi && close[i] > e[i] ? "buy" : close[i] < lo ? "sell" : null;
    }
  } else if (r.type === "vwapx") {
    const f = emaSeries(close, r.fast), tr = smaSeries(close, r.trendLen), ad = adxSeries(candles, 14), vw = dayVwapSeries(candles);
    for (let i = 1; i < close.length; i++) {
      if (f[i] === null || f[i - 1] === null || tr[i] === null || ad[i] === null) continue;
      const up = f[i] > vw[i] && f[i - 1] <= vw[i - 1], down = f[i] < vw[i] && f[i - 1] >= vw[i - 1];
      out[i] = up && close[i] > tr[i] && ad[i] > r.adxMin ? "buy" : down ? "sell" : null;
    }
  } else if (r.type === "zrev") {
    const rs = rsiSeries(close, 2), vol = candles.map(c => c.volume || 0);
    for (let i = r.len; i < close.length; i++) {
      let pv = 0, v = 0, s = 0, s2 = 0;
      for (let j = i - r.len; j < i; j++) { pv += close[j] * vol[j]; v += vol[j]; s += close[j]; s2 += close[j] * close[j]; }
      const mean = v > 0 ? pv / v : s / r.len, sd = Math.sqrt(Math.max(0, s2 / r.len - (s / r.len) ** 2));
      if (!(sd > 0) || rs[i] === null) continue;
      const z = (close[i] - mean) / sd;
      out[i] = z <= -r.z && rs[i] <= r.rsiMax ? "buy" : z >= 0 ? "sell" : null;
    }
  } else if (r.type === "mom") {
    const m = Math.max(...r.lags);
    for (let i = m; i < close.length; i++) out[i] = r.lags.some(l => close[i] > close[i - l]) ? "buy" : "sell";
  } else {
    for (let i = Math.max(r.len, r.exitLen); i < candles.length; i++) {
      let hi = -Infinity, lo = Infinity;
      for (let j = i - r.len; j < i; j++) hi = Math.max(hi, candles[j].high);
      for (let j = i - r.exitLen; j < i; j++) lo = Math.min(lo, candles[j].low);
      out[i] = close[i] > hi ? "buy" : close[i] < lo ? "sell" : null;
    }
  }
  return out;
}

/** The desk's one look: the signal on the latest closed bar, with the indicator it read. */
export function latestSignal(spec, candles) {
  const r = parseTrained(spec), s = signals(r, candles), i = candles.length - 1, c = candles[i].close;
  const side = s[i];
  if (!side) return null;
  if (!["rsi", "ema", "donchian"].includes(r.type)) return { side, reason: `${r.spec}: ${side} on the latest closed bar (close ${c.toFixed(4)})`, confidence: 0.55 };
  const why = r.type === "rsi" ? `RSI(${r.len}) ${rsiSeries(candles.map(x => x.close), r.len)[i].toFixed(1)} ${side === "buy" ? `below ${r.buyBelow}` : `above ${r.sellAbove}`}`
    : r.type === "ema" ? `close ${c.toFixed(2)} ${side === "buy" ? `≥ ${r.stretchPct}% under` : "back above"} EMA(${r.len}) ${emaSeries(candles.map(x => x.close), r.len)[i].toFixed(2)}`
    : `close ${c.toFixed(2)} ${side === "buy" ? `above the prior ${r.len}-bar high` : `below the prior ${r.exitLen}-bar low`}`;
  return { side, reason: why, confidence: 0.55 };
}
