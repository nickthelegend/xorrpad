// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The pad's own voice agent, hosted for a browser: the same tools (all of agent-tools.mjs TOOLS, 39 on Dec 16, + executeTool), the same
 * persona and spoken-reply rule, Claude Haiku, with no wallet, no grant and no signing key anywhere in the process.
 *
 * The desk agent calls its tools through desk HTTP routes (request(route, body)). The desk server itself is a
 * single-owner app (one pad, one wallet, one SQLite memory), so this module answers those same routes per browser
 * session from the same desk modules: real Jupiter / Meteora / Phoenix / Jupiter Perps quotes (aggregate.mjs), the real
 * gate (propose.mjs → decide.mjs), real backtests on GeckoTerminal history (backtest.mjs), the Autopilot's real alert
 * engine (agent-desk.mjs, Pyth prices) and the pad's real price-trigger engine (pad-voice-perps.mjs, Jupiter Perps marks).
 *
 * What it refuses, and says so: anything that would sign. A trade ends at a real quote with
 * "On the real pad you'd hold YES; this web pad can't sign." send_to_badge never reaches the owner's badge, hiring a
 * strategy (which pays USDC per signal) is refused, and wallet reads say there is no wallet. Sessions live in memory. */
import { randomBytes } from "node:crypto";
import { TOOLS, executeTool } from "./agent-tools.mjs";
import { assemblePrompt, DEFAULT_PERSONA } from "./persona.mjs";
import { LLM } from "./llm.mjs";
import { AgentDesk } from "./agent-desk.mjs";
import { PerpTriggers } from "./pad-voice-perps.mjs";
import { DEFAULT_LIMITS } from "./memory.mjs";
import { BOOK } from "./strategies.mjs";
import { VoiceConfirm, confirmWord, confirmedSpeech, DEFAULT_CONFIRM_OVER_USD } from "./voice-confirm.mjs";

export const WEB_SIGN = "On the real pad you'd hold YES; this web pad can't sign.";
export const NO_WALLET = "This web pad has no wallet: the real pad's wallet is a key generated on the device, and only the owner's pad reads it.";
// The desk's spoken-reply rule (server.mjs VOICE_RULE), kept word for word, plus what is different on the web.
export const VOICE_RULE = "\n\nThis reply is spoken aloud by the pad. Answer in at most three short sentences of plain speech: no markdown, no lists, no headings. Round prices to cents and name only the venues that matter. Still say plainly when something is a quote and not a fill.";
export const WEB_RULE = `\n\nYou are answering on the web pad: a drawn xorrpad in a visitor's browser at XOR Live. It runs the pad's own tools on live data, but it has no wallet, no on-chain grant and no signing key. Use the tools exactly as you would on the pad: a trade request goes to propose_trade, route_trade or pad_perp (not just route), "turn it on" goes to turn_on_backtest, alerts and price strategies go to their tools. Do not refuse in advance: call the tool and say what it returned. A trade ends at a real quote or a ticket: say "${WEB_SIGN}" and never call anything filled or placed. Alerts and armed strategies last only for this browser session. Do not use send_to_badge: the badge belongs to the pad's owner.`;
export const MAX_ANSWER = 700;
export const TOOL_COUNT = TOOLS.length;
const json = v => JSON.stringify(v, (_k, x) => typeof x === "bigint" ? x.toString() : x);
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

/** Hosted desk state for alerts: the real AgentDesk with nothing written to disk, no wallet and no grant. */
class SessionDesk extends AgentDesk {
  save() { /* sessions live in memory only */ }
}
const NO_GRANT = "this web pad has no on-chain grant (the owner signs one on the real pad)";
const noGrant = () => ({ autopilot: { origin: null }, meta: () => null,
  resolve: async () => { throw new Error(NO_GRANT); }, trader: async () => { throw new Error(NO_GRANT); } });

/** One cached Jupiter Perps mark read shared by every session's price triggers (at most one read per 10 s). */
function sharedMarks(read) {
  let at = 0, hit = null;
  return async () => { if (hit && Date.now() - at < 10_000) return hit; hit = await read(); at = Date.now(); return hit; };
}

function short(v, n = 96) { const s = typeof v === "string" ? v : json(v); return s.length > n ? s.slice(0, n - 1) + "…" : s; }
const usd = n => Number.isFinite(n) ? `$${n >= 100 ? n.toFixed(2) : n >= 1 ? n.toFixed(2) : n.toPrecision(4)}` : "n/a";

