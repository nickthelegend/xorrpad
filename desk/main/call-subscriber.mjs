// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The desk's side of strategy calls (strategy-calls.mjs) and the pad's live chart.
 *
 * Source of calls, chosen by env and said out loud in status() and the log, never silently:
 *   XORR_BRAIN_URL (+ XORR_BRAIN_TOKEN)  the hosted brain's /v1/calls/stream (server-sent "call" events)
 *   XORR_CALLS=local                     a CallScanner in this process (development, needs COINGECKO_API_KEY)
 *   XORR_CALLS=off                       no calls
 * The brain is used whenever XORR_BRAIN_URL is set, unless XORR_CALLS=local says otherwise.
 *
 * A call becomes the pad's CALL page (firmware/xorrpad/ui.h, logic/call.h): BUY or YES agree (a perp ticket in the
 * call's direction at the owner's preset), SELL fades it (the opposite direction), NO skips it (journaled). Agree and
 * fade go through decide() (the same gate propose() runs first) and then the pad's existing perp ticket
 * (pad-perp-ticket.mjs): nothing signs until the owner holds YES on that ticket.
 *
 * LiveChart: the home chart and price for SOL / BTC / ETH come from live CoinGecko prices (this desk's own
 * CoinGecko WebSocket when COINGECKO_API_KEY is set, else the ticks a local scanner sees). Fills still go to the
 * venue the ticket names; the pad labels the chart "LIVE · COINGECKO".
 *
 * Every signal source uses the same CALL page (offer()): the CoinGecko scanner (Momentum, Fade), and the Autopilot desk's
 * bots and rules when no grant is open (agent-desk.mjs). A call carries asset, side, size (the owner's trade size), the
 * source's name, a one-line reason and an expiry. Kinds:
 *   perp  BUY/YES agree, SELL fades: the pad's perp ticket at the call preset (hold YES there to sign). SOL/BTC/ETH.
 *   spot  BUY/YES takes the call's side, SELL the opposite: propose() (the keys' gate and router) raises the decision
 *         with the venue's real quote on the pad; YES there fills through the executor. Any token the router knows.
 * XORR_CALL_KIND=spot sends the scanner's SOL/BTC/ETH calls as spot too (JUP is always spot: no JUP perp).
 * XORR_SIGNALS_PROFILE=recording runs a local scanner on 1-minute candles (strategy-calls.mjs PROFILES.recording).
 * NO or expiry is a pass: journaled, and every call event is appended to signal-log.jsonl in the desk data dir.
 * While the session Autopilot runs (autopilot-session.mjs), calls go to it instead of the pad: it trades or passes. */
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { ASSETS, CallScanner, LivePrices, PriceStore, profileOf, PROFILES } from "./strategy-calls.mjs";
import { decide } from "./decide.mjs";
import { plainSpeech } from "./spoken.mjs";

const MIN = 60_000;
/** The live asset behind a pad market, or null (xStocks and other tokens keep their own feed). */
export function liveAsset(market) {
  const m = String(market || "").split("@")[0].toUpperCase();
  if (m === "SOL") return "SOL";
  if (["BTC", "CBBTC", "WBTC", "XBTC"].includes(m)) return "BTC";
  if (["ETH", "WETH"].includes(m)) return "ETH";
  return null;
}
/** The spot symbol each call asset trades on Solana (the router's token book): BTC is cbBTC, ETH is Wormhole ETH. */
export const SPOT_SYMBOL = Object.freeze({ BTC: "cbBTC", ETH: "ETH@7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs" });
/** A spot signal through the same gate and router as the pad's BUY/SELL keys (pad-keys.mjs): a sell never asks for more
 * than the signing wallet holds. quote() proposes only; queue() puts it in the signal queue; raise() does both for a
 * pad decision (manual confirmation: only YES on the pad signs). server.mjs hands in its own state and helpers. */
export function spotRaiser({ state, mem, signals, propose, getMarket, heldQty, pendingSignal }) {
  const quote = async ({ asset, side, usd, reason, source = "strategy-call", strategy, agent = "calls", manual = true, held }) => {
    if (!state.armed) throw new Error("Killed: re-arm on the pad to trade");
    const symbol = SPOT_SYMBOL[asset] || asset;
    const market = await getMarket([symbol]).catch(() => ({ prices: {} }));
    const sig = { agent, side: String(side).toUpperCase(), symbol, kind: "spot", leverage: 1, slippageBps: 50, sizeUsd: usd, confidence: 1,
      ...signalLabel({ source, strategy, reason }), ...(manual ? { manualConfirmation: true } : {}) };
    if (sig.side === "SELL") {
      const q = held ?? await heldQty(symbol);
      if (q === 0) throw new Error(`nothing to sell: the wallet holds no ${symbol}`);
      if (q != null) {
        sig.maxBaseQty = q;
        const px = market.prices?.[symbol];
        if (px > 0 && q * px < sig.sizeUsd) { sig.sizeUsd = Math.max(0.01, Math.ceil(q * px * 100) / 100); sig.sellAll = true; }
      }
    }
    const proposal = await propose(sig, await mem.recallBrief(), { price: market.prices?.[symbol] });
    Object.defineProperty(proposal, "market", { value: market, enumerable: false });
    return proposal;
  };
  const queue = proposal => signals.create(proposal);
  const raise = async args => {
    const proposal = await quote({ ...args, manual: true });
    const entry = await queue(proposal);
    state.pending = pendingSignal(signals, entry, proposal, { market: proposal.market });
    return { proposal, entry };
  };
  /** A perp call as one decision on the pad, filled by the desk's signing wallet (session mode) on YES, like a spot call. */
  const raisePerp = async ({ asset, side, usd, leverage, reason, source = "strategy-call", strategy, agent = "calls" }) => {
    if (!state.armed) throw new Error("Killed: re-arm on the pad to trade");
    const sig = { agent, side: String(side).toUpperCase(), symbol: asset, kind: "perp", leverage, sizeUsd: usd, confidence: 1,
      manualConfirmation: true, ...signalLabel({ source, strategy, reason }) };
    const market = await getMarket([asset]).catch(() => ({ prices: {} }));
    const proposal = await propose(sig, await mem.recallBrief(), { price: market.prices?.[asset] });
    Object.defineProperty(proposal, "market", { value: market, enumerable: false });
    if (proposal.verdict.action !== "EXECUTE") return { proposal, entry: null };
    const entry = await queue(proposal);
    state.pending = pendingSignal(signals, entry, proposal, { market });
    return { proposal, entry };
  };
  return { quote, queue, raise, raisePerp };
}
/** One line: collapsed whitespace, at most n characters. */
export const oneLine = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
/** The pad's source badge and one-line reason for a signal this desk raises ("Take this trade?" screen; padlink signal()):
 * the strategy's name ("Momentum", "Bot dca-sol", "Rule r3"), or "Autopilot" for the session Autopilot's own trades. */
