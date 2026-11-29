/** The verified Solana spot book, shared by the gate and desk. */
import { REJECTED, XSTOCKS } from "./xstocks.mjs";
import { TOKENS, SYMBOLS } from "./spot-book.mjs";
export { SYMBOLS };
export const MARKETS = Object.fromEntries(Object.entries(TOKENS).filter(([s])=>s!=="USDC").map(([symbol, t]) => [symbol, {
  ...t, symbol, label: t.name, class: t.assetClass === "equity" ? "equity" : "crypto", venue: "Jupiter",
}]));
export const DELISTED = Object.fromEntries(Object.entries(REJECTED).map(([s, reason]) => [s, { reason }]));
export const delistReason = (s) => DELISTED[s]?.reason;
/** The verified book, SOL first: the pinned mints the desk opens on and scans. The rest of
 * SYMBOLS is the Jupiter catalog, tradeable only by an exact ticker or mint. */
export const VERIFIED_MARKETS = Object.freeze(["SOL", ...Object.keys(XSTOCKS)].filter((s) => MARKETS[s]));
