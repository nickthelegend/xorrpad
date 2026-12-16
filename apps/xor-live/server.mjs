// MIT · Copyright (c) 2026 Nivesh Gajengi
/** XOR Live server: the hosted XOR agent (agent.mjs) with CoinGecko's REST + WebSocket, Claude and Deepgram.
 *
 * Env (keys are read by name, never logged or returned):
 *   COINGECKO_API_KEY, COINGECKO_PLAN=pro    the Analyst plan: REST on pro-api.coingecko.com and the WebSocket stream
 *   ANTHROPIC_API_KEY                        Claude for the agent (XORR_AGENT_MODEL, default claude-haiku-5-5)
 *   DEEPGRAM_API_KEY                         Aura voice for calls and answers, Nova-3 for spoken questions
 *   XOR_ADMIN_TOKEN, XOR_FILL_TOKEN          bearer for POST /api/look and POST /api/fills
 *   XOR_FILL_TOKEN also guards POST /api/handoff (the pad asking the badge to sign a trade)
 *   SCAN_EVERY_S (300) · XOR_USD (5) · SOLANA_READ_RPC · PORT (8080) · DATA_DIR · XORR_USER_DATA (backtest history cache)
 *   XOR_TAPE_POOLS (8): pools on the WebSocket when few survive. Each trade on a watched pool is one message at 0.1 CoinGecko
 *   credit; hot memecoin pools trade hundreds of times a minute, so this is the service's largest credit cost.
 * Routes: docs/xor-live/CONTRACT.md. */
