// MIT · Copyright (c) 2026 Nivesh Gajengi
/** xorrpad · Long tail: the public, read-only demo of XOR's long-tail scan.
 *
 * It runs the desk's own modules: desk/main/longtail/scout.mjs (CoinGecko on-chain data, the screen, Solana mint reads,
 * Jupiter quotes) and the same Claude prompt and number check as the pad agent (longtail/calls.mjs). No wallet, no
 * signing, no trades: the call is shown, not sent. On the pad, the owner's YES fills it.
 *
 * Budget: the CoinGecko Demo plan has 10,000 credits a month. A scan costs about 20 calls, so a fresh scan runs at most
 * once per SCAN_TTL_S (default 1 h) whoever asks, one at a time, and never more than DAILY_SCANS per UTC day; between
 * scans everyone gets the cached one, with its age. Keys (COINGECKO_API_KEY, ANTHROPIC_API_KEY) stay on the server.
 *
 *   GET /api/health   GET /api/scan   GET / (the page)        PORT (default 8080) */
import http from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Scout } from "../../desk/main/longtail/scout.mjs";
import { CoinGecko, ATTRIBUTION } from "../../desk/main/longtail/coingecko.mjs";
import { card, numbersOk, ruleReason, SYSTEM, TOOLS } from "../../desk/main/longtail/calls.mjs";
import { plainSpeech, speechProblems } from "../../desk/main/spoken.mjs";
import { LLM } from "../../desk/main/llm.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8080), TTL = Number(process.env.SCAN_TTL_S || 3600) * 1000, DAILY = Number(process.env.DAILY_SCANS || 20);
const DATA = process.env.DATA_DIR || path.join(HERE, ".data"), USD = 3;
const ALLOW = (process.env.CORS_ORIGINS || "^https://[a-z0-9-]+\\.vercel\\.app$").split(",").map(s => new RegExp(s.trim()));
await mkdir(DATA, { recursive: true });
let cache = null, running = null, day = null, scansToday = 0;
try { cache = JSON.parse(await readFile(path.join(DATA, "scan.json"), "utf8")); } catch { /* first run */ }
const llm = new LLM({ provider: "anthropic", model: process.env.XORR_AGENT_MODEL }, { getKey: async () => process.env.ANTHROPIC_API_KEY || "" });

async function scanOnce() {
  const cg = new CoinGecko(), scout = new Scout({ cg, readRpc: process.env.SOLANA_READ_RPC || "https://api.mainnet-beta.solana.com" });
  const scan = await scout.scan({ usd: USD });
  const cards = scan.callable.map(card), rejectedBy = {};
  for (const r of scan.rejected) for (const f of r.failed) rejectedBy[f] = (rejectedBy[f] || 0) + 1;
  let pick = null;
  if (cards.length) {
    try {
      const reply = await llm.chat({ system: SYSTEM, messages: [{ role: "user", content: `Survivors (${cards.length} of ${scan.discovered} pools read):\n${JSON.stringify(cards, null, 1)}\nStake: $${USD}. Call call_trade or pass.` }], tools: TOOLS });
      const t = reply.toolCalls?.[0];
      if (!t || t.name === "pass") pick = { pass: true, reason: plainSpeech(String(t?.arguments?.reason || reply.content || "")).slice(0, 300), model: reply.model };
      else {
        const c = cards.find(x => x.pool === t.arguments.pool), said = plainSpeech(String(t.arguments.reason || "")).slice(0, 300);
        if (c) { const ok = numbersOk(said, c) && !speechProblems(said).length; pick = { pool: c.pool, ticker: c.ticker, reason: ok ? said : ruleReason(c), reasonFrom: ok ? "model" : "rules (the model's reason failed the number or length check)", modelReason: said, conviction: t.arguments.conviction, model: reply.model }; }
        else pick = { pass: true, reason: "the model named a pool that did not survive; nothing called", model: reply.model };
      }
    } catch (e) { pick = { error: e.message }; }
  }
  return { at: scan.at, plan: scan.plan, attribution: ATTRIBUTION, source: scan.source, discovered: scan.discovered, passed: scan.passed, rejectedBy,
    deep: scan.deep.map(d => ({ name: d.pool.name, dex: d.pool.dex, page: d.pool.page, pass: d.pass, checks: d.checks, candles: d.candles ? { ...d.candles } : null,
      route: d.route || null, liquidityUsd: d.pool.liquidityUsd, volume24hUsd: d.pool.volumeUsd.h24, ageHours: d.pool.ageHours })),
    survivors: cards, pick, stakeUsd: USD, coingeckoCalls: cg.calls, note: "Read-only demo: no wallet, no signing. On the xorrpad, the owner holds YES to fill a call through Jupiter." };
}
function fresh() {
  const today = new Date().toISOString().slice(0, 10);
  if (day !== today) { day = today; scansToday = 0; }
  const age = cache ? Date.now() - Date.parse(cache.at) : Infinity;
  if (age < TTL || running) return running;
  if (scansToday >= DAILY) return null;
  scansToday++;
  running = scanOnce().then(async r => { cache = r; await writeFile(path.join(DATA, "scan.json"), JSON.stringify(r)); return r; })
    .catch(e => { console.error("[scan]", e.message); return null; }).finally(() => { running = null; });
  return running;
}
const send = (res, code, body, origin, extra = {}) => {
  const cors = origin && ALLOW.some(r => r.test(origin)) ? { "access-control-allow-origin": origin, vary: "origin" } : {};
  res.writeHead(code, { "content-type": "application/json", ...cors, ...extra }); res.end(JSON.stringify(body));
};
http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x"), origin = req.headers.origin;
  try {
    if (url.pathname === "/api/health") return send(res, 200, { ok: true, cached: !!cache, cachedAt: cache?.at ?? null, scanning: !!running, scansToday, dailyScans: DAILY, ttlSeconds: TTL / 1000, keys: { coingecko: !!process.env.COINGECKO_API_KEY, anthropic: !!process.env.ANTHROPIC_API_KEY } }, origin);
    if (url.pathname === "/api/scan") {
      const p = fresh();
      if (!cache && p) await p;                          // the very first visitor waits for the first scan
      if (!cache) return send(res, 503, { error: "The first scan is still running or failed; try again in a minute" }, origin);
      return send(res, 200, { ...cache, ageSeconds: Math.round((Date.now() - Date.parse(cache.at)) / 1000), refreshing: !!running, nextScanInSeconds: Math.max(0, Math.round((Date.parse(cache.at) + TTL - Date.now()) / 1000)) }, origin, { "cache-control": "public, max-age=60" });
    }
    if (url.pathname === "/" || url.pathname === "/index.html") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }); return res.end(await readFile(path.join(HERE, "public", "index.html")));
    }
    send(res, 404, { error: "not found" }, origin);
  } catch (e) { send(res, 500, { error: e.message }, origin); }
}).listen(PORT, () => { console.log(`longtail demo on :${PORT} (scan every ${TTL / 1000}s at most, ${DAILY}/day)`); fresh(); });
