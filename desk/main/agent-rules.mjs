// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Alerts, buy-the-dip / sell-the-high rules and strategy signals: validation and evaluation.
 *
 * Pure functions over real observed prices. The desk scheduler (agent-desk.mjs) reads the prices,
 * calls these, and acts on what fires. Nothing here reads the network or trades. */
import { BOOK } from "./strategies.mjs";
import { parseTrained, latestSignal } from "./trained-rules.mjs";
import { AGENT_KINDS, evaluate } from "./agents.mjs";

export const PRICE_ASSETS = ["SOL", "BTC", "ETH"];
const fail = m => { throw Object.assign(new Error(m), { status: 400 }); };
const num = (v, name, { min = 0, max = 1e12, gt = true } = {}) => {
  if (!Number.isFinite(v) || (gt ? v <= min : v < min) || v > max) fail(`invalid ${name}`);
  return v;
};
const text = (v, name, max = 64) => { if (typeof v !== "string" || !v.trim() || v.length > max) fail(`invalid ${name}`); return v.trim(); };
export const asset = v => {
  const s = text(v, "asset", 64);
  if (!/^[A-Za-z0-9]{1,44}$/.test(s)) fail("invalid asset");
  return PRICE_ASSETS.includes(s.toUpperCase()) ? s.toUpperCase() : s;
};
export const fmtUsd = p => !Number.isFinite(p) ? "—" : p >= 100 ? `$${p.toFixed(2)}` : p >= 1 ? `$${p.toFixed(3)}` : `$${p.toPrecision(4)}`;

/** A price cross ("SOL above 150") or a time reminder ("at 17:00 UTC, SOL's price"). */
export function newAlert(args, { id, now = Date.now() } = {}) {
  const a = { id, asset: asset(args.asset), createdAt: new Date(now).toISOString(), status: "active", note: args.note ? text(args.note, "note", 200) : "" };
  if (args.kind === "price") {
    if (!["above", "below"].includes(args.direction)) fail("price alerts need direction above or below");
    Object.assign(a, { kind: "price", direction: args.direction, level: num(args.level, "level") });
    if (args.at !== undefined) fail("a price alert has no time");
  } else if (args.kind === "time") {
    const at = Date.parse(text(args.at, "at", 40));
    if (!Number.isFinite(at)) fail("at must be an ISO time, e.g. 2026-11-30T17:00:00Z");
    if (at <= now - 60000) fail("that time has already passed");
    if (at > now + 30 * 86400e3) fail("reminders reach at most 30 days ahead");
    Object.assign(a, { kind: "time", at: new Date(at).toISOString() });
    if (args.level !== undefined || args.direction !== undefined) fail("a time reminder has no level");
  } else fail("alert kind must be price or time");
  return a;
}
/** Fires once: a price alert when the observed price is on its side of the level, a reminder at its time. */
export function evalAlert(a, price, now = Date.now()) {
  if (a.status !== "active") return null;
  if (a.kind === "time") {
    if (now < Date.parse(a.at)) return null;
    return { text: `${a.note ? a.note + ". " : ""}${a.asset} is ${fmtUsd(price)} at ${new Date(now).toISOString().slice(11, 16)} UTC.`, price };
  }
  if (!Number.isFinite(price)) return null;
  const hit = a.direction === "above" ? price >= a.level : price <= a.level;
  return hit ? { text: `${a.asset} ${a.direction === "above" ? "rose above" : "fell below"} ${fmtUsd(a.level)}: now ${fmtUsd(price)}.${a.note ? " " + a.note : ""}`, price } : null;
}

/** Buy the dip (falls pct% from its recent high, or below a level: buy usd) and sell the high (rises
 * pct% from its recent low, or above a level: sell a fraction). The recent high/low is the extreme
 * the desk has observed since the rule was set or last fired. */
