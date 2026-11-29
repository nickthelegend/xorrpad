// MIT · Copyright (c) 2026 Nivesh Gajengi
/** xorrpad mainnet proof, run by Nick with the dedicated wallet (tools/mainnet/new-wallet.sh).
 * Real money: it refuses to touch mainnet without BOTH --i-understand-real-money and
 * XORR_ALLOW_MAINNET=I_ACKNOWLEDGE_REAL_FUNDS. Every signature goes to docs/proof/mainnet.json.
 *
 *   node tools/mainnet/prove.mjs --perps --meme --return <Nick's address> --i-understand-real-money
 *   node tools/mainnet/prove.mjs --phoenix --return <Nick's address> --i-understand-real-money
 *   node tools/mainnet/prove.mjs --phoenix --perps --dry-run        (no money moves)
 *   node tools/mainnet/prove.mjs --sweep-only --return <address> --i-understand-real-money
 *
 * Steps (each optional):
 *   --perps   Jupiter Perps SOL long, then short, each $10 USDC collateral (the venue minimum) at 1.1x:
 *             open, wait for Jupiter's keeper to fill, read the position, close it, wait until gone.
 *   --meme    $2 USDC -> BONK on Meteora DLMM, read the balance, sell all of it back.
 *   --phoenix Phoenix Perps: register the trader (Phoenix's no-referral route: the API co-signs with
 *             its onboarder key), deposit $10 USDC, market-buy SOL-PERP at the minimum size (1 base lot,
 *             0.01 SOL), read the position, close it reduce-only, withdraw everything back to USDC.
 *   --dry-run simulate against mainnet instead of sending (nothing is sent, no sweep, no money flags
 *             needed); a step that depends on an earlier unsent step is reported and the run stops there.
 *   --return  sweep every token (accounts closed, rent back) and the SOL left to this address.
 *
 * Rehearse on the local fork first (tools/localfork/start.sh env, a throwaway --wallet):
 *   node tools/mainnet/prove.mjs --meme --return <addr> --wallet <fork keypair.json>
 * (Jupiter Perps fills only on mainnet; on the fork that step reports that and moves on.) */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(new URL("../../desk/package.json", import.meta.url));
const { Connection, Keypair, PublicKey, VersionedTransaction, Transaction, SystemProgram, ComputeBudgetProgram } = require("@solana/web3.js");
const { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction, createCloseAccountInstruction } = require("@solana/spl-token");

const args = process.argv.slice(2), flag = f => args.includes(f), opt = f => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null; };
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
// The repo's gitignored .env may hold XORR_MAINNET_RPC (XORR's paid mainnet proxy); never printed.
try { process.loadEnvFile(new URL("../../.env", import.meta.url)); } catch {}
const rpc = opt("--rpc") || process.env.SOLANA_RPC || process.env.XORR_MAINNET_RPC || "https://api.mainnet-beta.solana.com";
const conn = new Connection(rpc, "confirmed");
const genesis = await conn.getGenesisHash();
const mainnet = genesis === MAINNET;
const dryRun = flag("--dry-run");
if (mainnet && !dryRun && (!flag("--i-understand-real-money") || process.env.XORR_ALLOW_MAINNET !== "I_ACKNOWLEDGE_REAL_FUNDS"))
  throw new Error("mainnet refused: pass --i-understand-real-money and set XORR_ALLOW_MAINNET=I_ACKNOWLEDGE_REAL_FUNDS");
if (!mainnet && !(process.env.XORR_LOCALFORK === "1" && genesis === process.env.XORR_LOCALFORK_GENESIS))
  throw new Error("only mainnet or the opted-in local fork");
const walletFile = opt("--wallet") || path.join(process.env.XORR_MAINNET_DIR || path.join(homedir(), ".config/xorrpad-mainnet"), "wallet.json");
// --dry-run --as <address>: simulate as any public address (no key is read; nothing can be signed).
if (opt("--as") && !dryRun) throw new Error("--as is only for --dry-run");
const wallet = opt("--as") ? null : Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(walletFile, "utf8"))));
const owner = wallet ? wallet.publicKey : new PublicKey(opt("--as")), ret = opt("--return") ? new PublicKey(opt("--return")) : null;
const explorer = sig => mainnet ? `https://solscan.io/tx/${sig}` : `https://explorer.solana.com/tx/${sig}?cluster=custom&customUrl=${encodeURIComponent(rpc)}`;
const proof = { cluster: mainnet ? "mainnet-beta" : "localfork", dryRun, genesis, wallet: owner.toBase58(), started: new Date().toISOString(), steps: [] };
const log = (step, extra = {}) => { const row = { step, ...extra, at: new Date().toISOString() }; proof.steps.push(row); console.log(JSON.stringify(row)); };
const sol = async () => (await conn.getBalance(owner)) / 1e9;
log("start", { solBalance: await sol() });

