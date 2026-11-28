#!/usr/bin/env node
// MIT · Copyright (c) 2026 Nivesh Gajengi
/** XORR MCP server (stdio). Lets any MCP agent (Claude Code, Claude Desktop, Cursor, your own) trade
 * inside the owner's pad-signed grant through XOR Desktop. It holds no keys: every tool is a call to
 * the desk's /grant routes, the agent key signs grant trades only, and the grant program on chain
 * enforces the caps, markets and expiry exactly as it does for Autopilot.
 *
 *   XORR_DESK=http://127.0.0.1:8710 PAD_TOKEN=… node desk/main/mcp.mjs
 *
 * Claude Code: claude mcp add xorr -e XORR_DESK=http://127.0.0.1:8710 -e PAD_TOKEN=… -- node desk/main/mcp.mjs */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const DESK = (process.env.XORR_DESK || "http://127.0.0.1:8710").replace(/\/+$/, "");
const TOKEN = process.env.PAD_TOKEN || "";

async function desk(path, body) {
  if (!TOKEN) throw new Error("Setup required: PAD_TOKEN (the desk's pad token)");
  const r = await fetch(DESK + path, { method: body ? "POST" : "GET", signal: AbortSignal.timeout(120000),
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const j = await r.json().catch(() => ({ error: `desk HTTP ${r.status}` }));
  if (!r.ok) throw new Error(j.error || `desk HTTP ${r.status}`);
  return j;
}
const reply = data => ({ content: [{ type: "text", text: JSON.stringify(data, null, 2) }] });
const fail = e => ({ isError: true, content: [{ type: "text", text: e.message }] });
const tool = name => async (args = {}) => {
  try { return reply(await desk("/grant/tool", { name, arguments: args, reason: args.reason })); }
  catch (e) { return fail(e); }
};

export function createMcpServer() {
  const server = new McpServer({ name: "xorr", version: "1.0.0" });
  server.tool("grant_status", "Read the owner's XORR grant from chain: caps, spent, time left, markets, vault holdings.", {}, tool("grant_status"));
  server.tool("markets", "Live prices for every market in the grant (Meteora meme pools in USD per token; pm-AMM YES/NO with the subject's Pyth price).", {}, tool("markets"));
  server.tool("open_trade", "Open a trade now inside the grant, with no confirmation. venue meteora: buy a meme token with USDC (side buy). venue pmamm: buy YES or NO with mUSDC. The grant program on chain accepts or refuses it; the result has the signature and, if refused, the program's reason.",
    { venue: z.enum(["meteora", "pmamm"]), market: z.string().min(1).max(64), side: z.enum(["buy", "yes", "no"]), usd: z.number().positive(),
      reason: z.string().max(2000).optional().describe("Why; hashed into the on-chain activity memo") }, tool("open_trade"));
  server.tool("close_trade", "Close a position now: sell the vault's meme token (fraction 0-1) or every YES/NO share on a pm-AMM market.",
    { venue: z.enum(["meteora", "pmamm"]), market: z.string().min(1).max(64), side: z.enum(["yes", "no"]).optional(), fraction: z.number().positive().max(1).optional(),
      reason: z.string().max(2000).optional() }, tool("close_trade"));
  server.tool("activity_log", "The grant's trades: every attempt with its signature, result, on-chain memo and the hashed reason.", {},
    async () => { try { const s = await desk("/grant"); return reply(s.receipts.map(r => ({ at: r.at, origin: r.origin, label: r.label, ok: r.ok, refused: r.refused, signature: r.signature, explorer: r.explorer, memo: r.log?.memo }))); } catch (e) { return fail(e); } });
  return server;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("/mcp.mjs")) {
  await createMcpServer().connect(new StdioServerTransport());
}
