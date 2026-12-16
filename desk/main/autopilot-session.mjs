// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The session Autopilot: Claude (claude-haiku-5-5, a tool loop) trades the desk's open signals by itself with the
 * desk's session wallet, inside limits the owner sets here. It needs no grant program, so it is the Autopilot that can
 * run where the grant is not deployed (mainnet); where a grant is open, the grant Autopilot (grant-desk.mjs) still works.
 *
 * Mirrors the XORR app's agent policy (xorr-solana server/src/agents/policy.ts): a per-trade cap, a daily cap, allowed
 * markets, plus allowed venues, max leverage and a cooldown. The policy only narrows: every trade still goes through
 * propose() (the memory limits and permissions.mjs caps), the signal queue's spoken auto-accept, and the executor's gate.
 *
 *   signals in   CallDesk hands it every call while it runs (call-subscriber.mjs): strategy calls and bot/rule signals.
 *   decides      a no-LLM pre-check passes what the policy rules out (market, daily cap, nothing to sell, expired); the
 *                rest goes to Claude, which calls trade or pass for each, with a one-line reason.
 *   trades       propose() -> SignalQueue.create(): auto-accepts only if permissions auto-accept the venue and kind;
 *                the executor signs with the session wallet (wallet mode "session"). Fails loudly otherwise.
 *   tells        each fill: the pad gets {type:"reply", headline:"Autopilot", text:"Autopilot bought $5 SOL: reason"}.
 *   logs         every decision, passes included, one JSON line each in autopilot-session.jsonl (desk data dir).
 *   stops        kill() (pad KILL, /key kill, /panic, through AgentDesk.kill) stops it at once and voids its open trade.
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import path from "node:path";
import { SPOT_SYMBOL } from "./call-subscriber.mjs";

export const MODEL = "claude-haiku-5-5";
export const DEFAULT_POLICY = Object.freeze({ perTradeUsd: 5, dailyUsd: 25, markets: ["SOL"], venues: ["meteora", "jupiter"], maxLeverage: 1, cooldownSec: 60, tickSec: 30 });
const LIMITS = { perTradeUsd: [1, 1000], dailyUsd: [1, 10000], maxLeverage: [1, 20], cooldownSec: [0, 86400], tickSec: [10, 3600] };
const today = () => new Date().toISOString().slice(0, 10);

/** Validates a policy patch against the current policy; returns the merged policy. Unknown fields are refused. */
export function validPolicy(input, base = DEFAULT_POLICY) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("policy must be an object");
  for (const k of Object.keys(input)) if (!Object.hasOwn(DEFAULT_POLICY, k)) throw new Error(`unknown policy field: ${k}`);
  const p = { ...base, ...input };
  for (const [k, [lo, hi]] of Object.entries(LIMITS)) {
    const v = Number(p[k]);
    if (!Number.isFinite(v) || v < lo || v > hi) throw new Error(`${k} must be ${lo} to ${hi}`);
    p[k] = v;
  }
  if (p.dailyUsd < p.perTradeUsd) throw new Error("dailyUsd must be at least perTradeUsd");
  for (const k of ["markets", "venues"]) {
    if (!Array.isArray(p[k]) || !p[k].length || p[k].length > 50 || p[k].some(s => typeof s !== "string" || !/^[A-Za-z0-9@._-]{1,60}$/.test(s)))
      throw new Error(`${k} must be a non-empty list of names`);
    p[k] = [...new Set(p[k])];
  }
  return p;
}

