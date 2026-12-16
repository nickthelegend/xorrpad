// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * pad-keys.mjs — what every key on the pad does. POST /key lands here, from the
 * physical pad (through padlink) and from every on-screen key alike, so a dead
 * switch never blocks a demo and the two can never disagree.
 *
 * No key here can move money on its own. Agent keys, BUY, SELL, SCAN and a
 * spoken order raise a decision through the same propose() gate; only ✓ (`yes`)
 * executes one, through the executor, and only while armed. docs/KEYS.md is the
 * table of jobs and the test that proves each one (desk/test/pad-keys.test.mjs).
 */
import { randomUUID } from "node:crypto";
import { evaluate, AGENT_KINDS } from "./agents.mjs";
import { propose } from "./propose.mjs";
import { getMarket } from "./trader.mjs";
import { portfolioSnapshot } from "./portfolio.mjs";
import { AgentWallet, NO_AGENT_WALLET, fundRecord } from "./agent-wallet.mjs";
import { MARKETS, SYMBOLS, DELISTED, delistReason } from "./markets.mjs";
import { XSTOCKS } from "./xstocks.mjs";
import { readScan } from "./pad-scan.mjs";
import { scan } from "./scan.mjs";
import { parseIntent, think } from "./voice.mjs";
import { errorHeadline, replyHeadline, signalSource, signalReason } from "./pad-headline.mjs";
import { strategyIntent, answerStrategy } from "./strategy-voice.mjs";
export { errorHeadline, replyHeadline };

/** The job of every key id the pad's default keymap sends, plus the knob. */
export const KEY_JOBS = Object.freeze({
  momentum: "Select MOMENTUM and run its evaluator on the market in hand; hold to start or stop the bot",
  grid: "Select GRID and run its evaluator on the market in hand; hold to start or stop the bot",
  dca: "Select DCA and run its evaluator on the market in hand; hold to start or stop the bot",
  risk: "Select RISK and run its evaluator on the market in hand; hold to start or stop the bot",
  yield: "Select YIELD and run its evaluator on the market in hand; hold to start or stop the bot",
  rebalance: "Select REBALANCE and run its evaluator on the market in hand; hold to start or stop the bot",
  buy: "Open a BUY on the market in hand at the knob's size; waits on ✓",
  sell: "Open a SELL on the market in hand at the knob's size (never more than the wallet holds); waits on ✓",
  yes: "✓ Confirm the pending decision: the only key that can cause a fill",
  no: "✗ Refuse the pending decision",
  base: "SCAN: run the strategy book across every market; the top setup waits on ✓",
  portfolio: "Show positions and P&L (hold one second on the pad for the funding QR)",
  kill: "Hold two seconds: disarm, cancel every decision, stop every bot and the Autopilot; the pad then offers a reduce-only flatten",
  mic: "Hold to talk to the agent (streams to /voice); from the desk, send {text}",
  market: "Knob in market mode: scroll the market in hand by {delta} detents",
});

export const BOT_TICK_MS = 60_000;
export const HISTORY_BUDGET_MS = 6_000;

const BOTS = new Map();   // agent -> {timer, startedAt, runs, last}

/** Running pad bots, for status and the Device screen. */
export function padBots() {
  return [...BOTS].map(([agent, b]) => ({ agent, running: true, startedAt: b.startedAt, runs: b.runs, last: b.last }));
}
/** Stop every pad bot (KILL, /panic, server close). Returns the agents it stopped. */
export function stopPadBots() {
  const stopped = [...BOTS.keys()];
  for (const b of BOTS.values()) clearInterval(b.timer);
  BOTS.clear();
  return stopped;
}

/**
 * Fifty well-known Solana coins, in the catalog's own keys (a ticker the catalog holds twice carries
 * its mint after "@": Wormhole ETH, the official TRUMP, …). The knob and the market / market:prev
 * keys step through these first, then the pinned xStocks.
 */
export const TOP_COINS = Object.freeze(["SOL", "cbBTC", "ETH@7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs", "JUP", "Bonk", "WIF",
  "PENGU", "TRUMP@6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN", "PUMP", "HYPE", "RAY", "PYTH", "JTO", "ORCA", "KMNO", "W", "RENDER",
  "HNT", "DRIFT", "MEW", "POPCAT", "Fartcoin", "Pnut", "GOAT@CzLSujWBLFsSjncfkh59rUFqvafWcY5tzedWJSuypump", "ai16z", "GRASS",
  "MOODENG", "BOME", "ZEC@A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS", "MOTHER", "PAXG", "JitoSOL", "JLP", "ORE",
  "MET@METvsvVRapdj9cFLzq4Tr43xK4tAjQfwX76z3n6mWQL", "USELESS", "SPX", "CHILLGUY", "ZEUS", "TNSR@TNSRxcUxoT9xBG3de7PiJyTDYu7kskLqcpddxnEJAS6",
  "SONIC@SonicxvLud67EceaEzCLRnMTBqzYUUYNr93DBkBdDES", "LAYER", "GIGA", "MPLX", "IO", "SAMO", "GRIFFAIN", "ZEREBRO", "FWOG", "SLERF"]);
