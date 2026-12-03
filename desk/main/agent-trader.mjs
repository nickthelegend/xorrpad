// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The grant agent's hands: open and close trades inside the owner's on-chain grant, with no
 * per-trade confirmation. Every attempt is sent to the chain and read back from it, including the
 * ones the grant program refuses, so a refusal has its own signature and named error. */
import { PublicKey, ComputeBudgetProgram, TransactionInstruction } from "@solana/web3.js";
import { createHash } from "node:crypto";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import {
  PROGRAM_ID, VENUE, readGrant, vaultAddress, executeInstruction, vaultAtaInstructions, computeLimit,
  grantRefusal, agentTransaction,
} from "./grant.mjs";
import { tokenOf } from "./spot-book.mjs";
import { clusterLabel, explorerTx } from "./localfork.mjs";

const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
export const MEMO = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
/** The compute limit of a grant trade: the grant's own checks around a pm-AMM swap measured 696,701 and 700,000+ CU on the
 * local fork (a first buy on a fresh market ran out at 700k), so the cap is 1M; it is a ceiling, not what a trade uses. */
export const GRANT_TRADE_CU = 1_000_000;
const ALLOWED = new Set([PROGRAM_ID.toBase58(), ComputeBudgetProgram.programId.toBase58(), ATA_PROGRAM, MEMO.toBase58()]);

/** The agent's activity log, on chain: a memo the agent key signs inside the same transaction as the
 * trade (landed or refused), carrying the grant, the action and a hash of the agent's stated reason.
 * The full reason stays in the receipt; anyone can re-hash it and compare. */
export function activityMemo({ grant, label, reason = "", agent }) {
  const reasonHash = createHash("sha256").update(reason).digest("hex");
  const text = `xorr-autopilot v1 grant=${grant.toBase58().slice(0, 8)} ${label.replace(/\s+/g, "_").slice(0, 48)} reason=${reasonHash.slice(0, 32)}`;
  return { reasonHash, text, ix: new TransactionInstruction({ programId: MEMO, keys: [{ pubkey: agent, isSigner: true, isWritable: false }], data: Buffer.from(text, "utf8") }) };
}

/** Priority fee from the network's recent fees on the accounts this swap writes (75th percentile),
 * floored at 1,000 and capped at 200,000 micro-lamports per compute unit. */
export async function priorityFee(connection, swap) {
  let fees = [];
  try {
    const writable = swap.keys.filter(k => k.isWritable).slice(0, 128).map(k => k.pubkey);
    fees = (await connection.getRecentPrioritizationFees({ lockedWritableAccounts: writable })).map(f => f.prioritizationFee).sort((a, b) => a - b);
  } catch {}
  const p75 = fees.length ? fees[Math.floor(fees.length * 0.75)] : 0;
  return Math.min(200000, Math.max(1000, p75));
}
const EXECUTE = Buffer.from([130, 221, 242, 154, 13, 193, 189, 29]);
const usd = raw => Number(raw) / 1e6;

/** Only grant trades are ever signed by the agent key. */
export function grantTradeOnly(grant, feeOwners = []) {
  const vault = vaultAddress(grant), owners = [vault, ...feeOwners.map(k => new PublicKey(k))];
  return (tx, agent) => {
    for (const ix of tx.instructions) {
      const program = ix.programId.toBase58();
      if (!ALLOWED.has(program)) throw new Error(`agent key refuses program ${program}`);
      if (program === PROGRAM_ID.toBase58() && !Buffer.from(ix.data.subarray(0, 8)).equals(EXECUTE)) throw new Error("agent key signs grant execute only");
      if (program === ATA_PROGRAM && !owners.some(o => ix.keys[2]?.pubkey.equals(o))) throw new Error("agent key creates vault token accounts only");
      for (const k of ix.keys) if (k.isSigner && !k.pubkey.equals(agent)) throw new Error("agent must be the only signer");
    }
  };
}