/** A tool's result in one short line for the pad screen and the agent log. */
export function summarize(name, r) {
  if (!r || typeof r !== "object") return short(r);
  if (r.error) return `error: ${short(r.error, 110)}`;
  switch (name) {
    case "set_size": return `size ${usd(r.sizeUsd)}${r.cappedBy ? ` (capped at $${r.cappedBy})` : ""}`;
    case "route": return r.best ? `best ${r.best.venue} ${usd(r.best.effectivePrice ?? r.best.price)} · ${r.alternatives?.length || 0} other venues` : `no quote · ${short(r.alternatives?.map(a => `${a.venue}: ${a.error || a.status}`).join("; ") || "", 80)}`;
    case "propose_trade": return `${r.verdict?.action || "?"} ${r.signal?.side || ""} ${r.signal?.symbol || ""} ${usd(r.verdict?.sizeUsd)}${r.routing?.best ? ` via ${r.routing.best.venue}` : ""} · can't sign here`;
    case "xor_status": { const l = r.xorLiveNow || {}; return l.error ? `XOR Live: ${short(l.error, 80)}` : `XOR watching ${l.watching?.length ?? 0} pools · ${l.openCall ? `open call ${l.openCall.symbol}` : "no open call"}`; }
    case "backtest": {
      const ret = r.returnPct, n = r.tradeCount, sym = String(r.symbol || "").replace(/^Crypto\./, "").replace("/USD", "");
      return Number.isFinite(ret) ? `${sym} ${r.strategy || ""} ${ret >= 0 ? "+" : ""}${ret.toFixed(2)}% · ${n ?? "?"} trades${r.winRate != null ? ` · ${Math.round(r.winRate * 100)}% won` : ""}` : short(r, 100);
    }
    case "pad_perp": return r.quote ? `${r.quote.side} ${r.quote.market} $${r.quote.collateralUsd} ${r.quote.leverage}x @ ${usd(r.quote.entryPrice)} · can't sign here` : short(r.detail || r, 100);
    case "pad_perp_when": return `armed ${r.side} ${r.market} $${r.usd} ${r.leverage}x when ${r.when}`;
    case "set_alert": return r.alert ? `alert ${r.alert.asset} ${r.alert.direction || ""} ${r.alert.level ?? r.alert.at ?? ""} · now ${usd(r.nowPrice)}` : short(r);
    case "route_trade": case "buy_trending": {
      const x = r.proposal;
      if (!x) return short(r, 100);
      return `${x.intent?.side || ""} ${x.intent?.asset || ""} $${x.intent?.usd ?? "?"}${x.intent?.leverage > 1 ? ` ${x.intent.leverage}x` : ""} routed to ${x.venue}${x.status === "web-pad" ? " · can't sign here" : ` · ${x.status}: ${short(x.reason || "", 70)}`}`;
    }
    case "turn_on_backtest": return r.started ? `started ${r.bot?.name || "bot"}` : `not started: ${short(r.needs || r.error || "", 90)}`;
    case "xor_record": return `${r.graded} calls graded · ${r.wins} won · ${r.losses} lost${Number.isFinite(r.pnlPct) ? ` · avg ${r.pnlPct.toFixed(2)}%` : ""}`;
    case "trending": return `top: ${(r.pools || []).slice(0, 3).map(x => x.symbol).join(", ") || "none"} · Data by CoinGecko`;
    case "order_book": return (r.rows || []).filter(x => !x.error).slice(0, 2).map(x => `${x.name} ${x.spreadBps != null ? x.spreadBps.toFixed(1) + " bps" : ""}`).join(" · ") || short(r);
  }
  for (const k of ["say", "text", "note", "detail", "headline"]) if (typeof r[k] === "string") return short(r[k], 110);
  return short(r, 100);
}

/** Per-IP and global sliding-window limits. limits: [[windowMs, max], ...]. */
export class Limiter {
  constructor({ perIp = [[60_000, 5], [3_600_000, 30]], global = [[60_000, 30], [86_400_000, 400]] } = {}) {
    Object.assign(this, { perIp, global }); this.hits = new Map(); this.all = [];
  }
  /** Returns null when allowed (and counts it), or { retryAfterS, scope } when not. */
  take(ip, now = Date.now()) {
    const longest = w => Math.max(...w.map(([ms]) => ms));
    const mine = (this.hits.get(ip) || []).filter(t => now - t < longest(this.perIp));
    this.all = this.all.filter(t => now - t < longest(this.global));
    for (const [scope, list, rules] of [["you", mine, this.perIp], ["everyone", this.all, this.global]])
      for (const [ms, max] of rules) {
        const inWindow = list.filter(t => now - t < ms);
        if (inWindow.length >= max) return { scope, retryAfterS: Math.max(1, Math.ceil((ms - (inWindow.length ? now - inWindow[0] : 0)) / 1000)) };
      }
    mine.push(now); this.all.push(now); this.hits.set(ip, mine);
    if (this.hits.size > 5000) for (const [k, v] of this.hits) if (!v.some(t => now - t < longest(this.perIp))) this.hits.delete(k);
    return null;
  }
}

