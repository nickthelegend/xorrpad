// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The xorrpad brain: the hosted half of the pad's voice. The desk posts the PCM its pad recorded (or typed text); the
 * brain hears it with Deepgram Nova-3, turns it into intents with Claude Haiku (structured outputs against
 * intents.mjs SCHEMA, the same file the desk imports), answers questions with the hosted pad agent
 * (desk/main/hosted-pad.mjs: read-only tools, no wallet) and serves the strategy-call feed. It never signs: the desk
 * builds every trade with its own key and the owner holds YES on the pad.
 *
 * Env (read by name, never logged or returned):
 *   ANTHROPIC_API_KEY, DEEPGRAM_API_KEY, COINGECKO_API_KEY (+ COINGECKO_PLAN=pro)
 *   XORR_BRAIN_TOKENS      comma-separated bearer tokens, one per desk
 *   XORR_BRAIN_MODEL       default claude-haiku-5-5
 *   XORR_BRAIN_PER_MIN (30) · XORR_BRAIN_PER_DAY (600) · XOR_LIVE_URL (http://xor-live:8080) · PORT (8080)
 * Routes:
 *   GET  /health                 open
 *   POST /v1/voice               raw 16 kHz s16le mono PCM, at most 12 s (384000 bytes)
 *   POST /v1/text                {"text": "..."} (at most 500 characters)
 *   GET  /v1/calls/latest        PUBLIC: the last 20 calls, newest first, each with expired true/false (open = how many are live)
 *   GET  /v1/calls/stream        PUBLIC: the same as server-sent events ("call" events), at most 200 viewers
 *   POST /v1/desk/heartbeat      a desk says it is connected (every 15 s)
 *   POST /v1/try                 PUBLIC, no token: {"text"} (300 chars) or raw PCM (8 s); per IP 6/min + 60/day,
 *                                1500/day in all; the same answer as /v1/voice and /v1/text, executes nothing
 *   GET  /v1/stats               PUBLIC: uptime, turns today, median ms per stage, last 10 intents (names + timings), desks
 *   GET  /*                      apps/pad-cloud/public (the judges' page)
 * /v1/voice and /v1/text answer {transcript, intents, rejected, say, model, timings:{sttMs, llmMs, askMs, totalMs}}.
 * Anything carrying CoinGecko-derived data (calls, ask answers, stats' call count) has "attribution":"Data by CoinGecko".
 * No CORS headers anywhere: browsers only reach it same-origin; /v1/try refuses a foreign Origin. */
import http from "node:http";
import { existsSync } from "node:fs";
import { readFile, stat, writeFile, mkdir, rename } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { createHash, timingSafeEqual } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { SCHEMA, SYSTEM, normalize } from "./intents.mjs";
import { speechRequest } from "../../desk/main/voice-deepgram.mjs";
import { LLM } from "../../desk/main/llm.mjs";
import { pcmToWav } from "./wav.mjs";
import { cgPlan } from "../../desk/main/longtail/coingecko.mjs";

const env = process.env, PORT = Number(env.PORT || 8080);
const MODEL = env.XORR_BRAIN_MODEL || "claude-haiku-5-5";
const MAX_PCM = 384_000, MAX_TEXT = 500, TRY_PCM = 256_000, TRY_TEXT = 300;
const ATTRIBUTION = "Data by CoinGecko", STARTED = Date.now();
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// ---------- auth + rate limit ----------
const TOKENS = String(env.XORR_BRAIN_TOKENS || "").split(",").map(t => t.trim()).filter(t => t.length >= 16).map(t => Buffer.from(t));
/** The index of the matching token (compared in constant time against every token), or -1. */
export function tokenIndex(header, tokens = TOKENS) {
  const got = Buffer.from(String(header || "").replace(/^Bearer\s+/i, ""));
  let hit = -1;
  tokens.forEach((want, i) => { if (got.length === want.length && timingSafeEqual(got, want) && hit < 0) hit = i; });
  return hit;
}
/** Sliding windows per token: [[ms, max], ...]. Returns 0 when allowed, else the seconds to wait. */
export class Limiter {
  constructor(windows) { this.windows = windows; this.hits = new Map(); }
  take(key, now = Date.now()) {
    const longest = Math.max(...this.windows.map(([ms]) => ms));
    const list = (this.hits.get(key) || []).filter(t => now - t < longest);
    for (const [ms, max] of this.windows) {
      const inWindow = list.filter(t => now - t < ms);
      if (inWindow.length >= max) { this.hits.set(key, list); return Math.max(1, Math.ceil((inWindow[0] + ms - now) / 1000)); }
    }
    list.push(now); this.hits.set(key, list);
    return 0;
  }
}
const limiter = new Limiter([[60_000, Number(env.XORR_BRAIN_PER_MIN || 30)], [86_400_000, Number(env.XORR_BRAIN_PER_DAY || 600)]]);
// The public demo: per visitor IP, and a ceiling for everyone together.
const tryLimiter = new Limiter([[60_000, Number(env.XORR_TRY_PER_MIN || 6)], [86_400_000, Number(env.XORR_TRY_PER_DAY || 60)]]);
const tryGlobal = new Limiter([[86_400_000, Number(env.XORR_TRY_GLOBAL_PER_DAY || 1500)]]);
/** The visitor's IP: the last X-Forwarded-For hop is the one Traefik added (earlier hops are whatever the client sent). */
export function clientIp(req) {
  const hops = String(req.headers["x-forwarded-for"] || "").split(",").map(x => x.trim()).filter(Boolean);
  return hops.at(-1) || req.socket.remoteAddress || "unknown";
}

// ---------- stats (no visitor text is ever kept: intent names and timings only) ----------
const utcDay = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
const stats = { day: utcDay(), voice: 0, text: 0, public: 0, calls: 0, timings: [], last: [] };
const desks = new Map(); // token key -> last heartbeat ms
function rollDay() { const d = utcDay(); if (d !== stats.day) Object.assign(stats, { day: d, voice: 0, text: 0, public: 0, calls: 0, timings: [] }); }
function record(via, source, out) {
  rollDay();
  stats[via]++; if (source === "try") stats.public++;
  const t = out.timings;
  stats.timings.push({ via, sttMs: t.sttMs, llmMs: t.llmMs, askMs: t.askMs, totalMs: t.totalMs }); if (stats.timings.length > 5000) stats.timings.shift();
  stats.last.unshift({ at: new Date().toISOString(), via, source, intents: out.intents.map(i => i.type), timings: { ...t } }); stats.last.length = Math.min(stats.last.length, 10);
}
const median = xs => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };
const liveDesks = (now = Date.now()) => { for (const [k, t] of desks) if (now - t > 45_000) desks.delete(k); return desks.size; };
function statsBody() {
  rollDay();
  const T = stats.timings, asked = T.filter(t => t.askMs > 0);
  return { service: "xorrpad-brain", model: MODEL, startedAt: new Date(STARTED).toISOString(), uptimeS: Math.round((Date.now() - STARTED) / 1000), day: stats.day,
    turnsToday: { voice: stats.voice, text: stats.text, total: stats.voice + stats.text, public: stats.public },
    medianMs: { stt: median(T.filter(t => t.via === "voice").map(t => t.sttMs)), llm: median(T.map(t => t.llmMs)), ask: median(asked.map(t => t.askMs)), total: median(T.map(t => t.totalMs)), turns: T.length },
    lastIntents: stats.last, callsToday: stats.calls, calls: scanner ? "live" : "setup required", desks: liveDesks(), signs: false, attribution: ATTRIBUTION };
}

