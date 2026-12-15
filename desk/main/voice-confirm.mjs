// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Spoken confirm before big trades. A trade the voice agent would propose, route or send (propose_trade, route_trade,
 * pad_perp open, send_to_badge, buy_trending) whose exposure is above the owner's threshold (default $25, set by voice
 * and kept in agent-settings.json) is held here instead of running: the agent says it back and the pad shows a confirm
 * page. "Yes" on the next MIC turn, the desk's YES key or the pad's Confirm runs the held call exactly as it was asked;
 * "no", NO, Cancel, anything else said, or 60 s of silence drops it. This sits in front of the existing gate: a confirmed
 * call still goes through the desk's limits, the on-chain grant and the pad's own YES signing, unchanged. */
import { randomUUID } from "node:crypto";
import { pythPrice } from "./pyth.mjs";
import { tokenOf } from "./spot-book.mjs";

export const DEFAULT_CONFIRM_OVER_USD = 25;
export const CONFIRM_TTL_MS = 60_000;
export const TRADE_TOOLS = Object.freeze(["propose_trade", "route_trade", "pad_perp", "send_to_badge", "buy_trending"]);

const up = s => String(s || "").trim().toUpperCase();
/** What a trade tool call would commit, in USD, or null for a call that is not a new trade. */
export function tradeOf(name, a = {}) {
  if (!TRADE_TOOLS.includes(name)) return null;
  if (name === "pad_perp") {
    if ((a.operation || "open") !== "open") return null; // closing half or all of a position only reduces risk
    const usd = Math.round(Number(a.usd ?? 15)), leverage = Number(a.leverage ?? 2);
    return { usd, leverage, exposureUsd: usd * leverage, side: a.side, asset: up(a.market), kind: "perp" };
  }
  const usd = Number(name === "propose_trade" ? a.size : a.usd);
  if (!Number.isFinite(usd) || usd <= 0) return null;
  const leverage = Number(a.leverage ?? 1) || 1;
  const side = name === "buy_trending" ? "buy" : String(a.side || "").toLowerCase();
  const kind = name === "propose_trade" ? a.kind : name === "route_trade" ? a.kind || (["long", "short"].includes(side) || leverage > 1 ? "perp" : "spot") : "spot";
  const asset = up(name === "propose_trade" ? a.market : name === "route_trade" ? a.asset : a.symbol || a.mint);
  return { usd, leverage, exposureUsd: usd * leverage, side, asset: asset.length > 16 ? `${asset.slice(0, 4)}…${asset.slice(-4)}` : asset, kind,
    mint: a.mint || null, badge: name === "send_to_badge" };
}

/** A price said aloud: cents above a dollar, three significant figures below (0.0000180). */
export function sayPrice(p) {
  const v = Number(p);
  if (!(v > 0)) return null;
  return "$" + (v >= 1 ? v.toFixed(2) : v.toPrecision(3));
}
const dollars = n => "$" + (Number.isInteger(n) ? n : Number(n.toFixed(2)));

/** The sentence the agent says before a held trade: the exact trade, then how to confirm. */
export function confirmLine(t, priceUsd = null) {
  const at = sayPrice(priceUsd) ? ` at about ${sayPrice(priceUsd)}` : "";
  const where = t.badge ? ", sent to your badge" : "";
  const what = t.kind === "perp" || ["long", "short"].includes(t.side)
    ? `a ${dollars(t.usd)} ${t.asset} ${t.side} at ${t.leverage}x, ${dollars(t.exposureUsd)} of exposure${at ? "," + at : ""}`
    : t.side === "sell" ? `a ${dollars(t.usd)} sell of ${t.asset}${at}${where}` : `${dollars(t.usd)} of ${t.asset}${at}${where}`;
  return `That's ${what}. Say yes, or press Confirm on the pad.`;
}
/** Six words or fewer for the pad's confirm page headline (pad-headline.mjs conventions). */
export function confirmHeadline(t) {
  const verb = t.kind === "perp" || ["long", "short"].includes(t.side) ? t.side : t.side === "sell" ? "sell" : "buy";
  return `Confirm ${verb} ${dollars(t.usd)} ${t.asset}?`;
}

/** The pad's confirm page (pad-market-menu.mjs market_tools: status bar, a headline, three rows, two knob buttons). */
export function confirmPage(h) {
  const t = h.trade;
  return { venue: "Voice confirm", network: "Say yes", headline: h.headline,
    rows: [["Trade", `${t.side} $${t.usd}${t.leverage > 1 ? ` ${t.leverage}x` : ""} ${t.asset}`.slice(0, 24)], ["Price", sayPrice(h.priceUsd) || "no live price"], ["Expires", "60 s"]],
    actions: [["Confirm", "confirm"], ["Cancel", "cancel"]], detail: h.say };
}

/** The answer on the turn after a held trade: "yes", "no", or null for anything else. A yes must be only a yes
 * ("yes", "yeah do it", "confirm please"): "okay, buy SOL instead" is not one, so it drops the held trade instead. */
