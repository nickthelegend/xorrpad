// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The web pad: the xorrpad's own voice agent (desk/main/hosted-pad.mjs) behind a drawn pad, for people without one.
 * Served under /pad on XOR Live's host (Traefik sends /pad here) and on its own host.
 *
 * Env (read by name, never logged or returned): ANTHROPIC_API_KEY (Claude Haiku only), DEEPGRAM_API_KEY (Nova-3 hears,
 * Aura speaks). No wallet, signing key, fill token or badge token is read: the process has nothing to sign with.
 *   PORT (8080) · XOR_LIVE_URL (http://xor-live:8080) · PAD_MODEL (claude-haiku-5-5) · PAD_VOICE (aura-2-thalia-en, the pad's)
 *   PAD_PER_IP_MIN (5) · PAD_PER_IP_HOUR (30) · PAD_GLOBAL_MIN (30) · PAD_GLOBAL_DAY (400)
 *
 * Routes: GET /pad · GET /pad/api/health · POST /pad/api/session · GET /pad/api/session/:id · POST /pad/api/ask {sid,text}
 *   POST /pad/api/voice?sid= (audio body, at most 15 s) · GET /pad/api/speech/:id (mp3) · POST /pad/api/kill {sid} */
import http from "node:http";
import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LLM } from "../../desk/main/llm.mjs";
import { HostedPad, Limiter, TOOL_COUNT } from "../../desk/main/hosted-pad.mjs";
import { plainSpeech } from "../../desk/main/spoken.mjs";
import { cgPlan } from "../../desk/main/longtail/coingecko.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const MAX_AUDIO_BYTES = 640 * 1024, MAX_AUDIO_S = 15;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

/** Seconds of audio in a WAV header, or null for other containers. */
export function wavSeconds(buf) {
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") return null;
  let o = 12, byteRate = 0;
  while (o + 8 <= buf.length) {
    const id = buf.toString("ascii", o, o + 4), size = buf.readUInt32LE(o + 4);
    if (id === "fmt ") byteRate = buf.readUInt32LE(o + 16);
    if (id === "data") return byteRate ? Math.min(size, buf.length - o - 8) / byteRate : null;
    o += 8 + size + (size % 2);
  }
  return null;
}

/** GeckoTerminal is CoinGecko's on-chain API; its public host rate-limits the shared VPS IP hard (backtests sat in 429
 * back-off for minutes). With a CoinGecko Analyst key, the desk's history reads (desk/main/history.mjs) go to the same
 * endpoints on CoinGecko's pro host instead: /api/v2/networks/... → /api/v3/onchain/networks/..., same JSON. Only this
 * process's fetch is wrapped; nothing else changes, and an error from CoinGecko is passed through as it is. */
export const GECKO_PUBLIC = "https://api.geckoterminal.com/api/v2/", GECKO_PRO = "https://pro-api.coingecko.com/api/v3/onchain/";
export function geckoViaCoinGecko(env = process.env, target = globalThis) {
  const key = String(env.COINGECKO_API_KEY || "").trim();
  let plan = null; try { plan = cgPlan(env).plan; } catch { /* an unknown plan name: leave fetch alone */ }   // "analyst-…" counts as pro
  if (!key || plan !== "pro" || target.fetch.geckoViaCoinGecko) return false;
  const original = target.fetch;
  const wrapped = (input, init = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : null;
    if (!url?.startsWith(GECKO_PUBLIC)) return original(input, init);
    const headers = new Headers(init.headers); headers.set("x-cg-pro-api-key", key); headers.set("accept", "application/json");
    return original(GECKO_PRO + url.slice(GECKO_PUBLIC.length), { ...init, headers });
  };
  wrapped.geckoViaCoinGecko = true;
  target.fetch = wrapped;
  return true;
}