export function signalLabel({ source, strategy, reason }) {
  const name = source === "session-autopilot" ? "Autopilot" : String(strategy || CALL_SOURCES[source] || source || "Desk").split(" · ")[0];
  return { source: oneLine(name, 24), reason: oneLine(reason, 160) };
}
/** Where calls may come from: the scanner (CoinGecko) and the Autopilot desk's bots and rules. Anything else is dropped. */
export const CALL_SOURCES = Object.freeze({ coingecko: "CoinGecko", bot: "Bot", rule: "Rule", strategy: "Strategy" });
const PERP_ASSETS = new Set(Object.keys(ASSETS));
const dollars = v => v >= 1000 ? `$${Math.round(v).toLocaleString("en-US")}` : v >= 1 ? `$${v.toFixed(2)}` : `$${v.toPrecision(4)}`;

/** Live chart for the pad and the desktop from a PriceStore: a rolling 30-minute window, 120 closes of 15 s each, the
    last one the newest CoinGecko price. CoinGecko history is 5-minute at best, so until the stream has run for 30 minutes
    the oldest part of the window is drawn straight between those 5-minute prices. */
export const LIVE_WINDOW = { bucketMs: 15_000, closes: 120 };
export class LiveChart {
  constructor({ prices, bucketMs = LIVE_WINDOW.bucketMs, closes = LIVE_WINDOW.closes } = {}) { Object.assign(this, { prices, bucketMs, n: closes }); }
  get window() { return `${Math.round(this.n * this.bucketMs / MIN)} MIN`; }
  chart(market) {
    const asset = liveAsset(market), pts = asset && this.prices?.points?.[asset];
    if (!pts?.length) return null;
    const [lastAt, price] = pts.at(-1);
    if (Date.now() - lastAt > 3 * MIN) return null; // stale: let the desk's own feed answer instead
    const end = Math.floor(lastAt / this.bucketMs) * this.bucketMs, closes = [];
    let j = 0;
    for (let i = this.n - 1; i >= 0; i--) {
      const t = end - i * this.bucketMs;
      while (j + 1 < pts.length && pts[j + 1][0] <= t) j++;
      if (pts[j][0] > t) continue;
      // Between two CoinGecko prices (5-minute history, a few seconds live) the line runs straight, not in steps.
      const [ta, pa] = pts[j], b = pts[j + 1], v = b && b[0] > ta ? pa + (b[1] - pa) * Math.min(1, (t - ta) / (b[0] - ta)) : pa;
      closes.push(Number(v.toPrecision(6)));
    }
    closes.push(Number(price.toPrecision(6)));
    const dayAgo = pts.find(([t]) => t >= lastAt - 24 * 60 * MIN);
    const change24h = dayAgo && lastAt - dayAgo[0] > 20 * 60 * MIN ? +((price / dayAgo[1] - 1) * 100).toFixed(2) : null;
    return { symbol: market, asset, price: Number(price.toPrecision(8)), change24h, closes: closes.slice(-this.n), hi: Math.max(...closes), lo: Math.min(...closes),
      live: true, window: this.window, bucket: end, bucketMs: this.bucketMs, source: "Data · CoinGecko (live)", at: new Date(lastAt).toISOString() };
  }
}

