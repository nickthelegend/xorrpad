// MIT · Copyright (c) 2026 Nivesh Gajengi
/** XOR Live: the XOR agent, hosted. One brain for two pieces of hardware (the xorrpad and the Breakpoint badge).
 *
 *   Scan     every SCAN_EVERY_S the desk's own long-tail scout reads CoinGecko's on-chain API (trending + new Solana
 *            pools, the screen, hourly OHLCV, token info, Solana mint reads, a Jupiter quote).
 *   Watch    the survivors and the best deep-read pools go on CoinGecko's WebSocket (OnchainTrade): every swap on those
 *            pools arrives within seconds, with its side, size in USD, price and the trader's wallet.
 *   Decide   Claude (Haiku) runs a tool loop: survivors, live tape, minute candles, top holders. It calls ONE small buy
 *            or passes. It wakes after each scan and whenever a watched pool's last minute of live trades turns.
 *   Take     the call goes to the pad (hold YES) and the badge (SELECT; its server's built-in wallet signs). Fills come back; XOR then
 *            grades the position live from the same trade stream.
 *
 * Guardrails: the model may only call a pool that survived every check; every number in its reason must be one its
 * tools returned (otherwise the reason is rebuilt from the numbers); one open call at a time; nothing signs here. */
import { Scout } from "../../desk/main/longtail/scout.mjs";
import { CoinGecko, ATTRIBUTION } from "../../desk/main/longtail/coingecko.mjs";
import { card, numbersOk, ruleReason } from "../../desk/main/longtail/calls.mjs";
import { plainSpeech, speechProblems, sayUsd } from "../../desk/main/spoken.mjs";
import { randomBytes } from "node:crypto";

const round = (v, d = 2) => (Number.isFinite(v) ? Number(v.toFixed(d)) : null);
/** Calls are graded GRADE_MIN minutes after they are made; a move inside ±1% is flat. */
export const GRADE_MIN = 30;
export const result = p => (p >= 1 ? "win" : p <= -1 ? "loss" : "flat");
export const kusd = v => !Number.isFinite(v) ? "?" : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}k` : v < 10 ? v.toFixed(2) : `${Math.round(v)}`; // dust trades show cents, not "$0"
const pct = v => (Number.isFinite(v) ? `${v >= 0 ? "+" : ""}${v.toFixed(1)}%` : "?");

/** Live flow of one pool over the last `sec` seconds of CoinGecko trades. */
export function flow(trades, sec = 60, now = Date.now()) {
  const w = trades.filter(t => now - t.t <= sec * 1000);
  const buys = w.filter(t => t.s === "b"), sells = w.filter(t => t.s === "s");
  const sum = a => a.reduce((s, t) => s + t.usd, 0);
  const prices = w.filter(t => t.px > 0).sort((a, b) => a.t - b.t);
  return { seconds: sec, trades: w.length, buys: buys.length, sells: sells.length, buyUsd: round(sum(buys), 0), sellUsd: round(sum(sells), 0),
    buyers: new Set(buys.map(t => t.who)).size, sellers: new Set(sells.map(t => t.who)).size,
    biggestBuyUsd: round(Math.max(0, ...buys.map(t => t.usd)), 0),
    changePct: prices.length > 1 ? round((prices.at(-1).px / prices[0].px - 1) * 100, 2) : null };
}

export const SYSTEM = `You are XOR, the trading agent that lives on two pieces of hardware: the xorrpad (a trading pad with a YES key) and the Solana Breakpoint badge.
You read Solana's long tail for your owner through CoinGecko and you say no to almost everything.
Tools give you: the pools that survived the scout's rules (numbers from CoinGecko's on-chain API, Solana RPC and Jupiter), each pool's LIVE trade tape from CoinGecko's WebSocket (every swap with side, USD size and wallet), minute candles and top holders.
Look before you call: read the live tape of anything you consider. Prefer two-sided flow with more distinct buyers than sellers, a deep pool, a pullback inside an uptrend and revoked authorities. Distrust one wallet doing all the buying, vertical minutes and thin tapes.
Finish with exactly one of call_trade or pass. The reason is spoken aloud: at most 22 words, plain English, no addresses, and only numbers your tools returned.`;

export const TOOLS = [
  { name: "survivors", description: "The pools that passed every scout check in the latest CoinGecko scan, with their numbers and the last minute of live trades.", parameters: { type: "object", properties: {} } },
  { name: "live_tape", description: "Live trades on one pool from CoinGecko's WebSocket: the last 20 swaps and the flow over the last 60 s and 5 min.", parameters: { type: "object", properties: { pool: { type: "string" } }, required: ["pool"] } },
  { name: "minute_candles", description: "CoinGecko on-chain OHLCV for the pool, 1-minute candles for the last 30 minutes.", parameters: { type: "object", properties: { pool: { type: "string" } }, required: ["pool"] } },
  { name: "top_holders", description: "CoinGecko's top 10 holders of the pool's token (Analyst plan) and their share of supply.", parameters: { type: "object", properties: { pool: { type: "string" } }, required: ["pool"] } },
  { name: "call_trade", description: "Call one small buy of one surviving pool. The owner still has to hold YES on the pad or scan the QR on the badge; nothing trades without them.", parameters: { type: "object", properties: { pool: { type: "string" }, reason: { type: "string" }, conviction: { type: "integer", minimum: 1, maximum: 5 } }, required: ["pool", "reason", "conviction"] } },
  { name: "pass", description: "Call nothing now.", parameters: { type: "object", properties: { reason: { type: "string" } }, required: ["reason"] } },
];
const ASK_SYSTEM = `You are XOR, the trading agent on the xorrpad and the Solana Breakpoint badge. Answer the owner's question in at most 45 spoken words, plain English, no addresses. Use your tools for any number; never invent one. You cannot trade from a question: trades come only as calls the owner confirms.`;
const ASK_TOOLS = TOOLS.filter(t => !["call_trade", "pass"].includes(t.name)).concat([
  { name: "open_call_and_positions", description: "XOR's open call and the positions taken from its calls, graded live.", parameters: { type: "object", properties: {} } },
]);

