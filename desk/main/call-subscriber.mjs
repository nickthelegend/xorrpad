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
 * venue the ticket names; the pad labels the chart "LIVE · COINGECKO". */
import { ASSETS, CallScanner, LivePrices, PriceStore } from "./strategy-calls.mjs";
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
  constructor({ link, settings, notify = () => {}, journal = async () => {}, brief = async () => null, publish = () => {}, pushTicket, isArmed = () => true,
    env = process.env, log = m => console.log(`[calls] ${m}`) } = {}) {
    Object.assign(this, { link, settings, notify, journal, brief, publish, pushTicket, isArmed, env, log });
    this.calls = new Map(); this.history = []; this.mode = "off"; this.error = null; this.connected = false; this.stopped = true;
    this.scanner = null; this.prices = null; this.chart = null; this.tickTimer = null; this.peerTicks = new Map(); this.ctrl = null;
  }
  source() {
    const want = String(this.env.XORR_CALLS || "").toLowerCase();
    if (want === "off") return { mode: "off", why: "XORR_CALLS=off" };
    if (want === "local") return { mode: "local", why: "XORR_CALLS=local: a CallScanner in this desk (development; not the hosted brain)" };
    if (this.env.XORR_BRAIN_URL) return { mode: "brain", url: String(this.env.XORR_BRAIN_URL).replace(/\/+$/, ""), why: `XORR_BRAIN_URL: ${String(this.env.XORR_BRAIN_URL).replace(/\/+$/, "")}` };
    return { mode: "off", why: "Setup required: XORR_BRAIN_URL (the hosted brain's call feed), or XORR_CALLS=local for development" };
  }
  status() {
    return { mode: this.mode, source: this.source().why, connected: this.connected, error: this.error, open: [...this.calls.values()].filter(c => Date.parse(c.expiresAt) > Date.now()),
      recent: this.history.slice(0, 20), prices: this.prices?.status?.() ?? null, scanner: this.scanner?.status?.() ?? null };
  }
  async start() {
    if (!this.stopped) return; this.stopped = false;
    const src = this.source(); this.mode = src.mode;
    this.log(`call source: ${src.why}`);
    // The chart's prices: this desk's own CoinGecko feed when it has the key, else whatever ticks arrive.
    const key = this.env.COINGECKO_API_KEY;
    if (src.mode === "local") {
      if (!key) { this.error = "Setup required: COINGECKO_API_KEY for XORR_CALLS=local"; this.log(this.error); }
      else {
        this.scanner = new CallScanner({ coingeckoKey: key, emit: c => this.onCall(c), log: m => this.log(m) });
        this.prices = this.scanner.prices; await this.scanner.start(); this.connected = true;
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
  stop() { this.stopped = true; clearInterval(this.tickTimer); this.ctrl?.abort(); this.scanner?.stop(); if (!this.scanner) this.prices?.stop?.(); }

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

  /** A call arrives: the CALL page on every paired pad, a Notifications row, and the call spoken. */
  async onCall(c) {
    if (!c?.id || !ASSETS[c.asset] || !["up", "down"].includes(c.direction) || c.source !== "coingecko") { this.publish({ type: "strategy_call_error", error: "malformed call ignored" }); return null; }
    if (this.calls.has(c.id) || this.queue?.some(q => q.id === c.id)) return null;
    if (!(Date.parse(c.expiresAt) - Date.now() > 5000)) return null; // already over
    // One call on the pad at a time: a call that arrives while another is up waits its turn (if still open then).
    if (this.busy()) {
      (this.queue ||= []).push(c); this.publish({ type: "strategy_call", call: { ...c, state: "queued" } }); return null;
    }
    return this.show(c);
  }
  /** A call is up, or the pad is in a ticket or a signing review: a new call must not cover it. */
  busy() {
    if ([...this.calls.values()].some(x => x.state === "shown" && Date.parse(x.expiresAt) > Date.now())) return true;
    return this.peers().some(p => (p.perpOrder && p.perpOrder.expires > Date.now()) || p.clearReview || p.sessionRequest || p.hardwareBusy);
  }
  next() {
    if (this.busy()) return null;
    while (this.queue?.length) {
      const c = this.queue.shift();
      if (Date.parse(c.expiresAt) - Date.now() > 15000) return this.show(c);
      this.history.unshift({ ...c, state: "missed", why: "expired while another call was on the pad" });
    }
    return null;
  }
  async show(c) {
    const ttl = Math.round((Date.parse(c.expiresAt) - Date.now()) / 1000);
    const p = this.preset(), side = c.direction === "up" ? "long" : "short";
    const call = { ...c, preset: p, state: "shown", shownAt: new Date().toISOString() };
    this.calls.set(c.id, call); this.history.unshift(call); this.history.length = Math.min(this.history.length, 50);
    const headline = `${c.asset} moving ${c.direction}`;
    const record = { type: "hardware", page: "call", id: c.id, symbol: c.asset, side, headline,
      rows: [["Strategy", c.strategy], ["Why", c.reason], ["Preset", `$${p.usd} · ${p.leverage}x ${side}`]], size: p.usd, leverage: p.leverage, ttl,
      network: "Data · CoinGecko", detail: `${c.strategy}: ${c.reason}. ${c.asset} ${dollars(c.price)} on CoinGecko at ${c.at.slice(11, 19)} UTC. BUY agrees (${side}), SELL fades, NO skips.` };
    for (const peer of this.peers()) { peer.strategyCall = { id: c.id, until: Date.parse(c.expiresAt) }; this.link.send(peer, record); }
    call.record = record;
    this.publish({ type: "strategy_call", call: this.view(call) });
    const text = `New call: ${headline} · ${c.strategy} · ${c.reason}. Preset $${p.usd} · ${p.leverage}x. BUY agrees, SELL fades, NO skips. Data · CoinGecko`;
    const pctWords = `${Math.abs(c.change).toFixed(2)} percent`;
    const speech = c.strategy === "Momentum"
      ? `New call. ${c.asset} moving ${c.direction}, ${c.direction === "up" ? "up" : "down"} ${pctWords} in five minutes. Momentum. Buy to agree, sell to fade.`
      : `New call. ${c.asset} looks stretched, so the fade says ${c.direction}. Buy to agree, sell to fade.`;
    this.notify("call", text, { pad: false, source: "CoinGecko", call: { agent: "calls", headline: `Call: ${headline}` } }, plainSpeech(speech));
    this.log(`call on the pad: ${headline} · ${c.strategy} · ${c.reason}`);
    setTimeout(() => this.expire(c.id), Math.max(0, Date.parse(c.expiresAt) - Date.now()) + 500).unref?.();
    return record;
  }
  view(c) { const { record, ...v } = c; return v; }
  expire(id) {
    const c = this.calls.get(id);
    if (!c || c.state !== "shown") return;
    c.state = "expired";
    this.journal({ evaluated: { call: this.view(c) }, acted: { action: "CALL_EXPIRED", usd: 0, executed: false }, forward: { why: "no answer on the pad before the call expired" } }).catch(() => {});
    this.publish({ type: "strategy_call", call: this.view(c) });
    for (const p of this.peers()) if (p.strategyCall?.id === id) { delete p.strategyCall; this.link.send(p, { type: "hardware", page: "" }); }
    this.next();
  }

  /** desk:call_agree / desk:call_fade / desk:call_skip from the pad (m.ticket = the call id). Returns the next page. */
  async action(peer, m) {
    const c = this.calls.get(m.ticket);
    if (!c) throw Error("Call not found");
    if (c.state !== "shown") throw Error(`Call already ${c.state}`);
    if (Date.parse(c.expiresAt) <= Date.now()) { this.expire(c.id); throw Error("Call expired"); }
    const what = { "desk:call_agree": "agree", "desk:call_fade": "fade", "desk:call_skip": "skip" }[m.action];
    if (!what) throw Error("Unknown call action");
    if (peer) delete peer.strategyCall;
    if (what === "skip") {
      c.state = "skipped"; c.answeredAt = new Date().toISOString();
      await this.journal({ evaluated: { call: this.view(c) }, acted: { action: "CALL_SKIPPED", usd: 0, executed: false }, forward: { why: "skipped on the pad (NO)" } });
      this.publish({ type: "strategy_call", call: this.view(c) });
      this.notify("call", `Skipped: ${c.asset} moving ${c.direction} (${c.strategy}). Journaled.`, { pad: false, source: "CoinGecko" }, "Skipped. Nothing traded.");
      setTimeout(() => this.next(), 3000).unref?.();
      return { type: "hardware", page: "" };
    }
    if (!this.isArmed()) throw Error("Killed: re-arm on the pad to trade");
    const p = c.preset, follow = c.direction === "up" ? "long" : "short", side = what === "agree" ? follow : (follow === "long" ? "short" : "long");
    const sig = { kind: "perp", side: side.toUpperCase(), symbol: c.asset, sizeUsd: p.usd, leverage: p.leverage, agent: "calls", source: "strategy-call",
      manualConfirmation: true, reason: `${what === "agree" ? "Agreed with" : "Faded"} the ${c.strategy} call (CoinGecko): ${c.reason}`, confidence: 1 };
    const verdict = decide(sig, await this.brief());
    c.answeredAt = new Date().toISOString(); c.answer = what; c.side = side; c.verdict = { action: verdict.action, sizeUsd: verdict.sizeUsd, why: verdict.why };
    if (verdict.action !== "EXECUTE") {
      c.state = "refused";
      await this.journal({ evaluated: { signal: sig, call: this.view(c) }, acted: { action: "REJECT", usd: 0, executed: false, ...(verdict.vetoedBy ? { vetoedBy: verdict.vetoedBy } : {}) }, forward: { why: verdict.why } });
      this.publish({ type: "strategy_call", call: this.view(c) });
      throw Error(`Desk refused: ${(verdict.why || []).at(-1) || verdict.ruleId}`);
    }
    const usd = Math.min(p.usd, verdict.sizeUsd);
    const venue = this.env.XORR_PHOENIX_FORK_DIR && c.asset === "SOL" ? "Phoenix" : "Jupiter Perps";
    const page = await this.pushTicket(peer, { venue, symbol: c.asset, side, size: usd, leverage: p.leverage, operation: "open" });
    c.state = page?.id ? "ticket" : "ticket_failed"; c.ticket = page?.id || null; c.venue = venue; c.network = page?.network || null; c.ticketDetail = page?.id ? null : page?.detail || null;
    await this.journal({ evaluated: { signal: sig, call: this.view(c) }, acted: { action: what === "agree" ? "CALL_AGREED" : "CALL_FADED", usd, executed: false },
      forward: { ticket: c.ticket, venue, network: c.network, why: c.ticketDetail || "ticket on the pad; nothing signs until the owner holds YES" } });
    this.publish({ type: "strategy_call", call: this.view(c) });
    this.notify("call", `${what === "agree" ? "Agreed" : "Faded"}: ${side} ${c.asset} $${usd} · ${p.leverage}x on ${venue} (${c.network || "no quote"}). ${c.ticket ? "Hold YES on the pad to sign." : c.ticketDetail || ""}`,
      { pad: false, source: "CoinGecko" }, c.ticket ? `${what === "agree" ? "Agreed" : "Faded"}. ${side} ${c.asset}, ${usd} dollars at ${p.leverage} x. Hold yes to sign.` : `The ticket failed. ${c.ticketDetail || ""}`);
    return page;
  }
  /** A fill on a call's ticket (pad-perp-ticket perp_fill page) is recorded on the call. */
  filled(ticket, fill) {
    const c = [...this.calls.values()].find(x => x.ticket === ticket);
    if (!c) return;
    Object.assign(c, { state: "filled", signature: fill.signature, filledAt: new Date().toISOString() });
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