// ---------- Deepgram Nova-3 ----------
// On top of the desk's keyterms (SOL, BONK, JUP, WIF, venues, long/short): the other perp markets and the pad's own words.
// Measured on the spoken matrix: without "ETH", "on ETH" was heard as "on F".
const EXTRA_TERMS = ["ETH", "BTC", "Ethereum", "Bitcoin", "ape", "fade", "preset", "badge", "P&L", "trending", "price"].map(k => "&keyterm=" + encodeURIComponent(k)).join("");
async function hear(pcm) {
  if (!env.DEEPGRAM_API_KEY) throw Object.assign(new Error("Setup required: DEEPGRAM_API_KEY"), { status: 503 });
  const base = speechRequest("listen", pcmToWav(pcm), env.DEEPGRAM_API_KEY);
  const r = await fetch(new Request(base.url + EXTRA_TERMS, base));
  if (!r.ok) throw Object.assign(new Error(`Deepgram listen HTTP ${r.status}`), { status: 502 });
  return (await r.json()).results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim() || "";
}

// ---------- Claude Haiku: words -> intents ----------
const claude = env.ANTHROPIC_API_KEY ? new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: 30_000 }) : null;
async function understand(transcript) {
  if (!claude) throw Object.assign(new Error("Setup required: ANTHROPIC_API_KEY"), { status: 503 });
  let m;
  try {
    m = await claude.messages.create({
      model: MODEL, max_tokens: 2048,
      system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
      messages: [{ role: "user", content: transcript }],
    });
  } catch (e) {
    // Upstream bodies are not echoed: they can carry request text.
    throw Object.assign(new Error(`Claude ${e instanceof Anthropic.APIError ? `HTTP ${e.status ?? "connection error"}` : "request failed"}`), { status: 502 });
  }
  if (m.stop_reason === "refusal") throw Object.assign(new Error("Claude declined to read that utterance (refusal)"), { status: 502 });
  if (m.stop_reason === "max_tokens") throw Object.assign(new Error("Claude ran out of output tokens before finishing the intents"), { status: 502 });
  const text = m.content.find(b => b.type === "text")?.text;
  let out;
  try { out = JSON.parse(text); } catch { throw Object.assign(new Error("Claude returned no JSON intents"), { status: 502 }); }
  return normalize(out);
}

