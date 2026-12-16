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
  return { venue: h.venue || "Voice confirm", network: "Say yes", headline: h.headline,
    rows: h.rows || [["Trade", `${t.side} $${t.usd}${t.leverage > 1 ? ` ${t.leverage}x` : ""} ${t.asset}`.slice(0, 24)], ["Price", sayPrice(h.priceUsd) || "no live price"], ["Expires", "60 s"]],
    actions: [["Confirm", "confirm"], ["Cancel", "cancel"]], detail: h.say };
}

/** A session Autopilot policy (autopilot-session.mjs) said aloud: "up to $5 a trade and $20 a day, SOL only, on Meteora
 * or Jupiter, no leverage, at most one trade a minute". */
export function policyWords(p) {
  const list = (a, join) => a.length === 1 ? a[0] : `${a.slice(0, -1).join(", ")} ${join} ${a.at(-1)}`;
  const cool = s => s === 0 ? "no cooldown" : s === 60 ? "at most one trade a minute" : s % 60 === 0 ? `at most one trade every ${s / 60} minutes` : `at most one trade every ${s} seconds`;
  return `up to ${dollars(p.perTradeUsd)} a trade and ${dollars(p.dailyUsd)} a day, ${list(p.markets, "and")}${p.markets.length === 1 ? " only" : ""}, ` +
    `on ${list(p.venues.map(v => v.charAt(0).toUpperCase() + v.slice(1)), "or")}, ${p.maxLeverage > 1 ? `up to ${p.maxLeverage}x` : "no leverage"}, ${cool(p.cooldownSec)}`;
}
/** "Setup required: A (why): POST /x {...}; Setup required: B" as speech: each step's name, without routes or JSON. */
export function speakSetup(message) {
  return String(message || "").split("\n")[0].split(/;\s*/).map(m => m.replace(/\s*\([^)]*\)/g, "").replace(/:\s*(POST|GET)\s.*$/, "").trim()).filter(Boolean).join(". ");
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
    const held = this.#keep({ name, args, trade: t, priceUsd, say, headline: confirmHeadline(t), device, overUsd: over, run });
    return { held: true, confirmId: held.id, overUsd: over, say,
      note: `Not sent: trades over $${over} need the owner's spoken yes. Say exactly the "say" line and stop; the desk runs this call when they say yes or press Confirm, and drops it on no or after 60 seconds. Do not call it again.` };
  }
  /** Hold a call that always needs the owner's yes, whatever the threshold (the session Autopilot's start, or a raised
   * limit). `trade` keeps the shape the desk reads (asset names it in "Nothing was sent for …"); `rows` is the pad page. */
  holdAction(name, args, run, { say, headline, trade, rows, venue, cancelLine, device = "desk" }) {
    const held = this.#keep({ name, args, trade, priceUsd: null, say, headline, rows, venue, cancelLine, device, run });
    return { held: true, confirmId: held.id, say,
      note: `Not done yet: this needs the owner's spoken yes. Say exactly the "say" line and stop; the desk runs it when they say yes or press Confirm, and drops it on no or after 60 seconds. Do not call it again.` };
  }
  #keep(h) {
    this.cancel("replaced");
    const held = { id: `vc-${randomUUID().slice(0, 8)}`, ...h, args: structuredClone(h.args), at: this.now(), expiresAt: this.now() + this.ttlMs };
    this.held = held;
    this.timer = setTimeout(() => { if (this.held === held) { this.#drop("expired"); this.onExpire(held); } }, this.ttlMs);
    this.timer.unref?.();
    try { this.show(held); } catch {}
    return held;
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
  /** The owner's answer to the held trade, from any surface (the pad's YES / NO key, Confirm / Cancel, the desk's
   * YES / NO, a spoken yes / no): "yes" runs the held call exactly as asked, "no" drops it. Resolves to
   * {ok, reply, headline, tool, confirmed | cancelled, result?}; `reply` is the line to speak. With nothing held (or a
   * different id) it resolves to {ok:false, error, reply:"Nothing is waiting for a yes."}. Never throws. */
  async answer(key, { id } = {}) {
    const h = this.pending();
    if (!h || (id && h.id !== id)) return { ok: false, error: "Nothing waiting to confirm", reply: "Nothing is waiting for a yes.", headline: "Nothing pending" };
    if (String(key).toLowerCase() !== "yes") {
      this.cancel("cancelled");
      return { ok: true, cancelled: h.id, tool: h.name, reply: h.cancelLine || `Cancelled. Nothing was sent for ${h.trade.asset}.`, headline: "Cancelled" };
    }
    // h is pending and its id checked, so confirm() can only fail inside the held call itself: that is the result.
    const result = await this.confirm(h.id).then(out => out.result, e => ({ error: e.message }));
    return { ok: !result?.error, confirmed: h.id, tool: h.name, result, reply: confirmedSpeech(h, result), headline: confirmedHeadline(h, result) };
  }
}

/** For the pad link (PADFLOWS): the pad's YES or NO key pressed while no trade decision is on its screen. Returns null
 * when the key is not an answer to a held trade (nothing held, or a pad decision is waiting, which YES/NO keep
 * answering); else what VoiceConfirm.answer returns. The caller speaks `reply` and shows `headline`. */
export async function answerHeldKey(confirm, key, { id, decisionPending = false } = {}) {
  if (!confirm?.pending?.() || decisionPending || !["yes", "no"].includes(String(key).toLowerCase())) return null;
  return confirm.answer(key, { id });
}

/** True only when the held call itself sent a transaction that came back with a signature: a trade inside the grant.
 * A ticket put on the pad, a quote or a proposal has not been sent yet. */
export function sentOnChain(result) {
  return !!(result?.inGrant && result.receipt?.ok && result.receipt.signature);
}

/** A refusal or error, as the pad can say it: its first line, without a bracketed list after it ("BONK is not in the
 * allowlist [7,556 symbols]" was a 112 KB reply that Aura refused, so the yes got no audio at all: VOICE audit Dec 16). */
export function spokenReason(text) {
  let s = String(text ?? "").split("\n")[0].trim();
  if (s.length > 200) s = s.replace(/\s*\[[^\]]*(\]|$)[\s\S]*$/, "").trim() || s;
  return s.length > 200 ? `${s.slice(0, 197).trimEnd()}…` : s;
}

/** What the desk says after the owner's yes ran the held call, from the tool's own result. "Confirmed" only after a
 * real send (sentOnChain); a ticket waiting on the pad is "OK. … Hold YES"; never "filled" unless the tool says so. */
export function confirmedSpeech(held, result) {
  if (held.name === "autopilot_session") {
    if (result?.error) return `${held.args?.action === "start" ? "Autopilot did not start" : "Autopilot kept its old limits"}. ${speakSetup(result.error)}.`;
    return result?.say || "Done. The desk shows Autopilot's state.";
  }
  if (result?.error) return `I couldn't send it: ${spokenReason(result.error)}`;
  if (result?.say) return result.say;
  const t = held.trade;
  // route_trade with no grant open goes on as propose_trade's gated signal or a pad perp ticket (agent-tools.mjs).
  const via = result?.via;
  if (held.name === "propose_trade" || via === "propose_trade") {
    if (result?.awaitingPadYes) return `OK. ${t.side === "sell" ? "Sell" : "Buy"} ${dollars(t.usd)} of ${t.asset} is on the pad. Hold YES to sign it.`;
    return `The desk refused it: ${spokenReason(result?.verdict?.why?.at?.(-1) || result?.signalState || "no reason given")}.`;
  }
  if (held.name === "route_trade" || held.name === "buy_trending") {
    const p = result?.proposal;
    if (result?.inGrant) {
      if (sentOnChain(result)) return `Confirmed. ${t.side === "sell" ? "Sold" : "Bought"} ${dollars(t.usd)} of ${t.asset} inside your grant.`;
      const r = result.receipt || {};
      return `I couldn't send it: ${spokenReason((typeof r.refused === "string" && r.refused) || r.error || "the grant trade came back without a signature")}.`;
    }
    if (p?.status === "awaiting_pad") return `OK. ${dollars(t.usd)} of ${t.asset} on ${p.venue} is on the pad. Hold YES to sign it.`;
    if (p?.status === "refused") return `The desk refused it: ${spokenReason(p.reason)}.`;
    if (p?.status === "setup") return `${p.setupRequired}.`;
  }
  if (held.name === "pad_perp" || via === "pad_perp") {
    // pushPerpTicket says ok:false when the page on the pad is not a takeable ticket (no quote): never "hold YES" then.
    if (result?.ok === false) return `The ${t.asset} ${t.side} ticket could not be quoted: ${spokenReason(result.detail || result.headline || "quote unavailable")}. Nothing is waiting on the pad.`;
    return `OK. The ${t.asset} ${t.side} ticket is on the pad. Hold YES to take it.`;
  }
  // Never "sent" or "filled" without the tool saying so.
  return "OK. The desk ran it; the pad shows what came back.";
}

/** The pad's headline for the same moment (six words or fewer): "Confirmed" only after a real send. */
export function confirmedHeadline(held, result) {
  if (result?.error) return "Not sent";
  if (sentOnChain(result)) return "Confirmed";
  if (held.name === "autopilot_session" || result?.say) return "Done";
  return confirmedSpeech(held, result).startsWith("OK.") ? "On the pad" : "Not sent";
}
