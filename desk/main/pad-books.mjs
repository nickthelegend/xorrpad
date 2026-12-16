// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * BOOKS: one market across every Solana venue the desk trades, with CoinGecko as the reference price.
 *
 *   headline   the CoinGecko price (simple/token_price by mint) and its 24 h change
 *   Perps      Jupiter Perps mark · Phoenix perp mark · Pacifica order book (best bid / ask)
 *   Spot       Jupiter spot price · the top DEX pool CoinGecko indexes for the mint · CoinGecko 24 h volume
 *
 * Every venue value also says how far it sits from CoinGecko. A venue that doesn't list the market says so;
 * one that can't be read says "unavailable" (its error is on the Detail sheet). Long / Short open the pad's
 * perp ticket on Jupiter Perps (SOL / BTC / ETH); the ticket still needs YES and the hold to sign.
 */
import { marketMenu, takeCommand } from "./pad-market-menu.mjs";
import { tokenOf } from "./spot-book.mjs";
import { CoinGecko } from "./longtail/coingecko.mjs";

let cg = null;
const gecko = () => (cg ??= new CoinGecko());
const JUP_PERPS = ["SOL", "BTC", "ETH"];

/** The ticker a perp venue lists for a desk market key ("cbBTC" → BTC, "ETH@7vf…" → ETH, "Bonk" → BONK). */
export function baseOf(symbol) {
  const s = String(symbol || "").split("@")[0].toUpperCase();
  if (["CBBTC", "WBTC", "XBTC"].includes(s)) return "BTC";
  if (["JITOSOL", "MSOL", "JUPSOL"].includes(s)) return s;
  return s;
}
const usd = n => !Number.isFinite(n) ? "—" : n >= 1000 ? "$" + Math.round(n).toLocaleString("en-US")
  : n >= 1 ? "$" + n.toFixed(2) : n >= 0.01 ? "$" + n.toFixed(4) : "$" + Number(n.toPrecision(3));