// ---------- questions: the hosted pad agent, one session per token ----------
let pad = null;
const sessions = new Map();
async function answer(tokenKey, question) {
  if (!pad) {
    geckoViaCoinGecko();
    const { HostedPad } = await import("../../desk/main/hosted-pad.mjs");
    const llm = new LLM({ provider: "anthropic", model: MODEL }, { getKey: async () => env.ANTHROPIC_API_KEY || "" });
    pad = new HostedPad({ llm, xorLiveUrl: env.XOR_LIVE_URL || "http://xor-live:8080", maxSessions: 50, log });
  }
  let s = null;
  if (!sessions.has(tokenKey) && sessions.size >= 500) sessions.delete(sessions.keys().next().value);
  try { s = sessions.has(tokenKey) ? pad.get(sessions.get(tokenKey)) : null; } catch { s = null; }
  if (!s) { s = pad.create(tokenKey); sessions.set(tokenKey, s.id); }
  try { return (await pad.turn(s, question.slice(0, MAX_TEXT))).text; }
  catch (e) { return `I couldn't answer that: ${e.message}`; }
}
/** GeckoTerminal endpoints the backtests read go to CoinGecko's pro host with the Analyst key (as apps/pad-web does). */
function geckoViaCoinGecko() {
  const key = String(env.COINGECKO_API_KEY || "").trim(), PUB = "https://api.geckoterminal.com/api/v2/", PRO = "https://pro-api.coingecko.com/api/v3/onchain/";
  let plan = null; try { plan = cgPlan(env).plan; } catch { /* an unknown plan name: leave fetch alone */ }   // "analyst-…" counts as pro
  if (!key || plan !== "pro" || globalThis.fetch.geckoViaCoinGecko) return;
  const original = globalThis.fetch;
  const wrapped = (input, init = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : null;
    if (!url?.startsWith(PUB)) return original(input, init);
    const headers = new Headers(init.headers); headers.set("x-cg-pro-api-key", key); headers.set("accept", "application/json");
    return original(PRO + url.slice(PUB.length), { ...init, headers });
  };
  wrapped.geckoViaCoinGecko = true;
  globalThis.fetch = wrapped;
}