export class CallDesk {
  /** link: the PadLink; settings: AgentSettings; notify(kind, text, extra, speech): the desktop Notifications row + speech;
   *  journal(entry): memory journal; brief(): the memory brief decide() reads; publish(event); pushTicket(peer, order): the perp ticket page. */
  /** raise(signal): propose() + the signal queue (server.mjs), for spot calls; signals: the queue (fills and passes are followed);
   *  size(): the owner's trade size for spot calls; pendingDecision(): a decision is waiting on the pad; dir: where signal-log.jsonl is kept. */
  constructor({ link, settings, notify = () => {}, journal = async () => {}, brief = async () => null, publish = () => {}, pushTicket, isArmed = () => true,
    env = process.env, log = m => console.log(`[calls] ${m}`), raise = null, raisePerp = null, perpViaDecision = null, acceptNow = null, signals = null, size = () => 10, pendingDecision = () => false, dir = null, holds = null } = {}) {
    Object.assign(this, { link, settings, notify, journal, brief, publish, pushTicket, isArmed, env, log, raise, size, pendingDecision, raisePerp, perpViaDecision, acceptNow, holds });
    this.calls = new Map(); this.history = []; this.mode = "off"; this.error = null; this.connected = false; this.stopped = true;
    this.scanner = null; this.prices = null; this.chart = null; this.tickTimer = null; this.peerTicks = new Map(); this.ctrl = null;
    this.logFile = dir ? path.join(dir, "signal-log.jsonl") : null; this.autopilot = null; this.profile = PROFILES.standard;
    signals?.on?.("event", e => this.onSignal(e));
  }
  /** One line per call event (offered, shown, queued, agreed, faded, skipped, expired, missed, decision, filled, refused, autopilot). */
  record(event, c, extra = {}) {
    const row = { at: new Date().toISOString(), event, call: c ? { id: c.id, asset: c.asset, kind: c.kind, side: c.side || (c.direction === "up" ? "buy" : "sell"), usd: c.usd ?? null,
      source: c.source, strategy: c.strategy, reason: c.reason, profile: c.profile || "standard", expiresAt: c.expiresAt } : null, ...extra };
    if (this.logFile) { try { mkdirSync(path.dirname(this.logFile), { recursive: true, mode: 0o700 }); appendFileSync(this.logFile, JSON.stringify(row) + "\n", { mode: 0o600 }); } catch (e) { this.log(`signal log: ${e.message}`); } }
    return row;
  }
  source() {
    const want = String(this.env.XORR_CALLS || "").toLowerCase();
    if (want === "off") return { mode: "off", why: "XORR_CALLS=off" };
    if (String(this.env.XORR_SIGNALS_PROFILE || "").toLowerCase() === "recording")
      return { mode: "local", why: `XORR_SIGNALS_PROFILE=recording: a local CallScanner on 1-minute CoinGecko on-chain candles (${(() => { try { return profileOf(this.env); } catch { return this.profile; } })().assets.join(", ")}); labelled recording profile` };
    if (want === "local") return { mode: "local", why: "XORR_CALLS=local: a CallScanner in this desk (development; not the hosted brain)" };
    if (this.env.XORR_BRAIN_URL) return { mode: "brain", url: String(this.env.XORR_BRAIN_URL).replace(/\/+$/, ""), why: `XORR_BRAIN_URL: ${String(this.env.XORR_BRAIN_URL).replace(/\/+$/, "")}` };
    return { mode: "off", why: "Setup required: XORR_BRAIN_URL (the hosted brain's call feed), or XORR_CALLS=local for development" };
  }
  status() {
    return { mode: this.mode, source: this.source().why, profile: this.profile.name, connected: this.connected, error: this.error, open: this.open().map(c => this.view(c)),
      recent: this.history.slice(0, 20).map(c => this.view(c)), queued: (this.queue || []).length, autopilot: !!this.autopilot?.running?.(),
      prices: this.prices?.status?.() ?? null, scanner: this.scanner?.status?.() ?? null, log: this.logFile };
  }
  /** Calls still open (shown on the pad, queued, or handed to the Autopilot), newest first. */
  open() {
    const now = Date.now(), live = c => Date.parse(c.expiresAt) > now;
    return [...[...this.calls.values()].filter(c => live(c) && ["shown", "autopilot"].includes(c.state)), ...(this.queue || []).filter(live)]
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  }
  async start() {
    if (!this.stopped) return; this.stopped = false;
    try { this.profile = profileOf(this.env); } catch (e) { this.error = e.message; this.mode = "off"; this.log(e.message); return; }
    const src = this.source(); this.mode = src.mode;
    this.log(`call source: ${src.why}`);
    // The chart's prices: this desk's own CoinGecko feed when it has the key, else whatever ticks arrive.
    const key = this.env.COINGECKO_API_KEY;
    if (src.mode === "local") {
      if (!key) { this.error = `Setup required: COINGECKO_API_KEY for ${this.profile.name === "recording" ? "XORR_SIGNALS_PROFILE=recording" : "XORR_CALLS=local"}`; this.log(this.error); }
      else {
        this.scanner = new CallScanner({ coingeckoKey: key, emit: c => this.onCall(c), log: m => this.log(m), profile: this.profile });
        await this.scanner.start(); this.connected = true;
        // The chart keeps CoinGecko's live prices (5-minute history + WebSocket); 1-minute candles feed the recording scanner only.
        if (this.profile.name === "standard") this.prices = this.scanner.prices;
        else { try { this.prices = new LivePrices({ coingeckoKey: key, log: m => this.log(m) }); await this.prices.start(); } catch (e) { this.prices = this.scanner.prices; } }
      }
    } else if (key) {
      try { this.prices = new LivePrices({ coingeckoKey: key, log: m => this.log(m) }); await this.prices.start(); }
      catch (e) { this.error = e.message; this.prices = null; }
    }
    this.prices ||= new PriceStore();
    this.chart = new LiveChart({ prices: this.prices });
    if (src.mode === "brain") this.follow(src.url);
    this.tickTimer = setInterval(() => this.tickPads(), 1000); this.tickTimer.unref?.();
  }
  stop() { this.stopped = true; clearInterval(this.tickTimer); this.ctrl?.abort(); this.scanner?.stop(); if (this.prices !== this.scanner?.prices) this.prices?.stop?.(); }

  /** The hosted brain's SSE stream, reconnecting with backoff; it re-sends the calls still open on connect. */
  async follow(base) {
    let backoff = 2000;
    const headers = { accept: "text/event-stream", ...(this.env.XORR_BRAIN_TOKEN ? { authorization: `Bearer ${this.env.XORR_BRAIN_TOKEN}` } : {}) };
    while (!this.stopped) {
      this.ctrl = new AbortController();
      try {
        const r = await fetch(`${base}/v1/calls/stream`, { headers, signal: this.ctrl.signal });
        if (!r.ok || !r.body) throw new Error(`brain call stream answered HTTP ${r.status}${r.status === 401 ? " (XORR_BRAIN_TOKEN)" : r.status === 503 ? " (call scanner not deployed)" : ""}`);
        this.connected = true; this.error = null; backoff = 2000; this.log(`following ${base}/v1/calls/stream`);
        const dec = new TextDecoder(); let buf = "";
        for await (const chunk of r.body) {
          buf += dec.decode(chunk, { stream: true });
          let i;
          while ((i = buf.indexOf("\n\n")) >= 0) {
            const block = buf.slice(0, i); buf = buf.slice(i + 2);
            const ev = /^event: ?(.+)$/m.exec(block)?.[1]?.trim(), data = /^data: ?(.+)$/m.exec(block)?.[1];
            if (!data) continue;
            let d; try { d = JSON.parse(data); } catch { continue; }
            if (ev === "call" || d?.type === "call") this.onCall(d.call || d).catch(e => this.publish({ type: "strategy_call_error", error: e.message }));
            else if ((ev === "tick" || d?.type === "tick") && !(this.prices instanceof LivePrices)) this.prices.add(d.asset, Number(d.price), Date.parse(d.at) || Date.now(), "CoinGecko via brain");
          }
        }
        throw new Error("brain call stream ended");
      } catch (e) {
        this.connected = false; if (this.stopped) return;
        this.error = e.message; this.log(`${e.message}; again in ${backoff / 1000}s`);
        await new Promise(r => setTimeout(r, backoff).unref?.()); backoff = Math.min(60_000, backoff * 2);
      }
    }
  }
  peers() { return [...(this.link?.peers || [])].filter(p => p.device && p.secure && p.verified); }
  preset() { return this.settings?.read?.().callPreset || { usd: 10, leverage: 5 }; }