export class HostedPad {
  /** llm: an LLM (Claude Haiku); xorLiveUrl: XOR Live for xor_status; maxSessions, idleMs. */
  constructor({ llm, xorLiveUrl = "http://xor-live:8080", maxSessions = 300, idleMs = 30 * 60_000, tickSec = 20, log = () => {} } = {}) {
    Object.assign(this, { llm, xorLiveUrl: xorLiveUrl.replace(/\/+$/, ""), maxSessions, idleMs, tickSec, log });
    this.sessions = new Map();
    this.backtests = Promise.resolve(); this.jobs = new Map(); this.backtestWaitMs = 90_000;
    this.marks = sharedMarks(async () => (await import("./chains/jupperps.mjs")).perpMarkets());
    this.sweeper = setInterval(() => this.sweep(), 60_000); this.sweeper.unref?.();
  }
  stop() { clearInterval(this.sweeper); for (const id of [...this.sessions.keys()]) this.drop(id); }

  // ── sessions ────────────────────────────────────────────────────────────────────────────────
  create(ip = "") {
    if (this.sessions.size >= this.maxSessions) this.sweep(true);
    if (this.sessions.size >= this.maxSessions) fail("The web pad is full right now; try again in a few minutes", 503);
    const id = randomBytes(16).toString("hex"), s = { id, ip, created: Date.now(), seen: Date.now(), sizeUsd: 50, messages: [], notes: [], signals: new Map(), busy: false, turns: 0 };
    const note = (kind, text, extra = {}) => { s.notes.unshift({ id: randomBytes(4).toString("hex"), at: new Date().toISOString(), kind, text, ...extra }); s.notes.length = Math.min(s.notes.length, 30); };
    s.note = note;
    s.desk = new SessionDesk({ grants: noGrant, dir: `/nonexistent/xorr-web-pad/${id}`, tickSec: this.tickSec,
      wallet: { info: async () => { throw new Error(NO_WALLET); } }, publish: () => {}, speak: async () => {} });
    // AgentDesk.notify keeps the note in its own state; mirror alerts onto the session's screen feed.
    const notify = s.desk.notify.bind(s.desk);
    s.desk.notify = (kind, text, extra = {}, speech = null) => { note(kind, text); return notify(kind, text, { ...extra, pad: false }, speech); };
    const link = { killed: new Set(), sessionPeer: () => { throw new Error(`${WEB_SIGN} On the real pad this ticket would be on the screen now.`); } };
    s.triggers = new PerpTriggers(link, { marks: this.marks, poll: 15_000, onFire: async f => {
      let quote = null;
      try { quote = await (await import("./chains/jupperps.mjs")).perpQuote({ market: f.market, side: f.side, usd: f.usd, leverage: f.leverage }); } catch { /* the note says the mark only */ }
      note("trigger", `${f.market} hit $${f.mark.toFixed(2)}: ${f.side} $${f.usd} at ${f.leverage}x${quote ? ` would enter at $${quote.entryPrice.toFixed(2)} on Jupiter Perps` : ""}. ${WEB_SIGN}`,
        { ticket: { title: `${f.side.toUpperCase()} ${f.market} $${f.usd} ${f.leverage}x`, lines: [`trigger ${f.when}, mark $${f.mark.toFixed(2)}`, quote ? `entry $${quote.entryPrice.toFixed(2)} · fee $${(quote.fee ?? 0).toFixed(2)}` : "quote unavailable"] } });
    } });
    // Spoken confirm before big trades (voice-confirm.mjs), one per session: held until "yes", the YES key, or 60 s.
    s.confirmOverUsd = DEFAULT_CONFIRM_OVER_USD;
    s.confirm = new VoiceConfirm({ threshold: () => s.confirmOverUsd,
      onExpire: h => note("confirm", `No answer in a minute, so I dropped the ${h.trade.asset} trade. Nothing was sent.`) });
    this.sessions.set(id, s);
    return s;
  }
  get(id) {
    const s = typeof id === "string" ? this.sessions.get(id) : null;
    if (!s) fail("Session expired: reload the page", 404);
    s.seen = Date.now();
    return s;
  }
  drop(id) { const s = this.sessions.get(id); if (!s) return; s.confirm.cancel("session ended"); s.desk.stop(); s.triggers.stop(); this.sessions.delete(id); }
  sweep(force = false) {
    const now = Date.now(), byAge = [...this.sessions.values()].sort((a, b) => a.seen - b.seen);
    for (const s of byAge) if (now - s.seen > this.idleMs) this.drop(s.id);
    if (force && this.sessions.size >= this.maxSessions) for (const s of byAge.slice(0, Math.ceil(this.maxSessions / 10))) if (!s.busy) this.drop(s.id);
  }
  view(s) {
    const st = s.desk.status();
    return { sizeUsd: s.sizeUsd, confirmOverUsd: s.confirmOverUsd, confirm: this.held(s), alerts: st.alerts.filter(a => a.status === "active").map(a => ({ id: a.id, asset: a.asset, kind: a.kind, direction: a.direction, level: a.level, at: a.at })),
      triggers: s.triggers.armed(), notes: s.notes.slice(0, 12) };
  }
  kill(s) {
    const alerts = s.desk.state.alerts.filter(a => a.status === "active");
    for (const a of alerts) Object.assign(a, { status: "cancelled", cancelledBy: "KILL" });
    s.desk.kill("KILL");
    const { cancelled } = s.triggers.cancel(null);
    s.note("kill", `KILL: ${alerts.length} alerts and ${cancelled} armed strategies cancelled in this session.`);
    return { alerts: alerts.length, strategies: cancelled };
  }