/** The policy's word on one trade, before any quote: the XORR policySize() clamp plus market, leverage and cooldown. */
export function policyCheck(policy, day, { asset, usd, leverage = 1, now = Date.now(), lastTradeAt = 0 }) {
  if (!policy.markets.some(m => m.toUpperCase() === String(asset).toUpperCase())) return { ok: false, why: `${asset} is not in the Autopilot's markets (${policy.markets.join(", ")})` };
  if (leverage > policy.maxLeverage) return { ok: false, why: `leverage ${leverage}x is over the Autopilot's ${policy.maxLeverage}x` };
  const left = Math.max(0, policy.dailyUsd - (day.date === today() ? day.spentUsd : 0));
  if (left < 1) return { ok: false, why: `has placed $${day.spentUsd} today, its limit of $${policy.dailyUsd} a day` };
  const wait = lastTradeAt ? Math.ceil((lastTradeAt + policy.cooldownSec * 1000 - now) / 1000) : 0;
  if (wait > 0) return { ok: false, wait, why: `cooldown: ${wait}s until the next trade` };
  const size = Math.min(Number(usd) || policy.perTradeUsd, policy.perTradeUsd, left);
  return { ok: true, usd: Math.floor(size * 100) / 100, left };
}

const TOOLS = [
  { name: "trade", description: "Trade one open signal now, on its side, with the desk's session wallet. The desk clamps the size to the limits and refuses anything outside them.",
    parameters: { type: "object", properties: { signal_id: { type: "string" }, usd: { type: "number", description: "dollars, at most the per-trade limit" }, reason: { type: "string", description: "one short line the owner sees on the pad" } }, required: ["signal_id", "usd", "reason"] } },
  { name: "pass", description: "Pass on one open signal (no trade), with the reason.",
    parameters: { type: "object", properties: { signal_id: { type: "string" }, reason: { type: "string" } }, required: ["signal_id", "reason"] } },
];
const SYSTEM = `You are the XORR pad's Autopilot. You trade by yourself with the desk's session wallet, inside the owner's limits.
Each turn lists the open trade signals (from strategies, bots and rules on live market data) and your limits.
For every signal call exactly one tool: trade (on the signal's side) or pass. Trade a signal that fits the limits unless
you have a concrete reason not to (it contradicts another open signal on the same asset, or the move is already
reversing in the data shown); then pass and say why. Size at most the per-trade limit. Reasons are one short line,
plain words, no ids. Never invent prices or facts that are not in the turn.`;