export function newRule(args, { id, now = Date.now() } = {}) {
  if (!["dip", "high"].includes(args.mode)) fail("rule mode must be dip (buy) or high (sell)");
  if ((args.pct === undefined) === (args.level === undefined)) fail("give exactly one of pct or level");
  const r = { id, mode: args.mode, market: text(args.market, "market"), venue: args.venue, createdAt: new Date(now).toISOString(), status: "active",
    cooldownMin: num(args.cooldownMin ?? 60, "cooldownMin", { min: 0, max: 7 * 1440, gt: false }), maxFires: args.maxFires ?? 1, fires: [], ref: null };
  if (!Number.isInteger(r.maxFires) || r.maxFires < 1 || r.maxFires > 100) fail("maxFires must be 1 to 100");
  if (!["meteora", "pmamm", "route"].includes(r.venue)) fail("venue must be meteora, pmamm or route");
  if (args.pct !== undefined) r.pct = num(args.pct, "pct", { max: 95 });
  else r.level = num(args.level, "level");
  if (r.mode === "dip") { r.usd = num(args.usd, "usd", { max: 1e6 }); if (args.fraction !== undefined) fail("a dip rule buys usd; fraction is for sell-the-high"); }
  else { r.fraction = num(args.fraction ?? 1, "fraction", { max: 1 }); if (args.usd !== undefined && r.venue !== "route") fail("sell-the-high sells a fraction of the holding"); if (r.venue === "route") r.usd = num(args.usd, "usd", { max: 1e6 }); }
  if (r.venue === "pmamm") { r.side = args.side ?? "yes"; if (!["yes", "no"].includes(r.side)) fail("pm-AMM rules trade side yes or no"); }
  else if (args.side !== undefined) fail("side is only for pm-AMM rules");
  return r;
}
/** Updates the rule's observed extreme and says whether it fires now. Mutates `r.ref`. */
export function evalRule(r, price, now = Date.now()) {
  if (r.status !== "active" || !Number.isFinite(price) || price <= 0) return null;
  const last = r.fires.at(-1);
  if (chainFires(r) >= r.maxFires) return null;
  if (r.mode === "dip") r.ref = Math.max(r.ref ?? price, price); else r.ref = Math.min(r.ref ?? price, price);
  if (last && now - Date.parse(last.at) < r.cooldownMin * 60000) return null;
  let why = null;
  if (r.level !== undefined) {
    if (r.mode === "dip" && price <= r.level) why = `${r.market} at ${fmtUsd(price)} is at or below ${fmtUsd(r.level)}`;
    if (r.mode === "high" && price >= r.level) why = `${r.market} at ${fmtUsd(price)} is at or above ${fmtUsd(r.level)}`;
  } else {
    const move = (price - r.ref) / r.ref * 100;
    if (r.mode === "dip" && move <= -r.pct) why = `${r.market} fell ${(-move).toFixed(2)}% from its recent high ${fmtUsd(r.ref)} to ${fmtUsd(price)}`;
    if (r.mode === "high" && move >= r.pct) why = `${r.market} rose ${move.toFixed(2)}% from its recent low ${fmtUsd(r.ref)} to ${fmtUsd(price)}`;
  }
  return why ? { why, price } : null;
}
/** After a fire, the next leg measures from the price it fired at. */
export function rearmRule(r, price) { r.ref = price; if (chainFires(r) >= r.maxFires) r.status = "done"; }
/** Only attempts the chain (or the pad) decided count toward maxFires; an error before sending only waits the cooldown.
 * In signal mode (no grant) a fire offered as a call counts too: the pad (YES/NO) or the session Autopilot decides it,
 * so a rule with maxFires 1 raises one call, not one per cooldown. A call that was dropped (never offered) does not. */
export const chainFires = r => r.fires.filter(f => f.signature || f.proposal || (f.offered && f.callState !== "dropped")).length;
/** Bot kinds that read the whole book (every holding, its target weight, idle USDC). A one-market bot only sees its own
 * fills, so on a bot they could never fire (yield) or would buy on a drift of another symbol (rebalance): refused there. */
export const BOOK_WIDE_KINDS = Object.freeze(["rebalance", "yield"]);
export const bookWideRefusal = name => `bot:${name} reads the whole book (every holding, its target weight and idle USDC), which a one-market bot does not see: it runs in agent calls (POST /autopilot/call) and the pad's agent keys, not on a bot or a strategy file`;

/** Strategy specs: `book:<name>` (strategies.mjs BOOK, hourly candles), `bot:<kind>` (agents.mjs),
 * `level:below:<usd>` (buy when at or below) and `level:above:<usd>` (sell when at or above). */
export function parseStrategy(s) {
  const v = text(s, "strategy", 64), [type, a, b] = v.split(":");
  if (type === "book" && BOOK[a] && b === undefined) return { type, name: a, spec: v };
  if (type === "bot" && AGENT_KINDS.includes(a) && b === undefined) return { type, name: a, spec: v };
  if (type === "level" && ["below", "above"].includes(a) && Number.isFinite(Number(b)) && Number(b) > 0) return { type, name: a, level: Number(b), spec: v };
  const tr = parseTrained(v);
  if (tr) return { type: "trained", name: tr.type, rule: tr, spec: v };
  fail(`unknown strategy ${v}: use book:<${Object.keys(BOOK).join("|")}>, bot:<${AGENT_KINDS.join("|")}>, level:below:<usd> or level:above:<usd>`);
}
export function strategyCatalog() {
  return [...Object.keys(BOOK).map(n => `book:${n}`), ...AGENT_KINDS.map(k => `bot:${k}`), "level:below:<usd>", "level:above:<usd>"];
}
/** A book entry's exits from its fill price, as backtest.mjs applies them (defaults: stop 8%, target 16%, hold 24 h). */
export function exitPlan({ stopPct, takeProfitPct, maxHoldMin } = {}, entry, at = Date.now()) {
  stopPct = stopPct ?? 8; takeProfitPct = takeProfitPct ?? 16; maxHoldMin = maxHoldMin ?? 1440;
  return { entry, stop: entry * (1 - stopPct / 100), target: entry * (1 + takeProfitPct / 100), until: at + maxHoldMin * 60000, stopPct, takeProfitPct, maxHoldMin };
}
/** One evaluation of a strategy for `assetName` on real inputs. Returns {side: buy|sell, reason, confidence, bar?} or null.
 * `candles` are closed hourly bars (needed by book and momentum); `state` is the bot's own memory. */
