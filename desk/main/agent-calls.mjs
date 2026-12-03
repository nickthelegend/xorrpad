// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Agent calls: while the Autopilot runs, the agent looks at the market in hand and, when an agent has a
 * real reason, raises ONE gated decision and says so out loud: "Take this trade: buy three dollars of SOL
 * on Meteora. Momentum: SOL is up two point four percent today. Hold YES on the pad."
 *
 * The finding is pad-keys.mjs agentCall(): live quote + hourly pool history, the agents' own evaluators,
 * and the propose() gate (caps, limits) — an idea the gate would not EXECUTE is never raised. Nothing
 * fills without ✓ on the pad. At most one call per XORR_AGENT_CALL_MINUTES (default 5). The call, its
 * inputs and how it ended (filled, declined, expired) are kept and published for the desk thread. */
import { say, sayUsd, sayPct, sayAsset, sayVenue } from "./spoken.mjs";

const num = (re, s) => { const m = String(s || "").match(re); return m ? Number(m[1]) : null; };

/** Why, in words, from the inputs the agent read. Never a number it did not read. */
export function callReason(r) {
  const asset = sayAsset(r.signal.symbol), why = r.signal.reason || "";
  switch (r.agent) {
    case "momentum": {
      const ch = r.inputs?.change24hPct ?? num(/([+-]?\d+(?:\.\d+)?)% over 24h/, why);
      return Number.isFinite(ch) ? `Momentum: ${asset} is ${ch >= 0 ? "up" : "down"} ${sayPct(ch)} today.` : "Momentum turned.";
    }
    case "grid": {
      const d = num(/(-?\d+(?:\.\d+)?)% (?:below|above)/, why), dir = /above/.test(why) ? "above" : "below";
      return Number.isFinite(d) ? `Grid: ${asset} is ${sayPct(d)} ${dir} your entry.` : "Grid level reached.";
    }
    case "risk": {
      const d = num(/(-?\d+(?:\.\d+)?)% below/, why);
      return Number.isFinite(d) ? `Risk: ${asset} is ${sayPct(d)} below your entry, past your stop.` : "Risk: past your stop.";
    }
    case "rebalance": return "Rebalance: your book drifted from its target.";
    case "yield": return "Yield: you have idle USDC above your buffer.";
    case "dca": return "It's time for your recurring buy.";
    default: return "";
  }
}

/** The three ways the call is shown: desk thread text, pad headline (≤ 6 words), speech (≤ 25 words). */
export function callLines(r) {
  const buy = /^(BUY|LONG)$/i.test(r.signal.side), usd = r.verdict.sizeUsd, asset = r.signal.symbol;
  const venue = r.routing?.best?.venue || r.signal.venue || "";
  const speech = `Take this trade: ${buy ? "buy" : "sell"} ${sayUsd(usd)} of ${sayAsset(asset)}${venue ? " on " + sayVenue(venue) : ""}. ${callReason(r)} Hold YES on the pad.`;
  const text = `Take this trade: ${buy ? "BUY" : "SELL"} ${asset} $${usd}${venue ? " on " + sayVenue(venue) : ""} · ${r.agent}: ${r.signal.reason}. Hold YES on the pad.`;
  const headline = `${buy ? "Buy" : "Sell"} $${usd} ${String(asset).slice(0, 8)} · ${r.agent}`;
  return { text, speech, headline };
}

export class AgentCalls {
  /** find: () => pad-keys agentCall(); notify: AgentDesk.notify; signals: the desk's Signals (events). */
  constructor({ find, notify, signals = null, minutes = Number(process.env.XORR_AGENT_CALL_MINUTES || 5), now = () => Date.now(), publish = () => {} }) {
    if (!(minutes > 0)) throw new Error("XORR_AGENT_CALL_MINUTES must be above 0");
    Object.assign(this, { find, notify, minutes, now, publish });
    this.calls = []; this.last = null; this.busy = null;
    signals?.on?.("event", e => this.#follow(e));
  }
  status() { return { minutes: this.minutes, lastAt: this.last ? new Date(this.last).toISOString() : null, calls: this.calls.slice(0, 20) }; }
  /** One look. Returns {raised, ...}; a call is spoken and published only when one is raised. */
  consider({ origin = "autopilot" } = {}) {
    if (this.busy) return this.busy;
    this.busy = this.#consider(origin).finally(() => { this.busy = null; });
    return this.busy;
  }
  async #consider(origin) {
    const wait = this.last ? this.minutes * 60000 - (this.now() - this.last) : 0;
    if (wait > 0) return { raised: false, why: `next call in ${Math.ceil(wait / 1000)} s`, origin };
    const r = await this.find();
    if (!r?.raised) { this.publish({ type: "agent_call_skip", why: r?.why, skipped: r?.skipped || [], origin }); return { ...r, origin }; }
    this.last = this.now();
    const lines = callLines(r);
    const call = { id: r.id, at: new Date(this.last).toISOString(), origin, agent: r.agent, side: r.signal.side, symbol: r.signal.symbol,
      usd: r.verdict.sizeUsd, venue: r.routing?.best?.venue || null, reason: r.signal.reason, inputs: r.inputs, ...lines, state: "awaiting" };
    this.calls.unshift(call); this.calls.length = Math.min(this.calls.length, 40);
    // The decision itself is already on the pad (signals → padlink); the note joins the desk thread and is spoken.
    this.notify("call", lines.text, { signal: r.id, pad: false, call: { agent: call.agent, headline: lines.headline } }, lines.speech);
    this.publish({ type: "agent_call", call });
    return { ...r, ...lines, origin };
  }
  #follow(e) {
    const id = e.type === "signal" ? e.signal?.id : e.type === "receipt" ? (e.id || e.signalId || e.receipt?.signalId) : null;
    const call = id && this.calls.find(c => c.id === id);
    if (!call || ["filled", "declined", "expired", "failed"].includes(call.state)) return;
    const buy = /^(BUY|LONG)$/i.test(call.side);
    if (e.type === "receipt") {
      call.state = "filled"; call.signature = e.receipt?.signature || null;
      this.notify("call", `Filled: ${call.side} ${call.symbol} $${call.usd}.`, { signal: id, pad: false, signature: call.signature }, say.filled({ buy, usd: call.usd, asset: call.symbol }));
    } else if (["refused", "rejected"].includes(e.signal.state)) {
      call.state = "declined";
      this.notify("call", `Declined on the pad: ${call.side} ${call.symbol} $${call.usd}. Journaled.`, { signal: id, pad: false }, say.declined({ side: call.side, asset: call.symbol }));
    } else if (["expired", "failed"].includes(e.signal.state)) {
      call.state = e.signal.state;
      this.notify("call", `The call ${e.signal.state}: ${call.side} ${call.symbol} $${call.usd}.`, { signal: id, pad: false }, `That call ${e.signal.state}. Nothing traded.`);
    }
    this.publish({ type: "agent_call", call });
  }
}