const gap = (p, ref) => !Number.isFinite(p) || !Number.isFinite(ref) || !ref ? "" : ` ${p >= ref ? "+" : ""}${((p / ref - 1) * 100).toFixed(2)}%`;
const pct = n => Number.isFinite(n) ? `${n >= 0 ? "+" : ""}${n.toFixed(2)}%` : "—";
const compact = n => !Number.isFinite(n) ? "—" : n >= 1e9 ? `$${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : `$${Math.round(n / 1e3)}K`;

/** CoinGecko's price for one Solana mint: usd, 24 h change, 24 h volume. */
export async function geckoPrice(mint) {
  const { json, source } = await gecko().get("/simple/token_price/solana",
    { contract_addresses: mint, vs_currencies: "usd", include_24hr_change: "true", include_24hr_vol: "true" }, { ttl: 15_000, tag: "simple/token_price" });
  const row = json?.[mint] || json?.[mint.toLowerCase()] || Object.values(json || {})[0];
  if (!Number.isFinite(row?.usd)) throw new Error("CoinGecko has no price for this mint");
  return { price: row.usd, change: row.usd_24h_change, volume: row.usd_24h_vol, source };
}

async function venueRows(view, base, mint, ref) {
  const notes = [];
  const settle = async (name, f) => {
    try { return [name, await f()]; }
    catch (e) { notes.push(`${name}: ${String(e.message).slice(0, 140)}`); return [name, "unavailable"]; }
  };
  if (view === "perps") {
    return { notes, rows: await Promise.all([
      settle("Jupiter Perps", async () => {
        if (!JUP_PERPS.includes(base)) return "not listed";
        const jup = await import("./chains/jupperps.mjs");
        const m = (await jup.perpMarkets()).find(r => r.market === base);
        return m ? usd(m.markPrice) + gap(m.markPrice, ref) : "not listed";
      }),
      settle("Phoenix", async () => {
        const phoenix = await import("./chains/phoenix.mjs");
        const rows = await phoenix.perpMarkets();
        const m = rows.find(r => String(r.market).toUpperCase() === base) || rows.find(r => String(r.market).toUpperCase() === "K" + base);
        if (!m || !Number.isFinite(Number(m.markPrice))) return "not listed";
        const p = Number(m.markPrice) / (String(m.market).toUpperCase() === base ? 1 : 1000);
        return usd(p) + gap(p, ref);
      }),
      settle("Pacifica book", async () => {
        const pac = await import("./chains/pacifica.mjs");
        const list = await pac.markets();
        const m = list.find(r => String(r.symbol).toUpperCase() === base) || list.find(r => String(r.symbol).toUpperCase() === "K" + base);
        if (!m) return "not listed";
        const q = await pac.quote({ symbol: m.symbol, side: "long", usd: Math.max(10, m.minOrderUsd || 10), lotSize: m.lotSize });
        const k = String(m.symbol).toUpperCase() === base ? 1 : 1000;
        const mid = (q.bestBid + q.bestAsk) / 2 / k;
        return `${usd(q.bestBid / k)}/${usd(q.bestAsk / k).slice(1)}${gap(mid, ref)}`;
      }),
    ]) };
  }
  return { notes, rows: await Promise.all([
    settle("Jupiter spot", async () => {
      const jv = await import("./chains/jupiter-venue.mjs");
      const p = (await jv.tokenPrice(mint)).usdPrice;
      return Number.isFinite(p) ? usd(p) + gap(p, ref) : "unavailable";
    }),
    settle("Top pool", async () => {
      const { json } = await gecko().get(`/onchain/networks/solana/tokens/${mint}/pools`, { page: 1 }, { ttl: 60_000, tag: "token pools" });
      // The busiest pool where this mint is the base token (a SOL/X pool quotes X, not SOL).
      const pool = (json?.data || []).find(d => d.relationships?.base_token?.data?.id === `solana_${mint}`);
      if (!pool) return "none";
      const dex = String(pool.relationships?.dex?.data?.id || "").split("-")[0] || "pool";
      const price = Number(pool.attributes.base_token_price_usd);
      return `${dex.slice(0, 7)} ${usd(price)}${gap(price, ref)}`;
    }),
    ["24h volume", null],
  ]) };
}

/** Hourly USD closes for a mint from CoinGecko's on-chain data: the busiest pool where the mint is the base token,
 * priced in USD whatever the pool quotes (a SOL-quoted meme pool included). Oldest first. */
export async function geckoChart(mint, hours = 48) {
  const { json } = await gecko().get(`/onchain/networks/solana/tokens/${mint}/pools`, { page: 1 }, { ttl: 300_000, tag: "token pools" });
  const pool = (json?.data || []).find(d => d.relationships?.base_token?.data?.id === `solana_${mint}`);
  if (!pool) throw new Error("CoinGecko lists no pool for this mint");
  const address = pool.attributes.address, dex = String(pool.relationships?.dex?.data?.id || "pool");
  const { json: o, source } = await gecko().get(`/onchain/networks/solana/pools/${address}/ohlcv/hour`,
    { aggregate: 1, limit: hours + 1, currency: "usd", token: "base" }, { ttl: 120_000, tag: "pool ohlcv" });
  const rows = (o?.data?.attributes?.ohlcv_list || []).filter(r => Number(r[4]) > 0).sort((a, b) => a[0] - b[0]);
  if (rows.length < 2) throw new Error("CoinGecko has too few candles for this pool");
  return { closes: rows.map(r => Number(Number(r[4]).toPrecision(6))), source: { ...source, pool: address, dex }, credit: `Data · CoinGecko · ${pool.attributes.name} · ${dex.split("-")[0]}` };
}

/** The BOOKS page for `symbol` (a desk market key); `view` "perps" or "spot". */
export async function booksPage(peer, { symbol, view = "perps" }) {
  const token = tokenOf(symbol), base = baseOf(symbol);
  let ref = null, notes = [];
  try { ref = await geckoPrice(token.mint); } catch (e) { notes.push(`CoinGecko: ${e.message}`); }
  const r = await venueRows(view, base, token.mint, ref?.price);
  notes = notes.concat(r.notes);
  const rows = r.rows.map(([name, value]) => name === "24h volume" ? [name, compact(ref?.volume)] : [name, value]);
  const perp = JUP_PERPS.includes(base);
  const actions = [view === "perps" ? ["Spot", "spot"] : ["Perps", "perps"], ...(perp ? [["Long", "long"], ["Short", "short"]] : []), ["Refresh", "refresh"], ["Detail", "detail"]];
  const headline = ref ? `${base} ${usd(ref.price)} ${pct(ref.change)}` : `${base} · CoinGecko unavailable`;
  const detail = [`${base} · ${view === "perps" ? "perp venues" : "spot"} vs CoinGecko`, ref ? `CoinGecko ${usd(ref.price)} (${ref.source.plan} plan, ${ref.source.fetchedAt})` : "", ...notes].filter(Boolean).join("\n");
  return marketMenu(peer, { venue: `Books · ${view === "perps" ? "Perps" : "Spot"}`, network: "CoinGecko", headline, rows, actions, detail },
    { kind: "books", symbol, view });
}

/** A pill on the BOOKS page: switch view, refresh, or open the perp ticket for this market. */
export async function booksCommand(peer, context, command) {
  if (command === "spot" || command === "perps") return booksPage(peer, { symbol: context.symbol, view: command });
  if (command === "refresh") return booksPage(peer, context);
  if (command === "long" || command === "short") {
    const { padPerpTicket } = await import("./pad-perp-ticket.mjs");
    return padPerpTicket(peer, { action: "desk:perp", operation: "open", venue: "Jupiter Perps", symbol: baseOf(context.symbol), side: command, size: 10, leverage: 5 });
  }
  throw Error("Refresh market page");
}
export { takeCommand };