function noSendInDryRun() { if (dryRun) throw new Error("dry run: refusing to send"); }
async function sendVersioned(b64, relay) {
  noSendInDryRun();
  const tx = VersionedTransaction.deserialize(Buffer.from(b64, "base64"));
  if (!tx.message.staticAccountKeys[0].equals(owner)) throw new Error("built transaction is not for this wallet");
  tx.sign([wallet]);
  if (relay) {
    // Jupiter's co-signed perps transactions go through its execute relay (it adds its signature and sends).
    const sig = await relay(Buffer.from(tx.serialize()).toString("base64"));
    await until(async () => { const st = (await conn.getSignatureStatuses([sig])).value[0];
      if (st?.err) throw new Error(`${sig} failed: ${JSON.stringify(st.err)}`); return st?.confirmationStatus && st.confirmationStatus !== "processed"; }, 90000, "Jupiter execute confirmation");
    return sig;
  }
  const sig = await conn.sendRawTransaction(tx.serialize(), { maxRetries: 3 });
  const latest = await conn.getLatestBlockhash();
  const r = await conn.confirmTransaction({ signature: sig, ...latest }, "confirmed");
  if (r.value.err) throw new Error(`${sig} failed: ${JSON.stringify(r.value.err)}`);
  return sig;
}
async function sendLegacy(ixs) {
  noSendInDryRun();
  const latest = await conn.getLatestBlockhash();
  const tx = new Transaction({ feePayer: owner, ...latest }).add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20000 }), ...ixs);
  tx.sign(wallet);
  const sig = await conn.sendRawTransaction(tx.serialize(), { maxRetries: 3 });
  const r = await conn.confirmTransaction({ signature: sig, ...latest }, "confirmed");
  if (r.value.err) throw new Error(`${sig} failed: ${JSON.stringify(r.value.err)}`);
  return sig;
}
const until = async (fn, ms, label) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error(`timeout: ${label}`); await new Promise(r => setTimeout(r, 3000)); } };

