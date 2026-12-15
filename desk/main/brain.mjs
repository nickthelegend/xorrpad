// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Hosted brain, local keys.
 *
 * With XORR_BRAIN_URL and XORR_BRAIN_TOKEN set, the pad's MIC audio goes from this desk to the hosted brain
 * (apps/pad-cloud on the VPS: Deepgram Nova-3, then Claude Haiku with a strict intent schema). The brain answers with
 * {transcript, intents[], say, timings}; it never signs and holds no wallet key. This module then runs each intent HERE,
 * with this desk's own tickets and tools: a trade becomes the same pad ticket or gated signal a key press makes
 * (decide() first, then pad-perp-ticket / POST /signals), and nothing fills until the owner holds YES on the pad.
 * Without the env pair the desk keeps its local voice path (voice.mjs / voice-deepgram.mjs) unchanged. */
import { normalize } from "../../apps/pad-cloud/intents.mjs";
import { decide } from "./decide.mjs";
import { pushPerpTicket } from "./pad-voice-perps.mjs";
import { BOOK } from "./strategies.mjs";
import { executeTool, sendToBadge, turnOnBacktest } from "./agent-tools.mjs";

export const KEYS_LINE = "keys stay on this Mac";
const MAX_PCM = 384000; // 12 s of 16 kHz s16le mono

/** The connection to the hosted brain, with the state and round trip the desktop shows. */
export class BrainClient {
  constructor({ url = process.env.XORR_BRAIN_URL, token = process.env.XORR_BRAIN_TOKEN, fetch: f = globalThis.fetch } = {}) {
    this.url = String(url || "").replace(/\/+$/, ""); this.token = token || ""; this.fetch = f;
    this.host = this.url ? new URL(this.url).host : null;
    this.state = this.enabled() ? "connecting" : "off"; this.rttMs = null; this.checkedAt = null; this.error = null; this.last = null;
  }
  enabled() { return !!(this.url && this.token); }
  status() {
    const s = { on: this.enabled(), url: this.url || null, host: this.host, state: this.state, rttMs: this.rttMs, checkedAt: this.checkedAt, error: this.error,
      signs: false, keys: KEYS_LINE, last: this.last };
    s.line = s.on ? `Brain: ${this.host} · ${this.state}${this.rttMs != null ? ` · ${this.rttMs} ms` : ""} · ${KEYS_LINE}`
      : "Brain: local (XORR_BRAIN_URL not set) · " + KEYS_LINE;
    return s;
  }
  async call(path, init = {}) {
    if (!this.enabled()) throw Object.assign(Error("Setup required: XORR_BRAIN_URL and XORR_BRAIN_TOKEN"), { status: 503 });
    const t0 = Date.now();
    let r, body;
    try {
      r = await this.fetch(this.url + path, { ...init, headers: { authorization: `Bearer ${this.token}`, ...(init.headers || {}) }, signal: AbortSignal.timeout(init.timeoutMs || 45000) });
      body = await r.json().catch(() => ({}));
    } catch (e) {
      this.state = "unreachable"; this.error = e.message; this.checkedAt = new Date().toISOString();
      throw Object.assign(Error(`Brain unreachable: ${e.message}`), { status: 502 });
    }
    this.rttMs = Date.now() - t0; this.checkedAt = new Date().toISOString();
    if (!r.ok) {
      this.state = r.status === 401 ? "token refused" : "error"; this.error = body.error || `HTTP ${r.status}`;
      throw Object.assign(Error(`Brain: ${this.error}`), { status: r.status === 401 ? 503 : 502 });
    }
    this.state = "connected"; this.error = null;
    return { ...body, rttMs: this.rttMs };
  }
  /** The desk's heartbeat (authenticated, so a refused token shows up here): the brain counts connected desks by it. */
  async ping() {
    try { return await this.call("/v1/desk/heartbeat", { method: "POST", timeoutMs: 8000 }); } catch (e) { return { ok: false, error: e.message }; }
  }
  /** pcm: 16 kHz s16le mono, at most 12 s. */
  async voice(pcm) {
    if (!Buffer.isBuffer(pcm) || !pcm.length || pcm.length % 2 || pcm.length > MAX_PCM) throw Object.assign(Error("send 16 kHz mono 16-bit PCM, at most 12 seconds"), { status: 400 });
    return this.heard(await this.call("/v1/voice", { method: "POST", headers: { "content-type": "application/octet-stream" }, body: pcm }));
  }
  async text(text) {
    return this.heard(await this.call("/v1/text", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) }));
  }
  heard(out) {
    // The brain's intents are re-checked here against the same schema module: the desk never runs a shape it does not know.
    const checked = normalize({ intents: out.intents, say: out.say });
    const answers = (out.intents || []).filter(i => i?.type === "ask" && i.answer);
    checked.intents.forEach(i => { if (i.type === "ask") i.answer = answers.shift()?.answer || null; });
    this.last = { at: new Date().toISOString(), transcript: out.transcript, intents: checked.intents.map(i => i.type), rttMs: out.rttMs, timings: out.timings };
    return { transcript: out.transcript || "", intents: checked.intents, rejected: [...(out.rejected || []), ...checked.rejected], say: out.say || checked.say,
      model: out.model, timings: { ...(out.timings || {}), rttMs: out.rttMs } };
  }
}

