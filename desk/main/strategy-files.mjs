// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Downloadable strategies: a strategy as a file anyone can export, share, import and run on this desk.
 *
 * File: {schema: "xorrpad.strategy/v1", body: {...}, sha256}. sha256 is over the canonical JSON of `body` (keys sorted),
 * so an edited file is refused on import. `body.kind` is
 *   "spec"  a strategy this desk runs: book:<name> | bot:<kind> | level:below|above:<usd> (agent-rules.mjs), on `asset`;
 *   "pine"  a strategy from another engine (trader.dev Pine Script v6), kept with its source and attribution. The desk
 *           does not translate Pine, so it is stored and shown, not run.
 *   "reference"  a strategy whose logic lives in another engine (the first XORR's Python book), kept with its measured
 *           walk-forward results so the library can show what survived; not run here.
 * Every body carries `source` (where it came from, the link, the attribution, the terms as read).
 *
 * Run once: the strategy reads real hourly candles (history.mjs) and, when it fires, raises ONE gated decision that waits
 * for ✓ on the pad, through the same propose() gate as every other trade.
 *
 * MCP import: any MCP server over streamable HTTP (a small spec client below). A server that needs a key
 * gets it from the environment variable named for it, never from a file or the request. */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, readdirSync, renameSync } from "node:fs";
import path from "node:path";
import { parseStrategy, evalStrategy, strategyCatalog, PRICE_ASSETS, BOOK_WIDE_KINDS, bookWideRefusal } from "./agent-rules.mjs";

