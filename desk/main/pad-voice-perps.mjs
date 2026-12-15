// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Voice and strategy entry to the pad's own Jupiter Perps ticket.
 *
 * The pad's venue owner is a burner key the firmware generates on the device (esp_fill_random → NVS seed →
 * "XORR attended venue owner v1"). Nothing here signs. A spoken order or a fired strategy only builds the
 * real Jupiter Perps ticket and puts it on the pad's screen; the pad signs it after the owner holds YES for
 * 3.8 s (the existing desk:perp_sign → reviewPerp path), and with XORR_ALLOW_MAINNET unset the hold runs a
 * mainnet simulation instead. KILL on the pad drops every armed strategy. */
import {randomUUID} from "node:crypto";
import {padPerpTicket} from "./pad-perp-ticket.mjs";
import * as jup from "./chains/jupperps.mjs";

const MARKETS = ["SOL", "ETH", "BTC"];
const OPERATIONS = ["open", "half", "full"];

function order({market = "SOL", side, usd, leverage = 2, operation = "open"} = {}) {
  market = String(market).toUpperCase();
  if (!MARKETS.includes(market)) throw Error("Jupiter Perps trades SOL, ETH or BTC");
  if (!["long", "short"].includes(side)) throw Error("Say long or short");
  if (!OPERATIONS.includes(operation)) throw Error("Open, close half, or close all");
  const size = Math.round(Number(usd ?? 15));
  if (operation === "open" && !(size >= 10 && size <= 1000)) throw Error("Collateral must be $10 to $1,000 (Jupiter Perps minimum is $10)");
  const lev = Math.round(Number(leverage));
  if (!(lev >= 1 && lev <= 20)) throw Error("Leverage 1x to 20x from the pad");
  return {market, side, usd: size, leverage: lev, operation};
}

/** Build the ticket and show it on the paired pad. Returns what the agent may say back. */
export async function pushPerpTicket(link, input, {device, banner} = {}) {
  const o = order(input);
  const peer = link.sessionPeer(device);
  // Phoenix on the local fork (XORR_PHOENIX_FORK_DIR) needs no pad venue key; Jupiter Perps does.
  if (!process.env.XORR_PHOENIX_FORK_DIR && !peer.sessionState?.venuePublicKey) await link.sessionStatus(peer.device);
  // An alert page wakes the screen and chimes (firmware presentationMessage); the ticket replaces it.
  if (banner) link.send(peer, {type: "hardware", page: "alert", id: randomUUID(), headline: banner.slice(0, 48), detail: banner});
  // On the Phoenix fork the ticket is Phoenix SOL-PERP (the venue that fork holds); otherwise Jupiter Perps.
  const venue = process.env.XORR_PHOENIX_FORK_DIR ? "Phoenix" : "Jupiter Perps";
  if (venue === "Phoenix" && o.market !== "SOL") throw Error(`The Phoenix fork trades SOL-PERP only, not ${o.market}`);
  const page = await padPerpTicket(peer, {venue, symbol: o.market, side: o.side, size: o.usd, leverage: o.leverage, operation: o.operation});
  link.send(peer, page);
  const ready = !!peer.perpOrder && page.id === peer.perpOrder.id;
  return {
    device: peer.device, ok: ready, ticket: ready ? page.id : null, network: page.network, headline: page.headline,
    summary: ready ? peer.perpOrder.summary : [], owner: ready ? peer.perpOrder.owner : peer.sessionState?.venuePublicKey || null,
    detail: ready ? "On the pad. Nothing signs until the owner holds YES for 3.8 seconds; the ticket expires in 85 seconds."
      : page.detail || "Quote unavailable",
  };
}

/** Price-triggered strategies: when the Jupiter mark crosses a level, the ticket goes to the pad for a hold. */
export class PerpTriggers {
  constructor(link, {marks = jup.perpMarkets, poll = 10000, onFire = () => {}, now = Date.now} = {}) {
    Object.assign(this, {link, marks, poll, onFire, now});
    this.list = [];
    this.timer = null;
  }
  add({market = "SOL", below, above, side, usd, leverage = 2, ttlMin = 60, device} = {}) {
    const o = order({market, side, usd, leverage});
    if ((below == null) === (above == null)) throw Error("Give one level: below or above");
    const level = Number(below ?? above);
    if (!(level > 0)) throw Error("Level must be a price in USD");
    if (this.list.length >= 5) throw Error("Five strategies at most; cancel one first");
    const t = {id: randomUUID(), ...o, below: below == null ? null : level, above: above == null ? null : level, device,
      created: this.now(), expires: this.now() + Math.min(Math.max(Number(ttlMin) || 60, 1), 240) * 60000, state: "armed"};
    this.list.push(t);
    this.start();
    return this.view(t);
  }
  view(t) {
    return {id: t.id, market: t.market, when: t.below != null ? `below $${t.below}` : `above $${t.above}`, side: t.side,
      usd: t.usd, leverage: t.leverage, state: t.state, expires: new Date(t.expires).toISOString(), ...(t.mark ? {firedAt: t.mark} : {})};
  }
  armed() { return this.list.filter(t => t.state === "armed").map(t => this.view(t)); }
  cancel(id) {
    const before = this.list.length;
    this.list = id ? this.list.filter(t => t.id !== id) : [];
    if (!this.list.length) this.stop();
    return {cancelled: before - this.list.length};
  }
  start() { if (!this.timer) { this.timer = setInterval(() => this.tick().catch(() => {}), this.poll); this.timer.unref?.(); } }
  stop() { clearInterval(this.timer); this.timer = null; }
  async tick() {
    const live = this.list.filter(t => t.state === "armed");
    for (const t of live) if (this.now() >= t.expires) t.state = "expired";
    if (this.link.killed?.size) for (const t of live) if (this.link.killed.has(t.device) || (!t.device && this.link.killed.size)) t.state = "killed";
    const waiting = live.filter(t => t.state === "armed");
    this.list = this.list.filter(t => t.state === "armed");
    if (!waiting.length) return this.stop();
    const marks = Object.fromEntries((await this.marks()).map(m => [m.market, m.markPrice]));
    for (const t of waiting) {
      const mark = marks[t.market];
      if (!(mark > 0) || !(t.below != null ? mark <= t.below : mark >= t.above)) continue;
      t.state = "fired"; t.mark = mark;
      this.list = this.list.filter(x => x !== t);
      const banner = `${t.market} ${t.below != null ? "fell to" : "rose to"} $${mark.toFixed(2)}: ${t.side} $${t.usd} x${t.leverage}`;
      let result;
      try { result = await pushPerpTicket(this.link, t, {device: t.device, banner}); }
      catch (e) { result = {ok: false, detail: e.message}; }
      await this.onFire({...this.view(t), mark, result});
    }
    if (!this.list.length) this.stop();
  }
}