const words = s => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** "volume thrust" / "momentum" → a BOOK strategy name, or null. */
export function bookName(name) {
  if (!name) return null;
  const w = words(name).replace(/ strategy$/, "");
  return Object.keys(BOOK).find(k => words(k) === w) || Object.keys(BOOK).find(k => words(k).includes(w) || w.includes(words(k))) || null;
}
const usdOf = v => Number.isFinite(v) && v > 0 ? Math.round(v) : null;

/** Run the intents in order on this desk. ctx: {link, device, request(route, body), settings, callDesk, isArmed(), brief(),
 *  memo (per-desk memory: last backtest, last trade or call for send_to_badge)}. Returns one result per intent. */
export async function runIntents(intents, ctx) {
  const results = [];
  for (const intent of intents) {
    const t0 = Date.now();
    let r;
    try { r = await runIntent(intent, ctx); }
    catch (e) { r = { ok: false, detail: e.message }; }
    results.push({ type: intent.type, intent, ms: Date.now() - t0, ...r });
  }
  return results;
}

function peerOf(ctx) {
  const peer = ctx.link?.sessionPeer?.(ctx.device === "desk" ? undefined : ctx.device);
  if (!peer) throw Error("Pair the pad first: tickets show on the pad and only its YES signs");
  return peer;
}
function armed(ctx) { if (!ctx.isArmed()) throw Error("Killed: re-arm on the pad to trade"); }
async function gate(ctx, sig) {
  const verdict = decide({ agent: "voice", source: "brain-voice", manualConfirmation: true, confidence: 1, ...sig }, await ctx.brief());
  if (verdict.action !== "EXECUTE") throw Error(`Desk refused: ${(verdict.why || []).at(-1) || verdict.ruleId}`);
  return verdict;
}
async function perpTicket(ctx, order, said) {
  const t = await pushPerpTicket(ctx.link, order, { device: ctx.device === "desk" ? undefined : ctx.device });
  ctx.memo.lastTrade = { side: order.side === "short" ? "sell" : "buy", symbol: order.market, usd: order.usd };
  if (t.ok) ctx.memo.lastPerp = { market: order.market, side: order.side };
  return { ok: t.ok, ticket: t.ticket, network: t.network, summary: t.summary, detail: t.ok ? `${said} On the pad: hold YES to sign.` : t.detail };
}
function shownCall(ctx, id) {
  const open = [...(ctx.callDesk?.calls?.values?.() || [])].filter(c => c.state === "shown" && Date.parse(c.expiresAt) > Date.now());
  const c = id ? open.find(x => x.id === id || x.id.startsWith(id)) : open.sort((a, b) => Date.parse(b.shownAt) - Date.parse(a.shownAt))[0];
  if (!c) throw Error("No strategy call is on the pad right now");
  return c;
}