try {
  if (!flag("--sweep-only") && flag("--phoenix")) await phoenix();
  if (!flag("--sweep-only") && flag("--perps") && dryRun && mainnet) {
    // Jupiter's keepers fill requests; the dry run builds and simulates the open request only.
    const jup = await import("../../desk/main/chains/jupperps.mjs");
    const open = await jup.buildOpen({ owner: owner.toBase58(), market: "SOL", side: "long", usd: 10, leverage: 1.1 });
    const sim = await conn.simulateTransaction(VersionedTransaction.deserialize(Buffer.from(open.unsignedTx, "base64")), { sigVerify: false, replaceRecentBlockhash: true });
    log("simulated: Jupiter Perps SOL long open request ($10, 1.1x)", { submit: open.submit, action: open.action, ok: !sim.value.err, err: sim.value.err, unitsConsumed: sim.value.unitsConsumed, logs: sim.value.logs?.slice(-6) });
  }
  if (!flag("--sweep-only") && flag("--perps") && !dryRun) {
    const jup = await import("../../desk/main/chains/jupperps.mjs");
    if (!mainnet) log("Jupiter Perps: mainnet only (its keepers fill on mainnet); skipped on the fork");
    else for (const side of ["long", "short"]) {
      const before = new Set((await jup.positions(owner.toBase58())).map(p => p.position));
      const open = await jup.buildOpen({ owner: owner.toBase58(), market: "SOL", side, usd: 10, leverage: 1.1 });
      const openSig = await sendVersioned(open.unsignedTx, open.submit === "jupiter-execute" ? b => jup.execute(open.action, b) : null);
      log(`Jupiter Perps SOL ${side} open request ($10 USDC, 1.1x)`, { signature: openSig, explorer: explorer(openSig) });
      const pos = await until(async () => (await jup.positions(owner.toBase58())).find(p => p.market === "SOL" && p.side === side && !before.has(p.position)), 120000, "keeper fill");
      log(`Jupiter Perps SOL ${side} filled by Jupiter's keeper`, { position: pos.position, entryPrice: pos.entryPrice, notionalUsd: pos.notionalUsd });
      const close = await jup.buildClose({ owner: owner.toBase58(), position: pos.position, expectedSide: side, expectedNotionalUsd: pos.notionalUsd });
      const closeSig = await sendVersioned(close.unsignedTx, close.submit === "jupiter-execute" ? b => jup.execute(close.action, b) : null);
      log(`Jupiter Perps SOL ${side} close request`, { signature: closeSig, explorer: explorer(closeSig) });
      await until(async () => !(await jup.positions(owner.toBase58())).some(p => p.position === pos.position), 120000, "keeper close");
      log(`Jupiter Perps SOL ${side} closed`, { solBalance: await sol() });
    }
  }
  if (!flag("--sweep-only") && flag("--meme") && dryRun && mainnet) {
    const meteora = await import("../../desk/main/chains/meteora.mjs");
    const q = await meteora.quote("USDC", "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", 2, { slippageBps: 100 });
    const buy = await meteora.buildSwap(q, owner.toBase58(), { request: false });
    const sim = await conn.simulateTransaction(Transaction.from(Buffer.from(buy.unsignedTx, "base64")));
    log("simulated: Meteora DLMM buy BONK $2", { ok: !sim.value.err, err: sim.value.err, unitsConsumed: sim.value.unitsConsumed, logs: sim.value.logs?.slice(-4) });
  }
  if (!flag("--sweep-only") && flag("--meme") && !dryRun) {
    const meteora = await import("../../desk/main/chains/meteora.mjs");
    const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
    const q = await meteora.quote("USDC", BONK, 2, { slippageBps: 100 });
    const buy = await meteora.buildSwap(q, owner.toBase58(), { request: false });
    const buySig = await sendLegacyB64(buy.unsignedTx);
    const held = await tokenRaw(BONK);
    log("Meteora DLMM buy BONK $2", { signature: buySig, explorer: explorer(buySig), readBack: `${Number(held) / 1e5} BONK` });
    const sq = await meteora.quote(BONK, "USDC", Number(held) / 1e5, { slippageBps: 100 });
    const sell = await meteora.buildSwap(sq, owner.toBase58(), { request: false });
    const sellSig = await sendLegacyB64(sell.unsignedTx);
    log("Meteora DLMM sell all BONK", { signature: sellSig, explorer: explorer(sellSig), readBack: `${Number(await tokenRaw(BONK)) / 1e5} BONK left` });
  }
} catch (e) {
  log("step failed; sweeping what is left", { error: e.message.slice(0, 400) });
  process.exitCode = 1;
} finally {
  // The sweep always runs when --return is given, even after a failed step.
  try {
  if (ret && dryRun) log("dry run: sweep skipped (it would return every token account and the SOL to the return address)");
  else if (ret) {
      for (const program of [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID]) {
        const accounts = (await conn.getParsedTokenAccountsByOwner(owner, { programId: program })).value;
        for (const a of accounts) {
          const info = a.account.data.parsed.info, mint = new PublicKey(info.mint), raw = BigInt(info.tokenAmount.amount);
          const ixs = [];
          if (raw > 0n) {
            const dest = getAssociatedTokenAddressSync(mint, ret, true, program);
            ixs.push(createAssociatedTokenAccountIdempotentInstruction(owner, dest, ret, mint, program),
              createTransferCheckedInstruction(a.pubkey, mint, dest, owner, raw, info.tokenAmount.decimals, [], program));
          }
          ixs.push(createCloseAccountInstruction(a.pubkey, owner, owner, [], program));
          const sig = await sendLegacy(ixs);
          log(`sweep ${info.tokenAmount.uiAmountString} of ${info.mint} to the return address; account closed`, { signature: sig, explorer: explorer(sig) });
        }
      }
      // Everything minus the exact fee, so the wallet ends at 0 (a non-zero remainder below rent is refused).
      const lamports = await conn.getBalance(owner), latest = await conn.getLatestBlockhash();
      const draft = new Transaction({ feePayer: owner, ...latest }).add(SystemProgram.transfer({ fromPubkey: owner, toPubkey: ret, lamports: 1 }));
      const fee = (await conn.getFeeForMessage(draft.compileMessage(), "confirmed")).value ?? 5000;
      if (lamports > fee) {
        const tx = new Transaction({ feePayer: owner, ...latest }).add(SystemProgram.transfer({ fromPubkey: owner, toPubkey: ret, lamports: lamports - fee }));
        tx.sign(wallet);
        const sig = await conn.sendRawTransaction(tx.serialize(), { maxRetries: 3 });
        const r = await conn.confirmTransaction({ signature: sig, ...latest }, "confirmed");
        if (r.value.err) throw new Error(`${sig} failed: ${JSON.stringify(r.value.err)}`);
        log(`sweep ${(lamports - fee) / 1e9} SOL to the return address (wallet now 0)`, { signature: sig, explorer: explorer(sig) });
      }
    }
    } catch (e) { log("sweep failed; funds remain in the wallet", { error: e.message.slice(0, 400) }); process.exitCode = 1; }
  proof.finished = new Date().toISOString(); proof.solBalance = await sol();
  // mainnet.json / mainnet-dryrun.json keep the deploy record (deploy-grant.sh) beside this run.
  const name = dryRun ? "mainnet-dryrun" : mainnet ? "mainnet" : "mainnet-rehearsal";
  const record = await import("./record.mjs");
  if (name === "mainnet-rehearsal") {
    await mkdir(new URL("../../docs/proof/", import.meta.url), { recursive: true });
    await writeFile(new URL(`../../docs/proof/${name}.json`, import.meta.url), JSON.stringify(proof, null, 2) + "\n");
  } else await record.setKey(`${name}.json`, dryRun ? `prove-dry-run-${owner.toBase58().slice(0, 8)}` : "prove", proof);
  if (name === "mainnet") await record.table();
  console.log(`proof written: docs/proof/${name}.json`);
}