export class XorLive {
  /** tapePools: how many pools the WebSocket watches when few survive (the hottest rejected trending pools fill the rest, for
   * the tape only). Every trade on a watched pool is one WebSocket message, and CoinGecko charges 0.1 credit per message. */
  constructor({ llm, usd = 5, callTtlS = 600, agentGapS = 120, tapePools = 8, publish = () => {}, readRpc, log = console.log } = {}) {
    Object.assign(this, { llm, usd, callTtlS, agentGapS, tapePools, publish, log });
    this.cg = new CoinGecko({ log: m => this.log(`[cg] ${m}`) });
    this.scout = new Scout({ cg: this.cg, readRpc });
    this.pools = new Map();          // CoinGecko pool address -> { address, name, sym, mint, dex, survivor, deep, trades[] }
    this.scan = null; this.calls = []; this.positions = []; this.agentLog = []; this.lastAgentAt = 0; this.busy = null;
  }
  get openCall() { const c = this.calls[0]; return c && c.state === "open" && Date.parse(c.expiresAt) > Date.now() ? c : null; }

  /** One CoinGecko scan. Returns the pool addresses to watch on the WebSocket. */
  async runScan() {
    const t0 = Date.now(), s = await this.scout.scan({ usd: this.usd });
    const rejectedBy = {};
    for (const r of s.rejected) for (const f of r.failed) rejectedBy[f] = (rejectedBy[f] || 0) + 1;
    const keep = new Set();
    for (const d of s.deep) {
      const a = d.pool.address, prev = this.pools.get(a);
      this.pools.set(a, { address: a, name: d.pool.name, sym: card(d).ticker, mint: d.token.mint, base: d.token.mint === d.pool.baseMint, dex: d.pool.dex,
        survivor: !!d.pass, deep: d, trades: prev?.trades || [] });
      keep.add(a);
    }
    // Keep the tape alive when few pools pass: also watch the hottest trending pools that failed the screen (tape only).
    for (const r of s.rejected.filter(r => r.list === "trending").slice(0, Math.max(0, this.tapePools - keep.size))) {
      const prev = this.pools.get(r.address), sym = String(r.name || "").split(" / ")[0].replace(/^\$/, "").toUpperCase().slice(0, 10);
      this.pools.set(r.address, { address: r.address, name: r.name, sym, mint: null, base: true, dex: r.dex, survivor: false, deep: { failed: r.failed, pool: { page: `https://www.geckoterminal.com/solana/pools/${r.address}` } }, trades: prev?.trades || [] });
      keep.add(r.address);
    }
    for (const c of [this.openCall, ...this.positions.filter(p => p.open)].filter(Boolean)) keep.add(c.cgPool);
    for (const a of [...this.pools.keys()]) if (!keep.has(a)) this.pools.delete(a);
    this.scan = { at: s.at, ms: Date.now() - t0, plan: s.plan, discovered: s.discovered, passed: s.passed, rejectedBy, source: s.source,
      deep: s.deep.map(d => ({ pool: d.pool.address, name: d.pool.name, dex: d.pool.dex, page: d.pool.page, pass: d.pass, failed: d.failed, unchecked: d.unchecked,
        checks: d.checks, candles: d.candles ? { ...d.candles } : null, route: d.route || null, liquidityUsd: d.pool.liquidityUsd, volume24hUsd: d.pool.volumeUsd.h24, ageHours: round(d.pool.ageHours, 1) })),
      survivors: s.callable.map(d => d.pool.address), coingeckoCalls: this.cg.calls };
    this.publish("scan", this.scan);
    return [...keep];
  }