export class SessionAutopilot {
  /** quote(args) -> proposal (propose(), not queued); queue(proposal) -> signal entry; held(asset) -> qty or null;
   *  link: padlink (pad notices); notify: AgentDesk.notify (desk + speech); permissions(): permissions.read(). */
  constructor({ dir, llm, signals, executor, permissions, quote, queue, held = async () => null, isArmed = () => true, link = null, notify = () => {},
    publish = () => {}, log = m => console.log(`[autopilot] ${m}`), model = MODEL, now = () => Date.now() } = {}) {
    Object.assign(this, { dir, llm, signals, executor, permissions, quote, queue, held, isArmed, link, notify, publish, log, model, now });
    this.file = dir ? path.join(dir, "autopilot-session.json") : null;
    this.logFile = dir ? path.join(dir, "autopilot-session.jsonl") : null;
    this.inbox = new Map(); this.timer = null; this.busy = null; this.soon = null; this.killed = null; this.recent = [];
    this.saved = this.#load();
    this.#resume();
  }
  /** After a desk restart: the recent decisions come back from the log, and an Autopilot that was running when the desk
   * stopped is logged as stopped (it never restarts by itself: start it again; policy, today's spend and cooldown persist). */
  #resume() {
    if (!this.logFile) return;
    let rows = [];
    try { rows = readFileSync(this.logFile, "utf8").trim().split("\n").slice(-100).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return; }
    this.recent = rows.reverse();
    const last = this.recent.find(r => ["start", "stop", "kill"].includes(r.decision));
    if (last?.decision === "start") this.record("stop", { why: "the desk restarted: the Autopilot stays off until it is started again" });
  }
  #load() {
    try { const j = JSON.parse(readFileSync(this.file, "utf8")); return { policy: validPolicy(j.policy || {}), day: j.day || { date: today(), spentUsd: 0, trades: 0 }, lastTradeAt: j.lastTradeAt || 0 }; }
    catch { return { policy: { ...DEFAULT_POLICY }, day: { date: today(), spentUsd: 0, trades: 0 }, lastTradeAt: 0 }; }
  }
  #save() {
    if (!this.file) return;
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    writeFileSync(this.file + ".tmp", JSON.stringify(this.saved, null, 2), { mode: 0o600 }); renameSync(this.file + ".tmp", this.file);
  }
  /** One line per decision: trade, filled, pass, refused, failed, start, stop, kill, idle. */
  record(decision, extra = {}) {
    const row = { at: new Date(this.now()).toISOString(), decision, ...extra };
    this.recent.unshift(row); this.recent.length = Math.min(this.recent.length, 100);
    if (this.logFile) { try { mkdirSync(this.dir, { recursive: true, mode: 0o700 }); appendFileSync(this.logFile, JSON.stringify(row) + "\n", { mode: 0o600 }); } catch (e) { this.log(`log: ${e.message}`); } }
    this.publish({ type: "autopilot_session", row });
    return row;
  }
  get policy() { return this.saved.policy; }
  #day() { if (this.saved.day.date !== today()) this.saved.day = { date: today(), spentUsd: 0, trades: 0 }; return this.saved.day; }
  setPolicy(patch) { this.saved.policy = validPolicy(patch, this.saved.policy); this.#save(); this.record("policy", { policy: this.saved.policy }); return this.status(); }
  running() { return !!this.timer; }
  status() {
    const p = this.policy, day = this.#day();
    return { running: this.running(), killed: this.killed, model: this.model, policy: p, today: { ...day, leftUsd: Math.max(0, p.dailyUsd - day.spentUsd) },
      lastTradeAt: this.saved.lastTradeAt ? new Date(this.saved.lastTradeAt).toISOString() : null, open: [...this.inbox.values()].map(x => x.call),
      recent: this.recent.slice(0, 30), log: this.logFile };
  }
  /** What must be true before it may trade by itself; each missing piece fails loudly. */
  preflight() {
    const missing = [];
    if (this.executor?.mode?.() !== "session") missing.push('Setup required: wallet mode "session" (the desk\'s session wallet signs Autopilot trades): POST /wallet/mode {"mode":"session"}');
    const auto = this.permissions?.()?.autoAccept || { venues: {}, kinds: {} };
    if (auto.kinds?.spot !== true) missing.push("Setup required: Permissions auto-accept for spot trades (autoAccept.kinds.spot)");
    if (!this.policy.venues.some(v => auto.venues?.[v] === true)) missing.push(`Setup required: Permissions auto-accept for one of the Autopilot's venues (${this.policy.venues.join(", ")})`);
    if (!this.isArmed()) missing.push("Killed: re-arm on the pad first");
    return missing;
  }
  async start() {
    const missing = this.preflight();
    try { await this.llm.getKey?.("anthropic").then(k => { if (!k) missing.push("Setup required: ANTHROPIC_API_KEY for the Autopilot brain"); }); } catch { missing.push("Setup required: ANTHROPIC_API_KEY for the Autopilot brain"); }
    if (missing.length) throw new Error(missing.join("; "));
    if (this.running()) return this.status();
    this.killed = null;
    this.timer = setInterval(() => this.tick("timer"), this.policy.tickSec * 1000); this.timer.unref?.();
    this.record("start", { policy: this.policy, model: this.model });
    this.publish({ type: "autopilot_state", mode: "session", running: true });
    return this.status();
  }
  stop(reason = "stopped by the owner") {
    if (!this.running() && !this.busy) return this.status();
    clearInterval(this.timer); this.timer = null; clearTimeout(this.soon); this.soon = null;
    for (const [id, x] of this.inbox) this.record("pass", { callId: id, asset: x.call.asset, side: x.side, why: `Autopilot ${reason}` });
    this.inbox.clear();
    this.record("stop", { why: reason });
    this.publish({ type: "autopilot_state", mode: "session", running: false, reason });
    return this.status();
  }
  /** KILL: stop now, and void the trade it has in flight (the queue's own cancel covers the rest). */
  kill(reason = "KILL") {
    const was = this.running() || !!this.busy;
    this.killed = { at: new Date(this.now()).toISOString(), reason };
    this.stop(`stopped by ${reason}`);
    if (this.flight) this.signals?.refuse?.(this.flight, "autopilot.kill").catch(() => {});
    if (was) this.record("kill", { why: reason });
    return was;
  }
  /** A call (call-subscriber.mjs view) for the Autopilot to decide on. */
  consider(call) {
    if (!this.running() || !call?.id || this.inbox.has(call.id)) return;
    const side = call.side === "buy" || call.side === "sell" ? call.side : call.direction === "up" ? "buy" : "sell";
    this.inbox.set(call.id, { call, side, at: this.now() });
    clearTimeout(this.soon); this.soon = setTimeout(() => this.tick("signal"), 500); this.soon.unref?.();
  }
  async tick(origin = "timer") {
    if (!this.running() || this.busy) return;
    this.busy = this.#tick(origin).catch(e => { this.record("error", { why: e.message }); this.log(e.message); }).finally(() => { this.busy = null; });
    return this.busy;
  }
  async #tick(origin) {
    const now = this.now(), p = this.policy, day = this.#day();
    for (const [id, x] of this.inbox) if (!(Date.parse(x.call.expiresAt) > now + 3000)) { this.inbox.delete(id); this.record("pass", this.#row(x, { why: "expired before the Autopilot could act" })); }
    if (!this.inbox.size) { if (origin === "timer") this.#idle(); return; }
    if (!this.isArmed()) return this.kill("disarmed");
    // Policy pre-check, no LLM: market, daily cap, cooldown (held, not passed), nothing to sell.
    const open = [];
    for (const [id, x] of this.inbox) {
      const c = policyCheck(p, day, { asset: x.call.asset, usd: x.call.usd, now, lastTradeAt: this.saved.lastTradeAt });
      if (!c.ok && c.wait) continue;
      if (!c.ok) { this.inbox.delete(id); this.record("pass", this.#row(x, { why: c.why, by: "policy" })); continue; }
      if (x.side === "sell") {
        const q = await this.held(this.#symbol(x.call.asset)).catch(() => null);
        if (q === 0) { this.inbox.delete(id); this.record("pass", this.#row(x, { why: `nothing to sell: the session wallet holds no ${x.call.asset}`, by: "policy" })); continue; }
        x.held = q;
      }
      open.push({ ...x, cap: c.usd });
    }
    if (!open.length) return;
    await this.#think(open, day);
  }
  #idle() {
    const last = this.recent.find(r => r.decision === "idle");
    if (last && this.now() - Date.parse(last.at) < 5 * 60_000) { last.ticks = (last.ticks || 1) + 1; return; }
    this.record("idle", { why: "no open signal", ticks: 1 });
  }
  /** The spot symbol the desk trades for a call asset (BTC is cbBTC on Solana); policy markets name call assets. */
  #symbol(asset) { return SPOT_SYMBOL[asset] || asset; }
  #row(x, extra) { return { callId: x.call.id, asset: x.call.asset, side: x.side, source: x.call.source, strategy: x.call.strategy, signal: x.call.reason, ...extra }; }
  async #think(open, day) {
    const p = this.policy, byId = new Map(open.map(x => [x.call.id, x]));
    const turn = { now: new Date(this.now()).toISOString(), limits: { perTradeUsd: p.perTradeUsd, dailyUsd: p.dailyUsd, spentTodayUsd: day.spentUsd, leftTodayUsd: Math.max(0, p.dailyUsd - day.spentUsd),
      markets: p.markets, venues: p.venues, maxLeverage: p.maxLeverage, cooldownSec: p.cooldownSec },
      signals: open.map(x => ({ signal_id: x.call.id, asset: x.call.asset, side: x.side, from: `${x.call.strategy} (${x.call.source})`, why: x.call.reason,
        price: x.call.price ?? null, timeframe: x.call.timeframe || null, expiresInSec: Math.round((Date.parse(x.call.expiresAt) - this.now()) / 1000), maxUsd: x.cap,
        ...(x.side === "sell" ? { heldQty: x.held ?? null } : {}) })) };
    const messages = [{ role: "user", content: JSON.stringify(turn) }], done = new Set();
    let traded = false;
    for (let round = 0; round < 4 && done.size < open.length; round++) {
      if (!this.running()) return;
      const r = await this.llm.chat({ system: SYSTEM, messages, tools: TOOLS });
      if (r.stopReason === "refusal" || r.refusal) { for (const x of open) if (!done.has(x.call.id)) this.record("pass", this.#row(x, { why: "the model declined (refusal)", by: "model" })); return; }
      messages.push(r);
      if (!r.toolCalls?.length) break;
      for (const t of r.toolCalls) {
        const a = t.arguments || {}, x = byId.get(String(a.signal_id || ""));
        let result;
        if (!x) result = { error: "unknown signal_id" };
        else if (done.has(x.call.id)) result = { error: "already decided" };
        else if (t.name === "pass") { done.add(x.call.id); this.inbox.delete(x.call.id); this.record("pass", this.#row(x, { why: String(a.reason || "").slice(0, 160), by: "model", model: r.model })); result = { ok: true }; }
        else if (t.name === "trade") {
          done.add(x.call.id); this.inbox.delete(x.call.id);
          if (traded) { result = { ok: false, error: "one trade per turn; the next one waits for the cooldown" }; this.record("pass", this.#row(x, { why: "one trade per turn", by: "policy" })); }
          else { result = await this.trade(x, Number(a.usd), String(a.reason || "").slice(0, 160), r.model); traded = traded || !!result.ok; }
        } else result = { error: "unknown tool" };
        messages.push({ role: "tool", name: t.name, toolCallId: t.id, content: JSON.stringify(result) });
      }
    }
    for (const x of open) if (!done.has(x.call.id)) { this.inbox.delete(x.call.id); this.record("pass", this.#row(x, { why: "the model did not act on it this turn", by: "model" })); }
  }
  /** One trade: the policy again, propose() (quote + gate), the venue check, then the queue's auto-accept and the session wallet. */
  async trade(x, usd, reason, model = this.model) {
    const p = this.policy, day = this.#day(), asset = x.call.asset;
    const c = policyCheck(p, day, { asset, usd: usd > 0 ? usd : p.perTradeUsd, now: this.now(), lastTradeAt: this.saved.lastTradeAt });
    if (!c.ok) { this.record("refused", this.#row(x, { why: c.why, by: "policy", model })); return { ok: false, error: c.why }; }
    if (!this.isArmed() || !this.running()) { this.record("refused", this.#row(x, { why: "killed", by: "policy" })); return { ok: false, error: "killed" }; }
    let proposal;
    try { proposal = await this.quote({ asset, side: x.side, usd: c.usd, reason: `Autopilot (${x.call.strategy}): ${reason}`, held: x.held }); }
    catch (e) { this.record("refused", this.#row(x, { why: e.message, by: "desk", model })); return { ok: false, error: e.message }; }
    const v = proposal.verdict, venue = proposal.signal?.venue || proposal.routing?.best?.venue;
    const no = v.action !== "EXECUTE" ? (v.why || []).at(-1) || v.ruleId
      : !p.venues.includes(venue) ? `venue ${venue} is not in the Autopilot's venues (${p.venues.join(", ")})`
      : !v.autoAccept ? `Permissions do not auto-accept ${proposal.signal.kind} on ${venue}; the Autopilot never asks the pad` : null;
    if (no) { this.record("refused", this.#row(x, { why: no, by: v.action !== "EXECUTE" ? "gate" : "policy", venue, model })); return { ok: false, error: no }; }
    this.saved.lastTradeAt = this.now(); this.#save();
    this.record("trade", this.#row(x, { usd: v.sizeUsd, venue, reason, model }));
    const entry = await this.queue(proposal);
    this.flight = entry.id;
    const end = await this.#settle(entry);
    this.flight = null;
    if (end.state === "awaiting") await this.signals.refuse(entry.id, "autopilot.no_pad_questions").catch(() => {}); // never left waiting on the pad
    if (end.state !== "executed") {
      const why = end.setupRequired || end.error || end.ruleId || end.state;
      this.record("failed", this.#row(x, { signalId: entry.id, state: end.state, why, venue }));
      return { ok: false, error: `${end.state}: ${why}` };
    }
    const rc = end.receipt || {};
    day.spentUsd = Math.round((day.spentUsd + Number(rc.usd ?? v.sizeUsd)) * 100) / 100; day.trades++; this.#save();
    const verb = x.side === "buy" ? "bought" : "sold", usdText = `$${Number(rc.usd ?? v.sizeUsd).toFixed(2).replace(/\.00$/, "")}`;
    const text = `Autopilot ${verb} ${usdText} ${x.call.asset}: ${reason}`;
    this.record("filled", this.#row(x, { signalId: entry.id, usd: rc.usd ?? v.sizeUsd, venue: rc.venue || venue, signature: rc.signature, cluster: rc.cluster, reason, model }));
    this.#padNotice({ signalId: entry.id, state: "executed", proposal: end.proposal || proposal, receipt: rc, side: x.side, symbol: x.call.asset,
      sizeUsd: Number(rc.usd ?? v.sizeUsd), venue: rc.venue || venue, source: "session-autopilot", agent: "autopilot", reason }, text);
    this.notify("autopilot", `${text} · ${rc.cluster || ""} ${rc.signature || ""}`.trim(), { pad: false, source: "Autopilot", signature: rc.signature }, `Autopilot ${verb} ${x.call.asset}, ${usdText.slice(1)} dollars.`);
    return { ok: true, signature: rc.signature, usd: rc.usd, venue: rc.venue || venue, cluster: rc.cluster };
  }
  /** The pad's notice for a fill: padlink's autoTrade() (PADFLOWS; firmware shows "Autopilot bought $5 SOL" with the source
   * badge and reason), else, on a desk without it, a reply with the same words. Information only. */
  #padNotice(info, text) {
    if (typeof this.link?.autoTrade === "function") {
      try { this.link.autoTrade(info); return; } catch (e) { this.log(`autopilot: pad notice failed (${e.message}); sending a reply`); }
    }
    for (const peer of this.link?.peers || []) if (peer.device && peer.secure && peer.verified) this.link.send(peer, { type: "reply", headline: "Autopilot", text: text.slice(0, 200) });
  }
  /** Waits for the queue entry to finish: executed, failed, refused or expired (or awaiting: the spoken auto-accept failed). */
  #settle(entry) {
    const final = s => ["executed", "failed", "refused", "expired", "awaiting"].includes(s?.state);
    if (final(entry) && entry.state !== "accepted") return Promise.resolve(entry);
    return new Promise(resolve => {
      const on = e => { if (e.type === "signal" && e.signal?.id === entry.id && final(e.signal)) { done(e.signal); } };
      const done = s => { clearTimeout(t); this.signals.off("event", on); resolve(s); };
      const t = setTimeout(() => done(this.signals.get(entry.id) || { state: "failed", error: "no answer from the executor in 120 s" }), 120_000);
      this.signals.on("event", on);
      const now = this.signals.get(entry.id); if (final(now)) done(now);
    });
  }
}