async function runIntent(i, ctx) {
  const preset = ctx.settings.read().callPreset || { usd: 10, leverage: 5 };
  switch (i.type) {
    case "open": {
      armed(ctx);
      const usd = usdOf(i.usd) ?? preset.usd, leverage = Math.round(i.leverage ?? preset.leverage);
      await gate(ctx, { kind: "perp", side: i.side === "short" ? "SHORT" : "LONG", symbol: i.market, sizeUsd: usd, leverage, reason: "spoken order (hosted brain)" });
      return perpTicket(ctx, { market: i.market, side: i.side, usd, leverage, operation: "open" }, `${i.side} ${i.market} $${usd} at ${leverage}x.`);
    }
    case "close": case "close_all": {
      armed(ctx);
      const fraction = i.type === "close_all" ? 1 : i.fraction;
      if (!(fraction >= 0.99 || Math.abs(fraction - 0.5) < 0.01)) throw Error("The pad closes half or all of a position");
      const operation = fraction >= 0.99 ? "full" : "half", market = i.market || ctx.memo.lastPerp?.market || "SOL";
      // The venue reads the open position and its side (pad-phoenix reduce / jupperps positions); side is a hint only.
      const side = ctx.memo.lastPerp?.market === market ? ctx.memo.lastPerp.side : "long";
      const t = await pushPerpTicket(ctx.link, { market, side, usd: 10, leverage: 1, operation }, { device: ctx.device === "desk" ? undefined : ctx.device });
      return { ok: t.ok, ticket: t.ticket, network: t.network, summary: t.summary,
        detail: t.ok ? `Close ${operation === "half" ? "half" : "all"} of ${market}${i.type === "close_all" ? " (every open perp, one ticket at a time)" : ""}. Hold YES to sign.` : t.detail };
    }
    case "predict": {
      armed(ctx);
      const usd = usdOf(i.usd) ?? 5;
      if (process.env.XORR_LOCALFORK === "1") {
        // The fork has the real pm-AMM program: the open market on this asset, as a gated signal the pad's YES takes.
        const { markets = [] } = await ctx.request("/pm/markets");
        const m = markets.filter(x => new RegExp(`\\b${i.asset}\\b`, "i").test(x.name || "") && (x.endTs * 1000 > Date.now() + 60000)).sort((a, b) => a.endTs - b.endTs)[0];
        if (!m) throw Error(`No open ${i.asset} prediction market on this fork`);
        const p = await ctx.request("/signals", { kind: "predict", market: m.market, marketName: m.name, side: i.direction === "up" ? "yes" : "no", size: usd, source: "pad-predict", reason: `spoken: ${i.asset} ${i.direction}${i.window ? " in " + i.window : ""}` });
        if (p.verdict?.action !== "EXECUTE") throw Error(`Desk refused: ${(p.verdict?.why || []).at(-1) || p.verdict?.ruleId}`);
        return { ok: true, signalId: p.signalId, market: m.market, detail: `${i.asset} ${i.direction}: $${usd} on "${m.name}". Press YES on the pad to take it.` };
      }
      // Mainnet: the pad's Up/Down ticket on Jupiter Prediction's live rounds; the owner picks Up or Down there.
      const peer = peerOf(ctx), page = await ctx.link.hardwareAction({ action: "desk:prediction" }, peer);
      ctx.link.send(peer, page);
      return { ok: page?.page === "prediction", ticket: page?.id || null, detail: page?.page === "prediction" ? `${page.headline}: press ${i.direction === "up" ? "Up" : "Down"} on the pad, then hold YES.` : page?.detail };
    }
    case "buy": case "sell": {
      armed(ctx);
      const usd = usdOf(i.usd) ?? preset.usd;
      if (String(i.token).startsWith("trending")) {
        if (i.type === "sell") throw Error("Sell a token you hold by its name");
        const { xorTrending } = await import("./longtail/xorlive.mjs");
        const n = Number(String(i.token).split(":")[1] || 1), t = await xorTrending();
        const hit = t.pools[n - 1];
        if (!hit) throw Error("CoinGecko's trending list is empty right now");
        const out = await executeTool("buy_trending", { mint: hit.mint, usd }, { request: ctx.request, signals: ctx.signals, device: ctx.device });
        ctx.memo.lastTrade = { side: "buy", symbol: hit.symbol, mint: hit.mint, usd };
        const x = out?.proposal;
        return { ok: !!x && !out.error, token: { symbol: hit.symbol, mint: hit.mint, rank: n }, proposal: x?.id || null, signalId: x?.signalId || x?.id || null,
          detail: x ? `Trending #${n} ${hit.symbol} (CoinGecko): buy $${usd} routed to ${x.venue}. ${x.status === "awaiting" || x.status === "proposed" ? "Hold YES on the pad." : x.reason || x.status}` : out?.error || "no route" };
      }
      // source agent-proposal: manualConfirmation, so a spoken spot trade never auto-accepts; only the pad's YES fills it.
      const p = await ctx.request("/signals", { kind: "spot", market: i.token, side: i.type, size: usd, source: "agent-proposal", reason: `spoken: ${i.type} $${usd} of ${i.token}` });
      if (p.verdict?.action !== "EXECUTE") throw Error(`Desk refused: ${(p.verdict?.why || []).at(-1) || p.verdict?.ruleId}`);
      ctx.memo.lastTrade = { side: i.type, symbol: i.token, usd };
      return { ok: true, signalId: p.signalId, detail: `${i.type} $${usd} of ${i.token}${p.routing?.best ? ` via ${p.routing.best.venue}` : ""}. Press YES on the pad.` };
    }
    case "alert": {
      if (i.then) {
        const t = { market: i.market, [i.condition]: i.price, side: i.then.side, usd: usdOf(i.then.usd) ?? preset.usd, leverage: Math.round(i.then.leverage ?? preset.leverage) };
        const r = await ctx.request("/pad/perp-triggers", t);
        return { ok: true, armed: r, detail: `Armed: when ${i.market} goes ${i.condition} $${i.price}, a ${t.side} $${t.usd} ${t.leverage}x ticket comes to the pad.` };
      }
      const r = await ctx.request("/autopilot/tool", { name: "set_alert", arguments: { kind: "price", asset: i.market, direction: i.condition, level: i.price } });
      return { ok: !!r.ok, alert: r.alert?.id || null, detail: `Alert set: ${i.market} ${i.condition} $${i.price}${r.nowPrice ? ` (now $${Number(r.nowPrice).toFixed(2)})` : ""}.` };
    }
    case "strategy": {
      const name = bookName(i.name), symbol = i.market || "SOL";
      if (i.action === "backtest") {
        if (!name) throw Error(`Name a strategy: ${Object.keys(BOOK).join(", ")}`);
        const to = Math.floor(Date.now() / 3600000) * 3600, args = { symbol, strategy: name, from: to - 14 * 86400, to, venue: "jupperps", resolution: "60" };
        const r = await ctx.request("/backtest", args);
        ctx.memo.lastBacktest = [{ role: "assistant", content: "", toolCalls: [{ id: "brain-bt", name: "backtest", arguments: args }] },
          { role: "tool", name: "backtest", toolCallId: "brain-bt", content: JSON.stringify({ symbol, strategy: name, returnPct: r.returnPct, tradeCount: r.tradeCount }) }];
        return { ok: true, detail: `${name.replace(/_/g, " ")} on ${symbol}, last 14 days: ${Number.isFinite(r.returnPct) ? `${r.returnPct >= 0 ? "+" : ""}${r.returnPct.toFixed(2)}%` : "no result"} over ${r.tradeCount ?? 0} trades.` };
      }
      if (i.action === "turn_on") {
        const r = await turnOnBacktest({}, { request: ctx.request, transcript: ctx.memo.lastBacktest || [] });
        return { ok: !!r.started, detail: r.say || r.needs || r.error };
      }
      if (i.action === "arm") {
        armed(ctx);
        if (!name) throw Error(`Name a strategy: ${Object.keys(BOOK).join(", ")}`);
        const bot = `${name}-${symbol}`.replace(/[^\w-]/g, "").slice(0, 24), tool = (n, a) => ctx.request("/autopilot/tool", { name: n, arguments: a });
        await tool("attach_strategy", { bot, strategy: `book:${name}`, venue: "meteora", market: symbol, usd: preset.usd, signalAsset: symbol });
        const s = await tool("start_bot", { bot });
        return { ok: !!s.bot?.running, detail: `Armed ${name.replace(/_/g, " ")} on ${symbol} as bot ${bot}, $${preset.usd} a trade inside your grant. KILL stops it.` };
      }
      // disarm: the named bot, or every armed pad strategy.
      if (name) { const r = await ctx.request("/autopilot/tool", { name: "stop_bot", arguments: { bot: `${name}-${symbol}`.replace(/[^\w-]/g, "").slice(0, 24) } }); return { ok: true, detail: `Stopped ${name.replace(/_/g, " ")}.`, result: r }; }
      const r = await ctx.request("/pad/perp-triggers", { cancel: "all" });
      return { ok: true, detail: `Disarmed ${r.cancelled ?? 0} pad strateg${r.cancelled === 1 ? "y" : "ies"}.` };
    }
    case "take_call": case "skip_call": {
      const c = shownCall(ctx, i.id), peer = peerOf(ctx);
      const follow = c.direction;
      const action = i.type === "skip_call" ? "desk:call_skip" : i.fade || (i.side && i.side !== follow) ? "desk:call_fade" : "desk:call_agree";
      const page = await ctx.callDesk.action(peer, { action, ticket: c.id });
      if (page) ctx.link.send(peer, page);
      ctx.memo.lastCall = c; if (action !== "desk:call_skip") ctx.memo.lastPerp = { market: c.asset, side: c.side };
      ctx.memo.lastTrade = { side: c.direction === "up" ? "buy" : "sell", symbol: c.asset, usd: c.preset?.usd ?? preset.usd };
      if (action === "desk:call_skip") return { ok: true, call: c.id, detail: `Skipped the ${c.asset} call.` };
      return { ok: !!page?.id, call: c.id, ticket: page?.id || null, network: page?.network, detail: page?.id ? `${action === "desk:call_agree" ? "Agreed" : "Faded"}: ${c.side} ${c.asset}. Hold YES to sign.` : page?.detail || "ticket failed" };
    }
    case "preset": {
      const usd = usdOf(i.usd) ?? preset.usd, leverage = i.leverage ? Math.round(i.leverage) : preset.leverage;
      const s = ctx.settings.update({ callPreset: { usd, leverage } });
      return { ok: true, preset: s.callPreset, detail: `Preset for strategy calls: $${s.callPreset.usd} at ${s.callPreset.leverage}x.` };
    }
    case "portfolio": case "pnl": {
      const p = await ctx.request("/portfolio");
      const rows = (p.portfolio?.rows || []).filter(r => r && r.amount > 0);
      const held = rows.map(r => `${+Number(r.amount).toPrecision(4)} ${r.symbol}`).join(", ") || "nothing";
      const total = Number.isFinite(p.totalUsd) ? `$${p.totalUsd.toFixed(2)}` : "no USD value on this network";
      if (i.type === "portfolio") return { ok: true, detail: `You hold ${held}; total ${total}.` };
      const pnl = p.memory?.positions ? Object.values(p.memory.positions).reduce((n, x) => n + (Number(x.pnlUsd ?? x.unrealizedUsd ?? 0) || 0), 0) : null;
      return { ok: true, detail: `${pnl != null ? `Book P&L ${pnl >= 0 ? "+" : "-"}$${Math.abs(pnl).toFixed(2)}. ` : ""}Holding ${held}; total ${total}.` };
    }
    case "price": {
      const live = ctx.callDesk?.chart?.chart?.(i.market);
      if (live?.price) return { ok: true, price: live.price, detail: `${i.market} is $${live.price.toFixed(2)} (CoinGecko, live).` };
      let price = null, source = "";
      try { const c = await ctx.request(`/pad/chart?symbol=${encodeURIComponent(i.market)}`); price = c.price ?? c.closes?.at(-1); source = c.source || "desk chart"; } catch { /* not a desk market */ }
      if (!Number.isFinite(price)) {
        const m = (await (await import("./chains/jupperps.mjs")).perpMarkets()).find(x => x.market === i.market);
        price = m?.markPrice; source = "Jupiter Perps mark";
      }
      if (!Number.isFinite(price)) throw Error(`No price for ${i.market}`);
      return { ok: true, price, source, detail: `${i.market} is $${Number(price).toFixed(2)}.` };
    }
    case "send_to_badge": {
      const t = ctx.memo.lastTrade;
      if (!t) throw Error("Nothing to send yet: take a call or a trade first");
      const r = await sendToBadge({ side: t.side, symbol: t.mint ? undefined : t.symbol, mint: t.mint, usd: Math.min(100, Math.max(1, Math.round(t.usd || 5))) });
      return { ok: !!r.sent, handoff: r.id, detail: r.say };
    }
    case "kill": {
      // The same as the pad's KILL (padlink "kill" message): latch the pad, stop everything on the desk, then offer
      // the reduce-only FLATTEN ALL plan on the pad, which only the owner's YES executes.
      let peer = null;
      try { peer = peerOf(ctx); } catch { /* no pad: the desk still stops */ }
      if (peer) { ctx.link.flatten?.cancel(peer.device); ctx.link.killed.add(peer.device); ctx.link.pushStatus(peer.device); }
      const r = await ctx.request("/key", { id: "kill" });
      if (peer) { ctx.link.pushStatus(peer.device); ctx.link.send(peer, { type: "kill_sync" }); ctx.link.startFlatten(peer); }
      return { ok: true, detail: `Killed. ${r.stopped || "Everything stopped."}${peer ? " Flatten-all is on the pad: hold YES to close what's open." : ""}`.trim(),
        result: { armed: false, stopped: r.stopped || null, padLatched: !!peer } };
    }
    case "ask": return { ok: !!i.answer, detail: i.answer || "The brain had no answer." };
    default: throw Error(`Unknown intent ${i.type}`);
  }
}

/** What the pad says after a turn: the brain's line, then any result the owner must hear (refusals, failures, answers). */
export function spokenReply(heard, results) {
  if (!heard.intents.length) return heard.say || "I didn't catch that. Say it again, ser.";
  const parts = [];
  for (const r of results) parts.push(r.ok ? r.detail : `Couldn't ${r.type.replace("_", " ")}: ${r.detail}`);
  return parts.filter(Boolean).join(" ") || heard.say;
}
