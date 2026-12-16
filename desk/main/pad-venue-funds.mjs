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
export function fundingGaps({ sol, usdc, mainnetSigning }, usd = 5) {
  const gaps = [];
  if (!(sol >= 0.02)) gaps.push("Send at least 0.02 SOL for network fees and account rent");
  if (!(usdc >= usd)) gaps.push(`Send at least ${usd} USDC (a Jupiter Prediction order is 5 USDC; a pad-signed Jupiter Perps open needs 10+)`);
  if (!mainnetSigning) gaps.push("Start the desk with XORR_ALLOW_MAINNET=I_ACKNOWLEDGE_REAL_FUNDS");
  return gaps;
}

/** The return transaction: one transfer out of the venue owner, which the pad's firmware accepts
 * only as exactly that (plus compute budget and the receiver's USDC account). Fee payer = owner. */
export async function buildReturn({ owner, to, asset, amount, connection }) {
  const { PublicKey: PK, SystemProgram, TransactionMessage, VersionedTransaction } = await import("@solana/web3.js");
  const spl = await import("@solana/spl-token");
  const from = new PK(owner); let dest;
  try { dest = new PK(to); } catch { throw new Error("Enter a valid Solana address to return funds to"); }
  if (dest.equals(from)) throw new Error("Return to a different address");
  const c = connection || await mainnetConnection();
  const ixs = [];
  let units, label;
  if (asset === "SOL") {
    const bal = await c.getBalance(from, "confirmed");
    units = amount === "max" ? bal - 5000 : Math.round(Number(amount) * 1e9);
    if (!Number.isSafeInteger(units) || units <= 0 || units + 5000 > bal) throw new Error(`Not enough SOL: ${(bal / 1e9).toFixed(6)} held`);
    ixs.push(SystemProgram.transfer({ fromPubkey: from, toPubkey: dest, lamports: units }));
    label = `${(units / 1e9).toFixed(6)} SOL`;
  } else if (asset === "USDC") {
    const mint = new PK(USDC_MAINNET), src = spl.getAssociatedTokenAddressSync(mint, from, true), dst = spl.getAssociatedTokenAddressSync(mint, dest, true);
    const held = BigInt((await c.getTokenAccountBalance(src, "confirmed").catch(() => ({ value: { amount: "0" } }))).value.amount);
    const want = amount === "max" ? held : BigInt(Math.round(Number(amount) * 1e6));
    if (want <= 0n || want > held) throw new Error(`Not enough USDC: ${Number(held) / 1e6} held`);
    ixs.push(spl.createAssociatedTokenAccountIdempotentInstruction(from, dst, dest, mint),
             spl.createTransferCheckedInstruction(src, mint, dst, from, want, 6));
    units = Number(want); label = `${(Number(want) / 1e6).toFixed(2)} USDC`;
  } else throw new Error("Choose SOL or USDC");
  const { blockhash, lastValidBlockHeight } = await c.getLatestBlockhash("confirmed");
  const tx = new VersionedTransaction(new TransactionMessage({ payerKey: from, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message());
  return { tx, lastValidBlockHeight, summary: [`Return ${label}`, `to ${dest.toBase58()}`, "from the pad venue owner"] };
}

/** Pad-signed return: the pad shows the decoded transfer and needs the 3.8 s hold; then it is sent. */
export async function returnFunds({ peer, link, armed, to, asset, amount }) {
  if (!mainnetSigningEnabled()) throw new Error("Mainnet signing disabled: start the desk with XORR_ALLOW_MAINNET=I_ACKNOWLEDGE_REAL_FUNDS");
  const { signVenueOrder } = await import("./pad-venue-owner.mjs");
  const { randomUUID } = await import("node:crypto");
  const owner = (await link.sessionStatus(peer.device)).venuePublicKey;
  if (!owner) throw new Error("Pad did not report a venue owner");
  const connection = await mainnetConnection();
  const built = await buildReturn({ owner, to, asset, amount, connection });
  const order = { id: randomUUID(), owner, tx: built.tx, cluster: "mainnet-beta", summary: built.summary, expires: Date.now() + 85000 };
  const raw = Buffer.from(await signVenueOrder(peer, link, order, connection, armed), "base64");
  const signature = await connection.sendRawTransaction(raw, { skipPreflight: false, maxRetries: 3 });
  const r = await connection.confirmTransaction({ signature, blockhash: built.tx.message.recentBlockhash, lastValidBlockHeight: built.lastValidBlockHeight }, "confirmed");
  if (r.value.err) throw new Error("Return failed on chain: " + JSON.stringify(r.value.err));
  return { signature, slot: r.context.slot, summary: built.summary };
}

/** "Move to pad" (desk UI, the owner's click): one USDC or SOL transfer from the desk session wallet to the paired
 * pad's own venue key, which signs Jupiter Prediction and pad-signed perp orders. The recipient is fixed to that key. */
export async function fundPadFromDesk({ wallet, venueOwner, asset, amount }) {
  if (!mainnetSigningEnabled()) throw new Error("Mainnet signing disabled: start the desk with XORR_ALLOW_MAINNET=I_ACKNOWLEDGE_REAL_FUNDS");
  if (!venueOwner) throw new Error("Pad did not report a venue owner (pair the pad first)");
  if (amount === "max" || !(Number(amount) > 0)) throw new Error("Enter an amount to move");
  const { authorizeFundPad } = await import("./session-wallet.mjs");
  const spl = await import("@solana/spl-token");
  const owner = (await wallet.info()).publicKey;
  const connection = await mainnetConnection();
  const built = await buildReturn({ owner, to: venueOwner, asset, amount, connection });
  const usdcAccount = spl.getAssociatedTokenAddressSync(new PublicKey(USDC_MAINNET), new PublicKey(venueOwner), true).toBase58();
  const permit = authorizeFundPad(built.tx, { to: venueOwner, usdcAccount, cluster: "mainnet-beta" });
  const signed = await wallet.sign(built.tx, { permit, cluster: "mainnet-beta", connection });
  const signature = await connection.sendRawTransaction(signed.serialize(), { skipPreflight: false, maxRetries: 3 });
  const r = await connection.confirmTransaction({ signature, blockhash: built.tx.message.recentBlockhash, lastValidBlockHeight: built.lastValidBlockHeight }, "confirmed");
  if (r.value.err) throw new Error("Transfer failed on chain: " + JSON.stringify(r.value.err));
  const summary = [built.summary[0].replace(/^Return/, "Moved"), "from the desk wallet " + owner.slice(0, 4) + "…" + owner.slice(-4), "to the pad " + venueOwner.slice(0, 4) + "…" + venueOwner.slice(-4)];
  return { signature, slot: r.context.slot, summary };
}