/** Transcript -> the full response: intents, asks answered, the line to speak, timings. */
async function think(transcript, tokenKey, timings, started) {
  if (!transcript.trim()) return { transcript: "", intents: [], rejected: [], say: "I didn't catch that.", model: MODEL, timings: { ...timings, llmMs: 0, totalMs: Date.now() - started } };
  let t = Date.now();
  const { intents, rejected, say } = await understand(transcript);
  timings.llmMs = Date.now() - t;
  const asks = intents.filter(i => i.type === "ask" && i.question);
  let spoken = say;
  if (asks.length) {
    t = Date.now();
    for (const i of asks) i.answer = await answer(tokenKey, i.question);
    timings.askMs = Date.now() - t;
    const others = intents.some(i => i.type !== "ask");
    spoken = [others ? say : null, ...asks.map(i => i.answer)].filter(Boolean).join(" ");
  }
  timings.totalMs = Date.now() - started;
  // Answers come from the hosted pad agent's CoinGecko-backed tools (prices, trending, history).
  return { transcript, intents, rejected, say: spoken || "I didn't catch that.", model: MODEL, timings, ...(asks.length ? { attribution: ATTRIBUTION } : {}) };
}

// ---------- strategy calls ----------
const SCANNER_FILE = new URL("../../desk/main/strategy-calls.mjs", import.meta.url);
let scanner = null, scannerError = null;
const streams = new Set();
const sse = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
const latestCalls = () => { const x = scanner.latest(); return Array.isArray(x) ? x : x ? [x] : []; };
// The last 20 calls, newest first, kept on the data volume (XORR_BRAIN_DATA, /data in the image) across restarts.
// Calls last ~90 s, so the page shows recent ones marked expired; pads and badges act only on unexpired ones.
const DATA = env.XORR_BRAIN_DATA || path.join(os.tmpdir(), "xorrpad-brain"), HISTORY_FILE = path.join(DATA, "calls.json");
let history = [];
try { history = JSON.parse(await readFile(HISTORY_FILE, "utf8")).filter(c => c?.id && c.expiresAt).slice(0, 20); } catch { history = []; }
let saving = Promise.resolve();
function remember(call) {
  history = [call, ...history.filter(c => c.id !== call.id)].slice(0, 20);
  const snapshot = JSON.stringify(history);
  saving = saving.then(async () => { await mkdir(DATA, { recursive: true }); await writeFile(HISTORY_FILE + ".tmp", snapshot); await rename(HISTORY_FILE + ".tmp", HISTORY_FILE); })
    .catch(e => log("call history not saved:", e.message));
}
const recentCalls = (now = Date.now()) => {
  for (const c of latestCalls()) if (!history.some(h => h.id === c.id)) remember(c);
  return history.map(c => ({ ...c, expired: !(Date.parse(c.expiresAt) > now) }));
};
if (existsSync(SCANNER_FILE)) {
  try {
    const { CallScanner } = await import(SCANNER_FILE.href);
    scanner = new CallScanner({ coingeckoKey: env.COINGECKO_API_KEY || "", log, emit: call => { rollDay(); stats.calls++; remember(call); for (const res of streams) sse(res, "call", { ...call, attribution: ATTRIBUTION }); } });
    Promise.resolve(scanner.start()).catch(e => { scannerError = e.message; log("call scanner stopped:", e.message); });
    log("call scanner started");
  } catch (e) { scanner = null; scannerError = e.message; log("call scanner failed to start:", e.message); }
}
const NO_SCANNER = "Setup required: call scanner not deployed", MAX_STREAMS = Number(env.XORR_BRAIN_MAX_STREAMS || 200);

// ---------- HTTP ----------
const json = (res, code, body, extra = {}) => { res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store", ...extra }); res.end(JSON.stringify(body)); };
class TooLarge extends Error {}
// ---------- the public page (apps/pad-cloud/public), same-origin only ----------
const PUBLIC = path.resolve(env.XORR_BRAIN_PUBLIC_DIR || fileURLToPath(new URL("./public/", import.meta.url))) + path.sep;
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
  ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".mp4": "video/mp4", ".webm": "video/webm", ".txt": "text/plain; charset=utf-8" };
async function serveStatic(req, res, p) {
  let rel; try { rel = decodeURIComponent(p); } catch { return json(res, 400, { error: "bad path" }); }
  if (rel.endsWith("/")) rel += "index.html";
  const file = path.resolve(PUBLIC, "." + rel);
  if (!file.startsWith(PUBLIC) || rel.split("/").some(x => x.startsWith("."))) return json(res, 404, { error: "not found" });
  let s; try { s = await stat(file); } catch { return json(res, 404, { error: "not found" }); }
  if (!s.isFile()) return json(res, 404, { error: "not found" });
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, { "content-type": TYPES[ext] || "application/octet-stream", "content-length": s.size, "x-content-type-options": "nosniff",
    "cache-control": ext === ".html" ? "no-cache" : "public, max-age=300", "referrer-policy": "same-origin", "x-frame-options": "SAMEORIGIN" });
  if (req.method === "HEAD") return res.end();
  res.end(await readFile(file));
}
const sameOrigin = req => { const o = req.headers.origin; if (!o) return true; try { return new URL(o).host === req.headers.host; } catch { return false; } };

