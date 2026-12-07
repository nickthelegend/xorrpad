// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Rule families the trainer (tools/train/train.mjs) searches and the desk runs. One implementation serves both, so the
 * rule a walk-forward test measured is exactly the rule the pad later acts on.
 *
 *   rsi:<len>:<buyBelow>:<sellAbove>   buy when Wilder RSI(len) closes below buyBelow; sell when it closes above sellAbove
 *   ema:<len>:<stretchPct>             buy when the close is stretchPct% or more under EMA(len); sell when it closes back above
 *   donchian:<len>:<exitLen>           buy a close above the prior len-bar high; sell a close below the prior exitLen-bar low
 *
 * Long-only spot rules on closed hourly bars. `signals()` returns, per bar, "buy", "sell" or null. */

export const FAMILIES = Object.freeze(["rsi", "ema", "donchian"]);

export function parseTrained(spec) {
  const [type, ...args] = String(spec).split(":"), n = args.map(Number);
  if (!FAMILIES.includes(type) || n.some(v => !Number.isFinite(v))) return null;
  if (type === "rsi" && n.length === 3 && n[0] >= 2 && n[0] <= 100 && n[1] > 0 && n[1] < n[2] && n[2] < 100) return { type, len: n[0], buyBelow: n[1], sellAbove: n[2], spec };
  if (type === "ema" && n.length === 2 && n[0] >= 2 && n[0] <= 500 && n[1] > 0 && n[1] < 50) return { type, len: n[0], stretchPct: n[1], spec };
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
  const why = r.type === "rsi" ? `RSI(${r.len}) ${rsiSeries(candles.map(x => x.close), r.len)[i].toFixed(1)} ${side === "buy" ? `below ${r.buyBelow}` : `above ${r.sellAbove}`}`
    : r.type === "ema" ? `close ${c.toFixed(2)} ${side === "buy" ? `≥ ${r.stretchPct}% under` : "back above"} EMA(${r.len}) ${emaSeries(candles.map(x => x.close), r.len)[i].toFixed(2)}`
    : `close ${c.toFixed(2)} ${side === "buy" ? `above the prior ${r.len}-bar high` : `below the prior ${r.exitLen}-bar low`}`;
  return { side, reason: why, confidence: 0.55 };
}
