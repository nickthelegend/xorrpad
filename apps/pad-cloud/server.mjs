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
 *   GET  /v1/calls/latest        the strategy calls showing now
 *   GET  /v1/calls/stream        the same as server-sent events ("call" events)
 * /v1/voice and /v1/text answer {transcript, intents, rejected, say, model, timings:{sttMs, llmMs, askMs, totalMs}}. */
import http from "node:http";
import { existsSync } from "node:fs";
import { createHash, timingSafeEqual } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { SCHEMA, SYSTEM, normalize } from "./intents.mjs";
import { speechRequest } from "../../desk/main/voice-deepgram.mjs";
import { LLM } from "../../desk/main/llm.mjs";
import { pcmToWav } from "./wav.mjs";

const env = process.env, PORT = Number(env.PORT || 8080);
const MODEL = env.XORR_BRAIN_MODEL || "claude-haiku-5-5";
const MAX_PCM = 384_000, MAX_TEXT = 500;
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
  try { s = sessions.has(tokenKey) ? pad.get(sessions.get(tokenKey)) : null; } catch { s = null; }
  if (!s) { s = pad.create(tokenKey); sessions.set(tokenKey, s.id); }
  try { return (await pad.turn(s, question.slice(0, MAX_TEXT))).text; }
  catch (e) { return `I couldn't answer that: ${e.message}`; }
}
/** GeckoTerminal endpoints the backtests read go to CoinGecko's pro host with the Analyst key (as apps/pad-web does). */
function geckoViaCoinGecko() {
  const key = String(env.COINGECKO_API_KEY || "").trim(), PUB = "https://api.geckoterminal.com/api/v2/", PRO = "https://pro-api.coingecko.com/api/v3/onchain/";
  if (!key || String(env.COINGECKO_PLAN || "").toLowerCase() !== "pro" || globalThis.fetch.geckoViaCoinGecko) return;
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
  return { transcript, intents, rejected, say: spoken || "I didn't catch that.", model: MODEL, timings };
}

// ---------- strategy calls ----------
const SCANNER_FILE = new URL("../../desk/main/strategy-calls.mjs", import.meta.url);
let scanner = null, scannerError = null;
const streams = new Set();
const sse = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
const latestCalls = () => { const x = scanner.latest(); return Array.isArray(x) ? x : x ? [x] : []; };
if (existsSync(SCANNER_FILE)) {
  try {
    const { CallScanner } = await import(SCANNER_FILE.href);
    scanner = new CallScanner({ coingeckoKey: env.COINGECKO_API_KEY || "", log, emit: call => { log(`call ${call.asset} ${call.direction} (${call.strategy})`); for (const res of streams) sse(res, "call", call); } });
    Promise.resolve(scanner.start()).catch(e => { scannerError = e.message; log("call scanner stopped:", e.message); });
    log("call scanner started");
  } catch (e) { scanner = null; scannerError = e.message; log("call scanner failed to start:", e.message); }
}
const NO_SCANNER = "Setup required: call scanner not deployed";

// ---------- HTTP ----------
const json = (res, code, body, extra = {}) => { res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store", ...extra }); res.end(JSON.stringify(body)); };
class TooLarge extends Error {}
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
    if (!p.startsWith("/v1/")) return json(res, 404, { error: "not found" });
    if (!TOKENS.length) return json(res, 503, { error: "Setup required: XORR_BRAIN_TOKENS" });
    const who = tokenIndex(req.headers.authorization);
    if (who < 0) return json(res, 401, { error: "Bearer token required" });
    const tokenKey = createHash("sha256").update(TOKENS[who]).digest("hex").slice(0, 16);

    if (p === "/v1/calls/latest" && req.method === "GET") return scanner ? json(res, 200, { calls: latestCalls() }) : json(res, 503, { error: NO_SCANNER });
    if (p === "/v1/calls/stream" && req.method === "GET") {
      if (!scanner) return json(res, 503, { error: NO_SCANNER });
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", "x-accel-buffering": "no" });
      for (const c of latestCalls()) sse(res, "call", c);
      streams.add(res);
      const ping = setInterval(() => res.write(": ping\n\n"), 20_000);
      req.on("close", () => { clearInterval(ping); streams.delete(res); });
      return;
    }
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
    log(`${p} #${who + 1} ${out.intents.map(i => i.type).join(",") || "-"} stt ${timings.sttMs} llm ${timings.llmMs} ask ${timings.askMs} total ${out.timings.totalMs} ms`);
    return json(res, 200, out);
  } catch (e) {
    log(`${p} error: ${e.message}`);
    if (!res.headersSent) return json(res, e.status || 500, { error: e.message });
    res.end();
  }
});

{
  server.listen(PORT, () => log(`xorrpad brain on :${PORT} · model ${MODEL} · ${TOKENS.length} desk token(s) · calls ${scanner ? "live" : scannerError ? `failed: ${scannerError}` : "setup required"}`));
  const stop = () => { scanner?.stop?.(); pad?.stop?.(); server.close(); process.exit(0); };
  process.on("SIGTERM", stop); process.on("SIGINT", stop);
}