/**
 * The markets the knob (and the market / market:prev keys) scroll: the top coins, then the pinned
 * xStocks (xstocks.mjs). The full Jupiter catalog has thousands of tickers; a detent per token would
 * make the market in hand unreachable. A key bound to a symbol still selects any catalog market.
 */
// The xStocks sit after the top 10 coins: NEXT MKT reaches the majors first, PREV MKT wraps into memecoins, not stocks.
export const KNOB_MARKETS = Object.freeze([...new Set([...TOP_COINS.slice(0, 10), ...Object.keys(XSTOCKS), ...TOP_COINS.slice(10)])].filter((s) => MARKETS[s]));

/** Real inputs for one market: a quoted price and its 24h change from hourly pool history. */
async function marketInHand(symbol) {
  const market = await getMarket([symbol]);
  market.change24hPct = {};
  try {
    const to = Math.floor(Date.now() / 3600000) * 3600;
    // A key answers in seconds: pool history gets HISTORY_BUDGET_MS, and a slower answer
    // (GeckoTerminal paces and rate-limits) is reported as missing, never waited out or guessed.
    let timer;
    const h = await Promise.race([
      // Each asset's most-traded pool, as the bots and backtests read (imported at call time: backtest.mjs's graph).
      import("./backtest.mjs").then(({ MostTradedHistory }) => new MostTradedHistory().get({ symbol, from: to - 30 * 3600, to, resolution: "60" })),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`pool history did not answer within ${HISTORY_BUDGET_MS / 1000}s`)), HISTORY_BUDGET_MS); timer.unref?.(); }),
    ]).finally(() => clearTimeout(timer));
    const c = h.candles || [], now = c.at(-1)?.close, then = c.at(-25)?.close;
    if (now > 0 && then > 0) market.change24hPct[symbol] = +(((now - then) / then) * 100).toFixed(2);
    else market.failed[`${symbol}:candles`] = `fewer than 25 hourly candles for ${symbol}`;
    market.source[`${symbol}:candles`] = h.source || h.providers?.find((p) => p.status === "used")?.provider || "history";
  } catch (e) { market.failed[`${symbol}:candles`] = String(e.message || e).slice(0, 120); }
  return market;
}

/** Why an evaluator said nothing, from the inputs it actually read. */
function noSetup(agent, symbol, market, brief) {
  const price = market.prices?.[symbol], ch = market.change24hPct?.[symbol], pos = brief.positions?.[symbol];
  if (price == null && agent !== "rebalance") return `no quote for ${symbol}: ${market.failed?.[symbol] || "price unavailable"}`;
  switch (agent) {
    case "momentum": return ch == null ? `no 24h change for ${symbol}: ${market.failed?.[`${symbol}:candles`] || "candles unavailable"}` : `${symbol} ${ch >= 0 ? "+" : ""}${ch}% over 24h is inside the ±2% trigger`;
    case "grid": return pos?.avg_entry_usd ? `${symbol} is within 3% of the remembered entry ${pos.avg_entry_usd}` : `no remembered entry for ${symbol}: grid needs one to ladder from`;
    case "dca": return `the recurring buy is not due yet (last ${brief.baton?.dca_last_ms ? new Date(brief.baton.dca_last_ms).toISOString() : "never"})`;
    case "rebalance": return Object.keys(brief.positions || {}).length ? "the remembered book is inside its 10% band" : "no remembered positions to rebalance";
    case "yield": return `idle USDC ${brief.positions?.USDC?.qty ?? 0} is not above the 100 buffer`;
    case "risk": return "no remembered position is past its 8% stop";
    default: return "no setup";
  }
}