export function evalStrategy(spec, { assetName, price, candles = null, state = {}, usd = 1, now = Date.now() }) {
  const st = typeof spec === "string" ? parseStrategy(spec) : spec;
  if (st.type === "level") {
    if (!Number.isFinite(price)) return null;
    if (st.name === "below" && price <= st.level) return { side: "buy", reason: `${assetName} ${fmtUsd(price)} at or below ${fmtUsd(st.level)}`, confidence: 0.6 };
    if (st.name === "above" && price >= st.level) return { side: "sell", reason: `${assetName} ${fmtUsd(price)} at or above ${fmtUsd(st.level)}`, confidence: 0.6 };
    return null;
  }
  if (st.type === "trained") {
    if (!candles?.length) throw new Error(`Setup required: hourly candles for ${assetName}`);
    const bar = candles.at(-1).time ?? candles.at(-1).t ?? candles.length;
    if (state.lastBar === bar) return null;
    const s = latestSignal(st.spec, candles);
    return s ? { ...s, bar } : { none: true, bar };
  }
  if (st.type === "book") {
    // The backtest's contract (backtest.mjs): one position at a time, out at its stop, its target or its maximum hold.
    if (state.qty > 0) {
      const x = state.exit || (state.avgEntry > 0 ? exitPlan({}, state.avgEntry, Infinity) : null);
      if (!x || !Number.isFinite(price)) return null;
      if (price <= x.stop) return { side: "sell", reason: `${assetName} ${fmtUsd(price)} hit the stop ${fmtUsd(x.stop)} (${x.stopPct}% under the entry)`, confidence: 0.9, exitBy: "stop" };
      if (price >= x.target) return { side: "sell", reason: `${assetName} ${fmtUsd(price)} reached the target ${fmtUsd(x.target)} (${x.takeProfitPct}% over the entry)`, confidence: 0.9, exitBy: "target" };
      if (now >= x.until) return { side: "sell", reason: `${assetName} held ${Math.round(x.maxHoldMin / 60)} h, the strategy's maximum hold`, confidence: 0.7, exitBy: "maxHold" };
      return null;
    }
    if (!candles?.length) throw new Error(`Setup required: hourly candles for ${assetName}`);
    const bar = candles.at(-1).time ?? candles.at(-1).t ?? candles.length;
    if (state.lastBar === bar) return null;  // one look per closed bar
    const s = BOOK[st.name](candles, { symbol: assetName, regime: state.regime || "CHOP", uptrend: !!state.uptrend });
    if (!s) return { none: true, bar };
    const side = s.side === "SELL" ? "sell" : "buy";
    return { side, reason: s.rationale, confidence: s.confidence, bar, ...(side === "buy" ? { plan: { stopPct: s.stopPct, takeProfitPct: s.takeProfitPct, maxHoldMin: s.maxHoldMin } } : {}) };
  }
  // bot kinds: the agents.mjs evaluators, fed this bot's own remembered entry and last fire.
  if (BOOK_WIDE_KINDS.includes(st.name)) throw Object.assign(new Error(bookWideRefusal(st.name)), { status: 400 });
  const prices = { [assetName]: price }, change24hPct = {};
  if (candles?.length > 24) { const then = candles.at(-25).close; if (then > 0) change24hPct[assetName] = (candles.at(-1).close - then) / then * 100; }
  const positions = state.qty > 0 ? { [assetName]: { qty: state.qty, avg_entry_usd: state.avgEntry } } : {};
  const sig = evaluate(st.name, { prices, change24hPct }, { positions, baton: { dca_last_ms: state.lastFireMs ?? 0 } },
    { symbol: assetName, sizeUsd: usd, everyMs: state.everyMs });
  return sig ? { side: sig.side === "SELL" ? "sell" : "buy", reason: sig.reason, confidence: sig.confidence } : null;
}

/** Spending caps for a hire: the hire's own max and the desk's daily max. Returns null or why not. */
export function capRefusal({ priceUsd, sub, spentTodayUsd, dailyMaxUsd }) {
  if (sub.spentUsd + priceUsd > sub.maxSpendUsd + 1e-9) return `per-hire cap: $${sub.spentUsd.toFixed(2)} spent of $${sub.maxSpendUsd.toFixed(2)}`;
  if (spentTodayUsd + priceUsd > dailyMaxUsd + 1e-9) return `daily cap: $${spentTodayUsd.toFixed(2)} spent today of $${dailyMaxUsd.toFixed(2)}`;
  return null;
}