  /** The kind a call trades: perp for SOL/BTC/ETH scanner calls (the pad's perp ticket), spot otherwise or with XORR_CALL_KIND=spot. */
  kindOf(c) {
    if (c.kind === "spot" || c.kind === "perp") return c.kind === "perp" && !PERP_ASSETS.has(c.asset) ? "spot" : c.kind;
    if (c.source !== "coingecko" || !PERP_ASSETS.has(c.asset)) return "spot";
    return String(this.env.XORR_CALL_KIND || "perp").toLowerCase() === "spot" ? "spot" : "perp";
  }
  /** Any source's signal (agent-desk bots and rules): {asset, side: buy|sell, usd?, strategy (the source's name), reason, source, ttlSec?}. */
  offer({ id, asset, side, usd, strategy, reason, source = "bot", ttlSec = this.profile.CALL_TTL_S ?? 90, price = null, agent = null } = {}) {
    if (!["buy", "sell"].includes(side)) return Promise.resolve(null);
    const now = Date.now();
    return this.onCall({ id: id || `${source}-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`, asset: String(asset || ""), direction: side === "buy" ? "up" : "down",
      kind: "spot", strategy: String(strategy || source).slice(0, 48), reason: String(reason || "").slice(0, 160), price, change: null, source, agent,
      ...(Number.isFinite(usd) && usd > 0 ? { usd } : {}), at: new Date(now).toISOString(), expiresAt: new Date(now + ttlSec * 1000).toISOString() });
  }
  /** A call arrives: the CALL page on every paired pad, a Notifications row, and the call spoken. */
  async onCall(c) {
    const assetOk = c && (c.source === "coingecko" ? (ASSETS[c.asset] || c.profile === "recording" && /^[A-Z]{2,10}$/.test(c.asset)) : /^[A-Za-z0-9]{2,44}$/.test(String(c.asset)));
    if (!c?.id || !assetOk || !["up", "down"].includes(c.direction) || !CALL_SOURCES[c.source] || !c.reason) { this.publish({ type: "strategy_call_error", error: "malformed call ignored" }); return null; }
    if (this.calls.has(c.id) || this.queue?.some(q => q.id === c.id)) return null;
    if (!(Date.parse(c.expiresAt) - Date.now() > 5000)) return null; // already over
    c = { ...c, kind: this.kindOf(c) };
    if (c.kind === "spot") c.usd = Number.isFinite(c.usd) && c.usd > 0 ? c.usd : Number(this.size()) || 10;
    // A spot "down" call asks the owner to sell: with none of that coin in the wallet, agreeing could only fail
    // ("nothing to sell"), so the call is skipped and logged instead of shown. Unknown holdings still show it.
    if (c.kind === "spot" && c.direction === "down" && this.holds) {
      let held = null; try { held = await this.holds(c.asset); } catch (e) { this.log(`holdings of ${c.asset}: ${e.message}`); }
      if (held === 0) { this.record("skipped", c, { why: `nothing to sell: the wallet holds no ${c.asset}` }); this.log(`skipped ${c.asset} down: the wallet holds no ${c.asset}`); return null; }
    }
    // A perp call needs its preset collateral in USDC (Jupiter Perps: $10 minimum): when the wallet can't fund it,
    // BUY or SELL could only end in "Not sent", so the call is skipped and logged. Unknown balance still shows it.
    if (c.kind === "perp" && this.holds) {
      let usdc = null; try { usdc = await this.holds("USDC"); } catch (e) { this.log(`USDC balance: ${e.message}`); }
      const need = Number(this.preset()?.usd) || 10;
      if (usdc !== null && usdc < need) {
        const why = `not enough USDC: the wallet has $${usdc.toFixed(2)}, a ${c.asset} call needs $${need} collateral`;
        this.record("skipped", c, { why }); this.log(`skipped ${c.asset} ${c.direction}: ${why}`); return null;
      }
    }
    this.record("offered", c);
    // While the session Autopilot runs it decides instead of the pad (it trades by itself inside its limits, or passes).
    if (this.autopilot?.running?.()) {
      const a = { ...c, state: "autopilot", handedAt: new Date().toISOString() };
      this.calls.set(c.id, a); this.history.unshift(a); this.history.length = Math.min(this.history.length, 50);
      this.publish({ type: "strategy_call", call: this.view(a) }); this.record("autopilot", a);
      try { this.autopilot.consider?.(this.view(a)); } catch (e) { this.log(`autopilot: ${e.message}`); }
      return null;
    }
    // One call on the pad at a time: a call that arrives while another is up waits its turn (if still open then).
    if (this.busy()) {
      (this.queue ||= []).push(c); this.publish({ type: "strategy_call", call: { ...c, state: "queued" } }); this.record("queued", c); return null;
    }
    return this.show(c);
  }
  /** A call is up, or the pad is in a ticket, a decision or a signing review: a new call must not cover it. */
  busy() {
    if ([...this.calls.values()].some(x => x.state === "shown" && Date.parse(x.expiresAt) > Date.now())) return true;
    if (this.pendingDecision?.()) return true;
    return this.peers().some(p => (p.perpOrder && p.perpOrder.expires > Date.now()) || p.clearReview || p.sessionRequest || p.hardwareBusy
      || this.link?.killed?.has?.(p.device) || ["building", "awaiting", "executing"].includes(p.flatten?.state));
  }
  next() {
    if (this.busy()) return null;
    while (this.queue?.length) {
      const c = this.queue.shift();
      if (Date.parse(c.expiresAt) - Date.now() > 15000) return this.show(c);
      const missed = { ...c, state: "missed", why: "expired while another call was on the pad" };
      this.history.unshift(missed); this.record("missed", missed, { why: missed.why });
    }
    return null;
  }
  async show(c) {
    const ttl = Math.round((Date.parse(c.expiresAt) - Date.now()) / 1000);
    const spot = c.kind === "spot", p = spot ? { usd: c.usd, leverage: 1 } : this.preset();
    const side = spot ? (c.direction === "up" ? "buy" : "sell") : c.direction === "up" ? "long" : "short";
    const call = { ...c, preset: p, state: "shown", shownAt: new Date().toISOString() };
    this.calls.set(c.id, call); this.history.unshift(call); this.history.length = Math.min(this.history.length, 50);
    const recording = c.profile === "recording", from = CALL_SOURCES[c.source];
    const headline = c.source === "coingecko" ? `${c.asset} moving ${c.direction}` : `${side === "buy" ? "Buy" : "Sell"} ${c.asset}?`;
    const network = c.source === "coingecko" ? (recording ? "CoinGecko 1m · recording" : "Data · CoinGecko") : `${from} signal`;
    const sizeRow = spot ? ["Size", `$${p.usd} · ${side} spot`] : ["Preset", `$${p.usd} · ${p.leverage}x ${side}`];
    const record = { type: "hardware", page: "call", id: c.id, symbol: c.asset, side: c.direction === "up" ? "long" : "short", headline,
      rows: [["Strategy", recording ? `${c.strategy} · 1m` : c.strategy], ["Why", c.reason], sizeRow], size: p.usd, leverage: p.leverage, ttl, network,
      detail: `${c.strategy}: ${c.reason}.${c.price ? ` ${c.asset} ${dollars(c.price)}${c.source === "coingecko" ? ` on CoinGecko${recording ? ` (${c.data || "1-minute candles"})` : ""}` : ""} at ${c.at.slice(11, 19)} UTC.` : ""}` +
        `${recording ? " Recording profile: 1-minute timeframe." : ""} ${spot ? `BUY takes it (${side} $${p.usd}), SELL takes the opposite side, NO skips.` : `BUY agrees (${side}), SELL fades, NO skips.`}` };
    for (const peer of this.peers()) { peer.strategyCall = { id: c.id, until: Date.parse(c.expiresAt) }; this.link.send(peer, record); }
    call.record = record;
    this.publish({ type: "strategy_call", call: this.view(call) });
    this.record("shown", call, { pads: this.peers().length });
    const sizeText = spot ? `Size $${p.usd} ${side}` : `Preset $${p.usd} · ${p.leverage}x`;
    const text = `New call: ${headline} · ${c.strategy} · ${c.reason}. ${sizeText}. ${spot ? "BUY takes it" : "BUY agrees"}, SELL ${spot ? "takes the opposite" : "fades"}, NO skips. ` +
      (c.source === "coingecko" ? (recording ? "Data · CoinGecko (1-minute candles, recording profile)" : "Data · CoinGecko") : `Source · ${from}`);
    const pctWords = `${Math.abs(c.change ?? 0).toFixed(2)} percent`, mins = recording ? "three minutes" : "five minutes";
    const speech = c.source !== "coingecko" ? `New call from ${c.strategy}. ${side === "buy" ? "Buy" : "Sell"} ${c.asset}, ${p.usd} dollars. Yes to take it, no to pass.`
      : c.strategy === "Momentum"
      ? `New call. ${c.asset} moving ${c.direction}, ${c.direction === "up" ? "up" : "down"} ${pctWords} in ${mins}. Momentum. ${spot ? "Yes to take it, no to pass." : "Buy to agree, sell to fade."}`
      : `New call. ${c.asset} looks stretched, so the fade says ${c.direction}. ${spot ? "Yes to take it, no to pass." : "Buy to agree, sell to fade."}`;
    this.notify("call", text, { pad: false, source: c.source === "coingecko" ? "CoinGecko" : from, call: { agent: c.source === "coingecko" ? "calls" : c.source, headline: `Call: ${headline}` } }, plainSpeech(speech));
    this.log(`call on the pad: ${headline} · ${c.strategy} · ${c.reason}${recording ? " · recording profile" : ""}`);
    setTimeout(() => this.expire(c.id), Math.max(0, Date.parse(c.expiresAt) - Date.now()) + 500).unref?.();
    return record;
  }
  view(c) { const { record, ...v } = c; return v; }
  expire(id) {
    const c = this.calls.get(id);
    if (!c || c.state !== "shown") return;
    c.state = "expired";
    this.journal({ evaluated: { call: this.view(c) }, acted: { action: "CALL_EXPIRED", usd: 0, executed: false }, forward: { why: "no answer on the pad before the call expired" } }).catch(() => {});
    this.record("expired", c, { why: "no answer on the pad before the call expired (a pass)" });
    this.publish({ type: "strategy_call", call: this.view(c) });
    for (const p of this.peers()) if (p.strategyCall?.id === id) { delete p.strategyCall; this.link.send(p, { type: "hardware", page: "" }); }
    this.next();
  }

