// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Imperial perps (https://imperial.trade, docs https://docs.imperial.trade, API https://api.imperial.trade/api/v1).
 *
 * What the docs say, and what this adapter does with it (details: docs/venues/IMPERIAL.md):
 *   - Market data is public REST: GET /armada/markets (340+ perps), GET /armada/orderbook?asset=SOL (the L2 book
 *     Imperial prices from: Lighter + Hyperliquid combined, plus mark, index and funding), GET /armada/quote.
 *   - Trading is a JWT-gated REST API, not a client-built transaction: sign
 *     `imperial:mobile-connect:{wallet}:{unix-ms}` with the wallet key -> POST /mobile/connect -> one-time code ->
 *     POST /mobile/exchange -> JWT. Orders: POST /mobile/orders (underwriter 7, action 0 open / 1 close,
 *     sizeUsd + collateralAmount in µUSD, marketPrice in µUSD, slippageBps ≥ 1), /mobile/orders/cancel,
 *     /mobile/orders/preflight (validation only, no side effects). Collateral: POST /deposit/build-tx returns a
 *     transaction the wallet signs. Fills settle on Solana mainnet (perps engine ARmavNtb6xs7SpH3geahw434fwTrVw5BSvJf36CAbWKB,
 *     passthrough pASsDHVUtgG5uomQ29SVMv1sQxon4Gi6g5bJV7KKqZ8).
 *   - Mainnet only. There is no devnet and no way to fill on a local fork (the operator fills from its own engine).
 * So: the book, markets and quotes are live; order bodies are built and checked here; placing one needs the owner's
 * signed session AND XORR_ALLOW_MAINNET=I_ACKNOWLEDGE_REAL_FUNDS. Nothing here sends an order on its own. */
import { MAINNET_ACK } from "../session-wallet.mjs";

export const API = () => (process.env.IMPERIAL_API || "https://api.imperial.trade/api/v1").replace(/\/+$/, "");
export const PROGRAMS = Object.freeze({ engine: "ARmavNtb6xs7SpH3geahw434fwTrVw5BSvJf36CAbWKB", passthrough: "pASsDHVUtgG5uomQ29SVMv1sQxon4Gi6g5bJV7KKqZ8" });
export const UNDERWRITER = 7; // Armada; the docs say every new order sends 7.

const cache = new Map();
async function get(path, { ttl = 0, query } = {}) {
  const url = new URL(API() + path);
  for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  const hit = cache.get(url.href);
  if (ttl && hit && Date.now() - hit.at < ttl) return hit.value;
  let r;
  try { r = await fetch(url, { headers: { accept: "application/json", "user-agent": "xorrpad-desk" }, signal: AbortSignal.timeout(15_000) }); }
  catch { throw new Error(`Imperial ${path}: network error`); }
  const j = await r.json().catch(() => null);
  if (!r.ok || !j) throw new Error(`Imperial ${path}: HTTP ${r.status}${j?.error ? ` (${j.error})` : ""}`);
  if (ttl) cache.set(url.href, { at: Date.now(), value: j });
  return j;
}
async function post(path, body, jwt) {
  let r;
  try { r = await fetch(API() + path, { method: "POST", headers: { "content-type": "application/json", accept: "application/json", ...(jwt ? { authorization: `Bearer ${jwt}` } : {}) },
    body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) }); }
  catch { throw new Error(`Imperial ${path}: network error`); }
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`Imperial ${path}: HTTP ${r.status}${j?.error ? ` (${j.error})` : ""}`);
  return j;
}

/** Every listed perp, with its leverage and margin tiers. */
export async function markets() {
  const rows = await get("/armada/markets", { ttl: 60_000 });
  return rows.map(m => ({ symbol: m.symbol, name: m.symbol, marketId: m.marketId, maxLeverage: Math.floor(m.maxLeverage), reduceOnly: m.reduceOnly ?? false,
    maintenanceBps: m.marginTiers?.[0]?.maintenanceBps ?? null, mark: m.markPrice ?? null, change24hPct: m.dailyPriceChange ?? null,
    volume24hUsd: m.volume24hUsd ?? null, openInterest: m.openInterest ?? null, fundingRate1hPct: m.imperialFundingRate1hPct ?? m.fundingRate1hPct ?? null,
    takerFeeBps: 1, makerFeeBps: 1, group: groupOf(m) }));
}
function groupOf(m) {
  const s = String(m.symbol || "");
  // The market list carries no asset class; the docs' own examples decide the groups.
  if (/^(AAPL|NVDA|TSLA|COIN|MSTR|HOOD|GOOGL|META|SPY|QQQ|US500|US100|AMZN|MSFT|NFLX|AMD|PLTR|CRCL|SPCX|US10Y)$/.test(s)) return "Stocks";
  if (/^(XAU|XAG|WTI|BRENTOIL|NATGAS|XCU|XPT|XPD)$/.test(s)) return "Commodities";
  if (/^(EUR|GBP|USD|AUD)[A-Z]{3}$/.test(s)) return "FX";
  return "Crypto";
}