/** Run one agent's evaluator on the market in hand, and raise its signal as a decision. */
async function runAgent(ctx, mem, agent, signals, source) {
  const { state, note, pendingSignal } = ctx;
  const symbol = state.market;
  const [brief, market] = await Promise.all([mem.recallBrief(), marketInHand(symbol)]);
  const sig = evaluate(agent, market, brief, { symbol, sizeUsd: state.sizeUsd });
  const evaluation = {
    agent, market: symbol, at: new Date().toISOString(),
    inputs: { price: market.prices?.[symbol] ?? null, change24hPct: market.change24hPct?.[symbol] ?? null,
              position: brief.positions?.[symbol] ?? null, source: market.source?.[symbol] ?? null },
    signal: sig, why: sig ? sig.reason : noSetup(agent, symbol, market, brief),
    headline: sig ? null : noSetupHeadline(agent, symbol, market, brief),
  };
  if (!sig || sig.symbol === "USDC") {
    note(`${agent} on ${symbol}: ${evaluation.why}`);
    return { ok: true, agent, evaluation, signal: null, verdict: null, awaiting: null };
  }
  if (state.pending && signals.get(state.pending.id)?.state === "awaiting") {
    note(`${agent} on ${symbol}: ${sig.side} held back, a decision is already waiting on ✓`);
    return { ok: true, agent, evaluation, signal: null, verdict: null, awaiting: "yes/no", heldBack: "a decision is already waiting on ✓" };
  }
  const proposal = await propose({ ...sig, manualConfirmation: true, source }, brief, { price: market.prices[sig.symbol] });
  state.pending = pendingSignal(signals, await signals.create(proposal), proposal, { market });
  note(`${agent} ${sig.side} ${sig.symbol} $${sig.sizeUsd} -> ${proposal.verdict.action} $${proposal.verdict.sizeUsd}`);
  return { ok: true, agent, evaluation, signal: proposal.signal, verdict: proposal.verdict, routing: proposal.routing,
           awaiting: state.pending ? "yes/no" : null };
}

/** The order an agent call (agent-calls.mjs) asks the agents in: the strongest reasons first. */
export const CALL_ORDER = Object.freeze(["momentum", "risk", "grid", "rebalance", "yield", "dca"]);

/** The "Take this trade?" page's badge and Why row for an agent call: who raised it ("Momentum call", short enough
 * for the badge) and the agent's own reason on one line. A caller's display name (capitalised) replaces the badge. */
export function callLabel(sig, source = null) {
  const name = signalSource({ agent: sig.agent }), side = String(sig.side || "").toLowerCase();
  return { source: /^[A-Z]/.test(String(source || "")) ? source : `${name} call`,
    reason: signalReason({ reason: sig.reason }) || `${name} sees a ${side} setup on ${String(sig.symbol || "").split("@")[0]}` };
}

/** Agent call: every agent reads the market in hand (real quote and hourly pool history); the first signal
 * the gate would EXECUTE becomes ONE manual decision on the pad (✓ fills, ✗ declines and is journaled).
 * An idea the gate caps or rejects is never raised, and nothing is raised while another decision waits. */
export async function agentCall(ctx, mem, signals, source = null) {
  const { state, pendingSignal } = ctx;
  if (!state.armed) return { raised: false, why: "disarmed" };
  if (state.pending && signals.get(state.pending.id)?.state === "awaiting") return { raised: false, why: "a decision is already waiting on ✓" };
  const symbol = state.market;
  const [brief, market] = await Promise.all([mem.recallBrief(), marketInHand(symbol)]);
  const inputs = { market: symbol, price: market.prices?.[symbol] ?? null, change24hPct: market.change24hPct?.[symbol] ?? null,
    source: market.source?.[symbol] ?? null, candles: market.source?.[`${symbol}:candles`] ?? null, failed: market.failed || {}, at: new Date().toISOString() };
  const skipped = [];
  for (const agent of CALL_ORDER) {
    const sig = evaluate(agent, market, brief, { symbol, sizeUsd: state.sizeUsd });
    if (!sig || sig.symbol === "USDC") continue;
    const label = callLabel(sig, source);
    const proposal = await propose({ ...sig, manualConfirmation: true, ...label }, brief, { price: market.prices[sig.symbol] });
    if (proposal.verdict.action !== "EXECUTE") { skipped.push({ agent, side: sig.side, why: proposal.verdict.why }); continue; }
    // The gate trims an oversized idea down to the limit; an agent call never pitches a trimmed idea.
    if (proposal.verdict.sizeUsd < sig.sizeUsd - 1e-9) { skipped.push({ agent, side: sig.side, why: [`over the limits: the gate would cut $${sig.sizeUsd} to $${proposal.verdict.sizeUsd}`, ...(proposal.verdict.why || [])] }); continue; }
    const queued = await signals.create(proposal);
    if (signals.get(queued.id)?.state !== "awaiting") { skipped.push({ agent, side: sig.side, why: [`the gate answered ${signals.get(queued.id)?.state}`] }); continue; }
    state.pending = pendingSignal(signals, queued, proposal, { market });
    return { raised: true, agent, ...label, id: queued.id, signal: proposal.signal, verdict: proposal.verdict, routing: proposal.routing, inputs, skipped };
  }
  return { raised: false, why: skipped.length ? "every idea was over the limits" : "no setup on the market in hand", inputs, skipped };
}