const readBody = (req, max) => new Promise((ok, no) => {
  const ch = []; let n = 0, over = false;
  req.on("data", c => { if (over) return; n += c.length; if (n > max) { over = true; no(new TooLarge()); } else ch.push(c); });
  req.on("end", () => { if (!over) ok(Buffer.concat(ch)); }); req.on("error", no);
});

export const server = http.createServer(async (req, res) => {
  const p = new URL(req.url, "http://x").pathname, started = Date.now();
  try {
    if (p === "/health" && req.method === "GET")
      return json(res, 200, { ok: true, service: "xorrpad-brain", model: MODEL, stt: "deepgram nova-3", calls: scanner ? "live" : "setup required",
        signs: false, keys: "none — the VPS never signs" });
    if (!p.startsWith("/v1/")) return (req.method === "GET" || req.method === "HEAD") ? serveStatic(req, res, p) : json(res, 404, { error: "not found" });
    if (p === "/v1/stats" && req.method === "GET") return json(res, 200, statsBody());
    if (p === "/v1/try" && req.method === "POST") return await tryTurn(req, res, started);
    // The strategy-call feed is public market data (read-only, CoinGecko-derived): the public page shows it too.
    // Without a scanner the 503 says why (e.g. "Setup required: COINGECKO_API_KEY …" when the key is missing).
    if (p === "/v1/calls/latest" && req.method === "GET") return scanner ? json(res, 200, (() => { const calls = recentCalls(); return { calls, open: calls.filter(c => !c.expired).length, attribution: ATTRIBUTION }; })()) : json(res, 503, { error: scannerError || NO_SCANNER });
    if (p === "/v1/calls/stream" && req.method === "GET") {
      if (!scanner) return json(res, 503, { error: scannerError || NO_SCANNER });
      if (streams.size >= MAX_STREAMS) { req.resume(); return json(res, 503, { error: "Too many live viewers right now; GET /v1/calls/latest still works" }, { "retry-after": "30" }); }
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", "x-accel-buffering": "no" });
      for (const c of latestCalls()) sse(res, "call", { ...c, attribution: ATTRIBUTION });
      streams.add(res);
      const ping = setInterval(() => res.write(": ping\n\n"), 20_000);
      req.on("close", () => { clearInterval(ping); streams.delete(res); });
      return;
    }
    if (!TOKENS.length) return json(res, 503, { error: "Setup required: XORR_BRAIN_TOKENS" });
    const who = tokenIndex(req.headers.authorization);
    if (who < 0) return json(res, 401, { error: "Bearer token required" });
    const tokenKey = createHash("sha256").update(TOKENS[who]).digest("hex").slice(0, 16);

    if (p === "/v1/desk/heartbeat" && req.method === "POST") { req.resume(); desks.set(tokenKey, Date.now()); return json(res, 200, { ok: true, desks: liveDesks(), everyS: 15 }); }
    if (req.method !== "POST" || (p !== "/v1/voice" && p !== "/v1/text")) return json(res, 404, { error: "not found" });

    const wait = limiter.take(tokenKey);
    if (wait) { req.resume(); return json(res, 429, { error: `Rate limit: try again in ${wait} s` }, { "retry-after": String(wait) }); }
    const timings = { sttMs: 0, llmMs: 0, askMs: 0, totalMs: 0 };
    let body;
    try { body = await readBody(req, p === "/v1/voice" ? MAX_PCM : 4000); }
    catch (e) { if (e instanceof TooLarge) { json(res, 413, { error: p === "/v1/voice" ? "Audio over 12 s (384000 bytes of 16 kHz PCM)" : "Body too large" }, { connection: "close" }); req.destroy(); return; } throw e; }

    let transcript;
    if (p === "/v1/voice") {
      if (!body.length || body.length % 2) return json(res, 400, { error: "Need 16 kHz mono s16le PCM: a non-empty, even number of bytes" });
      const t = Date.now();
      transcript = await hear(body);
      timings.sttMs = Date.now() - t;
    } else {
      let text;
      try { text = JSON.parse(body.toString() || "{}").text; } catch { return json(res, 400, { error: "Need a JSON body {\"text\": \"...\"}" }); }
      if (typeof text !== "string") return json(res, 400, { error: "Need a JSON body {\"text\": \"...\"}" });
      if (text.length > MAX_TEXT) return json(res, 400, { error: `Keep the text under ${MAX_TEXT} characters` });
      transcript = text.trim();
    }
    const out = await think(transcript, tokenKey, timings, started);
    record(p === "/v1/voice" ? "voice" : "text", "desk", out);
    log(`${p} #${who + 1} ${out.intents.map(i => i.type).join(",") || "-"} stt ${timings.sttMs} llm ${timings.llmMs} ask ${timings.askMs} total ${out.timings.totalMs} ms`);
    return json(res, 200, out);
  } catch (e) {
    log(`${p} error: ${e.message}`);
    if (!res.headersSent) return json(res, e.status || 500, { error: e.message });
    res.end();
  }
});

