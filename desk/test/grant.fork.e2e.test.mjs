// MIT · Copyright (c) 2026 Nivesh Gajengi
/** LOCAL FORK: the agent grant, on chain. Nothing is mocked: the real grant program, the real pm-AMM
 * program (devnet bytes), the real Meteora DLMM program and a mainnet snapshot of the BONK/USDC pool.
 *
 * The owner signs one grant. The agent then opens and closes trades by itself, and every trade that
 * breaks the grant (over the per-trade cap, over the total, another market, output to its own
 * account, after expiry, after revoke) is sent anyway and refused BY THE CHAIN, with a signature.
 *
 * Runs only with tools/localfork/start.sh up and its exported env (otherwise it skips). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";

const require = createRequire(import.meta.url);
const { Connection, Keypair, PublicKey, Transaction, sendAndConfirmTransaction, TransactionInstruction } = require("@solana/web3.js");
const { getOrCreateAssociatedTokenAccount, mintTo, getAssociatedTokenAddressSync } = require("@solana/spl-token");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");

const RPC = process.env.SOLANA_RPC, DIR = process.env.XORR_LOCALFORK_DIR;
const PROOF_DIR = process.env.XORR_PROOF_DIR ? new URL(`file://${process.env.XORR_PROOF_DIR.replace(/\/?$/, "/")}`) : new URL("../../docs/proof/", import.meta.url); // a run beside others writes its proof elsewhere
const PM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const MUSDC = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const BONK = new PublicKey("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
const BONK_POOL = new PublicKey("31p1hptjhFo6ZD8oBqkfutNXQKGGPyi7YcEAfsyKW777");
const key = async f => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(path.join(DIR, "keys", f), "utf8"))));

test("LOCAL FORK: one signed grant; the agent trades alone; the chain refuses every trade outside it", { timeout: 900000 }, async t => {
  if (process.env.XORR_LOCALFORK !== "1" || !RPC || !DIR || process.env.PMAMM_RPC !== RPC) return t.skip("Setup required: tools/localfork/start.sh and its env");
  const conn = new Connection(RPC, "confirmed");
  try { if ((await conn.getGenesisHash()) !== process.env.XORR_LOCALFORK_GENESIS) return t.skip("local fork genesis mismatch"); }
  catch { return t.skip("Setup required: local fork validator not reachable"); }
  if (!(await conn.getAccountInfo(new PublicKey("84A4WhY3FHciSoQ1k5cQEELEoD4j5RErr1itoofZvfDJ")))?.executable)
    return t.skip("Setup required: restart tools/localfork/start.sh so it loads the grant program");

  const grantLib = await import("../main/grant.mjs");
  const { AgentTrader, grantTradeOnly } = await import("../main/agent-trader.mjs");
  const { SessionWallet } = await import("../main/session-wallet.mjs");
  const meteora = await import("../main/chains/meteora.mjs");
  const pmamm = await import("../main/chains/pmamm.mjs");
  const dir = await mkdtemp(path.join(tmpdir(), "xorr-grant-fork-"));
  const proof = { genesis: process.env.XORR_LOCALFORK_GENESIS, program: grantLib.PROGRAM_ID.toBase58(), steps: [] };
  const record = (step, r) => { proof.steps.push({ step, signature: r.signature, ok: r.ok, refused: r.refused, error: r.error, ...r.detail }); };
  try {
    const trader = await key("trader.json"), authority = await key("mint-authority.json");
    const owner = Keypair.generate();
    const agentKey = new SessionWallet({ dir, name: "agent-key" });
    const agent = new PublicKey((await agentKey.create()).publicKey);
    await conn.confirmTransaction(await conn.requestAirdrop(owner.publicKey, 2e9), "confirmed");
    for (const mint of [MUSDC, USDC]) {
      const a = await getOrCreateAssociatedTokenAccount(conn, authority, mint, owner.publicKey);
      await mintTo(conn, authority, mint, a.address, authority, 50_000_000);
    }
    const pm = PmAmmClient.fromProvider(new AnchorProvider(conn, new Wallet(trader), { commitment: "confirmed" }), PM, MUSDC);
    const market = new PublicKey((await pm.send.createMarket({ name: "SOL>=80 in 1h (local fork)", durationSecs: 3600, initialPriceBps: 5000, depositUsdc: 100 })).marketPda);
    const other = new PublicKey((await pm.send.createMarket({ name: "BTC>=90k in 1h (local fork)", durationSecs: 3600, initialPriceBps: 5000, depositUsdc: 100 })).marketPda);

    // ── The owner's one grant: two markets, 10 min, $3 a trade and $8 in all per budget ─────
    const expiresAt = Math.floor(Date.now() / 1000) + 600;
    const open = grantLib.buildOpenGrant({ owner: owner.publicKey, agent, expiresAt, markets: [BONK_POOL, market],
      budgets: [{ mint: USDC, perTrade: 3_000_000, total: 8_000_000, deposit: 10_000_000 },
                { mint: MUSDC, perTrade: 3_000_000, total: 8_000_000, deposit: 10_000_000 }], agentLamports: 50_000_000 });
    const openSig = await sendAndConfirmTransaction(conn, new Transaction().add(...open.instructions), [owner], { commitment: "confirmed" });
    proof.steps.push({ step: "owner signs the grant (2 markets, $3/trade, $8 total per budget, 10 min) and funds the vault", signature: openSig, ok: true });

    const agentTrader = new AgentTrader({ connection: conn, key: agentKey, agent, grant: open.grant, cluster: "mainnet-beta", meteora, pmamm });
    let s = await agentTrader.status();
    assert.equal(s.open, true); assert.equal(s.budgets[0].held, 10); assert.equal(s.budgets[1].held, 10);

    // ── The agent trades alone: open, read back from chain, close ───────────────────────────
    const ok = async (label, fn) => { const r = await fn(); assert.equal(r.ok, true, `${label}: ${r.refused || r.error}`); return r; };
    const buyBonk = await ok("buy BONK", () => agentTrader.buySpot({ token: BONK.toBase58(), usd: 2 }));
    s = await agentTrader.status();
    const bonk = s.holdings.find(h => h.mint === BONK.toBase58())?.amount ?? 0;
    assert.ok(bonk > 0, "read back: BONK in the vault");
    record("agent buys BONK $2 (Meteora DLMM)", { ...buyBonk, detail: { readBack: `${bonk} BONK in the vault` } });
    const sellBonk = await ok("sell BONK", () => agentTrader.sellSpot({ token: BONK.toBase58() }));
    s = await agentTrader.status();
    assert.equal(s.holdings.find(h => h.mint === BONK.toBase58())?.amount ?? 0, 0, "read back: no BONK left");
    record("agent sells all BONK", { ...sellBonk, detail: { readBack: `0 BONK; vault USDC ${s.budgets[0].held}` } });

    const buyYes = await ok("buy YES", () => agentTrader.buyOutcome({ market: market.toBase58(), side: "yes", usd: 2 }));
    s = await agentTrader.status();
    const yes = (await pmamm.vaultPositions(s.vault)).find(p => p.market === market.toBase58())?.yes ?? 0;
    assert.ok(yes > 0, "read back: YES shares in the vault");
    record("agent buys YES $2 (pm-AMM)", { ...buyYes, detail: { readBack: `${yes} YES in the vault` } });
    const closeYes = await ok("close YES", () => agentTrader.closeOutcome({ market: market.toBase58(), side: "yes" }));
    const yesAfter = (await pmamm.vaultPositions(s.vault)).find(p => p.market === market.toBase58())?.yes ?? 0;
    assert.equal(yesAfter, 0, "read back: every YES share sold");
    record("agent closes YES (all shares)", { ...closeYes, detail: { readBack: "0 YES" } });

    // ── Outside the grant: sent anyway, refused by the chain ────────────────────────────────
    const refused = async (label, name, fn) => {
      const r = await fn(); assert.equal(r.ok, false, `${label} must not fill`);
      assert.match(r.refused || "", new RegExp(`^${name}`), `${label}: ${r.refused || r.error}`);
      record(label, r); return r;
    };
    await refused("agent tries BONK $4: over the $3 per-trade cap", "PerTradeCapExceeded", () => agentTrader.buySpot({ token: BONK.toBase58(), usd: 4 }));
    await refused("agent tries YES on a market outside the grant", "MarketNotAllowed", () => agentTrader.buyOutcome({ market: other.toBase58(), side: "yes", usd: 1 }));

    // Theft attempt: the same swap, but the output goes to the agent's own token account.
    {
      const g = await grantLib.readGrant(conn, open.grant);
      const built = await meteora.buildVaultSwap({ sell: "USDC", buy: BONK.toBase58(), amountIn: 1, slippageBps: 100 }, { payer: agent, vault: agentTrader.vault });
      const own = getAssociatedTokenAddressSync(BONK, agent);
      built.swap.keys[5] = { ...built.swap.keys[5], pubkey: own };
      const { createAssociatedTokenAccountIdempotentInstruction } = require("@solana/spl-token");
      const tx = await grantLib.agentTransaction(conn, agent, [grantLib.computeLimit(700000),
        createAssociatedTokenAccountIdempotentInstruction(agent, own, agent, BONK),
        grantLib.executeInstruction({ agent, grant: open.grant, budgets: g.budgets, venue: "meteora", swap: built.swap })]);
      // The agent key itself refuses to sign this (it only creates vault accounts); sign raw to show the chain refuses too.
      assert.throws(() => grantTradeOnly(open.grant)(tx, agent), /vault token accounts only/);
      const raw = await (async () => { const kp = Keypair.fromSecretKey(Uint8Array.from(await readFile(path.join(dir, "agent-key.node.key")))); tx.sign(kp); kp.secretKey.fill(0); return tx.serialize(); })();
      const sig = await conn.sendRawTransaction(raw, { skipPreflight: true });
      await conn.confirmTransaction({ signature: sig, blockhash: tx.recentBlockhash, lastValidBlockHeight: tx.lastValidBlockHeight }, "confirmed");
      const landed = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      const why = grantLib.grantRefusal(landed.meta.err, landed.meta.logMessages);
      assert.equal(why?.name, "ForeignTokenAccount");
      proof.steps.push({ step: "agent tries to send the swap output to its own account", signature: sig, ok: false, refused: `${why.name}: ${why.msg}` });
    }

    // Fee skim attempt: the pm-AMM swap with the DAO's fee account swapped for the agent's own.
    {
      const g = await grantLib.readGrant(conn, open.grant);
      const built = await pmamm.buildVaultSwap({ market: market.toBase58(), side: "yes", usdc: "1" }, { payer: agent, vault: agentTrader.vault });
      const own = getAssociatedTokenAddressSync(MUSDC, agent);
      const { createAssociatedTokenAccountIdempotentInstruction } = require("@solana/spl-token");
      built.swap.keys[9] = { ...built.swap.keys[9], pubkey: own };
      const tx = await grantLib.agentTransaction(conn, agent, [grantLib.computeLimit(700000),
        createAssociatedTokenAccountIdempotentInstruction(agent, own, agent, MUSDC),
        grantLib.executeInstruction({ agent, grant: open.grant, budgets: g.budgets, venue: "pmamm", swap: built.swap })]);
      const kp = Keypair.fromSecretKey(Uint8Array.from(await readFile(path.join(dir, "agent-key.node.key"))));
      tx.sign(kp); kp.secretKey.fill(0);
      const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: true });
      await conn.confirmTransaction({ signature: sig, blockhash: tx.recentBlockhash, lastValidBlockHeight: tx.lastValidBlockHeight }, "confirmed");
      const landed = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      const why = grantLib.grantRefusal(landed.meta.err, landed.meta.logMessages);
      assert.equal(why?.name, "FeeAccountNotAllowed");
      proof.steps.push({ step: "agent tries to route pm-AMM's DAO fee to its own account", signature: sig, ok: false, refused: `${why.name}: ${why.msg}` });
    }

    // Another program, or another instruction of the venue: the grant forwards only the venue's own swap.
    // (Dec 16 audit: the README lists VenueNotAllowed / InstructionNotAllowed; until now no run sent either.)
    for (const [step, name, mutate] of [
      ["agent tries to forward to another program (SPL Token) through the grant", "VenueNotAllowed", (ix, swap) => { ix.keys[3] = { ...ix.keys[3], pubkey: new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA") }; return ix; }],
      ["agent tries another pm-AMM instruction (not swap) through the grant", "InstructionNotAllowed", (ix, swap) => grantLib.executeInstruction({ ...ix.args, swap: { ...swap, data: Buffer.concat([Buffer.alloc(8), swap.data.subarray(8)]) } })],
    ]) {
      const g = await grantLib.readGrant(conn, open.grant);
      const built = await pmamm.buildVaultSwap({ market: market.toBase58(), side: "yes", usdc: "1" }, { payer: agent, vault: agentTrader.vault });
      const args = { agent, grant: open.grant, budgets: g.budgets, venue: "pmamm", swap: built.swap };
      const ix = Object.assign(grantLib.executeInstruction(args), { args });
      const tx = await grantLib.agentTransaction(conn, agent, [grantLib.computeLimit(700000), mutate(ix, built.swap)]);
      const kp = Keypair.fromSecretKey(Uint8Array.from(await readFile(path.join(dir, "agent-key.node.key"))));
      tx.sign(kp); kp.secretKey.fill(0);
      const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: true });
      await conn.confirmTransaction({ signature: sig, blockhash: tx.recentBlockhash, lastValidBlockHeight: tx.lastValidBlockHeight }, "confirmed");
      const landed = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      const why = grantLib.grantRefusal(landed.meta.err, landed.meta.logMessages);
      assert.equal(why?.name, name, `${step}: ${JSON.stringify(landed.meta.err)}`);
      proof.steps.push({ step, signature: sig, ok: false, refused: `${why.name}: ${why.msg}` });
    }

    // Total cap: the mUSDC budget has spent $2; $3 + $3 brings it to exactly $8, then $1 more is over.
    await ok("buy YES $3", () => agentTrader.buyOutcome({ market: market.toBase58(), side: "yes", usd: 3 }));
    const full = await ok("buy YES $3", () => agentTrader.buyOutcome({ market: market.toBase58(), side: "yes", usd: 3 }));
    record("agent buys YES $3 twice: the mUSDC budget is now spent to exactly $8", { ...full, detail: { readBack: `spent ${(await agentTrader.status()).budgets[1].spentUsd} of 8` } });
    await refused("agent tries YES $1: over the $8 total", "TotalCapExceeded", () => agentTrader.buyOutcome({ market: market.toBase58(), side: "yes", usd: 1 }));
    const closeAgain = await ok("close YES", () => agentTrader.closeOutcome({ market: market.toBase58(), side: "yes" }));
    record("agent closes YES again (closing is never capped)", closeAgain);

    // ── Expiry: a second grant that lives 15 seconds ────────────────────────────────────────
    {
      const agent2Key = new SessionWallet({ dir, name: "agent-key-2" });
      const agent2 = new PublicKey((await agent2Key.create()).publicKey);
      const short = grantLib.buildOpenGrant({ owner: owner.publicKey, agent: agent2, expiresAt: Math.floor(Date.now() / 1000) + 15, markets: [BONK_POOL],
        budgets: [{ mint: USDC, perTrade: 1_000_000, total: 1_000_000, deposit: 1_000_000 }], agentLamports: 20_000_000 });
      await sendAndConfirmTransaction(conn, new Transaction().add(...short.instructions), [owner], { commitment: "confirmed" });
      const t2 = new AgentTrader({ connection: conn, key: agent2Key, agent: agent2, grant: short.grant, cluster: "mainnet-beta", meteora, pmamm });
      // Wait on the chain's clock, not the Mac's.
      for (let i = 0; i < 60; i++) {
        const slot = await conn.getSlot("confirmed"), now = await conn.getBlockTime(slot);
        if (now != null && now > Math.floor(Date.now() / 1000) - 120 && now >= (await t2.status()).expiresAt + 1) break;
        await delay(1000);
      }
      await refused("agent tries BONK $1 after its grant expired", "GrantExpired", () => t2.buySpot({ token: BONK.toBase58(), usd: 1 }));
    }

    // ── Revoke: the owner sweeps the vault; the agent has nothing left to trade ─────────────
    const before = await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(USDC, owner.publicKey));
    const mints = (await agentTrader.status()).holdings.map(h => h.mint);
    const revokeSig = await sendAndConfirmTransaction(conn, new Transaction().add(...grantLib.buildRevoke({ owner: owner.publicKey, grant: open.grant, mints })), [owner], { commitment: "confirmed" });
    const afterUsdc = await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(USDC, owner.publicKey));
    assert.ok(Number(afterUsdc.value.amount) > Number(before.value.amount), "owner got the vault's USDC back");
    assert.equal(await conn.getAccountInfo(open.grant), null, "grant account closed");
    proof.steps.push({ step: "owner revokes: vault swept back to the owner, grant closed", signature: revokeSig, ok: true,
      readBack: `owner USDC ${before.value.uiAmountString} -> ${afterUsdc.value.uiAmountString}` });
    await assert.rejects(agentTrader.buySpot({ token: BONK.toBase58(), usd: 1 }), /no open grant/);

    proof.at = new Date().toISOString();
    await mkdir(PROOF_DIR, { recursive: true });
    await writeFile(new URL("grant-fork.json", PROOF_DIR), JSON.stringify(proof, null, 2) + "\n");
    console.log(JSON.stringify(proof, null, 2));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