/** Hold an agent key: start its bot (re-evaluates the market in hand every minute) or stop it. */
async function toggleBot(ctx, mem, agent, signals) {
  const { state, note } = ctx;
  const running = BOTS.get(agent);
  if (running) {
    clearInterval(running.timer); BOTS.delete(agent);
    note(`bot ${agent} stopped after ${running.runs} runs`);
    signals.publish({ type: "pad_bot", agent, running: false, runs: running.runs });
    return { ok: true, agent, bot: { running: false, runs: running.runs }, bots: padBots() };
  }
  if (!state.armed) return { ok: false, error: "Killed: re-arm on the pad before starting a bot", armed: false };
  const bot = { startedAt: new Date().toISOString(), runs: 0, last: null, busy: false };
  const tick = async () => {
    if (bot.busy) return;
    if (!state.armed) { stopPadBots(); return; }
    bot.busy = true;
    try {
      const r = await runAgent(ctx, mem, agent, signals, "pad-bot");
      bot.runs++; bot.last = { at: r.evaluation.at, why: r.evaluation.why, proposed: !!r.signal, verdict: r.verdict?.action ?? null };
      signals.publish({ type: "pad_bot", agent, running: true, ...bot.last });
    } catch (e) {
      bot.last = { at: new Date().toISOString(), error: String(e.message || e).slice(0, 160) };
      signals.publish({ type: "pad_bot", agent, running: true, error: bot.last.error });
    } finally { bot.busy = false; }
  };
  bot.timer = setInterval(tick, BOT_TICK_MS); bot.timer.unref?.();
  BOTS.set(agent, bot);
  state.agent = agent;
  note(`bot ${agent} started on ${state.market}: evaluates every ${BOT_TICK_MS / 1000}s, every signal waits on ✓`);
  // The first pass runs now, so the hold answers with what the bot sees.
  const first = await runAgent(ctx, mem, agent, signals, "pad-bot");
  bot.runs = 1; bot.last = { at: first.evaluation.at, why: first.evaluation.why, proposed: !!first.signal, verdict: first.verdict?.action ?? null };
  signals.publish({ type: "pad_bot", agent, running: true, ...bot.last });
  return { ...first, bot: { running: true, everyMs: BOT_TICK_MS, runs: 1 }, bots: padBots() };
}

/**
 * The pad's main screen says a key's answer in six words or fewer; the full line (keySummary) is its detail page.
 * Each headline is built from the same evaluation, signal, verdict or record the full line comes from, never from
 * its words.
 */
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const side = (s) => cap(String(s || "").toLowerCase());
const usd = (v) => { const n = Number(v); return Number.isFinite(n) ? `$${n >= 100 ? n.toFixed(0) : String(+n.toFixed(2))}` : ""; };
export function noSetupHeadline(agent, symbol, market = {}, brief = {}) {
  const price = market.prices?.[symbol], ch = market.change24hPct?.[symbol], pos = brief.positions?.[symbol];
  if (price == null && agent !== "rebalance") return `No quote for ${symbol}`;
  switch (agent) {
    case "momentum": return ch == null ? "No 24h change yet" : `${symbol} ${ch >= 0 ? "+" : ""}${Number(ch).toFixed(1)}% · no trigger`;
    case "grid": return pos?.avg_entry_usd ? `${symbol} inside its grid` : "No entry to ladder from";
    case "dca": return "Recurring buy not due";
    case "rebalance": return Object.keys(brief.positions || {}).length ? "Book inside its band" : "No positions to rebalance";
    case "yield": return "Idle USDC under buffer";
    case "risk": return "No position past its stop";
    default: return "No setup";
  }
}
export function keyHeadline(id, r) {
  if (!r) return "";
  if (r.ok === false) return errorHeadline(r.error);
  const base = id.split(":")[0];
  if (r.bot) return `${cap(base)} bot ${r.bot.running ? "on" : "off"}`;
  if (r.heldBack) return "A decision is waiting";
  const sig = r.signal || r.evaluation?.signal;
  if (r.evaluation && !sig) return r.evaluation.headline || "No setup";
  if (sig && r.verdict) return r.verdict.action === "REJECT" ? `${side(sig.side)} ${sig.symbol} refused` : `${side(sig.side)} ${sig.symbol} ${usd(r.verdict.sizeUsd)} · check`;
  if (r.tail) return r.tail.headline;   // TAIL answers carry the long-tail scan as `scan`, never a SCAN answer
  if (r.scan) {
    const top = r.scan.signals?.[0], n = (r.scan.markets || []).filter(m => !m.error).length;
    return top ? `Top: ${side(top.side)} ${top.symbol}` : `No setup in ${n} markets`;
  }
  if (r.book) { const b = r.book.rows.find(x => !x.error); return `${r.book.market} ${px((b.bid + b.ask) / 2)}${b.spreadBps != null ? ` · ${b.spreadBps} bps` : ""}`; }
  if (r.market && r.class) return `Market ${r.market}`;
  if (r.rejected) return "Refused";
  if (r.armed === false) { const n = r.botsStopped?.length ?? 0; return `Killed · ${n} bot${n === 1 ? "" : "s"} stopped`; }
  if (r.reply) return replyHeadline(r.reply);
  if (r.fund) return "Scan to fund";
  if (r.portfolio && "balances" in r) return r.setupRequired ? "No agent wallet yet" : r.totalUsd == null ? "Balances, no USD feed" : `Portfolio ${usd(r.totalUsd)}`;
  if (r.signature || r.receipt) return "Filled";
  return cap(base);
}