  /** desk:call_agree / desk:call_fade / desk:call_skip from the pad (m.ticket = the call id). Returns the next page. */
  async action(peer, m) {
    const c = this.calls.get(m.ticket);
    if (!c) throw Error("Call not found");
    // One-press: a second press while the first is still signing gets a status, not an error page.
    if (c.sending) return { type: "reply", headline: "Sending…", text: `Still sending ${c.asset}: waiting for the chain` };
    if (c.state !== "shown") throw Error(`Call already ${c.state}`);
    if (Date.parse(c.expiresAt) <= Date.now()) { this.expire(c.id); throw Error("Call expired"); }
    const what = { "desk:call_agree": "agree", "desk:call_fade": "fade", "desk:call_skip": "skip" }[m.action];
    if (!what) throw Error("Unknown call action");
    if (peer) delete peer.strategyCall;
    if (what === "skip") {
      c.state = "skipped"; c.answeredAt = new Date().toISOString();
      await this.journal({ evaluated: { call: this.view(c) }, acted: { action: "CALL_SKIPPED", usd: 0, executed: false }, forward: { why: "skipped on the pad (NO)" } });
      this.publish({ type: "strategy_call", call: this.view(c) });
      this.record("skipped", c, { why: "NO on the pad (a pass)" });
      this.notify("call", `Skipped: ${c.asset} ${c.kind === "spot" ? (c.direction === "up" ? "buy" : "sell") : `moving ${c.direction}`} (${c.strategy}). Journaled.`, { pad: false, source: CALL_SOURCES[c.source] }, "Skipped. Nothing traded.");
      setTimeout(() => this.next(), 3000).unref?.();
      return { type: "hardware", page: "" };
    }
    if (!this.isArmed()) throw Error("Killed: re-arm on the pad to trade");
    if (this.acceptNow) {
      // The press is the YES: take the CALL page down at once and say so, so the pad never sits on a stale call while
      // the order signs and confirms (5-15 s); the result (Sent + receipt, or Not sent + why) replaces this.
      c.sending = true;
      const follow = c.direction === "up" ? "long" : "short";
      const side = c.kind === "spot" ? ((what === "agree") === (c.direction === "up") ? "Buy" : "Sell")
        : (what === "agree" ? follow : (follow === "long" ? "short" : "long"));
      const size = c.kind === "spot" ? `$${this.size?.() ?? ""}` : `$${c.preset?.usd} · ${c.preset?.leverage}x`;
      for (const p of peer ? [peer] : this.peers()) {
        this.link.send(p, { type: "hardware", page: "" });
        this.link.send(p, { type: "reply", headline: "Sending…", text: `${side} ${c.asset} ${size}: signing from the desk wallet` });
      }
      try { return await (c.kind === "spot" ? this.takeSpot(c, what) : this.takePerp(peer, c, what)); }
      finally { c.sending = false; }
    }
    if (c.kind === "spot") return this.takeSpot(c, what);
    return this.takePerp(peer, c, what);
  }