export const SCHEMA = "xorrpad.strategy/v1";
const canonical = v => Array.isArray(v) ? `[${v.map(canonical).join(",")}]`
  : v && typeof v === "object" ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}` : JSON.stringify(v);
export const bodyHash = body => createHash("sha256").update(canonical(body)).digest("hex");
const str = (v, n, name) => { if (typeof v !== "string" || !v.trim() || v.length > n) throw new Error(`strategy file: ${name} must be text up to ${n} characters`); return v.trim(); };

/** A desk strategy as a file. */
export function exportStrategy({ spec, asset = "SOL", title, author = "XORR desk", usd = 5, cooldownMin = 60, notes = "", source = null }) {
  const st = parseStrategy(spec);
  if (st.type === "book" && !PRICE_ASSETS.includes(asset)) throw new Error("book strategies read SOL, BTC or ETH hourly candles");
  const body = { kind: "spec", title: str(title || `${st.spec} on ${asset}`, 80, "title"), author: str(author, 80, "author"), spec: st.spec, asset: str(asset, 16, "asset"),
    usdPerTrade: Number(usd), cooldownMin: Number(cooldownMin), notes: String(notes || "").slice(0, 400),
    source: source || { kind: "xorrpad", name: "xorrpad desk", url: "https://github.com/nickthelegend/xorrpad", attribution: "XORR measured-edge book (desk/main/strategies.mjs)", license: "MIT" },
    createdAt: new Date().toISOString() };
  if (!(body.usdPerTrade > 0 && body.usdPerTrade <= 1000)) throw new Error("strategy file: usdPerTrade must be above 0 and at most 1000");
  return { schema: SCHEMA, body, sha256: bodyHash(body) };
}

/** Check a file before it is kept: schema, hash, and (for a runnable spec) that this desk understands it. */
export function verifyStrategyFile(file) {
  if (!file || typeof file !== "object" || file.schema !== SCHEMA || !file.body || typeof file.body !== "object") throw new Error(`not a ${SCHEMA} file`);
  if (file.sha256 !== bodyHash(file.body)) throw new Error("strategy file hash does not match its body: it was edited or corrupted");
  const b = file.body;
  str(b.title, 80, "title"); str(b.author, 80, "author");
  if (!b.source?.name || !b.source?.url) throw new Error("strategy file: source name and url are required (attribution)");
  if (b.kind === "spec") {
    const st = parseStrategy(b.spec); str(b.asset, 16, "asset");
    if (st.type === "bot" && BOOK_WIDE_KINDS.includes(st.name)) return { ...file, runnable: false, why: bookWideRefusal(st.name) };
    return { ...file, runnable: true };
  }
  if (b.kind === "reference") { str(b.engine, 200, "engine"); return { ...file, runnable: false, why: `logic lives in ${b.engine}; kept with its measured results, not run by this desk yet` }; }
  if (b.kind === "pine") { str(b.pineSource, 200_000, "pineSource"); return { ...file, runnable: false, why: "Pine Script from another engine: kept with its attribution; this desk runs book, bot and level specs" }; }
  throw new Error(`strategy file: unknown kind ${b.kind}`);
}

export class StrategyLibrary {
  constructor({ dir }) { this.dir = path.join(dir, "strategies"); }
  #file(id) { if (!/^[a-f0-9]{16}$/.test(id)) throw new Error("invalid strategy id"); return path.join(this.dir, `${id}.json`); }
  save(file) {
    const v = verifyStrategyFile(file), id = v.sha256.slice(0, 16);
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const tmp = this.#file(id) + ".tmp"; writeFileSync(tmp, JSON.stringify(file, null, 2), { mode: 0o600 }); renameSync(tmp, this.#file(id));
    return { id, ...this.#row(v) };
  }
  get(id) { return verifyStrategyFile(JSON.parse(readFileSync(this.#file(id), "utf8"))); }
  #row(v) { const b = v.body; return { title: b.title, author: b.author, kind: b.kind, spec: b.spec || null, asset: b.asset || b.symbol || null, usdPerTrade: b.usdPerTrade ?? null,
    source: b.source, runnable: v.runnable, why: v.why || null, sha256: v.sha256, stats: b.stats || null }; }
  list() {
    let names = []; try { names = readdirSync(this.dir).filter(f => /^[a-f0-9]{16}\.json$/.test(f)); } catch { /* empty library */ }
    return names.map(f => { const id = f.slice(0, 16); try { return { id, ...this.#row(this.get(id)) }; } catch (e) { return { id, error: e.message }; } });
  }
  /** The desk's own strategies, ready to export. */
  builtins() { return strategyCatalog().filter(s => !s.includes("<")).map(spec => ({ spec, asset: "SOL", title: spec.startsWith("book:") ? `XORR book: ${spec.slice(5)}` : `Pad agent: ${spec.slice(4)}` })); }
}

/** Evaluate once on real candles; returns the signal or why nothing fired. */
export async function evaluateOnce(file, { candles, price }) {
  const b = file.body;
  const s = evalStrategy(b.spec, { assetName: b.asset, price, candles, usd: b.usdPerTrade, state: {} });
  if (!s || s.none) return { fired: false, why: `${b.title}: no signal on the latest closed bar` };
  return { fired: true, side: s.side, reason: s.reason, confidence: s.confidence };
}

// ── MCP strategy sources ──────────────────────────────────────────────────────────────────────────
/** Known sources: how to authenticate and which tools find and read a strategy. Any other MCP URL can still be listed. */
export const MCP_SOURCES = Object.freeze({
  "https://mcp.trader.dev/mcp": { name: "trader.dev", keyEnv: "TRADERDEV_API_KEY", authTool: "authenticate", search: "search_strategies", read: "get_strategy", fork: "fork_strategy",
    page: id => `https://mcp-api.trader.dev/strategy/${id}`, publicSearch: "https://mcp-api.trader.dev/strategies/search",
    setup: "Setup required: TRADERDEV_API_KEY. trader.dev's MCP tools need a pk_ API key: sign in at https://trader.dev (Google or email), create an API key in the dashboard (or with its create_api_key tool), then put TRADERDEV_API_KEY=pk_… in xorrpad/.env and restart the desk." },
});
/** A minimal MCP client over streamable HTTP (spec 2025-06-18): JSON-RPC POSTs, one session id, replies as JSON or SSE.
 * The official SDK (1.32.2) connected to trader.dev but never surfaced its tools/list reply (timed out after the 200), so
 * the desk speaks the protocol directly here. */