/** Top of book for the pad: Imperial and Phoenix side by side (each venue's own failure is kept, never zeroed). */
export async function padBook(market) {
  const { l2 } = await import("./books/routes.mjs");
  const base = String(market || "SOL").replace(/x$/, "").toUpperCase();
  const rows = await Promise.all(["imperial", "phoenix"].map(async venue => {
    try { const b = await l2(venue, base, { depth: 3 }); return { venue, bid: b.bids[0]?.[0] ?? null, ask: b.asks[0]?.[0] ?? null, bidSize: b.bids[0]?.[1] ?? null, askSize: b.asks[0]?.[1] ?? null, spreadBps: b.spreadBps ?? null, mark: b.mark ?? null, levels: { bids: b.bids, asks: b.asks } }; }
    catch (e) { return { venue, error: String(e.message || e).slice(0, 80) }; }
  }));
  if (rows.every(r => r.error)) return { ok: false, error: `No book for ${base}: ${rows.map(r => `${r.venue} ${r.error}`).join("; ")}`.slice(0, 160) };
  return { ok: true, book: { market: base, rows, at: new Date().toISOString() } };
}
const px = v => v == null ? "—" : v >= 100 ? v.toFixed(2) : v >= 1 ? v.toFixed(3) : String(Number(v.toPrecision(4)));

/** One line a pad label or the Device screen can show for a key's answer. */
export function keySummary(id, r) {
  // Feed prices arrive unrounded (70.1535792335079); the pad's status row shows them as a person would say them.
  return keySummaryRaw(id, r).replace(/\d+\.\d{5,}/g, n => { const v = Number(n); return v >= 1 ? v.toFixed(2) : String(Number(v.toPrecision(4))); });
}
function keySummaryRaw(id, r) {
  if (!r) return "";
  if (r.ok === false) return String(r.error || "refused").slice(0, 120);
  const base = id.split(":")[0];
  if (r.bot) return `${base.toUpperCase()} BOT ${r.bot.running ? "ON" : "OFF"}${r.evaluation ? ` · ${r.evaluation.why}` : ""}`.slice(0, 120);
  if (r.heldBack && r.evaluation?.signal) return `${base.toUpperCase()} · ${r.evaluation.signal.side} ${r.evaluation.signal.symbol} held back: a decision is already waiting on ✓`.slice(0, 120);
  if (r.evaluation) return `${base.toUpperCase()} · ${r.signal ? `${r.signal.side} ${r.signal.symbol} $${r.verdict?.sizeUsd} ${r.verdict?.action}${r.awaiting ? " · press ✓" : ""}` : r.evaluation.why}`.slice(0, 120);
  if (r.verdict && r.signal) return `${r.signal.side} ${r.signal.symbol} $${r.verdict.sizeUsd} ${r.verdict.action}${r.awaiting ? " · press ✓" : ""}`.slice(0, 120);
  if (r.tail) return `TAIL · ${r.tail.summary}`.slice(0, 120);
  if (r.scan) return `SCAN · ${r.scan.summary}`.slice(0, 120);
  if (r.book) return `BOOK ${r.book.market} · ${r.book.rows.map(b => b.error ? `${b.venue} unavailable` : `${b.venue === "imperial" ? "Imperial" : "Phoenix"} ${px(b.bid)} / ${px(b.ask)}${b.spreadBps != null ? ` (${b.spreadBps} bps)` : ""}`).join(" · ")}`.slice(0, 120);
  if (r.market && r.class) return `MARKET ${r.market}`;
  if (r.rejected) return "Refused";
  if (r.armed === false) return `KILLED · ${r.botsStopped?.length ?? 0} bots stopped`;
  if (r.reply) return `AGENT · ${r.reply}`.slice(0, 120);
  if (r.fund) return "FUND · scan the QR";
  if (r.portfolio && "balances" in r) {
    if (r.setupRequired) return `PORTFOLIO · ${r.message}`.slice(0, 120);
    // No USD feed for these balances (the local fork, devnet): say so, never "$0.00" beside a priced P&L.
    const cluster = r.portfolio.cluster;
    if (r.totalUsd == null && (cluster === "localfork" || cluster === "devnet"))
      return `PORTFOLIO · value: ${cluster === "localfork" ? "fork" : "devnet"}, no USD feed`;
    if (r.totalUsd == null) return `PORTFOLIO · $${Number(r.wallet?.pricedTotalUsd ?? 0).toFixed(2)} priced, some holdings unpriced`;
    return `PORTFOLIO · $${Number(r.totalUsd).toFixed(2)}`;
  }
  if (r.signature || r.receipt) return "FILLED";
  return id.toUpperCase();
}