  async takePerp(peer, c, what) {
    const p = c.preset, follow = c.direction === "up" ? "long" : "short", side = what === "agree" ? follow : (follow === "long" ? "short" : "long");
    const sig = { kind: "perp", side: side.toUpperCase(), symbol: c.asset, sizeUsd: p.usd, leverage: p.leverage, agent: "calls",
      manualConfirmation: true, confidence: 1,
      ...signalLabel({ source: c.source, strategy: c.strategy, reason: `${what === "agree" ? "Agreed with" : "Faded"} the ${c.strategy} call (CoinGecko): ${c.reason}` }) };
    const verdict = decide(sig, await this.brief());
    c.answeredAt = new Date().toISOString(); c.answer = what; c.side = side; c.verdict = { action: verdict.action, sizeUsd: verdict.sizeUsd, why: verdict.why };
    if (verdict.action !== "EXECUTE") {
      c.state = "refused"; this.record("refused", c, { why: (verdict.why || []).at(-1) || verdict.ruleId });
      await this.journal({ evaluated: { signal: sig, call: this.view(c) }, acted: { action: "REJECT", usd: 0, executed: false, ...(verdict.vetoedBy ? { vetoedBy: verdict.vetoedBy } : {}) }, forward: { why: verdict.why } });
      this.publish({ type: "strategy_call", call: this.view(c) });
      throw Error(`Desk refused: ${(verdict.why || []).at(-1) || verdict.ruleId}`);
    }
    const usd = Math.min(p.usd, verdict.sizeUsd);
    // Session mode: the desk's funded wallet signs, so the call becomes one decision on the pad (YES fills it), exactly
    // like a spot call. Otherwise the pad's own venue owner signs a perp ticket (hold YES).
    if (this.raisePerp && this.perpViaDecision?.()) return this.takePerpDecision(c, what, side, usd, p.leverage);
    const venue = this.env.XORR_PHOENIX_FORK_DIR && c.asset === "SOL" ? "Phoenix" : "Jupiter Perps";
    const page = await this.pushTicket(peer, { venue, symbol: c.asset, side, size: usd, leverage: p.leverage, operation: "open" });
    c.state = page?.id ? "ticket" : "ticket_failed"; c.ticket = page?.id || null; c.venue = venue; c.network = page?.network || null; c.ticketDetail = page?.id ? null : page?.detail || null;
    await this.journal({ evaluated: { signal: sig, call: this.view(c) }, acted: { action: what === "agree" ? "CALL_AGREED" : "CALL_FADED", usd, executed: false },
      forward: { ticket: c.ticket, venue, network: c.network, why: c.ticketDetail || "ticket on the pad; nothing signs until the owner holds YES" } });
    this.record(what === "agree" ? "agreed" : "faded", c, { ticket: c.ticket, venue, usd, why: c.ticketDetail || null });
    this.publish({ type: "strategy_call", call: this.view(c) });
    this.notify("call", `${what === "agree" ? "Agreed" : "Faded"}: ${side} ${c.asset} $${usd} · ${p.leverage}x on ${venue} (${c.network || "no quote"}). ${c.ticket ? "Hold YES on the pad to sign." : c.ticketDetail || ""}`,
      { pad: false, source: "CoinGecko" }, c.ticket ? `${what === "agree" ? "Agreed" : "Faded"}. ${side} ${c.asset}, ${usd} dollars at ${p.leverage} x. Hold yes to sign.` : `The ticket failed. ${c.ticketDetail || ""}`);
    return page;
  }
  /** One-press calls (XORR_CALL_ONE_PRESS): the ↑/✓ press on the CALL page, which shows the side, size and leverage,
   *  is the owner's YES. The decision passes the same gate and signs from the desk wallet now; the result goes back to
   *  the pad as a reply ("Sent" with the signature, or the reason it did not fill). */
  async fillNow(c, entry, label) {
    let done;
    try { done = await this.acceptNow(entry.id); }
    catch (e) { c.state = "failed"; this.record("failed", c, { why: e.message }); this.publish({ type: "strategy_call", call: this.view(c) });
      this.log(`call fill failed: ${label}: ${e.message}`); return { type: "reply", headline: "Not sent", text: `${label} not sent: ${e.message}`.slice(0, 160) }; }
    const ex = done?.execution || done || {}, sig = ex.receipt?.signature || ex.signature || ex.transaction?.signature || null;
    const err = ex.state === "failed" || ex.error ? String(ex.error || ex.why || ex.setupRequired || "failed") : null;
    c.state = err ? "failed" : sig ? "filled" : "accepted"; c.signature = sig;
    this.record(c.state, c, { signature: sig, why: err });
    this.publish({ type: "strategy_call", call: this.view(c) });
    this.log(`call ${c.state}: ${label}${sig ? " · " + sig : ""}${err ? " · " + err : ""}`);
    this.notify("call", err ? `${label} did not fill: ${err}` : `${label} sent from the desk wallet${sig ? ": " + sig : ""}.`,
      { pad: false, source: CALL_SOURCES[c.source] }, err ? `Not sent. ${err}` : `${label.replace("$", "")} dollars. Sent.`);
    setTimeout(() => this.next(), 4000).unref?.();
    return { type: "reply", headline: err ? "Not sent" : sig ? "Sent" : "Accepted", text: err ? `${label}: ${err}`.slice(0, 160) : `${label}${sig ? " · " + sig.slice(0, 8) : ""}` };
  }
  async takePerpDecision(c, what, side, usd, leverage) {
    const reason = `${what === "agree" ? "Agreed with" : "Faded"} the ${c.strategy} call (${CALL_SOURCES[c.source]}): ${c.reason}`;
    let r;
    try { r = await this.raisePerp({ asset: c.asset, side, usd, leverage, reason, source: c.source, strategy: c.strategy, agent: c.agent || "calls" }); }
    catch (e) { c.state = "refused"; c.why = e.message; this.record("refused", c, { why: e.message }); this.publish({ type: "strategy_call", call: this.view(c) }); throw e; }
    const v = r?.proposal?.verdict || {}, entry = r?.entry || null;
    c.verdict = { action: v.action, sizeUsd: v.sizeUsd, why: v.why }; c.signalId = entry?.id || null;
    c.venue = r?.proposal?.routing?.best?.venue || null;
    if (v.action !== "EXECUTE" || !entry || ["refused", "expired", "failed"].includes(entry.state)) {
      c.state = "refused";
      const why = (v.why || []).at(-1) || entry?.setupRequired || v.ruleId || "refused";
      this.record("refused", c, { why }); this.publish({ type: "strategy_call", call: this.view(c) });
      setTimeout(() => this.next(), 3000).unref?.();
      throw Error(`Desk refused: ${why}`);
    }
    c.state = "decision";
    await this.journal({ evaluated: { signal: r.proposal.signal, call: this.view(c) }, acted: { action: what === "agree" ? "CALL_AGREED" : "CALL_FADED", usd: v.sizeUsd, executed: false },
      forward: { signalId: entry.id, venue: c.venue, why: "perp decision on the pad; the desk wallet signs only on YES" } });
    this.record("decision", c, { signalId: entry.id, venue: c.venue, usd: v.sizeUsd });
    this.publish({ type: "strategy_call", call: this.view(c) });
    if (this.acceptNow) return this.fillNow(c, entry, `${side} ${c.asset} $${v.sizeUsd} · ${leverage}x`);
    this.notify("call", `${side} ${c.asset} $${v.sizeUsd} · ${leverage}x on ${c.venue}: the decision is on the pad. YES fills, NO passes.`,
      { pad: false, source: CALL_SOURCES[c.source] }, `${side} ${c.asset}, ${v.sizeUsd} dollars at ${leverage} x. Yes on the pad fills it.`);
    return { type: "hardware", page: "" };
  }
  /** A spot call taken on the pad: the same propose() gate and router the BUY/SELL keys use raise one decision with the venue's
   *  real quote on the pad; only YES there signs. Agree takes the call's side, fade the opposite. */
  async takeSpot(c, what) {
    if (!this.raise) throw Error("Setup required: spot calls need the desk's propose path (CallDesk raise)");
    const follow = c.direction === "up" ? "buy" : "sell", side = what === "agree" ? follow : follow === "buy" ? "sell" : "buy";
    const reason = `${what === "agree" ? "Took" : "Took the other side of"} the ${c.strategy} call (${CALL_SOURCES[c.source]}): ${c.reason}`;
    c.answeredAt = new Date().toISOString(); c.answer = what; c.side = side;
    let r;
    try { r = await this.raise({ asset: c.asset, side, usd: c.usd, reason, source: c.source, strategy: c.strategy, agent: c.agent || (c.source === "coingecko" ? "calls" : c.source), callId: c.id }); }
    catch (e) { c.state = "refused"; c.why = e.message; this.record("refused", c, { why: e.message }); this.publish({ type: "strategy_call", call: this.view(c) }); throw e; }
    const v = r?.proposal?.verdict || {}, entry = r?.entry || null;
    c.verdict = { action: v.action, sizeUsd: v.sizeUsd, why: v.why }; c.signalId = entry?.id || null;
    c.venue = r?.proposal?.signal?.venue || r?.proposal?.routing?.best?.venue || null;
    if (v.action !== "EXECUTE" || !entry || ["refused", "expired", "failed"].includes(entry.state)) {
      c.state = "refused";
      const why = (v.why || []).at(-1) || entry?.setupRequired || v.ruleId || "refused";
      await this.journal({ evaluated: { signal: r?.proposal?.signal, call: this.view(c) }, acted: { action: "REJECT", usd: 0, executed: false }, forward: { why: v.why } });
      this.record("refused", c, { why }); this.publish({ type: "strategy_call", call: this.view(c) });
      setTimeout(() => this.next(), 3000).unref?.();
      throw Error(`Desk refused: ${why}`);
    }
    c.state = "decision";
    await this.journal({ evaluated: { signal: r.proposal.signal, call: this.view(c) }, acted: { action: what === "agree" ? "CALL_AGREED" : "CALL_FADED", usd: v.sizeUsd, executed: false },
      forward: { signalId: entry.id, venue: c.venue, why: "decision on the pad; nothing signs until the owner presses YES" } });
    this.record("decision", c, { signalId: entry.id, venue: c.venue, usd: v.sizeUsd });
    this.publish({ type: "strategy_call", call: this.view(c) });
    this.notify("call", `${side === "buy" ? "Buy" : "Sell"} ${c.asset} $${v.sizeUsd} on ${c.venue || "the best venue"}: the decision is on the pad. YES fills, NO passes.`,
      { pad: false, source: CALL_SOURCES[c.source] }, `${side === "buy" ? "Buy" : "Sell"} ${c.asset}, ${v.sizeUsd} dollars. Yes on the pad fills it.`);
    if (this.acceptNow) return this.fillNow(c, entry, `${side === "buy" ? "Buy" : "Sell"} ${c.asset} $${v.sizeUsd}`);
    // The decision page replaces the CALL page (padlink sends it with the queue's signal event).
    return { type: "hardware", page: "" };
  }
  /** The queue's events for a spot call's decision: a fill, a NO on the decision, or its expiry is written on the call. */
  onSignal(e) {
    if (e?.type !== "signal" || !e.signal?.id) return;
    const c = [...this.calls.values()].find(x => x.signalId === e.signal.id);
    if (!c || ["filled", "passed", "failed"].includes(c.state)) return;
    const st = e.signal.state;
    if (st === "executed") {
      const rc = e.signal.receipt || {};
      Object.assign(c, { state: "filled", signature: rc.signature || null, explorer: rc.explorer || null, cluster: rc.cluster || null, filledAt: new Date().toISOString() });
      this.record("filled", c, { signalId: c.signalId, signature: c.signature, cluster: c.cluster, venue: rc.venue || c.venue, usd: rc.usd });
      this.publish({ type: "strategy_call", call: this.view(c) });
      this.notify("call", `Filled: ${c.side} ${c.asset} $${rc.usd ?? c.usd} on ${rc.venue || c.venue} (${rc.cluster || "?"}) · ${rc.signature}`, { pad: false, source: CALL_SOURCES[c.source], signature: rc.signature }, `Filled. ${c.side} ${c.asset}.`);
      setTimeout(() => this.next(), 3000).unref?.();
    } else if (st === "refused" || st === "expired") {
      c.state = "passed"; c.why = st === "expired" ? "the decision expired on the pad" : `NO on the decision (${e.signal.ruleId || "refused"})`;
      this.record("passed", c, { signalId: c.signalId, why: c.why });
      this.publish({ type: "strategy_call", call: this.view(c) });
      setTimeout(() => this.next(), 3000).unref?.();
    } else if (st === "failed") {
      c.state = "failed"; c.why = e.signal.error || e.signal.ruleId || "execution failed";
      this.record("failed", c, { signalId: c.signalId, why: c.why });
      this.publish({ type: "strategy_call", call: this.view(c) });
    }
  }
  /** A fill on a call's ticket (pad-perp-ticket perp_fill page) is recorded on the call. */
  filled(ticket, fill) {
    const c = [...this.calls.values()].find(x => x.ticket === ticket);
    if (!c) return;
    Object.assign(c, { state: "filled", signature: fill.signature, filledAt: new Date().toISOString() });
    this.record("filled", c, { ticket, signature: fill.signature, venue: c.venue });
    this.publish({ type: "strategy_call", call: this.view(c) });
    this.notify("call", `Filled: ${c.side} ${c.asset} on ${c.venue} (${c.network}) · ${fill.signature}`, { pad: false, source: "CoinGecko", signature: fill.signature }, `Filled. ${c.side} ${c.asset}.`);
  }

