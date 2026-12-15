// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Strategy calls from live CoinGecko prices: BTC, ETH and SOL, scanned every few seconds.
 *
 * Two rules from the desk's strategy book, sized for minutes instead of hours:
 *   - Momentum (desk/main/agents.mjs `momentum`, strategies/xorr/xorr-agent-momentum): the price moved at least
 *     MOMENTUM_PCT in the last 5 minutes AND broke out of the hour before that (above its high for "up", below its
 *     low for "down"). The call follows the move.
 *   - Fade (desk/main/strategies.mjs `mrBandFade`, the book's mean-revert control): the price sits FADE_Z standard
 *     deviations away from its 20-bar (5-minute bars, 100 min) mean AND is no longer extending. The call bets on the
 *     return to the mean (stretched below -> "up", above -> "down").
 * The thresholds were tuned on recorded CoinGecko 5-minute prices (desk/test/fixtures/coingecko-calls) to fire a few
 * times an hour across the three assets on a normal day; strategy-calls.test.mjs replays those fixtures.
 *
 * Data: CoinGecko's WebSocket (CGSimplePrice, Analyst plan) for live prices, seeded with the last 24 h of 5-minute
 * prices from the REST API (/coins/{id}/market_chart?days=1). If the socket is down, the REST simple price is polled
 * every 20 s instead (and status says so). Nothing is invented: no data, no call.
 *
 *   const s = new CallScanner({ coingeckoKey, emit: call => ..., onTick: tick => ... });
 *   s.start();         // emit(call) for every call that fires; onTick({asset, price, at, source}) for every live price
 *   s.latest();        // the calls still open, newest first (an array)
 *   s.status();        // feed health, scans, rules
 *   await s.scanNow(); // evaluate now; returns the call that fired, or null
 *   s.stop();
 *
 * A call: {id, asset, direction:"up"|"down", strategy, reason, price, change, window, source:"coingecko", at, expiresAt}.
 */
import { randomUUID } from "node:crypto";

export const ASSETS = { BTC: "bitcoin", ETH: "ethereum", SOL: "solana" };
export const RULES = {
  MOMENTUM_PCT: 0.25,       // % move in the last 5 minutes
  MOMENTUM_WINDOW_MIN: 5,
  BREAKOUT_LOOKBACK_MIN: 60, // the hour before the move
  FADE_Z: 2.2,              // standard deviations from the 20-bar mean
  FADE_BARS: 20,            // 5-minute bars
  COOLDOWN_MIN: 30,         // one call per asset and strategy in this time
  CALL_TTL_S: 90,           // how long the pad shows a call
  GAP_MIN: 3,               // at least this long between any two calls (one call per scan)
};
const MIN = 60_000;
const pct = v => `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;

/** Price at or before time t (points sorted by time), or null. */
export function priceAt(points, t) {
  let lo = 0, hi = points.length - 1, ans = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (points[mid][0] <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
  return ans < 0 ? null : points[ans][1];
}
/** Momentum breakout at the last point. Returns {direction, change, reason} or null. */
export function momentumRule(points, { pctMin = RULES.MOMENTUM_PCT, windowMin = RULES.MOMENTUM_WINDOW_MIN, lookbackMin = RULES.BREAKOUT_LOOKBACK_MIN } = {}) {
  if (points.length < 3) return null;
  const [now, p] = points.at(-1), start = now - windowMin * MIN;
  if (points[0][0] > now - (windowMin + lookbackMin) * MIN + 5 * MIN) return null; // not enough history for the hour before
  const p0 = priceAt(points, start);
  if (!(p0 > 0) || !(p > 0)) return null;
  const change = (p / p0 - 1) * 100;
  if (Math.abs(change) < pctMin) return null;
  const before = points.filter(([t]) => t > start - lookbackMin * MIN && t <= start).map(x => x[1]);
  if (before.length < 3) return null;
  const hi = Math.max(...before), lo = Math.min(...before);
  if (change > 0 && !(p > hi)) return null;
  if (change < 0 && !(p < lo)) return null;
  return { direction: change > 0 ? "up" : "down", change: +change.toFixed(3), window: `${windowMin} min`,
    reason: `${pct(change)} in ${windowMin} min, ${change > 0 ? "1h high" : "1h low"}` };
}
/** Mean-revert fade at the last point, on 5-minute bars. Returns {direction, change, z, reason} or null. */
export function fadeRule(points, { z: zMin = RULES.FADE_Z, bars = RULES.FADE_BARS } = {}) {
  if (points.length < 3) return null;
  const now = points.at(-1)[0];
  // 5-minute bars ending now: bar i closes at now - i*5min (the last one is the live price).
  const closes = [];
  for (let i = bars; i >= 0; i--) { const v = priceAt(points, now - i * 5 * MIN); if (v == null) return null; closes.push(v); }
  if (points[0][0] > now - bars * 5 * MIN) return null;
  const window = closes.slice(0, bars), mean = window.reduce((a, b) => a + b, 0) / bars;
  const sd = Math.sqrt(window.reduce((a, x) => a + (x - mean) ** 2, 0) / bars);
  if (!(sd > 0) || !(mean > 0)) return null;
  const p = closes.at(-1), z = (p - mean) / sd;
  const prevP = priceAt(points, now - 1 * MIN) ?? closes.at(-2), prevZ = (prevP - mean) / sd;
  if (Math.abs(z) < zMin) return null;
  if (z < 0 && z < prevZ) return null; // still falling away
  if (z > 0 && z > prevZ) return null; // still rising away
  const change = (p / mean - 1) * 100;
  return { direction: z < 0 ? "up" : "down", change: +change.toFixed(3), z: +z.toFixed(2), window: `${bars * 5} min`,
    reason: `${Math.abs(z).toFixed(1)} sd ${z < 0 ? "under" : "over"} ${bars * 5}-min mean` };
}
export const STRATEGIES = { Momentum: momentumRule, Fade: fadeRule };

/** Every call the rules make walking a recorded series point by point (the backtest the tests and tuning use). */
export function replay(asset, points, { cooldownMin = RULES.COOLDOWN_MIN, rules = {} } = {}) {
  const out = [], last = {};
  for (let i = 2; i < points.length; i++) {
    const upto = points.slice(0, i + 1), at = upto.at(-1)[0];
    for (const [name, rule] of Object.entries(STRATEGIES)) {
      const key = `${asset}:${name}`;
      if (last[key] && at - last[key] < cooldownMin * MIN) continue;
      const r = rule(upto, rules[name] || {});
      if (r) { last[key] = at; out.push({ asset, strategy: name, at, price: upto.at(-1)[1], ...r }); }
    }
  }
  return out;
}

/** Prices per asset, [ms, usd] sorted by time: filled by LivePrices, or by ticks relayed from the brain's stream. */
export class PriceStore {
  constructor({ onTick = () => {} } = {}) {
    this.onTick = onTick; this.points = Object.fromEntries(Object.keys(ASSETS).map(a => [a, []])); this.ticks = 0; this.lastTickAt = null;
  }
  add(asset, price, at = Date.now(), source = "CoinGecko WebSocket") {
    if (!ASSETS[asset] || !(price > 0) || !Number.isFinite(at)) return;
    const pts = this.points[asset];
    if (pts.length && at <= pts.at(-1)[0]) return;
    pts.push([at, price]);
    // Keep 26 h: the 24 h seed plus the live tail.
    while (pts.length && pts[0][0] < at - 26 * 60 * MIN) pts.shift();
    this.ticks++; this.lastTickAt = new Date(at).toISOString();
    this.onTick({ asset, price, at: new Date(at).toISOString(), source });
  }
  last(asset) { return this.points[asset]?.at(-1) || null; }
  status() { return { source: "CoinGecko (relayed)", ticks: this.ticks, lastTickAt: this.lastTickAt, points: Object.fromEntries(Object.entries(this.points).map(([a, p]) => [a, p.length])) }; }
  start() {} stop() {}
}

/** Live CoinGecko prices for BTC/ETH/SOL: REST 24 h seed, WebSocket ticks, REST polling as the fallback. */
export class LivePrices extends PriceStore {
  constructor({ coingeckoKey, onTick = () => {}, onStatus = () => {}, log = () => {}, fetchImpl = fetch } = {}) {
    if (!coingeckoKey) throw new Error("Setup required: COINGECKO_API_KEY (CoinGecko Analyst key) for live prices");
    super({ onTick });
    Object.assign(this, { key: String(coingeckoKey).trim(), onStatus, log, fetch: fetchImpl });
    this.ws = null; this.wsReady = false; this.wsError = null; this.backoff = 2000; this.stopped = true;
    this.pollTimer = null; this.seededAt = null; this.seedError = null;
  }
  async get(path) {
    const r = await this.fetch(`https://pro-api.coingecko.com/api/v3${path}`, { headers: { "x-cg-pro-api-key": this.key, accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) throw new Error(`CoinGecko answered ${r.status} on ${path.split("?")[0]}${j?.status?.error_message ? `: ${j.status.error_message}` : ""}`);
    return j;
  }
  /** The last 24 h of 5-minute prices for every asset. */
  async seed() {
    for (const [asset, id] of Object.entries(ASSETS)) {
      const j = await this.get(`/coins/${id}/market_chart?vs_currency=usd&days=1`);
      if (!Array.isArray(j.prices) || j.prices.length < 24) throw new Error(`CoinGecko sent no 5-minute prices for ${asset}`);
      const live = this.points[asset].filter(([t]) => t > j.prices.at(-1)[0]);
      this.points[asset] = [...j.prices.map(([t, p]) => [t, p]), ...live];
    }
    this.seededAt = new Date().toISOString(); this.seedError = null;
  }
  connect() {
    if (this.stopped) return;
    let ws;
    try { ws = new WebSocket(`wss://stream.coingecko.com/v1?x_cg_pro_api_key=${encodeURIComponent(this.key)}`); }
    catch (e) { this.wsError = e.message; return this.retry(); }
    this.ws = ws;
    const id = JSON.stringify({ channel: "CGSimplePrice" });
    ws.onopen = () => ws.send(JSON.stringify({ command: "subscribe", identifier: id }));
    ws.onmessage = e => {
      let m; try { m = JSON.parse(String(e.data)); } catch { return; }
      if (m.type === "confirm_subscription") {
        ws.send(JSON.stringify({ command: "message", identifier: id, data: JSON.stringify({ coin_id: Object.values(ASSETS), action: "set_tokens" }) }));
        this.wsReady = true; this.wsError = null; this.backoff = 2000; this.onStatus(this.status()); return;
      }
      if (m.c === "C1") {
        const asset = Object.keys(ASSETS).find(a => ASSETS[a] === m.i);
        // CoinGecko stamps `t` in seconds (with a fraction) on each update; fall back to arrival time.
        const at = Number.isFinite(m.t) ? Math.round(m.t * 1000) : Date.now();
        if (asset) this.add(asset, Number(m.p), Math.min(at, Date.now()));
      } else if (m.code && m.code >= 4000) { this.wsError = `CoinGecko stream: ${m.message || m.code}`; this.log(this.wsError); }
    };
    ws.onerror = () => { this.wsError ||= "CoinGecko stream connection error"; };
    ws.onclose = () => { this.wsReady = false; this.onStatus(this.status()); this.retry(); };
  }
  retry() {
    if (this.stopped) return;
    setTimeout(() => this.connect(), this.backoff).unref?.();
    this.backoff = Math.min(60_000, this.backoff * 2);
  }
  /** REST simple price, only while the socket is not delivering. */
  async poll() {
    if (this.wsReady && this.lastTickAt && Date.now() - Date.parse(this.lastTickAt) < 60_000) return;
    try {
      const j = await this.get(`/simple/price?ids=${Object.values(ASSETS).join(",")}&vs_currencies=usd&include_last_updated_at=true`);
      for (const [asset, id] of Object.entries(ASSETS)) {
        const row = j[id];
        if (row?.usd > 0) this.add(asset, row.usd, Math.min(Date.now(), (row.last_updated_at || 0) * 1000 || Date.now()), "CoinGecko REST");
      }
    } catch (e) { this.log(`CoinGecko poll: ${e.message}`); }
  }
  async start() {
    if (!this.stopped) return;
    this.stopped = false;
    try { await this.seed(); } catch (e) { this.seedError = e.message; this.log(`seed: ${e.message}`); }
    this.connect();
    this.pollTimer = setInterval(() => { this.poll(); if (this.seedError) this.seed().catch(e => { this.seedError = e.message; }); }, 20_000);
    this.pollTimer.unref?.();
  }
  stop() { this.stopped = true; clearInterval(this.pollTimer); this.pollTimer = null; try { this.ws?.close(); } catch {} this.ws = null; this.wsReady = false; }
  status() {
    return { source: "CoinGecko", websocket: this.wsReady ? "live" : this.wsError || "connecting", ticks: this.ticks, lastTickAt: this.lastTickAt,
      seededAt: this.seededAt, seedError: this.seedError, points: Object.fromEntries(Object.entries(this.points).map(([a, p]) => [a, p.length])) };
  }
}