async function sendLegacyB64(b64) {
  noSendInDryRun();
  const tx = Transaction.from(Buffer.from(b64, "base64"));
  if (!tx.feePayer?.equals(owner)) throw new Error("built transaction is not for this wallet");
  const latest = await conn.getLatestBlockhash(); tx.recentBlockhash = latest.blockhash; tx.sign(wallet);
  const sig = await conn.sendRawTransaction(tx.serialize(), { maxRetries: 3 });
  const r = await conn.confirmTransaction({ signature: sig, ...latest }, "confirmed");
  if (r.value.err) throw new Error(`${sig} failed: ${JSON.stringify(r.value.err)}`);
  return sig;
}
async function tokenRaw(mint) {
  const r = await conn.getParsedTokenAccountsByOwner(owner, { mint: new PublicKey(mint) });
  return r.value.reduce((n, a) => n + BigInt(a.account.data.parsed.info.tokenAmount.amount), 0n);
}

/** Phoenix Perps round trip for this wallet. Each step reads the state back before the next. */
async function phoenix() {
  if (!mainnet) return log("Phoenix Perps: mainnet only (the exchange is not on the fork); skipped. Mainnet simulation: tools/mainnet/phoenix-sim.mjs");
  const px = await import("../../desk/main/chains/phoenix-trade.mjs");
  const me = owner.toBase58(), MIN_LOTS = 1, DEPOSIT = 10;
  const run = async (label, instructions, opts = {}) => {
    const { tx } = await px.transaction({ connection: conn, payer: me, instructions, ...opts });
    if (dryRun) {
      const sim = await px.simulate(conn, tx);
      log(`simulated: ${label}`, { ok: sim.ok, err: sim.err, unitsConsumed: sim.unitsConsumed, logs: sim.logs?.filter(l => /log:/.test(l)).slice(-6) });
      if (!sim.ok) throw new Error(`simulation failed: ${label}`);
      return null;
    }
    tx.sign([wallet]);
    const sig = await conn.sendRawTransaction(tx.serialize(), { maxRetries: 3 });
    const latest = await conn.getLatestBlockhash();
    const r = await conn.confirmTransaction({ signature: sig, ...latest }, "confirmed");
    if (r.value.err) throw new Error(`${sig} failed: ${JSON.stringify(r.value.err)}`);
    return sig;
  };
  const ex = await px.exchangeKeys();
  if (!ex.active) throw new Error("Phoenix exchange is not active");
  let st = await px.traderStatus(me);
  log("Phoenix trader before", { registered: st.registered, state: st.state, collateralUsd: st.collateralUsd, gated: ex.gated });
  if (!st.registered) {
    const reg = await px.buildRegister({ authority: me, maxPositions: 32 });
    const { tx } = await px.transaction({ connection: conn, payer: me, instructions: reg.instructions, budget: false });
    if (dryRun) {
      const sim = await px.simulate(conn, tx);
      log("simulated: register Phoenix trader (no referral; Phoenix co-signs as onboarder)", { ok: sim.ok, err: sim.err, traderPda: reg.traderPda, onboarder: reg.traderOnboarder });
      if (!sim.ok) throw new Error("register simulation failed");
      return log("dry run stops here: deposit, order, close and withdraw need the registered trader on chain (docs/proof/phoenix-sim.json simulates those as public traders)");
    }
    tx.sign([wallet]); // partial: Phoenix's API adds the onboarder signature, simulates and sends
    const sent = await px.sendRegister({ transaction: Buffer.from(tx.serialize()).toString("base64"), authority: me, maxPositions: 32 });
    log("Phoenix trader registered (Phoenix co-signed and sent)", { signature: sent.signature, explorer: explorer(sent.signature), traderPda: sent.traderPda });
    st = await until(async () => { const s = await px.traderStatus(me); return s.registered && s; }, 120000, "Phoenix registration");
  }
  const depSig = await run(`deposit $${DEPOSIT} USDC`, await px.depositInstructions({ authority: me, usd: DEPOSIT }));
  if (dryRun) {
    // A registered address that already has collateral can simulate the order and a withdraw too;
    // the reduce-only close needs the position on chain (phoenix-sim.json runs open+close in one tx).
    if (st.collateralUsd < 1) return log("dry run stops here: the order needs the deposit on chain");
    const o = await px.orderInstruction({ authority: me, market: "SOL", side: "buy", type: "market", lots: MIN_LOTS });
    await run(`market buy SOL-PERP ${o.baseUnits} SOL (minimum size)`, [o.instruction], { cuLimit: 1400000 });
    await run("withdraw $1 to USDC", await px.withdrawInstructions({ authority: me, usd: 1 }));
    return log("dry run: close is simulated in docs/proof/phoenix-sim.json (open + reduce-only close in one transaction)");
  }
  st = await until(async () => { const s = await px.traderStatus(me); return s.collateralUsd >= DEPOSIT - 0.01 && s; }, 120000, "Phoenix deposit");
  log(`Phoenix deposit $${DEPOSIT} USDC`, { signature: depSig, explorer: explorer(depSig), readBack: `collateral $${st.collateralUsd}` });
  const buy = await px.orderInstruction({ authority: me, market: "SOL", side: "buy", type: "market", lots: MIN_LOTS });
  const buySig = await run(`market buy SOL-PERP ${buy.baseUnits} SOL`, [buy.instruction], { cuLimit: 1400000 });
  const pos = await until(async () => (await px.traderStatus(me)).positions.find(p => p.market === "SOL"), 60000, "Phoenix position");
  log(`Phoenix market buy SOL-PERP ${buy.baseUnits} SOL (minimum size)`, { signature: buySig, explorer: explorer(buySig), readBack: `position ${pos.baseLots} base lots`, notionalUsd: buy.notionalUsd });
  const close = await px.closeInstruction({ authority: me, market: "SOL" });
  const closeSig = await run("close SOL-PERP reduce-only", [close.instruction], { cuLimit: 1400000 });
  await until(async () => !(await px.traderStatus(me)).positions.some(p => p.market === "SOL"), 60000, "Phoenix close");
  st = await px.traderStatus(me);
  log("Phoenix close SOL-PERP (reduce-only)", { signature: closeSig, explorer: explorer(closeSig), readBack: `no SOL position; collateral $${st.collateralUsd}` });
  const units = BigInt(Math.floor(st.collateralUsd * 1e6));
  const wSig = await run(`withdraw $${st.collateralUsd} to USDC`, await px.withdrawInstructions({ authority: me, units }));
  const usdc = await tokenRaw(ex.usdcMint);
  log("Phoenix withdraw all collateral to USDC", { signature: wSig, explorer: explorer(wSig), readBack: `wallet USDC ${Number(usdc) / 1e6}`, collateralLeftUsd: (await px.traderStatus(me)).collateralUsd });
}