  /** One live trade from CoinGecko's WebSocket (channel G2). */
  onTrade(m) {
    const p = this.pools.get(m.pa);
    if (!p) return;
    // pu is the pool's base-token price in USD; when the long-tail token is the quote side it is not our price.
    const t = { t: Number(m.t) || Date.now(), s: m.ty === "s" ? "s" : "b", usd: Number(m.vo) || 0, px: p.base ? Number(m.pu) || 0 : 0, who: String(m.txf || "").slice(0, 44), tx: String(m.tx || "") };
    p.trades.unshift(t); if (p.trades.length > 400) p.trades.length = 400;
    this.publish("trade", { pool: p.address, sym: p.sym, ...t });
    for (const pos of this.positions) if (pos.open && pos.cgPool === p.address && t.px > 0) {
      pos.nowPx = t.px; pos.pnlPct = round((t.px / pos.entryPx - 1) * 100, 2); pos.lastTradeAt = new Date(t.t).toISOString();
    }
  }

  /** The live trigger: a watched survivor's last minute turns two-sided and bid. */
  liveSignal(now = Date.now()) {
    if (this.openCall || this.busy || now - this.lastAgentAt < this.agentGapS * 1000) return null;
    let best = null;
    for (const p of this.pools.values()) {
      if (!p.survivor) continue;
      const f = flow(p.trades, 60, now);
      const hot = f.trades >= 8 && f.buyers >= 4 && f.buyers > f.sellers && f.buyUsd >= 300 && f.buyUsd >= 1.5 * f.sellUsd && (f.changePct ?? 0) > -1 && (f.changePct ?? 0) < 8;
      if (hot && (!best || f.buyUsd > best.f.buyUsd)) best = { p, f };
    }
    return best && { pool: best.p.address, sym: best.p.sym, flow: best.f };
  }