import http from "node:http";
import { readFile, writeFile, mkdir, appendFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { timingSafeEqual } from "node:crypto";
import { LLM } from "../../desk/main/llm.mjs";
import { XorLive, publicCall, poolMessages } from "./agent.mjs";
import { cgPlan } from "../../desk/main/longtail/coingecko.mjs";
import { orient } from "../../desk/main/longtail/scout.mjs";
import { Handoffs } from "./handoff.mjs";
import { Backtests, STRATEGIES } from "./backtests.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const env = process.env, PORT = Number(env.PORT || 8080), SCAN_EVERY = Number(env.SCAN_EVERY_S || 300) * 1000;
const DATA = env.DATA_DIR || path.join(HERE, ".data");
await mkdir(DATA, { recursive: true });
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// ---------- server-sent events ----------
const clients = new Set();
let tradeBudget = 0;
function publish(type, data) {
  if (type === "trade") { if (tradeBudget <= 0) return; tradeBudget--; }     // at most ~20 trade events a second to browsers
  const line = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(line);
  if (type !== "trade") saveSoon();
}
setInterval(() => { tradeBudget = 20; }, 1000).unref();

const llm = new LLM({ provider: "anthropic", model: env.XORR_AGENT_MODEL }, { getKey: async () => env.ANTHROPIC_API_KEY || "" });
const xor = new XorLive({ llm, usd: Number(env.XOR_USD || 5), tapePools: Number(env.XOR_TAPE_POOLS ?? 8), publish, log, readRpc: env.SOLANA_READ_RPC || "https://api.mainnet-beta.solana.com" });

// ---------- persistence (calls, positions, agent runs) ----------
const STATE = path.join(DATA, "state.json");
try { const s = JSON.parse(await readFile(STATE, "utf8")); xor.calls = s.calls || []; xor.positions = s.positions || []; xor.agentLog = s.agent || []; } catch { /* first run */ }
let saving = null;
function saveSoon() { if (saving) return; saving = setTimeout(async () => { saving = null; await writeFile(STATE, JSON.stringify({ calls: xor.calls, positions: xor.positions, agent: xor.agentLog })).catch(e => log("save", e.message)); }, 2000); }

// ---------- the ledger: every decision since launch, append-only (state.json keeps only the last 30) ----------
const LEDGER = path.join(DATA, "ledger.jsonl");
const ledgerRow = run => {
  const o = run.outcome || {};
  const kind = o.call ? "call" : o.pass ? "pass" : o.error ? "error" : o.skipped ? "skipped" : null;
  if (!kind) return null;
  return { id: run.id, at: run.at, trigger: run.trigger, kind, symbol: o.symbol || null, reason: String(o.reason || o.error || o.skipped || "").slice(0, 240), model: run.model || null, tools: (run.steps || []).filter(s => s.tool || s.name).length };
};
const ledger = { rows: [], counts: { call: 0, pass: 0, error: 0, skipped: 0 }, since: null };
function ledgerAdd(r) { ledger.rows.push(r); ledger.counts[r.kind]++; ledger.since ??= r.at; if (ledger.rows.length > 2000) ledger.rows.shift(); }
try {
  for (const line of (await readFile(LEDGER, "utf8")).split("\n")) if (line.trim()) { try { ledgerAdd(JSON.parse(line)); } catch { /* a torn last line */ } }
} catch {
  // First start with a ledger: seed it from the runs state.json kept, oldest first.
  const seed = [...xor.agentLog].reverse().map(ledgerRow).filter(Boolean);
  for (const r of seed) ledgerAdd(r);
  await writeFile(LEDGER, seed.map(r => JSON.stringify(r) + "\n").join("")).catch(e => log("ledger", e.message));
}
xor.onDecision = run => {
  const r = ledgerRow(run);
  if (!r) return;
  ledgerAdd(r);
  appendFile(LEDGER, JSON.stringify(r) + "\n").catch(e => log("ledger", e.message));
};
const ledgerView = (limit = 50) => ({ since: ledger.since, decisions: ledger.rows.length === 0 ? 0 : Object.values(ledger.counts).reduce((a, b) => a + b, 0), ...ledger.counts,
  rows: ledger.rows.slice(-Math.max(1, Math.min(500, limit))).reverse() });

// ---------- CoinGecko WebSocket: OnchainTrade (G2) on the watched pools ----------
class Stream {
  constructor() { this.ws = null; this.pools = []; this.subscribed = new Set(); this.ready = false; this.backoff = 2000; this.got = 0; this.lastAt = null; this.error = null; }
  connect() {
    const key = (env.COINGECKO_API_KEY || "").trim();
    let plan = null; try { plan = cgPlan(env).plan; } catch { /* reported below */ }
    if (!key || plan !== "pro") { this.error = "Setup required: the CoinGecko WebSocket needs COINGECKO_API_KEY on the Analyst plan (COINGECKO_PLAN=pro)"; log(this.error); return; }
    const ws = new WebSocket(`wss://stream.coingecko.com/v1?x_cg_pro_api_key=${encodeURIComponent(key)}`);
    this.ws = ws; this.ready = false; this.subscribed = new Set();          // a new socket starts with no pools
    const id = JSON.stringify({ channel: "OnchainTrade" });
    ws.onopen = () => ws.send(JSON.stringify({ command: "subscribe", identifier: id }));
    ws.onmessage = e => {
      let m; try { m = JSON.parse(String(e.data)); } catch { return; }
      if (m.type === "confirm_subscription") { this.ready = true; this.backoff = 2000; this.error = null; this.setPools(this.pools, true); return; }
      if (m.c === "G2") { this.got++; this.error = null; this.lastAt = new Date().toISOString(); xor.onTrade(m); }
      else if (m.code && m.code >= 4000) { this.error = `CoinGecko stream: ${m.message || m.code}`; log(this.error); }
    };
    ws.onerror = () => { this.error = "CoinGecko stream connection error"; };
    ws.onclose = () => { this.ready = false; log(`stream closed; reconnecting in ${this.backoff / 1000}s`); setTimeout(() => this.connect(), this.backoff); this.backoff = Math.min(60_000, this.backoff * 2); };
  }
  /** Watch exactly `pools`: pools dropped since the last scan are unsubscribed (unset_pools), new ones subscribed. */
  setPools(pools, force = false) {
    const next = [...new Set(pools)].slice(0, 30);
    if (!force && next.join() === this.pools.join()) return;
    this.pools = next;
    if (!this.ready || !this.ws) return;
    const { drop, add, messages } = poolMessages(this.subscribed, next);
    for (const m of messages) this.ws.send(m);
    for (const a of drop) this.subscribed.delete(a);
    for (const a of add) this.subscribed.add(a);
    if (messages.length) log(`watching ${next.length} pools live (+${add.length} −${drop.length})`);
  }
  status() { return { ready: this.ready, pools: this.pools.length, subscribed: this.subscribed.size, trades: this.got, lastTradeAt: this.lastAt, error: this.error }; }
}
const stream = new Stream();

// ---------- the loops ----------
let scanning = null, lastScanError = null;
async function scanAndDecide(trigger = "scan") {
  if (scanning) return scanning;
  scanning = (async () => {
    try { stream.setPools(await xor.runScan()); lastScanError = null; }
    catch (e) { lastScanError = e.message; log("scan failed:", e.message); return; }
    // Give the stream a minute of tape on fresh pools before the scan-triggered decision.
    await new Promise(r => setTimeout(r, Number(env.TAPE_WARMUP_S || 45) * 1000));
    await xor.decide(trigger);
  })().finally(() => { scanning = null; });
  return scanning;
}
setInterval(() => { scanAndDecide().catch(() => {}); }, SCAN_EVERY).unref();
setInterval(() => {
  const s = xor.liveSignal();
  if (s && !scanning) { log(`live signal on ${s.sym}: ${s.flow.buys}b/${s.flow.sells}s $${s.flow.buyUsd} in`); xor.decide("live", s).catch(e => log("decide", e.message)); }
  for (const c of xor.calls) if (c.state === "open" && Date.parse(c.expiresAt) <= Date.now()) { c.state = "expired"; publish("call", publicCall(c)); }
}, 5000).unref();

// ---------- grading, handoffs, trending, backtests ----------
const gradeNow = () => xor.gradeCalls().catch(e => log("grade", e.message));
setInterval(gradeNow, 60_000).unref(); setTimeout(gradeNow, 20_000).unref();
const handoffs = new Handoffs();
const backtests = new Backtests({ log });
/** CoinGecko's trending Solana pools as tradeable tokens: the side that is not SOL or USDC. */
async function trending() {
  const { pools, source } = await xor.cg.trendingPools();
  const seen = new Set(), out = [];
  for (const p of pools) {
    const o = orient(p);
    if (!o || seen.has(o.mint)) continue;
    seen.add(o.mint);
    const base = o.mint === p.baseMint;
    out.push({ sym: String(o.symbol || "?").replace(/^\$/, "").slice(0, 12), name: p.name, mint: o.mint, priceUsd: o.priceUsd,
      change24h: base ? p.changePct.h24 : null,     // CoinGecko's 24 h change is the pool's base token; for a quote-side token it isn't ours
      volume24h: p.volumeUsd.h24 === null ? null : Math.round(p.volumeUsd.h24), liquidityUsd: p.liquidityUsd === null ? null : Math.round(p.liquidityUsd), pool: p.address });
    if (out.length === 10) break;
  }
  return { at: source?.fetchedAt || new Date().toISOString(), source: "Data by CoinGecko (on-chain trending pools, Solana, 1 h)", pools: out };
}

// ---------- Deepgram ----------
const voiceCache = new Map();
async function aura(text) {
  if (!env.DEEPGRAM_API_KEY) throw Object.assign(new Error("Setup required: DEEPGRAM_API_KEY"), { code: 503 });
  const r = await fetch(`https://api.deepgram.com/v1/speak?model=${encodeURIComponent(env.XOR_VOICE || "aura-2-orion-en")}&encoding=mp3`, {
    method: "POST", headers: { authorization: `Token ${env.DEEPGRAM_API_KEY}`, "content-type": "application/json" }, body: JSON.stringify({ text: text.slice(0, 1800) }), signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`Deepgram speak HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}
async function nova(audio, type) {
  if (!env.DEEPGRAM_API_KEY) throw Object.assign(new Error("Setup required: DEEPGRAM_API_KEY"), { code: 503 });
  const terms = ["XOR", "SOL", "CoinGecko", "Jupiter", "long tail", "pass", "buy"].map(k => `&keyterm=${encodeURIComponent(k)}`).join("");
  const r = await fetch(`https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true${terms}`, {
    method: "POST", headers: { authorization: `Token ${env.DEEPGRAM_API_KEY}`, "content-type": type || "audio/webm" }, body: audio, signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`Deepgram listen HTTP ${r.status}`);
  return (await r.json()).results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim() || "";
}
let asks = [];
const askAllowed = () => { const now = Date.now(); asks = asks.filter(t => now - t < 60_000); if (asks.length >= Number(env.ASKS_PER_MIN || 8)) return false; asks.push(now); return true; };

// ---------- HTTP ----------
const bearer = (req, name) => {
  const want = env[name] || "", got = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  return !!want && got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
};
const json = (res, code, body, extra = {}) => { res.writeHead(code, { "content-type": "application/json", "access-control-allow-origin": "*", "cache-control": "no-store", ...extra }); res.end(JSON.stringify(body)); };
const readBody = (req, max = 2_000_000) => new Promise((ok, no) => { const ch = []; let n = 0;
  req.on("data", c => { n += c.length; if (n > max) { no(new Error("body too large")); req.destroy(); } else ch.push(c); }); req.on("end", () => ok(Buffer.concat(ch))); req.on("error", no); });

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x"), p = url.pathname;
  try {
    if (req.method === "OPTIONS") { res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, authorization", "access-control-allow-methods": "GET, POST" }); return res.end(); }
    if (p === "/api/health") return json(res, 200, { ok: true, plan: xor.cg.cfg.plan, stream: stream.status(), scanAt: xor.scan?.at ?? null, scanError: lastScanError, scanning: !!scanning,
      keys: { coingecko: !!env.COINGECKO_API_KEY, anthropic: !!env.ANTHROPIC_API_KEY, deepgram: !!env.DEEPGRAM_API_KEY }, coingeckoCalls: xor.cg.calls });
    if (p === "/api/badge") return json(res, 200, { ...xor.badge(), record: xor.record(), handoff: handoffs.current() });
    if (p === "/api/trending") {
      try { return json(res, 200, await trending()); } catch (e) { return json(res, 502, { error: `CoinGecko trending pools: ${e.message}` }); }
    }
    if (p === "/api/strategies") return json(res, 200, { strategies: STRATEGIES });
    if (p === "/api/backtest" && req.method === "POST") {
      let body; try { body = JSON.parse((await readBody(req, 2000)).toString() || "{}"); } catch { return json(res, 400, { error: "need a JSON body" }); }
      try { return json(res, 200, await backtests.run(body)); }
      catch (e) { return json(res, e.code === 504 ? 504 : /^(symbol|strategy|days|unknown field|need a JSON)/.test(e.message) ? 400 : 502, { error: e.message }); }
    }
    if (p === "/api/handoff" && req.method === "POST") {
      if (!bearer(req, "XOR_FILL_TOKEN")) return json(res, 401, { error: "XOR_FILL_TOKEN required" });
      let body; try { body = JSON.parse((await readBody(req, 2000)).toString() || "{}"); } catch { return json(res, 400, { error: "need a JSON body" }); }
      try { const h = handoffs.add(body); log(`handoff ${h.id}: ${h.side} $${h.usd} ${h.sym}`); return json(res, 200, { id: h.id }); } catch (e) { return json(res, 400, { error: e.message }); }
    }
    if (/^\/api\/handoff\/[0-9a-f]{8}\/done$/.test(p) && req.method === "POST") {
      if (!bearer(req, "XOR_FILL_TOKEN")) return json(res, 401, { error: "XOR_FILL_TOKEN required" });
      return handoffs.done(p.split("/")[3]) ? json(res, 200, { ok: true }) : json(res, 404, { error: "unknown handoff" });
    }
    if (p === "/api/ledger") return json(res, 200, ledgerView(Number(url.searchParams.get("limit")) || 50));
    if (p === "/api/live") return json(res, 200, { ledger: (({ rows, ...v }) => v)(ledgerView(1)), ...xor.state(), stream: stream.status(), scanning: !!scanning, scanError: lastScanError, nextScanInSeconds: xor.scan ? Math.max(0, Math.round((Date.parse(xor.scan.at) + SCAN_EVERY - Date.now()) / 1000)) : null });
    if (p.startsWith("/api/call/")) {
      const c = xor.calls.find(x => x.id === p.slice(10));
      if (!c) return json(res, 404, { error: "unknown call" });
      if (c.state === "expired" || Date.parse(c.expiresAt) <= Date.now() && c.state === "open") return json(res, 410, { error: "this call expired", call: publicCall(c) });
      return json(res, 200, url.searchParams.has("deep") ? c : publicCall(c));
    }
    if (p === "/api/stream") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", "access-control-allow-origin": "*", "x-accel-buffering": "no" });
      res.write(`event: hello\ndata: ${JSON.stringify({ at: new Date().toISOString() })}\n\n`);
      clients.add(res); const ping = setInterval(() => res.write(": ping\n\n"), 20_000);
      req.on("close", () => { clearInterval(ping); clients.delete(res); });
      return;
    }
    if (p === "/api/look" && req.method === "POST") {
      if (!bearer(req, "XOR_ADMIN_TOKEN")) return json(res, 401, { error: "XOR_ADMIN_TOKEN required" });
      const body = JSON.parse((await readBody(req)).toString() || "{}");
      if (body.rescan || !xor.scan) { scanAndDecide("owner").catch(() => {}); return json(res, 202, { started: "scan, then decide" }); }
      return json(res, 200, await xor.decide("owner"));
    }
    if (p === "/api/fills" && req.method === "POST") {
      if (!bearer(req, "XOR_FILL_TOKEN")) return json(res, 401, { error: "XOR_FILL_TOKEN required" });
      const b = JSON.parse((await readBody(req)).toString() || "{}");
      if (!b.callId || !["badge", "pad"].includes(b.via) || !["mainnet", "fork", "sim"].includes(b.network) || !b.signature) return json(res, 400, { error: "need callId, via (badge|pad), network (mainnet|fork|sim), signature" });
      if (b.side !== undefined && !["buy", "sell"].includes(b.side)) return json(res, 400, { error: "side must be buy or sell (default buy)" });
      try { return json(res, 200, xor.fill(b)); } catch (e) { return json(res, 400, { error: e.message }); }
    }
    if (p === "/api/ask" && req.method === "POST") {
      if (!askAllowed()) return json(res, 429, { error: "XOR is answering others; ask again in a minute" });
      const type = String(req.headers["content-type"] || "");
      let question, heard = null;
      if (type.startsWith("application/json")) question = JSON.parse((await readBody(req, 4000)).toString()).text;
      else { heard = await nova(await readBody(req), type); question = heard; }
      if (!question?.trim()) return json(res, 400, { error: heard === "" ? "Deepgram heard nothing; try again closer to the mic" : "ask something" });
      const a = await xor.ask(question);
      return json(res, 200, { question, heard, ...a });
    }
    if (p === "/api/speak" && req.method === "POST") {
      if (!askAllowed()) return json(res, 429, { error: "busy" });
      const text = JSON.parse((await readBody(req, 4000)).toString()).text;
      const mp3 = await aura(String(text || "").slice(0, 600));
      res.writeHead(200, { "content-type": "audio/mpeg", "access-control-allow-origin": "*" }); return res.end(mp3);
    }
    if (p.startsWith("/api/voice/")) {
      const id = p.slice(11), c = xor.calls.find(x => x.id === id);
      const text = c ? c.speech : (() => { const run = xor.agentLog.find(r => r.id === id); return run?.outcome?.pass ? `XOR passes. ${run.outcome.reason}` : null; })();
      if (!text) return json(res, 404, { error: "unknown call" });
      if (!voiceCache.has(id)) voiceCache.set(id, await aura(text));
      if (voiceCache.size > 60) voiceCache.delete(voiceCache.keys().next().value);
      res.writeHead(200, { "content-type": "audio/mpeg", "cache-control": "public, max-age=3600", "access-control-allow-origin": "*" }); return res.end(voiceCache.get(id));
    }
    if (p === "/" || p === "/index.html") { res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }); return res.end(await readFile(path.join(HERE, "public", "index.html"))); }
    if (/^\/[a-z0-9-]+\.(png|svg|webp|jpg)$/.test(p)) {
      const f = await readFile(path.join(HERE, "public", p.slice(1))).catch(() => null);
      if (f) { res.writeHead(200, { "content-type": p.endsWith(".svg") ? "image/svg+xml" : `image/${p.split(".").pop()}`, "cache-control": "public, max-age=86400" }); return res.end(f); }
    }
    json(res, 404, { error: "not found" });
  } catch (e) { json(res, e.code === 503 ? 503 : 500, { error: e.message }); }
}).listen(PORT, () => {
  log(`XOR Live on :${PORT} · CoinGecko ${xor.cg.cfg.plan} · scan every ${SCAN_EVERY / 1000}s`);
  stream.connect();
  scanAndDecide().catch(() => {});
});
const stop = () => { log("stopping"); process.exit(0); };
process.on("SIGTERM", stop); process.on("SIGINT", stop);