/**
 * Every key. `ctx` is the desk's own state and helpers (server.mjs), so this
 * module holds no copy of what is armed or in hand.
 */
export async function padKey(ctx, mem, id, options = {}, signals, executor) {
  const result = await dispatch(ctx, mem, id, options, signals, executor);
  const summary = keySummary(id, result), headline = keyHeadline(id, result);
  try { signals.publish({ type: "pad_key", key: id, ok: result?.ok !== false, summary, headline, eventId: randomUUID() }); }
  catch { /* an event listener failing never changes a key's answer */ }
  // The pad shows this one line under the key's animation (padlink sends it back). A refusal
  // already carries its one line as `error`, so its answer is left exactly as it was.
  return result && typeof result === "object" && result.ok !== false ? { ...result, summary, headline } : result;
}

async function dispatch(ctx, mem, id, options, signals, executor) {
  const { state, note, recordScan, heldQty, pendingSignal } = ctx;
  if (!state.armed && ["buy", "sell", "long", "short", "scan", "base"].includes(id))
    return { ok: false, error: "Killed: re-arm on the pad to trade", armed: false };

  const AGENTS = AGENT_KINDS;
  const hold = id.match(/^([a-z]+):hold$/);
  if (hold && AGENTS.includes(hold[1])) return toggleBot(ctx, mem, hold[1], signals);

  if (AGENTS.includes(id)) {
    state.agent = id;
    await mem.setState("baton", { agent: id, market: state.market, sizeUsd: state.sizeUsd,
                                  at: new Date().toISOString() });
    note(`baton -> ${id}`);
    if (!state.armed) return { ok: true, agent: id, evaluation: null, note: "selected; disarmed, so it does not evaluate" };
    return { ...(await runAgent(ctx, mem, id, signals, "pad-agent-key")), bot: undefined, botRunning: BOTS.has(id) };
  }

  // Pick which market the buy/sell keys act on. The knob scrolls it by detents
  // ({delta}); a bare `market` key steps one forward.
  if (id === "market" || id === "market:prev" || SYMBOLS.includes(id) || DELISTED[id]) {
    let next = id;
    if (id === "market" || id === "market:prev") {
      // market:prev steps back one: with no working knob, a pair of keys (market / market:prev) scrolls the list.
      const delta = id === "market:prev" ? -1 : options.delta == null ? 1 : Number(options.delta);
      if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 16) return { ok: false, error: "market delta must be a whole number of detents, 1 to 16 either way" };
      const list = KNOB_MARKETS.includes(state.market) ? KNOB_MARKETS : [state.market, ...KNOB_MARKETS];
      const n = list.length, at = Math.max(0, list.indexOf(state.market));
      next = list[(((at + delta) % n) + n) % n];
    }
    if (!MARKETS[next]) {
      const why = delistReason(next);
      return { ok: false, error: why ? `${next} is delisted — ${why}` : `unknown market '${next}'` };
    }
    state.market = next;
    await mem.setState("baton", { agent: state.agent, market: next, sizeUsd: state.sizeUsd,
                                  at: new Date().toISOString() });
    note(`market -> ${next} (${MARKETS[next].class})`);
    return { ok: true, market: next, class: MARKETS[next].class };
  }

  if (id === "scan") {
    const r = await readScan(scan);
    recordScan(r, signals);
    if (r.signals.length) {
      const top = r.signals[0];
      const brief = await mem.recallBrief();
      const sig = { agent: top.strategy, side: top.side, symbol: top.symbol, manualConfirmation:true,
                    sizeUsd: state.sizeUsd, reason: top.rationale, confidence: top.confidence };
      const proposal = await propose(sig,brief,{price:top.price});
      const {verdict} = proposal;
      state.pending = pendingSignal(signals,await signals.create(proposal),proposal,{market:{prices:Object.fromEntries(r.markets.filter(m=>m.price).map(m=>[m.symbol,m.price]))}});
      note(`${sig.side} ${sig.symbol} $${sig.sizeUsd} -> ${verdict.action} $${verdict.sizeUsd}`);
      return { ok: true, scan: r, signal: proposal.signal, verdict, routing:proposal.routing, awaiting: state.pending ? "yes/no" : null };
    }
    return { ok: true, scan: r, signal: null, verdict: null };
  }

  if (["buy","sell","long","short"].includes(id)) {
    const brief = await mem.recallBrief();
    const selected = options.market || state.market;
    const market = ["long","short"].includes(id) ? {prices:{}} : await getMarket([selected]);
    const sig = { agent: state.agent, side: id.toUpperCase(), symbol: selected,
                  kind:["long","short"].includes(id)?"perp":"spot",leverage:Number(options.leverage ?? 1),slippageBps:Number(options.slippageBps ?? 50),
                  sizeUsd: options.alertBuy===true?5:state.sizeUsd, ...(options.alertBuy===true?{manualConfirmation:true}:{}), reason: `${id} pressed on the pad`, confidence: 1 };
    if (id === "sell") {
      // A sell never asks for more than the signing wallet holds on chain: a sell sized past the balance
      // would only fail at the venue. Above the holdings it sells exactly the holdings (a full close).
      const held = await heldQty(executor, selected);
      if (held === 0) return { ok: false, error: `nothing to sell: the wallet holds no ${selected}` };
      if (held != null) {
        sig.maxBaseQty = held;
        const price = market.prices[selected];
        if (price > 0 && held * price < sig.sizeUsd) { // a full close: sell exactly the holdings
          sig.sizeUsd = Math.max(0.01, Math.ceil(held * price * 100) / 100); sig.sellAll = true;
        }
      }
    }
    const proposal = await propose(sig,brief,{price:market.prices[selected]});
    const {verdict} = proposal;
    state.pending = pendingSignal(signals,await signals.create(proposal),proposal,{market});
    // A refusal decided HERE is journaled too, so the store can answer "what did
    // you turn down, and which rule did it".
    if (verdict.action === "REJECT")
      await mem.journal({
        evaluated: { signal: sig },
        acted: { action: "REJECT", usd: 0, executed: false,
                 ...(verdict.vetoedBy ? { vetoedBy: verdict.vetoedBy } : {}) },
        forward: { why: verdict.why },
      });
    note(`${id.toUpperCase()} ${selected} $${sig.sizeUsd} -> ${verdict.action} $${verdict.sizeUsd}`);
    return { ok: true, signal: proposal.signal, verdict, routing:proposal.routing, awaiting: state.pending ? "yes/no" : null };
  }

  if (id === "yes" || id === "no") {
    const p = state.pending;
    if (!p) return { ok: false, error: "nothing pending" };
    // The kill switch has to stop the HUMAN path too, not just the automated
    // one. Pending is deliberately left intact: re-arm and the same ✓ stands.
    if (id === "yes" && !state.armed) {
      note("YES refused — the pad is disarmed");
      return { ok: false, error: "disarmed — re-arm before trading", armed: false };
    }
    const queued = signals.get(p.id);
    if (!queued || queued.state !== 'awaiting') { state.pending = null; return {ok:false,error:`signal is ${queued?.state || 'unavailable'}`}; }
    const answered = id === 'yes' ? await signals.accept(p.id) : await signals.refuse(p.id);
    state.pending = null;
    if (id === 'yes' && answered.state !== 'accepted') return {ok:false,error:answered.proposal.verdict.why.at(-1),...answered.proposal};
    // The answer is the training signal reflection later learns from.
    await mem.journal({
      evaluated: { signal: p.sig, verdict: p.verdict },
      acted: { action: id === "yes" ? "APPROVED" : "REJECTED", usd: p.verdict.sizeUsd, executed: false },
      forward: { by: "operator", key: id },
    });
    if (id === "no") { note(`rejected ${p.sig.side} ${p.sig.symbol}`); return { ok: true, rejected: true }; }
    if (p.verdict.action !== "EXECUTE") return { ok: false, error: "that signal was not executable" };

    return executor.execute(p.id);
  }

  if (id === "base") return dispatch(ctx, mem, "scan", {}, signals, executor);   // the white key runs the book
  if (id === "portfolio") return { ok: true, ...(await portfolioSnapshot(mem,executor)) };
  // BOOK: the market in hand's top of book on Imperial and Phoenix, read live (books/routes.mjs).
  if (id === "book") return padBook(state.market);
  // TAIL: the long-tail scout raises its call (longtail/calls.mjs), wired by server.mjs.
  if (id === "tail") return ctx.longtail ? ctx.longtail(options) : { ok: false, error: "Setup required: the long-tail scout is not running on this desk" };
  if (id === 'fund') {
    try {return {ok:true,fund:fundRecord(await new AgentWallet(executor).get())};}
    catch(e) {
      if(e.message!==NO_AGENT_WALLET)throw e;
      return {ok:true,portfolio:{message:NO_AGENT_WALLET,rows:[],totalUsd:null}};
    }
  }
  // Stopping voids the decision on the table as well as disarming — the same
  // as POST /panic — and stops every pad bot. A loaded ✓ left behind a kill
  // switch is exactly what bites. The /key route also stops the Autopilot.
  if (id === "kill") {
    state.armed = false; await signals.cancelAll(); state.pending = null;
    const botsStopped = stopPadBots();
    note(`KILL${botsStopped.length ? ` · bots stopped: ${botsStopped.join(", ")}` : ""}`);
    return { ok: true, armed: false, botsStopped };
  }
  // The physical MIC streams the recording to /voice (padlink). From the desk,
  // the same agent answers typed text: an order goes through the gate and waits
  // on ✓; anything else is answered by the agent's brain, which says which one.
  if (id === "mic") {
    const text = typeof options.text === "string" ? options.text.trim() : "";
    if (!text || text.length > 2000)
      return { ok: false, error: "MIC streams to /voice from the pad (hold MIC or the knob and speak); from the desk send {id:'mic', text}" };
    const strategy = strategyIntent(text);
    if (strategy) {
      const a = await answerStrategy(strategy, ctx.agentDesk);
      await mem.journal({ evaluated: { heard: text }, acted: { action: strategy.kind === "hire" && a.ok ? "HIRED" : "ANSWERED", executed: false }, forward: { reply: a.text } });
      note(`mic "${text.slice(0, 40)}" -> strategy ${strategy.kind}`);
      return { ok: true, heard: text, reply: a.speech, detail: a.text, brain: "desk", strategy: strategy.kind };
    }
    const brief = await mem.recallBrief();
    const market = await getMarket([state.market]).catch(() => ({ prices: {} }));
    const sig = parseIntent(text, state.agent, state.market);
    if (sig?.needsMarket) return { ok: false, error: `heard ${sig.side.toLowerCase()} but not which market: "${sig.heard}" is not one this desk trades` };
    if (sig) {
      if (!state.armed) return { ok: false, error: "Killed: re-arm on the pad to trade", armed: false };
      // A guest (guest.mjs) never auto-accepts: its call waits for Confirm or ✓ on the pad.
      const proposal = await propose(options.guest ? { ...sig, manualConfirmation: true, source: "guest" } : sig, brief, { price: market.prices[sig.symbol] });
      state.pending = pendingSignal(signals, await signals.create(proposal), proposal, { market });
      await mem.journal({ evaluated: { heard: text }, acted: { action: "PROPOSED", executed: false }, forward: { verdict: proposal.verdict.action } });
      note(`mic "${text.slice(0, 40)}" -> ${proposal.verdict.action}`);
      return { ok: true, heard: text, signal: proposal.signal, verdict: proposal.verdict, routing: proposal.routing, awaiting: state.pending ? "yes/no" : null };
    }
    // A guest hears about markets, not the owner's book: no positions, journal or remembered history.
    const answer = options.guest ? await think(text, { limits: brief.limits }, market, null) : await think(text, brief, market, mem);
    await mem.journal({ evaluated: { heard: text }, acted: { action: "ANSWERED", executed: false }, forward: { reply: answer.text } });
    note(`mic "${text.slice(0, 40)}" -> ${answer.brain}`);
    return { ok: true, heard: text, reply: answer.text, brain: answer.brain };
  }

  return { ok: false, error: `unknown key '${id}'` };
}