  #tool(name, args, seen) {
    const P = a => this.pools.get(String(a?.pool || ""));
    if (name === "survivors") {
      const rows = [...this.pools.values()].filter(p => p.survivor).map(p => ({ ...card(p.deep), pool: p.address, live60s: flow(p.trades, 60) }));
      rows.forEach(r => seen.push(r));
      const watched = [...this.pools.values()].filter(p => !p.survivor).map(p => ({ pool: p.address, ticker: p.sym, failed: p.deep?.failed || [], live60s: flow(p.trades, 60) }));
      return { survivors: rows, watchedButFailed: watched, discovered: this.scan?.discovered, passedScreen: this.scan?.passed, scannedAt: this.scan?.at, source: "CoinGecko on-chain API + WebSocket" };
    }
    if (name === "live_tape") {
      const p = P(args); if (!p) return { error: "not a watched pool; call survivors first" };
      const out = { pool: p.address, symbol: p.sym, last60s: flow(p.trades, 60), last5min: flow(p.trades, 300),
        trades: p.trades.slice(0, 20).map(t => ({ secondsAgo: Math.round((Date.now() - t.t) / 1000), side: t.s === "b" ? "buy" : "sell", usd: round(t.usd, 0), wallet: t.who.slice(0, 4) })) };
      seen.push(out); return out;
    }
    if (name === "minute_candles") {
      const p = P(args); if (!p) return Promise.resolve({ error: "not a watched pool" });
      // Priced for the watched token (the pool's base side when the mint is unknown), and only bars that opened in the last
      // 30 minutes: a quiet pool has no bar for a minute without trades, so 30 bars can reach back much further.
      const since = Math.floor(Date.now() / 1000) - 30 * 60;
      return this.cg.ohlcv(p.address, { timeframe: "minute", limit: 30, token: p.mint || "base" }).then(({ candles: all }) => {
        const candles = all.filter(c => c.t >= since);
        if (!candles.length) return { error: "no trades in the last 30 minutes" };
        const first = candles[0], last = candles.at(-1), hi = Math.max(...candles.map(c => c.h)), vol = candles.reduce((s, c) => s + (c.v || 0), 0);
        const out = { minutes: candles.length, change30minPct: round((last.c / first.o - 1) * 100, 1), fromHigh30minPct: round((last.c / hi - 1) * 100, 1),
          greenMinutes: candles.filter(c => c.c >= c.o).length, volume30minUsd: round(vol, 0), last5: candles.slice(-5).map(c => round((c.c / c.o - 1) * 100, 2)) };
        seen.push(out); return out;
      });
    }
    if (name === "top_holders") {
      const p = P(args); if (!p) return Promise.resolve({ error: "not a watched pool" });
      if (!p.mint) return Promise.resolve({ error: "this pool failed the screen; XOR only reads holders of survivors" });
      return this.cg.topHolders(p.mint).then(({ holders, gated }) => {
        if (!holders) return { error: gated || "no holder data" };
        const top = holders.map(h => Number(h.percentage)).filter(Number.isFinite);
        const out = { top10SharePct: round(top.reduce((s, v) => s + v, 0), 1), largestPct: round(Math.max(0, ...top), 1), holders: top.length };
        seen.push(out); return out;
      });
    }
    if (name === "open_call_and_positions") {
      const c = this.openCall;
      const out = { openCall: c ? { symbol: c.symbol, usd: c.usd, reason: c.reason, minutesLeft: round((Date.parse(c.expiresAt) - Date.now()) / 60000, 1) } : null,
        positions: this.positions.slice(0, 5).map(p => ({ symbol: p.symbol, usd: p.usd, via: p.via, pnlPct: p.pnlPct, open: p.open })) };
      seen.push(out); return out;
    }
    return { error: `unknown tool ${name}` };
  }

  /** The tool loop. mode "decide" ends in call_trade/pass; mode "ask" answers a question. */
  async #loop({ system, tools, user, mode, maxTurns = 7 }) {
    const messages = [{ role: "user", content: user }], steps = [], seen = [];
    for (let turn = 0; turn < maxTurns; turn++) {
      const reply = await this.llm.chat({ system, messages, tools });
      const calls = reply.toolCalls || [];
      if (!calls.length) return { steps, seen, final: null, text: reply.content || "", model: reply.model };
      messages.push({ role: "assistant", content: reply.content || "", toolCalls: calls });
      for (const t of calls) {
        if (mode === "decide" && (t.name === "call_trade" || t.name === "pass")) {
          steps.push({ tool: t.name, args: t.arguments });
          return { steps, seen, final: t, model: reply.model };
        }
        const t0 = Date.now(); let result;
        try { result = await this.#tool(t.name, t.arguments || {}, seen); } catch (e) { result = { error: e.message }; }
        steps.push({ tool: t.name, args: t.arguments, ms: Date.now() - t0, result: brief(result) });
        this.publish("agent", { step: steps.at(-1) });
        messages.push({ role: "tool", toolCallId: t.id, name: t.name, content: JSON.stringify(result) });
      }
    }
    return { steps, seen, final: null, text: "ran out of turns", model: this.llm.config?.model };
  }

  /** Wake XOR. trigger: "scan" | "live" | "owner". */
  decide(trigger, hint = null) {
    if (this.busy) return this.busy;
    this.busy = this.#decide(trigger, hint).then(run => { try { this.onDecision?.(run); } catch { /* the ledger never breaks a decision */ } return run; }).finally(() => { this.busy = null; });
    return this.busy;
  }
  async #decide(trigger, hint) {
    this.lastAgentAt = Date.now();
    const survivors = [...this.pools.values()].filter(p => p.survivor);
    const run = { id: randomBytes(3).toString("hex"), at: new Date().toISOString(), trigger, hint, steps: [], outcome: null };
    this.agentLog.unshift(run); this.agentLog.length = Math.min(this.agentLog.length, 30);
    if (this.openCall) { run.outcome = { skipped: "a call is already open" }; return run; }
    if (!survivors.length) { run.outcome = { pass: true, reason: `${this.scan?.discovered ?? 0} pools read; none passed every check.` }; this.publish("agent", { run }); return run; }
    const user = trigger === "live"
      ? `LIVE: the last minute on ${hint.sym} (pool ${hint.pool}) turned: ${hint.flow.buys} buys from ${hint.flow.buyers} wallets vs ${hint.flow.sells} sells, $${hint.flow.buyUsd} in vs $${hint.flow.sellUsd} out. Check it and decide. Stake $${this.usd}.`
      : `A fresh CoinGecko scan: ${this.scan.discovered} pools read, ${survivors.length} survived every check. Decide. Stake $${this.usd}.`;
    this.publish("agent", { run });
    let r;
    try { r = await this.#loop({ system: SYSTEM, tools: TOOLS, user, mode: "decide" }); }
    catch (e) { run.outcome = { error: e.message }; this.publish("agent", { run }); return run; }
    run.steps = r.steps; run.model = r.model;
    const t = r.final;
    if (!t || t.name === "pass") {
      run.outcome = { pass: true, reason: plainSpeech(String(t?.arguments?.reason || r.text || "nothing worth the risk")).slice(0, 240) };
      this.publish("agent", { run }); return run;
    }
    const p = this.pools.get(String(t.arguments.pool || ""));
    if (!p || !p.survivor) { run.outcome = { pass: true, reason: "The model named a pool that did not survive every check; nothing called." }; this.publish("agent", { run }); return run; }
    const c = card(p.deep), said = plainSpeech(String(t.arguments.reason || "")).slice(0, 240);
    const facts = { ...c, seen: r.seen.filter(x => !x.pool || x.pool === p.address) };
    const ok = !!said && numbersOk(said, facts) && !speechProblems(said).length;
    const reason = ok ? said : ruleReason(c);
    const tape = flow(p.trades, 60), px = p.trades.find(x => x.px > 0)?.px || p.deep.pool.priceUsd;
    const call = { id: run.id, at: new Date().toISOString(), expiresAt: new Date(Date.now() + this.callTtlS * 1000).toISOString(), state: "open", trigger,
      pool: c.pool, cgPool: p.address, mint: p.mint, symbol: p.sym, decimals: p.deep.mint?.decimals ?? null, quoteMint: p.deep.token.quoteMint, dex: c.dex,
      usd: this.usd, reason, reasonFrom: ok ? "model" : "rules (the model's reason quoted a number its tools did not return, or was too long)", modelReason: said,
      conviction: t.arguments.conviction, priceUsd: px, live60s: tape, page: p.deep.pool.page, deep: p.deep, model: r.model,
      speech: plainSpeech(`XOR call from CoinGecko ${trigger === "live" ? "live trades" : "data"}: buy ${sayUsd(this.usd)} of ${p.sym}. ${reason}`) };
    this.calls.unshift(call); this.calls.length = Math.min(this.calls.length, 30);
    run.outcome = { call: call.id, symbol: call.symbol, reason };
    this.publish("agent", { run }); this.publish("call", publicCall(call));
    return run;
  }

  ask(question) {
    return this.#loop({ system: ASK_SYSTEM, tools: ASK_TOOLS, user: String(question).slice(0, 400), mode: "ask", maxTurns: 5 })
      .then(r => ({ answer: plainSpeech(r.text).slice(0, 400), steps: r.steps, model: r.model }));
  }

  fill({ callId, via, network, signature, outAmount = null, usd = null, side = "buy" }) {
    const c = this.calls.find(x => x.id === callId);
    if (!c) throw new Error("unknown call");
    if (side === "sell") return this.#close(c, { via, network, signature, usd });
    if (side !== "buy") throw new Error("side must be buy or sell");
    const p = this.pools.get(c.cgPool), entryPx = p?.trades.find(t => t.px > 0)?.px || c.priceUsd;
    const pos = { id: `${callId}-${via}`, callId, symbol: c.symbol, cgPool: c.cgPool, mint: c.mint, usd: Number(usd) || c.usd, via, network, signature, outAmount,
      at: new Date().toISOString(), entryPx, nowPx: entryPx, pnlPct: 0, open: true };
    this.positions = [pos, ...this.positions.filter(x => x.id !== pos.id)].slice(0, 30);
    c.state = "filled"; c.filledVia = via; c.signature = signature;
    this.publish("fill", pos); this.publish("call", publicCall(c));
    return pos;
  }

  /** A sell fill closes the call's open position (the one taken through the same hardware first). Realized pnl comes from
   * the dollars the sell returned against the dollars the buy paid; without `usd` it is the last live price on the pool. */
  #close(c, { via, network, signature, usd }) {
    const open = this.positions.filter(x => x.callId === c.id && x.open);
    const pos = open.find(x => x.via === via) || open[0];
    if (!pos) throw new Error("no open position on this call to close");
    const out = Number(usd);
    Object.assign(pos, { open: false, closedAt: new Date().toISOString(), exitVia: via, exitNetwork: network, exitSignature: signature,
      exitUsd: Number.isFinite(out) && out > 0 ? out : null,
      realizedPct: Number.isFinite(out) && out > 0 ? round((out / pos.usd - 1) * 100, 2) : pos.pnlPct,
      realizedFrom: Number.isFinite(out) && out > 0 ? "the sell's dollars against the buy's" : "the last live price on the pool (the sell reported no dollars)" });
    this.publish("fill", pos);
    return pos;
  }

  /** Grade each call 30 minutes after it was made: the token's price change over those 30 minutes from CoinGecko's
   * on-chain minute candles (entry = the minute the call was made, exit = the minute 30 minutes later). Every call is graded,
   * taken or not, so the record is XOR's judgement and not the owner's timing. A few calls per run, newest first. */
  async gradeCalls(now = Date.now(), max = 3) {
    const due = this.calls.filter(c => !c.grade && c.cgPool && c.mint && Date.parse(c.at) + (GRADE_MIN + 1) * 60_000 <= now).slice(0, max);
    for (const c of due) {
      const at = Math.floor(Date.parse(c.at) / 1000), end = at + GRADE_MIN * 60;
      try {
        const r = await this.cg.get(`/onchain/networks/solana/pools/${c.cgPool}/ohlcv/minute`, { aggregate: 1, limit: GRADE_MIN + 10, before_timestamp: end + 60, currency: "usd", token: c.mint },
          { ttl: 3_600_000, tag: "call grade OHLCV" });
        const k = (r.json.data?.attributes?.ohlcv_list || []).map(([t, o, h, l, cl]) => ({ t, o, c: cl })).sort((a, b) => a.t - b.t).filter(x => x.t <= end);
        const entry = k.filter(x => x.t <= at).at(-1)?.c ?? k.find(x => x.t > at)?.o, exit = k.at(-1)?.c;
        if (!(entry > 0) || !(exit > 0) || k.at(-1).t < at) { c.grade = { error: "no trades in the 30 minutes after the call", tries: (c.grade?.tries || 0) + 1 }; continue; }
        const pnlPct = round((exit / entry - 1) * 100, 2);
        c.grade = { entryPx: entry, exitPx: exit, pnlPct, minutes: GRADE_MIN, result: result(pnlPct), source: r.source?.provider || "CoinGecko API" };
      } catch (e) { this.log(`grade ${c.id}: ${e.message}`); break; }   // CoinGecko down: try again next run
      this.publish("call", publicCall(c));
    }
    return due.length;
  }

  /** XOR's record for the badge. One row per call, newest first: a closed position's realized pnl when the call was taken
   * and sold, else the call's 30-minute grade, else "open". pnlPct is the AVERAGE of the finished rows' pnl, in percent. */
  record(now = Date.now()) {
    const rows = [];
    for (const c of this.calls) {
      const pos = this.positions.find(p => p.callId === c.id && !p.open && Number.isFinite(p.realizedPct));
      const ago = Math.max(0, Math.round((now - Date.parse(c.at)) / 1000));
      if (pos) rows.push({ sym: c.symbol, result: result(pos.realizedPct), pnlPct: pos.realizedPct, ago });
      else if (Number.isFinite(c.grade?.pnlPct)) rows.push({ sym: c.symbol, result: c.grade.result, pnlPct: c.grade.pnlPct, ago });
      else if (!c.grade) { const live = this.positions.find(p => p.callId === c.id && p.open); rows.push({ sym: c.symbol, result: "open", pnlPct: live ? live.pnlPct : null, ago }); }
      // a call with no trades to grade it on is left out, not counted as flat
    }
    const done = rows.filter(r => r.result !== "open");
    return { n: done.length, wins: done.filter(r => r.result === "win").length, losses: done.filter(r => r.result === "loss").length,
      pnlPct: done.length ? round(done.reduce((s, r) => s + r.pnlPct, 0) / done.length, 2) : null, last: rows.slice(0, 5) };
  }

  /** The badge's view: small, 32-bit-safe numbers, strings for prices. */
  badge() {
    const c = this.openCall, pos = this.positions.find(p => p.open) || null;
    let tp = c ? this.pools.get(c.cgPool) : pos ? this.pools.get(pos.cgPool) : null;
    if (!tp) tp = [...this.pools.values()].sort((a, b) => flow(b.trades, 60).trades - flow(a.trades, 60).trades)[0] || null;
    const f = tp ? flow(tp.trades, 60) : null, now = Date.now();
    const surv = [...this.pools.values()].filter(p => p.survivor).length;
    return { v: 1, at: Math.floor(now / 1000), state: this.busy ? "scanning" : c ? "call" : pos ? "filled" : "watching",
      note: this.scan ? `${this.scan.discovered} pools read · ${surv} survive · ${this.pools.size} live`.slice(0, 48) : "first CoinGecko scan running",
      call: c ? { id: c.id, sym: c.symbol, mint: c.mint, dec: c.decimals, usd: c.usd, why: clip(c.reason, 110), px: String(Number(c.priceUsd).toPrecision(4)), conv: c.conviction,
        trig: c.trigger, age: Math.round((now - Date.parse(c.at)) / 1000), exp: Math.max(0, Math.round((Date.parse(c.expiresAt) - now) / 1000)) } : null,
      tapeSym: tp?.sym || null,
      tape: (tp?.trades || []).slice(0, 8).map(t => ({ s: t.s, usd: kusd(t.usd), age: Math.round((now - t.t) / 1000), who: t.who.slice(0, 4) })),
      flow: f ? { b: f.buys, s: f.sells, busd: kusd(f.buyUsd), susd: kusd(f.sellUsd), chg: pct(f.changePct) } : null,
      pos: pos ? { sym: pos.symbol, usd: pos.usd, pnl: pct(pos.pnlPct), via: pos.via, sig: pos.signature, mint: pos.mint, callId: pos.callId } : null,
      // XOR's latest decision (pass or call) with its reason: the badge shows it while no call is open.
      last: (() => { const r = this.agentLog.find(x => x.outcome && (x.outcome.pass || x.outcome.call)); if (!r) return null;
        const o = r.outcome; const sym = o.symbol || [...this.pools.values()].map(p => p.sym).find(t => t && String(o.reason || "").includes(t)) || null;
        return { k: o.call ? "call" : "pass", sym, why: clip(String(o.reason || ""), 110), age: Math.round((now - Date.parse(r.at)) / 1000) }; })(),
      src: "Data by CoinGecko" };
  }

  state() {
    return { at: new Date().toISOString(), attribution: ATTRIBUTION, coingecko: this.cg.status(), scan: this.scan, busy: !!this.busy,
      pools: [...this.pools.values()].map(p => ({ pool: p.address, name: p.name, symbol: p.sym, dex: p.dex, survivor: p.survivor, live60s: flow(p.trades, 60), live5min: flow(p.trades, 300),
        trades: p.trades.slice(0, 12).map(t => ({ ...t, tx: t.tx.slice(0, 88) })), page: p.deep?.pool?.page })),
      openCall: this.openCall ? publicCall(this.openCall) : null, calls: this.calls.slice(0, 10).map(publicCall), positions: this.positions.slice(0, 10), agent: this.agentLog.slice(0, 10) };
  }
}

