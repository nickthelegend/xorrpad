// MIT · Copyright (c) 2026 Nivesh Gajengi
// The pad venue owner is the key inside the pad that signs mainnet venue orders (Jupiter Perps,
// Jupiter Prediction). This reads what it holds on mainnet so the owner knows what to fund.
import { PublicKey } from "@solana/web3.js";
import { mainnetConnection } from "./venue-route.mjs";
import { USDC_MAINNET } from "./strategy-market.mjs";

export const mainnetSigningEnabled = () => process.env.XORR_ALLOW_MAINNET === "I_ACKNOWLEDGE_REAL_FUNDS";

/** SOL and USDC held by `owner` on Solana mainnet, read now. Throws a readable error, never guesses. */
export async function venueOwnerFunds(owner, connection) {
  let key;
  try { key = new PublicKey(owner); } catch { throw new Error("Pad did not report a venue owner"); }
  const c = connection || await mainnetConnection();
  const [lamports, accounts] = await Promise.all([
    c.getBalance(key, "confirmed"),
    c.getParsedTokenAccountsByOwner(key, { mint: new PublicKey(USDC_MAINNET) }, "confirmed"),
  ]);
  const usdc = accounts.value.reduce((n, a) => n + Number(a.account.data.parsed.info.tokenAmount.uiAmountString || 0), 0);
  return { owner: key.toBase58(), cluster: "mainnet-beta", sol: lamports / 1e9, usdc, at: new Date().toISOString(),
    mainnetSigning: mainnetSigningEnabled() };
}

/** What the pad still needs before it can sign a Jupiter Perps open of `usd` on mainnet. */
export function fundingGaps({ sol, usdc, mainnetSigning }, usd = 15) {
  const gaps = [];
  if (!(sol >= 0.02)) gaps.push("Send at least 0.02 SOL for network fees and account rent");
  if (!(usdc >= usd)) gaps.push(`Send at least ${usd} USDC for the order`);
  if (!mainnetSigning) gaps.push("Start the desk with XORR_ALLOW_MAINNET=I_ACKNOWLEDGE_REAL_FUNDS");
  return gaps;
}
