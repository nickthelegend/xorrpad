// MIT · Copyright (c) 2026 Nivesh Gajengi
/** HTTP for downloadable strategies (strategy-files.mjs). Owner routes, behind the desk's bearer token.
 *   GET  /strategies/library                 builtins (exportable), imported files, trader.dev's public leaderboard
 *   POST /strategies/export {spec, asset, title, usd}   -> a xorrpad.strategy/v1 file (download it)
 *   POST /strategies/import {file}           verify schema + sha256, keep it
 *   GET  /strategies/file?id=                the stored file, exactly as imported
 *   POST /strategies/run {id}                one look on real hourly candles; a signal becomes ONE gated decision (✓ on the pad)
 *   GET  /strategies/mcp/tools?url=          list any MCP server's tools (official SDK, streamable HTTP)
 *   POST /strategies/mcp/import {url, strategyId}   a public strategy from a known MCP source, as a file */
import { StrategyLibrary, exportStrategy, evaluateOnce, mcpTools, importFromMcp, publicLeaderboard, MCP_SOURCES } from "./strategy-files.mjs";
import { strategyHistory } from "./backtest.mjs";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { propose } from "./propose.mjs";

export const STRATEGY_ROUTES = { "/strategies/library": ["GET"], "/strategies/export": ["POST"], "/strategies/import": ["POST"], "/strategies/file": ["GET"],
  "/strategies/run": ["POST"], "/strategies/mcp/tools": ["GET"], "/strategies/mcp/import": ["POST"] };

/** The book that ships with the repo (strategies/): the first XORR's survivors and agent kinds, and what XORR trained. */
function bundled() {
  const root = fileURLToPath(new URL("../../strategies/", import.meta.url)), out = [];
  for (const sub of ["xorr", "trained"]) {
    let names = []; try { names = readdirSync(path.join(root, sub)).filter(f => f.endsWith(".xorr-strategy.json")); } catch { continue; }
    for (const f of names) out.push(JSON.parse(readFileSync(path.join(root, sub, f), "utf8")));
  }
  return out;
}

export function strategyDesk({ dir, mem, signals, state, note = () => {} }) {
  const lib = new StrategyLibrary({ dir });
  // Seed the library with the bundled book (idempotent: files are kept by their hash).
  for (const f of bundled()) { try { lib.save(f); } catch (e) { note(`bundled strategy refused: ${e.message}`); } }
  return async function route(url, send, body) {
    const p = url.pathname;
    if (p === "/strategies/library") {
      let leaderboard = null, leaderboardError = null;
      try { leaderboard = await publicLeaderboard({ symbol: url.searchParams.get("symbol") || "SOLUSDT" }); } catch (e) { leaderboardError = e.message; }
      return send(200, { builtins: lib.builtins(), files: lib.list(), sources: Object.entries(MCP_SOURCES).map(([u, s]) => ({ url: u, name: s.name, keyed: !!process.env[s.keyEnv], setup: process.env[s.keyEnv] ? null : s.setup })),
        traderdev: { leaderboard, error: leaderboardError, note: "trader.dev's public leaderboard: names and backtest results. Reading a strategy's source needs TRADERDEV_API_KEY." } }), true;
    }
    if (p === "/strategies/export") return send(200, exportStrategy(body || {})), true;
    if (p === "/strategies/import") return send(200, lib.save(body?.file)), true;
    if (p === "/strategies/file") return send(200, lib.get(String(url.searchParams.get("id") || ""))), true;
    if (p === "/strategies/run") {
      const file = lib.get(String(body?.id || ""));
      if (!file.runnable) return send(409, { error: file.why }), true;
      if (!state.armed) return send(409, { error: "Killed: re-arm on the pad to trade" }), true;
      const b = file.body, to = Math.floor(Date.now() / 3600000) * 3600;
      const h = await strategyHistory.get({ symbol: b.asset, from: to - 300 * 3600, to, resolution: "60" });
      const price = h.candles.at(-1)?.close;
      const look = await evaluateOnce(file, { candles: h.candles, price });
      note(`strategy file ${b.title}: ${look.fired ? `${look.side} (${look.reason})` : look.why}`);
      if (!look.fired) return send(200, { ...look, candles: { source: h.source || h.provider || null, bars: h.candles.length, price } }), true;
      const sig = { kind: "spot", side: look.side === "sell" ? "SELL" : "BUY", symbol: b.asset, sizeUsd: b.usdPerTrade, manualConfirmation: true, agent: "strategy",
        // The pad's source badge and one-line reason (padlink signal()): the strategy file's title.
        source: String(b.title || "Strategy file").replace(/\s+/g, " ").trim().slice(0, 24), reason: `${b.title}: ${look.reason}`.replace(/\s+/g, " ").trim().slice(0, 160) };
      const proposal = await propose(sig, await mem.recallBrief(), { price });
      const queued = await signals.create(proposal);
      if (signals.get(queued.id)?.state === "awaiting") state.pending = { id: queued.id, sig: proposal.signal, verdict: proposal.verdict, routing: proposal.routing };
      return send(200, { ...look, signal: { id: queued.id, state: signals.get(queued.id)?.state, verdict: proposal.verdict.action, sizeUsd: proposal.verdict.sizeUsd, why: proposal.verdict.why?.at(-1) } }), true;
    }
    if (p === "/strategies/mcp/tools") return send(200, await mcpTools(String(url.searchParams.get("url") || ""))), true;
    if (p === "/strategies/mcp/import") {
      const file = await importFromMcp(String(body?.url || ""), String(body?.strategyId || ""));
      return send(200, { file, saved: lib.save(file) }), true;
    }
    return false;
  };
}