export class CallScanner {
  constructor({ coingeckoKey = process.env.COINGECKO_API_KEY, emit = () => {}, onTick = () => {}, everyMs = 5000, rules = {}, log = () => {}, prices = null } = {}) {
    this.emit = emit; this.everyMs = everyMs; this.rules = rules; this.log = log;
    this.prices = prices || new LivePrices({ coingeckoKey, log, onTick });
    this.calls = []; this.lastFired = {}; this.timer = null; this.scans = 0; this.lastScanAt = null; this.lastError = null;
  }
  async start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.scanNow().catch(e => { this.lastError = e.message; }), this.everyMs);
    this.timer.unref?.();
    await this.prices.start();
  }
  stop() { clearInterval(this.timer); this.timer = null; this.prices.stop(); }
  status() { return { ...this.prices.status(), scans: this.scans, lastScanAt: this.lastScanAt, lastError: this.lastError, rules: { ...RULES } }; }
  latest() { const now = Date.now(); return this.calls.filter(c => Date.parse(c.expiresAt) > now); }
  recent(n = 20) { return this.calls.slice(0, n); }
  /** Evaluate every asset and strategy now; the first rule that holds becomes the call (null when none does). */
  async scanNow() {
    this.scans++; this.lastScanAt = new Date().toISOString();
    const now = Date.now();
    let fired = null;
    if (this.lastCallAt && now - this.lastCallAt < RULES.GAP_MIN * MIN) return null;
    for (const asset of Object.keys(ASSETS)) {
      const pts = this.prices.points[asset];
      if (!pts?.length) continue;
      // Never call on a stale price: the last tick must be under two minutes old.
      if (now - pts.at(-1)[0] > 2 * MIN) continue;
      for (const [name, rule] of Object.entries(STRATEGIES)) {
        const key = `${asset}:${name}`;
        if (this.lastFired[key] && now - this.lastFired[key] < RULES.COOLDOWN_MIN * MIN) continue;
        const r = rule(pts, this.rules[name] || {});
        if (!r) continue;
        this.lastFired[key] = now;
        const call = { id: randomUUID(), asset, direction: r.direction, strategy: name, reason: r.reason, price: +pts.at(-1)[1].toPrecision(8), change: r.change,
          window: r.window, ...(r.z != null ? { z: r.z } : {}), source: "coingecko", at: new Date(now).toISOString(), expiresAt: new Date(now + RULES.CALL_TTL_S * 1000).toISOString() };
        this.calls.unshift(call); this.calls.length = Math.min(this.calls.length, 50);
        this.log(`call ${asset} ${r.direction} · ${name} · ${r.reason}`);
        try { this.emit(call); } catch (e) { this.lastError = `emit: ${e.message}`; }
        this.lastCallAt = now;
        return call; // one call per scan
      }
    }
    return fired;
  }
}