/** The live L2 book, normalised to Phoenix's shape ({bids:[[price,size]], asks, mid, spread, spreadBps}) plus Imperial's
 * own fields: mark, index, 1 h funding, book age and whether the price feed is live. */
export async function orderbook(asset = "SOL", { depth = 12 } = {}) {
  const b = await get("/armada/orderbook", { query: { asset, depth } });
  const rows = side => (b[side] || []).slice(0, depth).map(l => [Number(l.price), Number(l.size)]);
  return { venue: "imperial", market: b.market, bids: rows("bids"), asks: rows("asks"), mid: b.mid, spread: b.spread,
    spreadBps: b.spreadBps === null || b.spreadBps === undefined ? null : Number(Number(b.spreadBps).toFixed(2)),
    mark: b.stats?.markPrice ?? null, index: b.stats?.indexPrice ?? null, fundingRate1hPct: b.stats?.imperialFundingRate1hPct ?? b.stats?.fundingRate1hPct ?? null,
    change24hPct: b.stats?.dailyPriceChangePct ?? null, bookAgeMs: b.bookAgeMs, live: b.venueReachable === true, halted: b.halt?.halted === true,
    snapshotAt: b.snapshotAtMs ? new Date(b.snapshotAtMs).toISOString() : new Date().toISOString(), source: "Imperial API /armada/orderbook" };
}

/** Imperial's own estimate for a size (mark + book slippage + fee). `wallet` is required by the API; any address reads. */
export async function quote({ asset = "SOL", side = "long", notionalUsd = 10, wallet }) {
  if (!wallet) throw new Error("Setup required: a wallet address for the Imperial quote");
  return get("/armada/quote", { query: { asset, side: side === "short" ? "short" : "long", notionalUsd, wallet } });
}

/** The exact string the docs say to sign for /mobile/connect. */
export const connectMessage = (wallet, nonceMs = Date.now()) => `imperial:mobile-connect:${wallet}:${nonceMs}`;
/** Sign in: `sign(messageBytes) -> base58 signature` is the owner's signer (the pad or the desk session wallet).
 * Returns {jwt, expiresAt}. Never stored by this module. */
export async function signIn(wallet, sign) {
  const message = connectMessage(wallet);
  const signature = await sign(Buffer.from(message, "utf8"));
  const { code } = await post("/mobile/connect", { wallet, message, signature });
  if (!code) throw new Error("Imperial /mobile/connect returned no code");
  const j = await post("/mobile/exchange", { code });
  if (!j.jwt) throw new Error("Imperial /mobile/exchange returned no JWT");
  return { jwt: j.jwt, expiresAt: j.expires_at ?? null };
}

/** A market open or a close, as the API documents it. Amounts are µUSD; marketPrice is the live mark in µUSD. */
export function orderBody({ wallet, symbol, side, usd, leverage = 2, markPrice, slippageBps = 50, close = false, closeBps = 10000, profileIndex = 0 }) {
  if (!wallet || !symbol) throw new Error("Imperial order: wallet and symbol are required");
  if (!["long", "short"].includes(side)) throw new Error("Imperial order: side is long or short");
  if (!(markPrice > 0)) throw new Error("Imperial order: a live mark price is required");
  if (!(slippageBps >= 1 && slippageBps <= 10000)) throw new Error("Imperial order: slippageBps must be 1..10000");
  const micro = v => Math.round(v * 1e6);
  if (!close && !(usd > 0 && leverage >= 1)) throw new Error("Imperial order: positive size and leverage ≥ 1");
  return { wallet, symbol, side: side === "short" ? 1 : 0, orderType: 0, action: close ? 1 : 0, triggerCondition: 0, triggerPrice: 0,
    sizeUsd: close ? 0 : micro(usd * leverage), collateralAmount: close ? 0 : micro(usd), slippageBps, marketPrice: micro(markPrice),
    profileIndex, priority: 0, underwriter: UNDERWRITER, ...(close ? { closeBps } : { leverage }) };
}

/** Validation without side effects (the API's preflight). Needs the owner's JWT. */
export const preflight = (body, jwt) => post("/mobile/orders/preflight", body, jwt);
/** Places a real mainnet order. Refused here unless the real-funds acknowledgement is set. */
export async function place(body, jwt) {
  if (process.env.XORR_ALLOW_MAINNET !== "I_ACKNOWLEDGE_REAL_FUNDS") throw new Error(`Mainnet order refused: Imperial is mainnet only; ${MAINNET_ACK}`);
  const r = await post("/mobile/orders", body, jwt);
  if (!r.success) throw new Error(`Imperial refused the order: ${r.error || r.errorCode || "no reason given"}`);
  return r;
}
export async function cancel({ wallet, orderPda, profileIndex = 0 }, jwt) {
  const r = await post("/mobile/orders/cancel", { wallet, orderPda, profileIndex }, jwt);
  if (!r.success) throw new Error(`Imperial refused the cancel: ${r.error || r.errorCode || "no reason given"}`);
  return r;
}
/** Open positions for a wallet (public read). */
export const positions = wallet => get("/positions", { query: { walletAddress: wallet } });
