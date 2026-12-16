// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Solana Actions (Blinks): share or copy a trade as a link. GET describes the trade; POST builds the
 * same unsigned swap the desk builds, for the wallet that clicked (it signs; the desk never does).
 *   GET/POST /api/actions/trade?venue=pmamm&market=<market>&side=yes&usd=2
 *   GET/POST /api/actions/trade?venue=meteora&token=Bonk&usd=2
 *   GET /actions.json */
import { PublicKey, VersionedTransaction } from "@solana/web3.js";
import { assertVenuePrograms } from "./clear-sign.mjs";
import { tokenOf } from "./spot-book.mjs";
import * as meteora from "./chains/meteora.mjs";
import * as pmamm from "./chains/pmamm.mjs";
import { iconFor, subjectIcon } from "./grant-desk.mjs";

export const ACTION_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,PUT,OPTIONS",
  "access-control-allow-headers": "Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Action-Version, X-Blockchain-Ids",
  "access-control-expose-headers": "X-Action-Version, X-Blockchain-Ids",
  "x-action-version": "2.4",
};
/** Defence in depth: a Blink hands a stranger's wallet a transaction to sign, so before it leaves the desk every
 * instruction must belong to the venue (plus ATA/compute-budget/memo), with no token approval, transfer or assign. */
export function checkedTransaction(built, venue) {
  assertVenuePrograms(VersionedTransaction.deserialize(Buffer.from(built.unsignedTx, "base64")), venue);
  return built.unsignedTx;
}
const CHAIN = { "mainnet-beta": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d", devnet: "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG" };

function intent(url) {
  const q = url.searchParams, venue = q.get("venue"), usd = Number(q.get("usd") || "2");
  if (!Number.isFinite(usd) || usd <= 0 || usd > 1000) throw Object.assign(new Error("usd must be 0 to 1000"), { status: 400 });
  if (venue === "pmamm") {
    const side = q.get("side");
    if (!["yes", "no"].includes(side)) throw Object.assign(new Error("side must be yes or no"), { status: 400 });
    new PublicKey(q.get("market") || "");
    return { venue, market: q.get("market"), side, usd };
  }
  if (venue === "meteora") { const t = tokenOf(q.get("token") || ""); return { venue, token: t.symbol || q.get("token"), mint: t.mint, usd }; }
  throw Object.assign(new Error("venue must be pmamm or meteora"), { status: 400 });
}

export async function handleAction(req, url, body, origin) {
  if (url.pathname === "/actions.json") return { status: 200, body: { rules: [{ pathPattern: "/trade/**", apiPath: "/api/actions/trade/**" }, { pathPattern: "/api/actions/**", apiPath: "/api/actions/**" }] } };
  if (url.pathname !== "/api/actions/trade") return { status: 404, body: { message: "no such action" } };
  const i = intent(url), href = `${origin}/api/actions/trade?${url.searchParams}`;
  if (req.method === "GET") {
    if (i.venue === "pmamm") {
      const m = (await pmamm.markets()).find(x => x.market === i.market);
      if (!m) return { status: 404, body: { message: "pm-AMM market not open" } };
      return { status: 200, chain: "devnet", body: { type: "action", icon: absolute(await subjectIcon(m.name), origin), title: m.name,
        description: `Buy ${i.side.toUpperCase()} at ${Math.round((i.side === "yes" ? m.yesPrice : 1 - m.yesPrice) * 100)}¢ on the PREDICT pm-AMM. Shared from xorrpad.`,
        label: `Buy ${i.side.toUpperCase()} · $${i.usd}`, links: { actions: [{ type: "transaction", label: `Buy ${i.side.toUpperCase()} · $${i.usd}`, href }] } } };
    }
    const q = await meteora.quote("USDC", i.mint, i.usd, { slippageBps: 100 });
    return { status: 200, chain: "mainnet-beta", body: { type: "action", icon: absolute(await iconFor(i.mint), origin), title: `${i.token} on Meteora`,
      description: `Buy about ${q.amountOut.toLocaleString("en-US", { maximumFractionDigits: 0 })} ${i.token} for $${i.usd} USDC. Shared from xorrpad.`,
      label: `Buy ${i.token} · $${i.usd}`, links: { actions: [{ type: "transaction", label: `Buy ${i.token} · $${i.usd}`, href }] } } };
  }
  if (req.method === "POST") {
    let account;
    try { account = new PublicKey(body?.account || ""); } catch { return { status: 400, body: { message: "account must be a Solana public key" } }; }
    if (i.venue === "pmamm") {
      const built = await pmamm.buildSwap({ owner: account.toBase58(), market: i.market, side: i.side, usdc: String(i.usd) }, { request: false });
      return { status: 200, chain: "devnet", body: { type: "transaction", transaction: checkedTransaction(built, "pmamm"), message: `Buy ${i.side.toUpperCase()} for $${i.usd} mUSDC` } };
    }
    const q = await meteora.quote("USDC", i.mint, i.usd, { slippageBps: 100 });
    const built = await meteora.buildSwap(q, account.toBase58(), { request: false });
    return { status: 200, chain: "mainnet-beta", body: { type: "transaction", transaction: checkedTransaction(built, "meteora"), message: `Buy ${i.token} for $${i.usd} USDC` } };
  }
  return { status: 405, body: { message: "use GET or POST" } };
}
const absolute = (src, origin) => !src ? `${origin}/desktop/media/logos/solana.png` : /^https?:/.test(src) ? src : origin + src;
export const chainHeader = chain => CHAIN[chain] || CHAIN.devnet;
