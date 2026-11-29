// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Strategy market payments: every signal a hired strategy delivers pays its author with a real SPL
 * USDC transfer from the hiring agent's wallet (the desk agent wallet, a SessionWallet).
 *
 * Only the opted-in local fork and devnet are paid on. Mainnet answers "Setup required" and nothing
 * is signed: it would spend real funds. The signer only accepts a transfer of exactly the listed
 * price, of USDC, from the agent's own token account, to the author's token account, plus that
 * account's idempotent creation and a memo. */
import { Connection, PublicKey, Transaction, ComputeBudgetProgram, TransactionInstruction } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, createTransferCheckedInstruction,
  createAssociatedTokenAccountIdempotentInstruction } from "@solana/spl-token";
import { isLocalForkGenesis, MAINNET_GENESIS, DEVNET_GENESIS, explorerTx } from "./localfork.mjs";
import { DEVNET_USDC } from "./agent-wallet.mjs";

export const USDC_MAINNET = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const MEMO = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const TRANSFER_CHECKED = 12;
export const rpc = () => process.env.SOLANA_RPC || "https://api.mainnet-beta.solana.com";
const conn = () => new Connection(rpc(), { commitment: "confirmed", disableRetryOnRateLimit: true,
  fetch: (u, o) => fetch(u, { ...o, signal: AbortSignal.timeout(20000) }) });

/** Which cluster pays, and in which USDC mint. Mainnet is refused before anything is built. */
export async function paymentCluster(connection = conn()) {
  let genesis;
  try { genesis = await connection.getGenesisHash(); } catch { throw new Error("Setup required: Solana RPC for strategy payments did not answer"); }
  if (isLocalForkGenesis(genesis, connection.rpcEndpoint)) return { connection, sign: "mainnet-beta", label: "localfork", mint: USDC_MAINNET };
  if (genesis === DEVNET_GENESIS) return { connection, sign: "devnet", label: "devnet", mint: DEVNET_USDC };
  if (genesis === MAINNET_GENESIS) throw new Error("Setup required: mainnet strategy payments spend real USDC; this build pays on the local fork or devnet only");
  throw new Error("Setup required: unknown cluster for strategy payments");
}

/** The signer's check: one capped USDC transfer to the author, nothing else of value. */
export function strategyPaymentOnly({ mint, author, maxRaw }) {
  const mintKey = new PublicKey(mint), authorKey = new PublicKey(author);
  const allowed = new Set([TOKEN_PROGRAM_ID.toBase58(), ASSOCIATED_TOKEN_PROGRAM_ID.toBase58(), MEMO.toBase58(), ComputeBudgetProgram.programId.toBase58()]);
  return (tx, payer) => {
    const from = getAssociatedTokenAddressSync(mintKey, payer), to = getAssociatedTokenAddressSync(mintKey, authorKey, true);
    let transfers = 0;
    for (const ix of tx.instructions) {
      const p = ix.programId.toBase58();
      if (!allowed.has(p)) throw new Error(`strategy payment refuses program ${p}`);
      for (const k of ix.keys) if (k.isSigner && !k.pubkey.equals(payer)) throw new Error("the hiring agent must be the only signer");
      if (p === ASSOCIATED_TOKEN_PROGRAM_ID.toBase58() && !(ix.keys[1].pubkey.equals(to) && ix.keys[2].pubkey.equals(authorKey) && ix.keys[3].pubkey.equals(mintKey)))
        throw new Error("strategy payment creates the author's USDC account only");
      if (p === TOKEN_PROGRAM_ID.toBase58()) {
        if (ix.data[0] !== TRANSFER_CHECKED || ix.data.length !== 10) throw new Error("strategy payment signs one USDC transfer only");
        const amount = ix.data.readBigUInt64LE(1);
        if (!ix.keys[0].pubkey.equals(from) || !ix.keys[1].pubkey.equals(mintKey) || !ix.keys[2].pubkey.equals(to) || !ix.keys[3].pubkey.equals(payer))
          throw new Error("strategy payment goes from the agent's USDC account to the author's only");
        if (amount <= 0n || amount > maxRaw) throw new Error("strategy payment over the listed price");
        transfers++;
      }
    }
    if (transfers !== 1) throw new Error("strategy payment needs exactly one transfer");
  };
}

/** Pays `usd` USDC to `author` for one use. Returns the confirmed receipt (read back from chain). */
export async function payAuthor({ wallet, author, usd, memo, beforeSend = () => {} }) {
  if (!Number.isFinite(usd) || usd <= 0 || usd > 1000) throw new Error("invalid strategy price");
  const c = await paymentCluster(), { connection } = c;
  const payer = new PublicKey((await wallet.info()).publicKey), authorKey = new PublicKey(author);
  if (payer.equals(authorKey)) throw new Error("the author is this agent: nothing to pay");
  const mint = new PublicKey(c.mint), raw = BigInt(Math.round(usd * 1e6));
  const from = getAssociatedTokenAddressSync(mint, payer), to = getAssociatedTokenAddressSync(mint, authorKey, true);
  const bal = await connection.getTokenAccountBalance(from).catch(() => null);
  if (!bal || BigInt(bal.value.amount) < raw) throw new Error(`Setup required: the agent wallet ${payer.toBase58().slice(0, 8)} holds ${bal ? bal.value.uiAmountString : 0} USDC on ${c.label}; it needs ${usd}`);
  const latest = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: payer, ...latest }).add(
    createAssociatedTokenAccountIdempotentInstruction(payer, to, authorKey, mint),
    createTransferCheckedInstruction(from, mint, to, payer, raw, 6),
    new TransactionInstruction({ programId: MEMO, keys: [{ pubkey: payer, isSigner: true, isWritable: false }], data: Buffer.from(memo.slice(0, 120), "utf8") }));
  await wallet.signStrategyPayment(tx, { cluster: c.sign, connection, check: strategyPaymentOnly({ mint: c.mint, author, maxRaw: raw }) });
  beforeSend();  // KILL between signing and sending cancels the use
  const signature = await connection.sendRawTransaction(tx.serialize());
  const r = await connection.confirmTransaction({ signature, ...latest }, "confirmed");
  const landed = await connection.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  const ok = !r.value.err && landed && landed.meta.err === null;
  return { ok, signature, slot: landed?.slot ?? null, cluster: c.label, usd, mint: c.mint, from: payer.toBase58(), to: author,
    explorer: explorerTx(signature, c.label, connection.rpcEndpoint), error: ok ? null : `payment failed on chain: ${JSON.stringify(r.value.err || landed?.meta.err)}` };
}