/** POST /v1/try: the public demo. Same understanding as /v1/voice and /v1/text; nothing is executed or stored but intent
 * names and timings. Questions are answered read-only in a per-visitor session keyed by a hash of the IP. */
async function tryTurn(req, res, started) {
  if (!sameOrigin(req)) { req.resume(); return json(res, 403, { error: "Same-origin only" }); }
  const ip = clientIp(req), key = "try:" + createHash("sha256").update(ip).digest("hex").slice(0, 16);
  let wait = tryLimiter.take(key);
  if (wait) { req.resume(); return json(res, 429, { error: `Rate limit: try again in ${wait} s` }, { "retry-after": String(wait) }); }
  wait = tryGlobal.take("all");
  if (wait) { req.resume(); return json(res, 429, { error: "The public demo has served its turns for today. Try again tomorrow (UTC)." }, { "retry-after": String(wait) }); }
  const audio = String(req.headers["content-type"] || "").startsWith("application/octet-stream");
  let body;
  try { body = await readBody(req, audio ? TRY_PCM : 2000); }
  catch (e) { if (e instanceof TooLarge) { json(res, 413, { error: audio ? "Audio over 8 s (256000 bytes of 16 kHz PCM)" : "Body too large" }, { connection: "close" }); req.destroy(); return; } throw e; }
  const timings = { sttMs: 0, llmMs: 0, askMs: 0, totalMs: 0 };
  let transcript;
  if (audio) {
    if (!body.length || body.length % 2) return json(res, 400, { error: "Need 16 kHz mono s16le PCM: a non-empty, even number of bytes" });
    const t = Date.now(); transcript = await hear(body); timings.sttMs = Date.now() - t;
  } else {
    let text; try { text = JSON.parse(body.toString() || "{}").text; } catch { return json(res, 400, { error: "Need a JSON body {\"text\": \"...\"}" }); }
    if (typeof text !== "string") return json(res, 400, { error: "Need a JSON body {\"text\": \"...\"}" });
    if (text.length > TRY_TEXT) return json(res, 400, { error: `Keep the text under ${TRY_TEXT} characters` });
    transcript = text.trim();
  }
  const out = await think(transcript, key, timings, started);
  record(audio ? "voice" : "text", "try", out);
  log(`/v1/try ${out.intents.map(i => i.type).join(",") || "-"} stt ${timings.sttMs} llm ${timings.llmMs} ask ${timings.askMs} total ${out.timings.totalMs} ms`);
  return json(res, 200, { ...out, executed: false });
}

{
  server.listen(PORT, () => log(`xorrpad brain on :${PORT} · model ${MODEL} · ${TOKENS.length} desk token(s) · calls ${scanner ? "live" : scannerError ? `failed: ${scannerError}` : "setup required"}`));
  const stop = () => { scanner?.stop?.(); pad?.stop?.(); server.close(); process.exit(0); };
  process.on("SIGTERM", stop); process.on("SIGINT", stop);
}