export class AgentTrader {
  /** `key` signs with `signGrantTrade` (a SessionWallet named "agent-key"); `cluster` is the cluster label. */
  constructor({ connection, key, agent, grant, cluster = "mainnet-beta", meteora, pmamm, publish = () => {} }) {
    Object.assign(this, { connection, key, agent: new PublicKey(agent), grant: new PublicKey(grant), cluster, meteora, pmamm, publish });
    this.vault = vaultAddress(this.grant);
  }

  /** The grant and the vault's holdings, read from chain. */
  async status() {
    const g = await readGrant(this.connection, this.grant);
    if (!g) return { open: false, grant: this.grant.toBase58() };
    const tokens = await this.connection.getParsedTokenAccountsByOwner(this.vault, { programId: TOKEN_PROGRAM_ID }, "confirmed");
    const holdings = tokens.value.map(t => {
      const info = t.account.data.parsed.info;
      let symbol = null;
      try { symbol = tokenOf(info.mint).symbol || null; } catch {}
      return { account: t.pubkey.toBase58(), mint: info.mint, symbol, raw: info.tokenAmount.amount, amount: Number(info.tokenAmount.uiAmountString) };
    });
    const now = Math.floor(Date.now() / 1000);
    return {
      open: true, grant: this.grant.toBase58(), vault: this.vault.toBase58(), owner: g.owner.toBase58(), agent: g.agent.toBase58(),
      expiresAt: g.expiresAt, expired: now >= g.expiresAt, secondsLeft: Math.max(0, g.expiresAt - now), trades: g.trades,
      daily: g.daily, markets: g.markets.map(m => m.toBase58()),
      budgets: g.budgets.map(b => ({ mint: b.mint.toBase58(), vault: b.vault.toBase58(), perTradeUsd: usd(b.perTrade), totalUsd: usd(b.total),
        spentUsd: usd(b.spent), leftUsd: usd(b.total - b.spent), held: usd(holdings.find(h => h.account === b.vault.toBase58())?.raw ?? 0) })),
      holdings,
    };
  }

