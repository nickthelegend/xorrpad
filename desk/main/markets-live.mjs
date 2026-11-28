// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Live market lists for XOR Desktop: every Phoenix Perps market with its L2 book, and every
 * Jupiter-verified xStock. Read-only; nothing here signs. */
const PHOENIX = "https://perp-api.phoenix.trade";
const get = async url => {
  const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${new URL(url).host}: HTTP ${r.status}`);
  return r.json();
};
function cached(ms, fn) {
  let at = 0, value, pending;
  return async () => {
    if (value && Date.now() - at < ms) return value;
    pending ||= fn().then(v => { value = v; at = Date.now(); return v; }).finally(() => { pending = null; });
    return pending;
  };
}

const GROUP = m => {
  const md = m.metadata || {}, tags = md.classifications || [];
  if (tags.includes("fx")) return "FX";
  if (md.assetClass === "commodities") return "Commodities";
  if (md.assetClass === "equities") return "Stocks";
  return "Crypto";
};
export const phoenixMarkets = cached(60000, async () => {
  const rows = await get(`${PHOENIX}/exchange/markets`);
  if (!Array.isArray(rows)) throw new Error("Phoenix markets: unexpected response");
  return rows.filter(m => m.marketStatus === "active" || m.marketStatus === "postOnly").map(m => ({
    symbol: m.symbol, name: m.metadata?.name || m.symbol, group: GROUP(m), logo: m.metadata?.logoUri || null,
    status: m.marketStatus, marketPubkey: m.marketPubkey,
    maxLeverage: Math.max(...(m.leverageTiers || []).map(t => t.maxLeverage), 1),
    takerFeeBps: Math.round(m.takerFee * 1e4 * 100) / 100, makerFeeBps: Math.round(m.makerFee * 1e4 * 100) / 100,
    fundingIntervalSeconds: m.fundingIntervalSeconds, isolatedOnly: !!m.isolatedOnly,
  })).sort((a, b) => a.group.localeCompare(b.group) || a.symbol.localeCompare(b.symbol));
});

export async function phoenixBook(symbol, depth = 12) {
  if (!/^[A-Z0-9.]{1,16}$/.test(symbol || "")) throw Object.assign(new Error("invalid symbol"), { status: 400 });
  const b = await get(`${PHOENIX}/v1/view/orderbook/${encodeURIComponent(symbol)}`);
  const bids = (b.bids || []).slice(0, depth), asks = (b.asks || []).slice(0, depth);
  const bestBid = bids[0]?.[0], bestAsk = asks[0]?.[0];
  const mid = bestBid && bestAsk ? (bestBid + bestAsk) / 2 : null;
  return { symbol, slot: b.slot, bids, asks, mid, spread: mid ? bestAsk - bestBid : null,
    spreadBps: mid ? Math.round((bestAsk - bestBid) / mid * 1e4 * 10) / 10 : null, observedAt: new Date().toISOString() };
}

/** Every xStock on Jupiter's verified list (tag "xstocks", Backed's `Xs…` mints only: look-alikes dropped). */
const allXstocks = cached(3600000, async () => {
  const rows = await get("https://lite-api.jup.ag/tokens/v2/tag?query=verified");
  const phoenix = new Set((await phoenixMarkets().catch(() => [])).filter(m => m.group === "Stocks").map(m => m.symbol));
  return rows.filter(t => t.id?.startsWith("Xs") && (t.tags || []).includes("xstocks")).map(t => {
    const ticker = t.symbol.replace(/x$/, "");
    return { symbol: t.symbol, name: t.name, mint: t.id, icon: t.icon || null, decimals: t.decimals,
      usdPrice: t.usdPrice ?? null, liquidityUsd: t.liquidity ?? null, phoenixPerp: phoenix.has(ticker) ? ticker : null };
  }).sort((a, b) => (b.liquidityUsd || 0) - (a.liquidityUsd || 0));
});
export async function xstocks({ q = "", limit = 60, offset = 0 } = {}) {
  const all = await allXstocks(), needle = String(q).trim().toLowerCase();
  const hits = needle ? all.filter(t => t.symbol.toLowerCase().includes(needle) || t.name.toLowerCase().includes(needle)) : all;
  return { total: all.length, matched: hits.length, rows: hits.slice(offset, offset + Math.min(200, limit)) };
}

export async function route(url, send) {
  if (url.pathname === "/phoenix/markets") { const rows = await phoenixMarkets(); return send(200, { count: rows.length, markets: rows }), true; }
  if (url.pathname === "/phoenix/book") return send(200, await phoenixBook(url.searchParams.get("symbol"), Number(url.searchParams.get("depth") || 12))), true;
  if (url.pathname === "/xstocks") return send(200, await xstocks({ q: url.searchParams.get("q") || "", limit: Number(url.searchParams.get("limit") || 60), offset: Number(url.searchParams.get("offset") || 0) })), true;
  // Order entry is wired to the ticket; trading needs a registered, funded Phoenix trader.
  if (url.pathname === "/phoenix/order") return send(503, { status: "Setup required", error: "Setup required: register and fund a Phoenix trader (tools/mainnet, docs/MAINNET-BUDGET.md)" }), true;
  return false;
}
export const LIVE_ROUTES = { "/phoenix/markets": ["GET"], "/phoenix/book": ["GET"], "/xstocks": ["GET"], "/phoenix/order": ["POST"] };