  brief(s) {
    return { limits: { ...DEFAULT_LIMITS, allow: [...new Set([...DEFAULT_LIMITS.allow, "SOL", "BTC", "ETH", "JUP", "BONK", "WIF", "USDC"])] },
      spent_today: 0, journal_recent: [], rules: [], positions: {}, baton: { sizeUsd: s.sizeUsd },
      webPad: { wallet: null, grant: null, signing: false } };
  }

  // ── the desk routes the tools call ──────────────────────────────────────────────────────────
  async xorLiveNow() {
    const r = await fetch(`${this.xorLiveUrl}/api/live`, { signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error(`XOR Live answered ${r.status}`);
    const l = await r.json();
    return { at: l.at, attribution: l.attribution?.text || "Data by CoinGecko",
      scan: l.scan && { at: l.scan.at, poolsRead: l.scan.discovered, passedScreen: l.scan.passed, nextScanInSeconds: l.nextScanInSeconds },
      stream: l.stream && { live: !!l.stream.ready, pools: l.stream.pools, tradesHeard: l.stream.trades, error: l.stream.error },
      watching: (l.pools || []).slice(0, 8).map(p => ({ symbol: p.symbol, dex: p.dex, survivor: !!p.survivor,
        last60s: p.live60s && { trades: p.live60s.trades, buyUsd: p.live60s.buyUsd, sellUsd: p.live60s.sellUsd, buyers: p.live60s.buyers, sellers: p.live60s.sellers } })),
      decisions: (l.agent || []).slice(0, 3).map(a => ({ at: a.at, trigger: a.trigger, outcome: a.outcome })),
      openCall: l.openCall && { id: l.openCall.id, symbol: l.openCall.symbol, reason: l.openCall.reason, usd: l.openCall.usd, priceUsd: l.openCall.priceUsd, expiresAt: l.openCall.exp },
      positions: (l.positions || []).slice(0, 5) };
  }
  async request(s, route, body) {
    const url = new URL(route, "http://web-pad.local"), p = url.pathname, q = Object.fromEntries(url.searchParams);
    switch (p) {
      case "/route": return (await import("./aggregate.mjs")).route(q);
      case "/size": {
        const asked = Number(body?.usd);
        if (!Number.isFinite(asked) || asked <= 0) fail("body must be {usd:<positive number>}");
        const cap = this.brief(s).limits.max_trade_usd, sizeUsd = Math.min(Math.round(asked * 100) / 100, cap);
        s.sizeUsd = sizeUsd;
        return { sizeUsd, asked, cappedBy: sizeUsd < asked ? cap : null, scope: "this browser session" };
      }
      case "/longtail": return { enabled: false, capUsd: null, plan: "the web pad follows XOR Live; the desk's own scan runs on the owner's Mac", attribution: "Data by CoinGecko", xorLive: this.xorLiveUrl, last: null, calls: [] };
      case "/longtail/xor/live": return this.xorLiveNow();
      case "/longtail/look": {
        const now = await this.xorLiveNow();
        return { ok: false, webPad: true, note: `XOR Live scans by itself every 5 minutes (next in ${now.scan?.nextScanInSeconds ?? "?"} s); a scan on demand belongs to the owner's desk. Here is what it sees now.`, now };
      }
      case "/longtail/xor": {
        const now = await this.xorLiveNow();
        if (!now.openCall) return { ok: false, call: null, note: "XOR Live has no open call right now: it passed on everything it read." };
        return { ok: false, call: now.openCall, webPad: true, note: `XOR's call: buy $${now.openCall.usd} of ${now.openCall.symbol}. ${WEB_SIGN}`,
          ticket: { title: `BUY ${now.openCall.symbol} $${now.openCall.usd}`, lines: [short(now.openCall.reason, 90), "XOR Live call · Data by CoinGecko"] } };
      }
      case "/autopilot/tool": {
        const { name, arguments: args = {} } = body || {};
        if (name === "route_trade") {
          const out = await s.desk.tool(name, args, `web ${name}`), pr = out.proposal;
          if (pr && /no open grant/.test(pr.reason || "")) {
            pr.reason = `routed to ${pr.venue} (${pr.basis || "best venue"}). ${WEB_SIGN} On the real pad this becomes a pad-signed proposal inside the owner's grant.`;
            pr.status = "web-pad";
            out.ticket = { title: `${String(args.side).toUpperCase()} ${String(args.asset).toUpperCase()} $${args.usd}${args.leverage > 1 ? ` ${args.leverage}x` : ""}`, lines: [`venue ${pr.venue}`, short(pr.basis || "", 80)] };
            // A spot ticket ends at a real quote, as on the desk ("Buy ten dollars of SOL" said "no live SOL quote came
            // back" on Dec 16: the grant route builds the order but does not price it). A failed quote says why.
            if ((!args.kind || args.kind === "spot") && ["buy", "sell"].includes(args.side)) {
              try {
                const q = await (await import("./aggregate.mjs")).route({ kind: "spot", market: args.mint || String(args.asset), side: args.side, size: args.usd });
                const b = q?.best;
                if (b && Number.isFinite(b.price)) {
                  out.quote = { venue: b.venue, price: b.price, fees: b.fees ?? null, network: b.network ?? null, note: "a quote, not a fill" };
                  out.ticket.lines = [`best ${b.venue} ${usd(b.price)}`, ...out.ticket.lines].slice(0, 2);
                } else out.quote = { error: q?.error || "no venue quoted it" };
              } catch (e) { out.quote = { error: e.message }; }
            }
          }
          return out;
        }
        return s.desk.tool(name, args, `web ${name}`);
      }
      case "/books/compare": {
        const { route: books } = await import("./books/routes.mjs");
        let out; await books(url, (_code, b) => { out = b; }, {}); return out;
      }
      case "/signals": {
        const { propose } = await import("./propose.mjs");
        // The desk's own /signals mapping (server.mjs), minus the outcome-close branch (there is no wallet to close from).
        const kind = body.kind || "spot", side = String(body.side || "").toUpperCase();
        const signal = { agent: "agent", kind, side: kind === "predict" ? "BUY" : side, symbol: kind === "predict" ? `pmamm:${body.market}:${side.toLowerCase()}` : body.market,
          market: body.market, manualConfirmation: true, source: "agent-proposal", outcomeSide: kind === "predict" ? side.toLowerCase() : undefined,
          sizeUsd: Number(body.size), leverage: Number(body.leverage ?? 1), reason: body.reason || "agent propose tool" };
        const proposal = await propose(signal, this.brief(s));
        const id = `web-${randomBytes(4).toString("hex")}`;
        s.signals.set(id, { id, state: proposal.verdict.action === "EXECUTE" ? "web-pad" : "refused", ruleId: proposal.verdict.ruleId, proposal });
        return { signalId: id, signalState: proposal.verdict.action === "EXECUTE" ? `quote only: ${WEB_SIGN}` : "refused", signal: proposal.signal, verdict: proposal.verdict, routing: proposal.routing };
      }
      case "/portfolio": case "/pad/venue-owner": case "/pad/perp-positions": return { owner: null, wallet: null, note: NO_WALLET };
      case "/pad": return { sizeUsd: s.sizeUsd };
      case "/agent/settings": {
        const v = Number(body?.confirmOverUsd);
        if (!Number.isFinite(v) || v < 0 || v > 1000) fail("confirmOverUsd must be $0 to $1,000");
        s.confirmOverUsd = Math.round(v * 100) / 100;
        return { confirmOverUsd: s.confirmOverUsd, scope: "this browser session" };
      }
      case "/perps/positions": {
        if (!q.authority) return { positions: [], note: NO_WALLET + " Give an owner address to read its Phoenix positions." };
        return { positions: await (await import("./chains/phoenix.mjs")).positions(q.authority, q), cluster: "mainnet-beta" };
      }
      case "/pm/positions": {
        if (!q.owner) return { positions: [], note: NO_WALLET + " Give an owner address to read its pm-AMM shares." };
        return { positions: await (await import("./chains/pmamm.mjs")).positions(q.owner), cluster: "devnet" };
      }
      case "/pm/markets": return { markets: await (await import("./chains/pmamm.mjs")).markets(), cluster: "devnet" };
      case "/pm/stats": { const [{ keeperStats }, { keeperCreator }] = await Promise.all([import("./pmamm-stats.mjs"), import("./keeper-read.mjs")]); return keeperStats(await keeperCreator()); }
      case "/autopilot/strategies": return { listings: [], text: `The strategy market lives on the owner's desk; this web pad has no listings. The book you can backtest here: ${Object.keys(BOOK).join(", ")}.` };
      case "/autopilot/strategies/mine": return { hires: [], bots: [], text: "No hires and no running bots in this web session." };
      // Hiring is not a pad-signed ticket (the owner's desk pays each signal), so no "hold YES" line here.
      case "/autopilot/strategies/hire": fail("Hiring pays the author USDC per signal from the owner's wallet; this web pad has no wallet, so it hires nothing.", 403);
      case "/pad/perp-ticket": {
        const o = { market: String(body.market || "SOL").toUpperCase(), side: body.side, usd: Math.round(Number(body.usd ?? s.sizeUsd)), leverage: Math.round(Number(body.leverage ?? 2)), operation: body.operation || "open" };
        if (o.operation !== "open") return { ok: false, detail: `${NO_WALLET} There is no position to close. ${WEB_SIGN}` };
        if (!(o.usd >= 10 && o.usd <= 1000)) fail("Collateral must be $10 to $1,000 (Jupiter Perps minimum is $10)");
        const quote = await (await import("./chains/jupperps.mjs")).perpQuote(o);
        return { ok: false, ticket: { title: `${o.side.toUpperCase()} ${o.market} $${o.usd} ${o.leverage}x`, lines: [`entry $${quote.entryPrice.toFixed(2)} · notional $${quote.notionalUsd.toFixed(2)}`, `fee $${(quote.fee ?? 0).toFixed(2)} · Jupiter Perps`] },
          quote: { market: quote.market, side: quote.side, collateralUsd: quote.collateralUsd, leverage: quote.leverage, notionalUsd: quote.notionalUsd, entryPrice: quote.entryPrice, fee: quote.fee, priceImpactPct: quote.priceImpactPct, borrowRateHourly: quote.borrowRateHourly, quoteBasis: quote.quoteBasis },
          detail: `Real Jupiter Perps quote. ${WEB_SIGN} On the real pad the ticket waits for a 3.8 s YES hold.` };
      }
      case "/pad/perp-triggers": {
        if (!body) return { armed: s.triggers.armed() };
        if (body.cancel) return s.triggers.cancel(body.cancel === "all" ? null : body.cancel);
        const t = s.triggers.add({ ...body, usd: body.usd ?? s.sizeUsd });
        return { ...t, note: `Armed for this browser session. When it fires the web pad shows the ticket and a real quote. ${WEB_SIGN}` };
      }
      case "/backtest": case "/backtest/predict": {
        // One backtest at a time across all sessions (they read a lot of history, and GeckoTerminal rate-limits the
        // server's IP). A run keeps going after the turn stops waiting, and the same question then answers from it.
        // "Ask again" asks with a newer "to": the same question within the hour is the same run.
        const hour = t => Number.isFinite(t) ? Math.floor(t / 3600) : t;
        const key = p + JSON.stringify({ ...body, from: hour(body?.from), to: hour(body?.to) }), now = Date.now();
        for (const [k, j] of this.jobs) if (now - j.at > 15 * 60_000) this.jobs.delete(k);
        let job = this.jobs.get(key);
        if (!job || job.failed) {
          const run = this.backtests.then(async () => p === "/backtest" ? (await import("./backtest.mjs")).backtest(body) : (await import("./prediction-backtest.mjs")).predictionBacktest(body));
          job = { at: now, run }; run.catch(() => { job.failed = true; });
          this.backtests = run.catch(() => {}); this.jobs.set(key, job);
        }
        const waited = await Promise.race([job.run.then(r => ({ r })), new Promise(r => setTimeout(() => r(null), this.backtestWaitMs).unref?.())]);
        if (!waited) fail("The backtest is still reading real history (a cold run takes 1 to 3 minutes; GeckoTerminal rate-limits). It keeps running: ask the same question again in a minute.", 504);
        return trimBacktest(waited.r, body);
      }
    }
    fail(`the web pad doesn't serve ${p}`, 404);
  }

  /** One tool call the way the desk would make it, with the web pad's refusals in front. */
  async tool(s, name, args, transcript = []) {
    if (name === "send_to_badge") return { sent: false, error: "The web pad can't send to a badge: the badge belongs to the pad's owner and signs with their phone wallet." };
    // Rules and bots trade inside a grant, or raise calls on the owner's pad (agent-desk signal mode): the web pad has neither.
    if (name === "add_rule" || name === "attach_strategy") throw new Error(`${NO_GRANT}: sign a grant that includes it first`);
    // The session Autopilot trades with the desk's session wallet: the web pad has no wallet, so it has no Autopilot.
    if (name === "autopilot_session") throw new Error("this web pad has no wallet, so it has no Autopilot: the session Autopilot runs on the owner's desk");
    const request = async (route, body) => {
      try { return await this.request(s, route, body); }
      catch (e) { throw Object.assign(new Error(e.message), { status: e.status }); }
    };
    // The transcript lets "turn it on" find the last backtest (s.backtestTrail keeps it across turns).
    const out = await executeTool(name, args, { request, signals: s.signals, confirm: s.confirm, device: s.id, transcript: [...(s.backtestTrail || []), ...transcript] });
    // The desk's propose_trade answer is trimmed to the decision; the web pad also draws its ticket.
    if (name === "propose_trade" && out?.verdict?.action === "EXECUTE" && out.routing?.best)
      return { ...out, ticket: { title: `${out.signal.side} ${out.signal.symbol} $${out.verdict.sizeUsd}`, lines: [`${out.routing.best.venue} · ${out.routing.best.network}`, `price ${usd(out.routing.best.price)}`] } };
    // A plain quote is drawn as a ticket too, the way the pad shows the best venue before a YES.
    if (name === "route" && out?.best)
      return { ...out, ticket: { title: `${String(args.side).toUpperCase()} ${String(out.market).toUpperCase()} ${args.size}${out.sizeUnit === "USD collateral" || out.sizeUnit === "USDC" ? " USD" : ""}${out.leverage > 1 ? ` ${out.leverage}x` : ""} · QUOTE`, lines: [`best ${out.best.venue} ${usd(out.best.effectivePrice ?? out.best.price)}`, `${out.alternatives?.length || 0} other venues compared`] } };
    return out;
  }

  /** Yes on a held trade (spoken, typed, or the YES key): run it as it was asked, then say what came back. */
  async confirmHeld(s) {
    let out;
    try { out = await s.confirm.confirm(); } catch (e) { return { text: "Nothing is waiting for a yes.", ticket: null, tools: [] }; }
    const t0 = Date.now(), result = await Promise.resolve(out.result).catch(e => ({ error: e.message })), h = out.held;
    const text = result?.error ? confirmedSpeech(h, result) : `OK: ${summarize(h.name, result).replace(/ · can't sign here$/, "")}. ${WEB_SIGN}`;
    return { text, tools: [{ name: h.name, args: h.args, ok: !result?.error, short: summarize(h.name, result), ms: Date.now() - t0, confirmed: h.id }],
      ticket: result?.error ? null : { title: `${h.trade.side.toUpperCase()} ${h.trade.asset} $${h.trade.usd}${h.trade.leverage > 1 ? ` ${h.trade.leverage}x` : ""}`, lines: ["your yes · quote only", "this web pad can't sign"] } };
  }
  /** The YES / NO keys while a trade waits for a yes; null when nothing waits. */
  async answerHeld(s, yes) {
    if (!s.confirm.pending()) return null;
    if (yes) return this.confirmHeld(s);
    const h = s.confirm.cancel("cancelled");
    return { text: `Cancelled. Nothing was sent for ${h.trade.asset}.`, tools: [], ticket: null };
  }
  /** Keep the conversation (with its tool calls) for the next turn: whole turns only, at most ~40k characters. */
  remember(s, transcript) {
    let keep = transcript.slice(-40);
    const starts = () => keep.findIndex(m => m.role === "user" && typeof m.content === "string");
    keep = keep.slice(Math.max(0, starts()));
    while (keep.length && json(keep).length > 40_000) { const next = keep.findIndex((m, i) => i > 0 && m.role === "user" && typeof m.content === "string"); keep = next > 0 ? keep.slice(next) : []; }
    s.messages = keep;
  }

  /** One turn of the pad's agent, the way the desk runs a voice turn (server.mjs voiceAnswer): a trade held for a
   * spoken yes is answered first, then the agent loop (agent.mjs) with the session's history and the confirm gate. */
  async turn(s, message, { heard = false } = {}) {
    if (typeof message !== "string" || !message.trim()) fail("Say or type a question");
    if (message.length > 500) fail("Keep the question under 500 characters");
    if (s.busy) fail("The pad is still answering your last question", 409);
    s.busy = true; s.turns++;
    const done = out => ({ ...out, model: this.llm?.config?.model, heard: heard ? message : undefined, confirm: this.held(s), session: this.view(s) });
    try {
      message = message.trim();
      let dropped = "";
      if (s.confirm.pending()) {
        const word = confirmWord(message);
        if (word) {
          const out = await this.answerHeld(s, word === "yes");
          this.remember(s, [...s.messages, { role: "user", content: message }, { role: "assistant", content: out.text }]);
          return done(out);
        }
        const h = s.confirm.cancel("dropped");
        dropped = `I dropped the unconfirmed ${h.trade.asset} trade. `;
      }
      const system = assemblePrompt({ persona: DEFAULT_PERSONA, brief: this.brief(s) }) + VOICE_RULE + WEB_RULE +
        `\n\nNow: ${new Date().toISOString()} (unix ${Math.floor(Date.now() / 1000)} seconds).`;
      const transcript = [...s.messages, { role: "user", content: message }], tools = [], before = s.confirm.pending(), started = Date.now();
      // This turn's thinking blocks go back to Claude unchanged (llm.mjs); earlier turns are rebuilt from text and tools.
      const thinkingFrom = s.messages.length;
      let text = null, calls = 0, tickets = [];
      for (let round = 0; round < 5 && text === null; round++) {
        const response = await this.llm.chat({ messages: transcript, system, tools: TOOLS, thinkingFrom });
        transcript.push(response);
        if (!response.toolCalls?.length) { text = response.content; break; }
        for (const call of response.toolCalls) {
          const t0 = Date.now(); let result, isError = false;
          try {
            if (++calls > 10) throw new Error("tool call limit for one web turn reached");
            if (Date.now() - started > 150_000) throw new Error("time limit for one web turn reached: answer with what you have");
            result = await this.tool(s, call.name, call.arguments, transcript);
          } catch (e) { result = { error: e.message }; isError = true; }
          if (call.name === "backtest" && !result?.error)
            s.backtestTrail = [{ role: "assistant", content: "", toolCalls: [call] },
              { role: "tool", name: call.name, toolCallId: call.id, content: json({ symbol: result.symbol, strategy: result.strategy, venue: result.venue, returnPct: result.returnPct, tradeCount: result.tradeCount }) }];
          if (result?.ticket) tickets.push(result.ticket);
          let content = json(result);
          if (content.length > 16_000) content = content.slice(0, 16_000) + "…(truncated)";
          transcript.push({ role: "tool", name: call.name, toolCallId: call.id, content, ...(isError ? { isError } : {}) });
          tools.push({ name: call.name, args: call.arguments, ok: !result?.error, short: result?.held ? `held for a yes: ${short(result.say, 90)}` : summarize(call.name, result), ms: Date.now() - t0 });
        }
      }
      if (text === null) fail("The agent used every round without answering; ask a narrower question", 502);
      text = String(text || "").trim() || "I have nothing to add, ser.";
      if (text.length > MAX_ANSWER) text = text.slice(0, MAX_ANSWER).replace(/\s+\S*$/, "") + "…";
      // A trade held on this turn is said back exactly, whatever the model wrapped around it (as on the pad).
      const held = s.confirm.pending();
      if (held && held !== before) text = held.say;
      text = dropped + text;
      // What was said replaces the model's last message (one assistant turn, not two in a row).
      const last = transcript.at(-1);
      if (last?.role === "assistant" && !last.toolCalls?.length) transcript[transcript.length - 1] = { role: "assistant", content: text };
      else transcript.push({ role: "assistant", content: text });
      this.remember(s, transcript);
      return done({ text, tools, ticket: held && held !== before ? null : tickets.at(-1) || null });
    } finally { s.busy = false; }
  }
  held(s) {
    const h = s.confirm.pending();
    return h ? { id: h.id, say: h.say, headline: h.headline, tool: h.name, trade: h.trade, expiresAt: new Date(h.expiresAt).toISOString() } : null;
  }
}

/** A backtest result is large (every trade); the model needs the totals and a few trades. */
function trimBacktest(r, input) {
  if (!r || typeof r !== "object") return r;
  const keep = { ...r };
  for (const k of ["trades", "equityCurve", "equity", "candles", "curve", "fills"]) if (Array.isArray(keep[k]) && keep[k].length > 6) keep[k] = [...keep[k].slice(0, 3), `…${keep[k].length - 6} more…`, ...keep[k].slice(-3)];
  if (Array.isArray(keep.results)) keep.results = keep.results.map(x => trimBacktest(x, input));
  keep.symbol ??= input?.symbol; keep.strategy ??= input?.strategy;
  return keep;
}
