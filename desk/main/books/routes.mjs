// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Order books from every venue that has one, in one shape ({bids:[[price,size]], asks, mid, …}):
 *   GET  /books/venues                         the venues and what each book is (order book or pool ladder)
 *   GET  /books/l2?venue=&market=SOL&depth=12  imperial | phoenix (order books), orca | raydium-clmm | meteora-dlmm
 *                                              (CLMM liquidity as a ladder; &pool=<address> &step=<bps>)
 *   GET  /books/compare?market=SOL             top of book from all of them, side by side
 *   GET  /imperial/markets                     Imperial's live perp list
 *   GET  /imperial/quote?market=SOL&side=long&usd=10&wallet=…   Imperial's own fill estimate
 *   POST /imperial/order {wallet, market, side, usd, leverage, slippageBps, close}
 *        -> the documented order body built from the live mark; placing it needs the owner's Imperial session and
 *           XORR_ALLOW_MAINNET (Imperial is mainnet only), which this route never sets.
 * Read-only otherwise; nothing here signs. */
import * as imperial from "../chains/imperial.mjs";
import { clmmBook, CLMM_VENUES, DEFAULT_POOLS } from "./clmm.mjs";

export const ROUTES = { "/books/venues": ["GET"], "/books/l2": ["GET"], "/books/compare": ["GET"], "/imperial/markets": ["GET"], "/imperial/quote": ["GET"], "/imperial/order": ["POST"] };
export const VENUES = Object.freeze([
  { venue: "imperial", name: "Imperial", kind: "orderbook", network: "mainnet-beta", trade: "REST API with a wallet-signed session (mainnet only)", source: "api.imperial.trade /armada/orderbook" },
  { venue: "phoenix", name: "Phoenix", kind: "orderbook", network: "mainnet-beta", trade: "Rise SDK transactions (fork-proven)", source: "Phoenix API via @ellipsis-labs/rise" },
  { venue: "orca", name: "Orca Whirlpools", kind: "clmm", network: "mainnet-beta", trade: "Jupiter or the Whirlpools SDK", source: "Orca Whirlpools SDK tick arrays" },
  { venue: "raydium-clmm", name: "Raydium CLMM", kind: "clmm", network: "mainnet-beta", trade: "Jupiter", source: "Raydium API v3 liquidity by tick" },
  { venue: "meteora-dlmm", name: "Meteora DLMM", kind: "clmm", network: "mainnet-beta", trade: "Meteora SDK (fork-proven) or Jupiter", source: "Meteora DLMM SDK bins" },
]);
const sym = s => { const v = String(s || "SOL").toUpperCase(); if (!/^[A-Z0-9]{1,16}$/.test(v)) throw Object.assign(new Error("invalid market"), { status: 400 }); return v; };
const int = (v, d, lo, hi) => { const n = v == null || v === "" ? d : Number(v); if (!Number.isInteger(n) || n < lo || n > hi) throw Object.assign(new Error(`must be a whole number ${lo}..${hi}`), { status: 400 }); return n; };

export async function l2(venue, market, { depth = 12, step = 10, pool } = {}) {
  if (venue === "imperial") return imperial.orderbook(market, { depth });
  if (venue === "phoenix") {
    const { phoenixBook } = await import("../markets-live.mjs");
    const b = await phoenixBook(market, depth);
    return { venue: "phoenix", kind: "orderbook", ...b };
  }
  if (CLMM_VENUES[venue]) return clmmBook(venue, { market, pool, levels: depth, stepBps: step });
  throw Object.assign(new Error(`unknown venue ${venue}`), { status: 400 });
}

export async function route(url, send, body) {
  const q = url.searchParams;
  if (url.pathname === "/books/venues") return send(200, { venues: VENUES, clmmPools: DEFAULT_POOLS }), true;
  if (url.pathname === "/books/l2") {
    const venue = String(q.get("venue") || "imperial");
    const pool = q.get("pool"); if (pool && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(pool)) return send(400, { error: "invalid pool address" }), true;
    return send(200, await l2(venue, sym(q.get("market")), { depth: int(q.get("depth"), 12, 1, 50), step: int(q.get("step"), 10, 1, 500), pool })), true;
  }
  if (url.pathname === "/books/compare") {
    const market = sym(q.get("market"));
    const rows = await Promise.all(VENUES.map(async v => {
      try { const b = await l2(v.venue, market, { depth: 1 }); return { venue: v.venue, name: v.name, kind: v.kind, bid: b.bids[0] || null, ask: b.asks[0] || null, mid: b.mid, spreadBps: b.spreadBps, feeBps: b.feeBps ?? null }; }
      catch (e) { return { venue: v.venue, name: v.name, kind: v.kind, error: String(e.message || e).slice(0, 160) }; }
    }));
    return send(200, { market, at: new Date().toISOString(), rows }), true;
  }
  if (url.pathname === "/imperial/markets") { const m = await imperial.markets(); return send(200, { count: m.length, markets: m }), true; }
  if (url.pathname === "/imperial/quote") {
    const wallet = q.get("wallet") || process.env.SOLANA_ADDRESS;
    return send(200, await imperial.quote({ asset: sym(q.get("market")), side: q.get("side") === "short" ? "short" : "long", notionalUsd: Number(q.get("usd") || 10), wallet })), true;
  }
  if (url.pathname === "/imperial/order") {
    // A missing wallet or side is the caller's mistake: answer 400 before reading the book (Dec 16 audit).
    if (!body.wallet || !body.market) return send(400, { error: "Imperial order: wallet and market are required" }), true;
    if (!["long", "short"].includes(body.side)) return send(400, { error: "Imperial order: side is long or short" }), true;
    const market = sym(body.market), b = await imperial.orderbook(market, { depth: 1 });
    if (!b.live) return send(503, { error: `Imperial's ${market} price feed is not live right now` }), true;
    if (b.halted) return send(409, { error: `Imperial has halted ${market}` }), true;
    const order = imperial.orderBody({ wallet: body.wallet, symbol: market, side: body.side, usd: Number(body.usd), leverage: Number(body.leverage || 2),
      markPrice: b.mark, slippageBps: Number(body.slippageBps || 50), close: body.close === true });
    return send(200, { order, mark: b.mark, network: "mainnet-beta",
      next: "Sign in once with the owner wallet (POST /mobile/connect + /mobile/exchange), preflight, then place. Imperial is mainnet only: placing needs XORR_ALLOW_MAINNET=I_ACKNOWLEDGE_REAL_FUNDS and funded USDC." }), true;
  }
  return false;
}