const YES = new Set(["yes", "yeah", "yep", "yup", "ya", "yea", "sure", "confirm", "confirmed", "affirmative", "correct", "ok", "okay", "absolutely", "definitely"]);
const FILLER = new Set(["please", "ser", "sir", "thanks", "thank", "you", "and", "it", "now", "that", "the", "trade", "one", "go", "ahead"]);
export function confirmWord(text) {
  const t = String(text || "").toLowerCase().replace(/[’]/g, "'").replace(/[^a-z' ]/g, " ").replace(/\s+/g, " ").trim();
  if (!t) return null;
  if (/^(no|nope|nah|cancel|stop|don't|do not|never ?mind|forget it|abort|hold off|not now|wait)\b/.test(t) || /\bcancel\b/.test(t)) return "no";
  const words = t.replace(/\b(do it|go ahead|send it|go for it|that's right|confirm it)\b/g, "yes").split(" ");
  return words.some(w => YES.has(w)) && words.every(w => YES.has(w) || FILLER.has(w)) ? "yes" : null;
}

/** "about $X": the mint's Jupiter price, Pyth for SOL/BTC/ETH, else nothing (never a guessed number). */
export async function priceAbout({ asset, mint, kind }, { timeoutMs = 6000 } = {}) {
  try {
    if (!mint && ["SOL", "BTC", "ETH"].includes(asset)) return (await pythPrice(asset)).price;
    let m = mint;
    if (!m && kind !== "perp") { try { m = tokenOf(asset).mint; } catch { m = null; } }
    if (!m) return null;
    const u = new URL((process.env.JUPITER_API || "https://lite-api.jup.ag") + "/price/v3"); u.searchParams.set("ids", m);
    const r = await fetch(u, { signal: AbortSignal.timeout(timeoutMs) });
    const v = Number((await r.json().catch(() => ({})))?.[m]?.usdPrice);
    return r.ok && v > 0 ? v : null;
  } catch { return null; }
}

/** At most one held trade at a time (one owner, one pad): a new one replaces the last. */
export class VoiceConfirm {
  constructor({ threshold = () => DEFAULT_CONFIRM_OVER_USD, ttlMs = CONFIRM_TTL_MS, price = priceAbout, show = () => {}, clear = () => {}, onExpire = () => {}, now = () => Date.now() } = {}) {
    Object.assign(this, { threshold, ttlMs, price, show, clear, onExpire, now });
    this.held = null; this.timer = null;
  }
  /** Over the threshold? Then hold the call and return what the agent must say; else null (run it as today). */
  async hold(name, args, run, { device = "desk", priceUsd: known = null } = {}) {
    const t = tradeOf(name, args);
    if (!t) return null;
    const over = Number(await this.threshold());
    if (!(t.exposureUsd > (Number.isFinite(over) && over >= 0 ? over : DEFAULT_CONFIRM_OVER_USD))) return null;
    const priceUsd = known ?? await this.price(t);
    const say = confirmLine(t, priceUsd);
    this.cancel("replaced");
    const held = { id: `vc-${randomUUID().slice(0, 8)}`, name, args: structuredClone(args), trade: t, priceUsd, say, headline: confirmHeadline(t),
      device, overUsd: over, at: this.now(), expiresAt: this.now() + this.ttlMs, run };
    this.held = held;
    this.timer = setTimeout(() => { if (this.held === held) { this.#drop("expired"); this.onExpire(held); } }, this.ttlMs);
    this.timer.unref?.();
    try { this.show(held); } catch {}
    return { held: true, confirmId: held.id, overUsd: over, say,
      note: `Not sent: trades over $${over} need the owner's spoken yes. Say exactly the "say" line and stop; the desk runs this call when they say yes or press Confirm, and drops it on no or after 60 seconds. Do not call it again.` };
  }
  pending() { return this.held && this.held.expiresAt > this.now() ? this.held : null; }
  /** Run the held call (yes / YES / Confirm). Throws when nothing is waiting. */
  async confirm(id) {
    const h = this.pending();
    if (!h || (id && h.id !== id)) throw new Error("Nothing waiting to confirm");
    this.#drop("confirmed");
    return { held: h, result: await h.run() };
  }
  /** Drop the held call (no / NO / Cancel / something else said). Returns what was dropped, or null. */
  cancel(why = "cancelled") {
    const h = this.held;
    if (!h) return null;
    this.#drop(why);
    return h;
  }
  #drop(why) {
    const h = this.held;
    clearTimeout(this.timer); this.timer = null; this.held = null;
    if (h) try { this.clear(h, why); } catch {}
  }
}

/** What the desk says after a confirmed call ran, from the tool's own result (never "filled" unless it says so). */
export function confirmedSpeech(held, result) {
  if (result?.error) return `I couldn't send it: ${String(result.error).split("\n")[0]}`;
  if (result?.say) return result.say;
  const t = held.trade;
  if (held.name === "propose_trade") {
    if (result?.awaitingPadYes) return `Confirmed. ${t.side === "sell" ? "Sell" : "Buy"} ${dollars(t.usd)} of ${t.asset} is on the pad. Hold YES to sign it.`;
    return `The desk refused it: ${result?.verdict?.why?.at?.(-1) || result?.signalState || "no reason given"}.`;
  }
  if (held.name === "route_trade" || held.name === "buy_trending") {
    const p = result?.proposal;
    if (result?.inGrant) return `Confirmed. ${t.side === "sell" ? "Sold" : "Bought"} ${dollars(t.usd)} of ${t.asset} inside your grant.`;
    if (p?.status === "awaiting_pad") return `Confirmed. ${dollars(t.usd)} of ${t.asset} on ${p.venue} is on the pad. Hold YES to sign it.`;
    if (p?.status === "refused") return `The desk refused it: ${p.reason}.`;
    if (p?.status === "setup") return `${p.setupRequired}.`;
  }
  if (held.name === "pad_perp") return `Confirmed. The ${t.asset} ${t.side} ticket is on the pad. Hold YES to take it.`;
  return "Confirmed and sent.";
}