  /** ~1 Hz: each pad's market in hand, eased toward the latest CoinGecko price; closes re-sent every 15 s. */
  tickPads() {
    if (this.queue?.length) this.next();
    if (!this.chart) return;
    for (const peer of this.peers()) {
      let market;
      try { market = this.link.getStatus(peer).market; } catch { continue; }
      const ch = this.chart.chart(market);
      if (!ch) continue;
      const s = this.peerTicks.get(peer) || { market: null, shown: null, closesAt: 0, bucket: null };
      if (s.market !== market) Object.assign(s, { market, shown: null, closesAt: 0, bucket: null });
      // Smooth: move half way to the newest price each second (CoinGecko updates every few seconds).
      const shown = s.shown == null ? ch.price : s.shown + (ch.price - s.shown) * 0.5;
      // When a 15 s bucket closes the pad shifts its window one point left (roll); the whole window is re-sent every
      // minute, or whenever more than one bucket went by, so the pad can never drift from the desk.
      const steps = s.bucket == null ? 0 : Math.round((ch.bucket - s.bucket) / ch.bucketMs);
      const withCloses = Date.now() - s.closesAt >= 60_000 || steps > 1 || steps < 0;
      const roll = !withCloses && steps === 1;
      if (!withCloses && !roll && s.shown != null && Math.abs(shown - s.shown) / shown < 1e-6) { this.peerTicks.set(peer, s); continue; }
      s.shown = shown; s.bucket = ch.bucket;
      const rec = { type: "tick", market, price: Number(shown.toPrecision(7)), window: ch.window, source: "CoinGecko" };
      if (withCloses) { rec.closes = [...ch.closes.slice(0, -1), rec.price]; s.closesAt = Date.now(); }
      if (roll) rec.roll = true;
      this.peerTicks.set(peer, s);
      this.link.send(peer, rec);
    }
  }
}