async function connect(url) {
  const u = new URL(url);
  if (u.protocol !== "https:") throw new Error("MCP sources must be https");
  let sid = null, next = 1, version = null;
  const post = async (msg, wantReply = true) => {
    const r = await fetch(u, { method: "POST", signal: AbortSignal.timeout(30000), headers: { "content-type": "application/json", accept: "application/json, text/event-stream",
      ...(sid ? { "mcp-session-id": sid } : {}), ...(version ? { "mcp-protocol-version": version } : {}) }, body: JSON.stringify(msg) });
    sid = r.headers.get("mcp-session-id") || sid;
    const text = await r.text();
    if (!r.ok) throw new Error(`MCP ${msg.method}: HTTP ${r.status}`);
    if (!wantReply) return null;
    const replies = (r.headers.get("content-type") || "").includes("text/event-stream")
      ? text.split(/\r?\n\r?\n/).map(ev => ev.split(/\r?\n/).filter(l => l.startsWith("data:")).map(l => l.slice(5).trimStart()).join("\n")).filter(Boolean).map(d => JSON.parse(d))
      : [JSON.parse(text)];
    const reply = replies.find(m => m.id === msg.id);
    if (!reply) throw new Error(`MCP ${msg.method}: no reply`);
    if (reply.error) throw new Error(`MCP ${msg.method}: ${reply.error.message}`);
    return reply.result;
  };
  const init = await post({ jsonrpc: "2.0", id: next++, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "xorrpad-desk", version: "1.1.0" } } });
  version = init.protocolVersion;
  await post({ jsonrpc: "2.0", method: "notifications/initialized" }, false);
  return {
    server: init.serverInfo || null,
    listTools: () => post({ jsonrpc: "2.0", id: next++, method: "tools/list", params: {} }),
    callTool: ({ name, arguments: args }) => post({ jsonrpc: "2.0", id: next++, method: "tools/call", params: { name, arguments: args } }),
    close: async () => { if (sid) await fetch(u, { method: "DELETE", headers: { "mcp-session-id": sid }, signal: AbortSignal.timeout(5000) }).catch(() => {}); },
  };
}
/** List a server's tools (name + first line of the description). */
export async function mcpTools(url) {
  const client = await connect(url);
  try {
    const { tools } = await client.listTools();
    return { url, server: client.server, tools: tools.map(t => ({ name: t.name, description: String(t.description || "").split("\n")[0].slice(0, 200), args: Object.keys(t.inputSchema?.properties || {}) })) };
  } finally { await client.close().catch(() => {}); }
}
const textOf = r => (r.content || []).filter(c => c.type === "text").map(c => c.text).join("\n");
/** Call one tool of a known source with its key (from the environment). */
async function mcpCall(url, name, args) {
  const src = MCP_SOURCES[url];
  if (!src) throw new Error("unknown MCP strategy source");
  const key = process.env[src.keyEnv];
  if (!key) throw new Error(src.setup);
  const client = await connect(url);
  try {
    const auth = await client.callTool({ name: src.authTool, arguments: { key } });
    if (auth.isError) throw new Error(`${src.name} refused the API key: ${textOf(auth).slice(0, 160)}`);
    const r = await client.callTool({ name, arguments: args });
    if (r.isError) throw new Error(`${src.name} ${name}: ${textOf(r).slice(0, 200)}`);
    const t = textOf(r); try { return JSON.parse(t); } catch { return { text: t }; }
  } finally { await client.close().catch(() => {}); }
}
/** A public strategy from a known source, as a strategy file (kind "pine"), with its attribution and link. */
export async function importFromMcp(url, strategyId) {
  const src = MCP_SOURCES[url];
  if (!src) throw new Error("unknown MCP strategy source");
  if (!/^[0-9A-Z]{20,32}$/.test(String(strategyId))) throw new Error("invalid strategy id");
  const s = await mcpCall(url, src.read, { id: strategyId });
  const row = s.strategy || s;
  if (!row?.pineSource) throw new Error(`${src.name} returned no Pine source for ${strategyId}`);
  const body = { kind: "pine", title: String(row.name || strategyId).slice(0, 80), author: String(row.author?.name || row.author || `${src.name} user`).slice(0, 80),
    symbol: row.symbol || null, timeframe: String(row.timeframe || ""), pineSource: row.pineSource,
    source: { kind: "mcp", name: src.name, url: src.page(strategyId), mcp: url, strategyId, attribution: `Strategy by ${row.author?.name || "a " + src.name + " user"} on ${src.name}`, terms: "trader.dev terms apply (https://trader.dev/terms)" },
    createdAt: new Date().toISOString() };
  return { schema: SCHEMA, body, sha256: bodyHash(body) };
}
/** trader.dev's public leaderboard (no key): names and backtest results only, no strategy source. */
export async function publicLeaderboard({ symbol = "SOLUSDT", sort = "sharpe", limit = 10 } = {}) {
  const u = new URL(MCP_SOURCES["https://mcp.trader.dev/mcp"].publicSearch);
  u.searchParams.set("symbol", symbol); u.searchParams.set("sort", sort); u.searchParams.set("limit", String(Math.min(25, limit)));
  const r = await fetch(u, { signal: AbortSignal.timeout(15000), headers: { accept: "application/json" } });
  if (!r.ok) throw new Error(`trader.dev leaderboard: HTTP ${r.status}`);
  const j = await r.json();
  return (j.results || []).map(x => ({ id: x.id, name: x.name, symbol: x.symbol, timeframe: x.timeframe, netProfitPct: x.result?.netProfitPct ?? null, sharpe: x.result?.sharpeRatio ?? null,
    maxDrawdownPct: x.result?.maxDrawdownPct ?? null, trades: x.result?.totalTrades ?? null, winRatePct: x.result?.winRatePct ?? null,
    from: x.result?.fromTs ? new Date(x.result.fromTs).toISOString().slice(0, 10) : null, to: x.result?.toTs ? new Date(x.result.toTs).toISOString().slice(0, 10) : null,
    link: x.result?.viewUrl || null }));
}