export function createPadServer({ env = process.env, llm, pad, limiter, deepgram } = {}) {
  const keys = () => ({ anthropic: !!env.ANTHROPIC_API_KEY, deepgram: !!env.DEEPGRAM_API_KEY });
  const model = env.PAD_MODEL || "claude-haiku-5-5";
  if (!/haiku/i.test(model)) throw new Error("PAD_MODEL must be a Claude Haiku model (the public page's credit is limited)");
  llm ??= new LLM({ provider: "anthropic", model }, { getKey: async () => env.ANTHROPIC_API_KEY || "" });
  pad ??= new HostedPad({ llm, xorLiveUrl: env.XOR_LIVE_URL || "http://xor-live:8080", log });
  const n = (k, d) => Number(env[k] || d);
  limiter ??= new Limiter({ perIp: [[60_000, n("PAD_PER_IP_MIN", 5)], [3_600_000, n("PAD_PER_IP_HOUR", 30)]],
    global: [[60_000, n("PAD_GLOBAL_MIN", 30)], [86_400_000, n("PAD_GLOBAL_DAY", 400)]] });
  const sessionsPerIp = new Map();
  // Deepgram: Nova-3 hears the question, Aura speaks the answer (the pad's own voice). Both fail loudly.
  deepgram ??= {
    async listen(audio, type) {
      const terms = ["SOL", "BONK", "JUP", "WIF", "Phoenix", "Jupiter", "Meteora", "XOR", "backtest", "perps", "long", "short"].map(k => "&keyterm=" + encodeURIComponent(k)).join("");
      const r = await fetch(`https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&punctuate=true${terms}`, {
        method: "POST", headers: { authorization: `Token ${env.DEEPGRAM_API_KEY}`, "content-type": type }, body: audio, signal: AbortSignal.timeout(30_000) });
      if (r.status === 400) throw Object.assign(new Error("Deepgram couldn't read that recording; hold MIC and try again"), { status: 422 });
      if (!r.ok) throw Object.assign(new Error(`Deepgram listen HTTP ${r.status}`), { status: 502 });
      const j = await r.json();
      return { text: j.results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim() || "", seconds: Number(j.metadata?.duration) || null };
    },
    async speak(text) {
      const r = await fetch(`https://api.deepgram.com/v1/speak?model=${encodeURIComponent(env.PAD_VOICE || "aura-2-thalia-en")}&encoding=mp3`, {
        method: "POST", headers: { authorization: `Token ${env.DEEPGRAM_API_KEY}`, "content-type": "application/json" }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(30_000) });
      if (!r.ok) throw Object.assign(new Error(`Deepgram speak HTTP ${r.status}`), { status: 502 });
      return Buffer.from(await r.arrayBuffer());
    },
  };
  const speech = new Map();   // id -> { text, mp3?, at }: one answer is spoken once, kept 10 minutes
  const sweep = setInterval(() => { const now = Date.now(); for (const [k, v] of speech) if (now - v.at > 600_000) speech.delete(k); }, 60_000); sweep.unref?.();

  const ipOf = req => String(req.headers["x-real-ip"] || String(req.headers["x-forwarded-for"] || "").split(",").pop() || req.socket.remoteAddress || "").trim();
  const json = (res, code, body, extra = {}) => { res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store", ...extra }); res.end(JSON.stringify(body)); };
  const readBody = (req, max) => new Promise((resolve, reject) => {
    const declared = Number(req.headers["content-length"]);
    if (declared > max) return reject(Object.assign(new Error("too large"), { status: 413 }));
    const chunks = []; let size = 0;
    req.on("data", c => { size += c.length; if (size > max) { reject(Object.assign(new Error("too large"), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks))); req.on("error", reject);
  });
  const readJson = async (req) => { try { return JSON.parse((await readBody(req, 8 * 1024)).toString("utf8") || "{}"); } catch (e) { throw Object.assign(new Error(e.status === 413 ? "Request too large" : "Send JSON"), { status: e.status || 400 }); } };
  const setup = need => { const k = keys(), miss = need.filter(x => !k[x]); return miss.length ? `Setup required: ${miss.map(x => x === "anthropic" ? "ANTHROPIC_API_KEY" : "DEEPGRAM_API_KEY").join(", ")}` : null; };
  const limited = (req, res) => {
    const hit = limiter.take(ipOf(req));
    if (!hit) return false;
    json(res, 429, { error: hit.scope === "you" ? `Easy, ser: ask again in ${hit.retryAfterS} s (the web pad answers a few questions a minute per visitor).` : `The web pad is busy for everyone right now; try again in ${hit.retryAfterS} s.`, retryAfterS: hit.retryAfterS }, { "retry-after": String(hit.retryAfterS) });
    return true;
  };
  const answer = (out) => {
    const id = randomBytes(8).toString("hex");
    speech.set(id, { text: plainSpeech(out.text), at: Date.now() });
    return { ...out, speechId: keys().deepgram ? id : null };
  };

  let page = null;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://pad.local"), p = url.pathname.replace(/\/+$/, "") || "/";
    try {
      if (req.method === "GET" && (p === "/pad" || p === "/")) {
        page ??= await readFile(path.join(HERE, "public", "index.html"));
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
          "permissions-policy": "microphone=(self)" });
        return res.end(page);
      }
      const font = p.match(/^\/pad\/fonts\/(azeret-var|inter-400|inter-600)\.woff2$/);
      if (req.method === "GET" && font) {
        res.writeHead(200, { "content-type": "font/woff2", "cache-control": "public, max-age=86400" });
        return res.end(await readFile(path.join(HERE, "public", "fonts", `${font[1]}.woff2`)));
      }
      if (req.method === "GET" && p === "/pad/api/health")
        return json(res, 200, { ok: true, keys: keys(), setup: setup(["anthropic", "deepgram"]), model, tools: TOOL_COUNT, sessions: pad.sessions.size, maxAudioS: MAX_AUDIO_S, signing: false, wallet: null });
      if (req.method === "POST" && p === "/pad/api/session") {
        const ip = ipOf(req), mine = (sessionsPerIp.get(ip) || []).filter(id => pad.sessions.has(id));
        if (mine.length >= 8) pad.drop(mine.shift());
        const s = pad.create(ip); mine.push(s.id); sessionsPerIp.set(ip, mine);
        return json(res, 201, { sid: s.id, ...pad.view(s), setup: setup(["anthropic", "deepgram"]) });
      }
      const sm = p.match(/^\/pad\/api\/session\/([a-f0-9]{32})$/);
      if (req.method === "GET" && sm) return json(res, 200, pad.view(pad.get(sm[1])));
      if (req.method === "POST" && p === "/pad/api/kill") { const b = await readJson(req); return json(res, 200, { ...pad.kill(pad.get(b.sid)), ...pad.view(pad.get(b.sid)) }); }
      if (req.method === "POST" && p === "/pad/api/confirm") {   // the YES / NO keys on a trade held for a yes
        const b = await readJson(req), s = pad.get(b.sid);
        if (s.busy) return json(res, 409, { error: "The pad is still answering your last question" });
        const out = await pad.answerHeld(s, b.yes === true);
        if (!out) return json(res, 409, { error: "Nothing is waiting for a yes." });
        return json(res, 200, answer({ ...out, model: pad.llm?.config?.model, confirm: pad.held(s), session: pad.view(s) }));
      }
      if (req.method === "POST" && p === "/pad/api/ask") {
        const b = await readJson(req), s = pad.get(b.sid);
        const miss = setup(["anthropic"]); if (miss) return json(res, 503, { error: miss });
        if (typeof b.text !== "string" || !b.text.trim()) return json(res, 400, { error: "Type a question" });
        if (b.text.length > 500) return json(res, 400, { error: "Keep the question under 500 characters" });
        if (limited(req, res)) return;
        return json(res, 200, answer(await pad.turn(s, b.text)));
      }
      if (req.method === "POST" && p === "/pad/api/voice") {
        const s = pad.get(url.searchParams.get("sid") || "");
        const miss = setup(["anthropic", "deepgram"]); if (miss) return json(res, 503, { error: miss });
        const type = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
        if (!/^audio\/(webm|ogg|wav|x-wav|wave|mp4|mpeg|aac)$/.test(type)) return json(res, 415, { error: "Send the recording as audio (webm, ogg, wav or mp4)" });
        let audio;
        try { audio = await readBody(req, MAX_AUDIO_BYTES); }
        catch (e) { if (e.status === 413) return json(res, 413, { error: `Hold MIC for at most ${MAX_AUDIO_S} seconds` }); throw e; }
        if (audio.length < 800) return json(res, 400, { error: "That recording was empty: hold MIC while you speak" });
        const wav = wavSeconds(audio);
        if (wav != null && wav > MAX_AUDIO_S + 0.5) return json(res, 413, { error: `Hold MIC for at most ${MAX_AUDIO_S} seconds` });
        if (limited(req, res)) return;
        const heard = await deepgram.listen(audio, type);
        if (heard.seconds != null && heard.seconds > MAX_AUDIO_S + 0.5) return json(res, 413, { error: `Hold MIC for at most ${MAX_AUDIO_S} seconds` });
        if (!heard.text) return json(res, 422, { error: "I didn't catch that. Hold MIC and say it again, ser." });
        return json(res, 200, answer({ ...(await pad.turn(s, heard.text.slice(0, 500), { heard: true })), heard: heard.text }));
      }
      const sp = p.match(/^\/pad\/api\/speech\/([a-f0-9]{16})$/);
      if (req.method === "GET" && sp) {
        const item = speech.get(sp[1]);
        if (!item) return json(res, 404, { error: "That answer's voice has expired" });
        const miss = setup(["deepgram"]); if (miss) return json(res, 503, { error: miss });
        item.mp3 ??= deepgram.speak(item.text).catch(e => { item.mp3 = null; throw e; });
        const mp3 = await item.mp3;
        res.writeHead(200, { "content-type": "audio/mpeg", "cache-control": "private, max-age=600", "content-length": mp3.length });
        return res.end(mp3);
      }
      return json(res, 404, { error: "not found" });
    } catch (e) {
      const status = e.status && e.status >= 400 && e.status < 600 ? e.status : 500;
      if (status >= 500) log(req.method, p, e.message);
      return json(res, status, { error: e.message || "server error" });
    }
  });
  server.pad = pad;
  server.on("close", () => { clearInterval(sweep); pad.stop(); });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8080), viaCg = geckoViaCoinGecko();
  createPadServer().listen(port, () => log(`web pad on :${port} (signing: none; history via ${viaCg ? "CoinGecko's on-chain API (Analyst key)" : "GeckoTerminal's public API"})`));
}
