// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The route for a long-tail signal (propose.mjs hands every `sig.longtail` here): one Jupiter hop through the pool the
 * call was made on, sized in USD at a live quote-token price. The shape matches the other spot routes, so the pad's
 * decision screen, the ✓ re-quote (withinApproval) and the executor treat it like any spot trade. */
import * as jupiter from "./jupiter.mjs";

const priceCache = new Map();
/** USD per quote token: USDC is 1; SOL from Jupiter's price API (cached 20 s). */
export async function quoteUsd(mint) {
  if (mint === jupiter.USDC) return 1;
  const hit = priceCache.get(mint);
  if (hit && Date.now() - hit.at < 20_000) return hit.v;
  const u = new URL((process.env.JUPITER_API || "https://lite-api.jup.ag") + "/price/v3"); u.searchParams.set("ids", mint);
  const r = await fetch(u, { signal: AbortSignal.timeout(10_000) });
  const v = Number((await r.json().catch(() => ({})))?.[mint]?.usdPrice);
  if (!r.ok || !(v > 0)) throw new Error("no live USD price for the quote token (Jupiter price API)");
  priceCache.set(mint, { at: Date.now(), v });
  return v;
}

export async function longtailRoute(sig, usd) {
  const lt = sig.longtail;
  if (!lt?.mint || !lt?.quoteMint || !lt?.pool || !lt?.dex || !Number.isInteger(lt.decimals)) return { best: null, why: "long-tail signal is missing its pool, mints or decimals" };
  const qd = jupiter.QUOTES[lt.quoteMint]?.decimals;
  if (qd === undefined) return { best: null, why: "long-tail calls trade against SOL or USDC only" };
  const px = await quoteUsd(lt.quoteMint), sell = sig.side === "SELL", slippageBps = Number(sig.slippageBps) || 300;
  let q, amountIn, amountOut, price;
  try {
    if (!sell) {
      const raw = Math.round((usd / px) * 10 ** qd);
      q = await jupiter.quote({ pool: lt.pool, dex: lt.dex, inputMint: lt.quoteMint, outputMint: lt.mint, amountRaw: raw, slippageBps });
      amountIn = raw / 10 ** qd; amountOut = Number(q.outAmount) / 10 ** lt.decimals; price = usd / amountOut;
    } else {
      if (!(sig.baseQty > 0)) return { best: null, why: "a long-tail sell needs the held amount" };
      const raw = Math.floor(sig.baseQty * 10 ** lt.decimals);
      q = await jupiter.quote({ pool: lt.pool, dex: lt.dex, inputMint: lt.mint, outputMint: lt.quoteMint, amountRaw: raw, slippageBps });
      amountIn = raw / 10 ** lt.decimals; amountOut = Number(q.outAmount) / 10 ** qd; price = (amountOut * px) / amountIn;
    }
  } catch (e) { return { best: null, why: e.message }; }
  const sym = jupiter.QUOTES[lt.quoteMint].symbol;
  return { best: { venue: "jupiter", network: "mainnet-beta", market: sig.symbol, kind: "spot", side: sell ? "sell" : "buy",
    price, effectivePrice: price, impactPct: q.impactPct, fees: { usd: null, basis: `the ${q.label} pool fee is inside Jupiter's quoted output` },
    quote: { raw: q.raw, label: q.label, pool: q.ammKey, inputMint: sell ? lt.mint : lt.quoteMint, outputMint: sell ? lt.quoteMint : lt.mint,
      amountIn, amountOut, price, sell: sell ? sig.symbol : sym, buy: sell ? sym : sig.symbol, slippageBps: q.slippageBps, quotePriceUsd: px, longtail: true } },
    alternatives: [] };
}