/** Cut text to n characters at a word boundary, with an ellipsis (the badge shows 3 lines of 38). */
const clip = (t, n) => { t = String(t || ""); if (t.length <= n) return t; const cut = t.slice(0, n - 1); const sp = cut.lastIndexOf(" "); return (sp > n * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,.;:]+$/, "") + "…"; };
export const publicCall = c => { const { deep, ...rest } = c; return rest; };

/** The OnchainTrade (G2) messages that move a socket from the pools it is subscribed to onto `next`: unset_pools for the
 * pools no longer watched, set_pools for the new ones, nothing for the rest. Re-sending the whole list each scan left every
 * old pool subscribed (CoinGecko answered "Pool address subscription already exist" and kept streaming, and billing, the
 * trades of pools nobody watched any more). */
export function poolMessages(subscribed, next, network = "solana") {
  const want = new Set(next), id = JSON.stringify({ channel: "OnchainTrade" }), out = [];
  const drop = [...subscribed].filter(a => !want.has(a)), add = [...want].filter(a => !subscribed.has(a));
  const msg = (pools, action) => JSON.stringify({ command: "message", identifier: id, data: JSON.stringify({ "network_id:pool_addresses": pools.map(a => `${network}:${a}`), action }) });
  if (drop.length) out.push(msg(drop, "unset_pools"));
  if (add.length) out.push(msg(add, "set_pools"));
  return { drop, add, messages: out };
}
function brief(r) {
  const s = JSON.stringify(r);
  return s.length > 600 ? JSON.parse(JSON.stringify(r, (k, v) => (Array.isArray(v) && v.length > 5 ? [...v.slice(0, 5), `…${v.length - 5} more`] : v))) : r;
}