  async #send(label, built, intent) {
    const g = await readGrant(this.connection, this.grant);
    if (!g) throw new Error("no open grant: the owner revoked it or never signed one");
    const ix = executeInstruction({ agent: this.agent, grant: this.grant, budgets: g.budgets, venue: built.venue, swap: built.swap });
    const memo = activityMemo({ grant: this.grant, label: `${label}${intent.usd ? ` $${intent.usd}` : ""}`, reason: intent.reason || "", agent: this.agent });
    const microLamports = await priorityFee(this.connection, built.swap);
    const tx = await agentTransaction(this.connection, this.agent,
      [computeLimit(GRANT_TRADE_CU), ComputeBudgetProgram.setComputeUnitPrice({ microLamports }), memo.ix,
        ...vaultAtaInstructions(this.agent, this.grant, built.mints), ...(built.setup || []), ix]);
    const genesis = await this.connection.getGenesisHash();
    await this.key.signGrantTrade(tx, { cluster: this.cluster, connection: this.connection, check: grantTradeOnly(this.grant, (built.setup || []).map(ix => ix.keys[2].pubkey)) });
    // Sent without preflight: a refused trade lands on chain with its own signature and error.
    const signature = await this.connection.sendRawTransaction(tx.serialize(), { skipPreflight: true });
    await this.connection.confirmTransaction({ signature, blockhash: tx.recentBlockhash, lastValidBlockHeight: tx.lastValidBlockHeight }, "confirmed");
    const landed = await this.connection.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (!landed) throw new Error(`transaction ${signature} not found after confirmation`);
    const err = landed.meta.err, refusal = err ? grantRefusal(err, landed.meta.logMessages) : null;
    const label2 = clusterLabel(this.cluster, this.connection.rpcEndpoint, genesis);
    const receipt = {
      label, ...intent, ok: err === null, signature, slot: landed.slot, cluster: label2,
      explorer: explorerTx(signature, label2, this.connection.rpcEndpoint),
      refused: refusal ? `${refusal.name}: ${refusal.msg}` : null,
      error: err && !refusal ? `venue or runtime error: ${JSON.stringify(err)}` : null,
      quote: built.quote, at: new Date().toISOString(),
      log: { memo: memo.text, reasonHash: memo.reasonHash, reason: intent.reason || "" }, priorityMicroLamports: microLamports,
    };
    this.publish({ type: "grant_trade", receipt });
    return receipt;
  }

  /** Buy a meme/spot token with USDC on Meteora DLMM. */
  async buySpot({ token, usd: size, slippageBps = 100, reason }) {
    const t = tokenOf(token);
    const built = await this.meteora.buildVaultSwap({ sell: "USDC", buy: t.mint, amountIn: size, slippageBps }, { payer: this.agent, vault: this.vault });
    return this.#send(`buy ${t.symbol || token}`, { ...built, venue: "meteora" }, { venue: "meteora", market: built.pool, side: "buy", token: t.symbol || t.mint, usd: size, reason });
  }
  /** Sell what the vault holds of a token (all of it by default, never more). */
  async sellSpot({ token, fraction = 1, slippageBps = 100, reason }) {
    const t = tokenOf(token), held = await this.#held(t.mint);
    if (!(held.raw > 0n)) throw new Error(`the vault holds no ${t.symbol || token}`);
    const units = fraction >= 1 ? held.raw : BigInt(Math.floor(Number(held.raw) * fraction));
    if (units <= 0n) throw new Error("sell size rounds to zero");
    const amountIn = Number(units) / 10 ** held.decimals;
    const built = await this.meteora.buildVaultSwap({ sell: t.mint, buy: "USDC", amountIn, slippageBps }, { payer: this.agent, vault: this.vault });
    return this.#send(`sell ${t.symbol || token}`, { ...built, venue: "meteora" }, { venue: "meteora", market: built.pool, side: "sell", token: t.symbol || t.mint, amount: amountIn, reason });
  }
  /** Buy YES or NO on a pm-AMM market with mUSDC. */
  async buyOutcome({ market, side, usd: size, slippageBps = 100, reason }) {
    const built = await this.pmamm.buildVaultSwap({ market, side, usdc: String(size), slippageBps }, { payer: this.agent, vault: this.vault });
    return this.#send(`buy ${side.toUpperCase()}`, { ...built, venue: "pmamm" }, { venue: "pmamm", market, side, usd: size, name: built.name, reason });
  }
  /** Sell every YES or NO share the vault holds on a pm-AMM market. */
  async closeOutcome({ market, side, slippageBps = 100, reason }) {
    const probe = await this.pmamm.buildVaultSwap({ market, side, usdc: "1", slippageBps }, { payer: this.agent, vault: this.vault });
    const mint = probe.mints[side === "yes" ? 1 : 2], held = await this.#held(mint);
    if (!(held.raw > 0n)) throw new Error(`the vault holds no ${side.toUpperCase()} shares on this market`);
    const built = await this.pmamm.buildVaultSwap({ market, side, sharesRaw: held.raw.toString(), slippageBps }, { payer: this.agent, vault: this.vault });
    return this.#send(`close ${side.toUpperCase()}`, { ...built, venue: "pmamm" }, { venue: "pmamm", market, side: "sell", outcome: side, shares: Number(held.raw) / 1e6, name: built.name, reason });
  }
  async #held(mint) {
    const r = await this.connection.getParsedTokenAccountsByOwner(this.vault, { mint: new PublicKey(mint) }, "confirmed");
    let raw = 0n, decimals = 6;
    for (const a of r.value) { raw += BigInt(a.account.data.parsed.info.tokenAmount.amount); decimals = a.account.data.parsed.info.tokenAmount.decimals; }
    return { raw, decimals };
  }
}
export { VENUE };
