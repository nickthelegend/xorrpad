// MIT · Copyright (c) 2026 Nivesh Gajengi
/** xorrpad mainnet proof, run by Nick with the dedicated wallet (tools/mainnet/new-wallet.sh).
 * Real money: it refuses to touch mainnet without BOTH --i-understand-real-money and
 * XORR_ALLOW_MAINNET=I_ACKNOWLEDGE_REAL_FUNDS. Every signature goes to docs/proof/mainnet.json.
 *
 *   node tools/mainnet/prove.mjs --perps --meme --return <Nick's address> --i-understand-real-money
 *   node tools/mainnet/prove.mjs --sweep-only --return <address> --i-understand-real-money
 *
 * Steps (each optional):
 *   --perps   Jupiter Perps SOL long, then short, each $10 USDC collateral (the venue minimum) at 1.1x:
 *             open, wait for Jupiter's keeper to fill, read the position, close it, wait until gone.
 *   --meme    $2 USDC -> BONK on Meteora DLMM, read the balance, sell all of it back.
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
const rpc = opt("--rpc") || process.env.SOLANA_RPC || "https://api.mainnet-beta.solana.com";
const conn = new Connection(rpc, "confirmed");
const genesis = await conn.getGenesisHash();
const mainnet = genesis === MAINNET;
if (mainnet && (!flag("--i-understand-real-money") || process.env.XORR_ALLOW_MAINNET !== "I_ACKNOWLEDGE_REAL_FUNDS"))
  throw new Error("mainnet refused: pass --i-understand-real-money and set XORR_ALLOW_MAINNET=I_ACKNOWLEDGE_REAL_FUNDS");
if (!mainnet && !(process.env.XORR_LOCALFORK === "1" && genesis === process.env.XORR_LOCALFORK_GENESIS))
  throw new Error("only mainnet or the opted-in local fork");
const walletFile = opt("--wallet") || path.join(process.env.XORR_MAINNET_DIR || path.join(homedir(), ".config/xorrpad-mainnet"), "wallet.json");
const wallet = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(walletFile, "utf8"))));
const owner = wallet.publicKey, ret = opt("--return") ? new PublicKey(opt("--return")) : null;
const explorer = sig => mainnet ? `https://solscan.io/tx/${sig}` : `https://explorer.solana.com/tx/${sig}?cluster=custom&customUrl=${encodeURIComponent(rpc)}`;
const proof = { cluster: mainnet ? "mainnet-beta" : "localfork", genesis, wallet: owner.toBase58(), started: new Date().toISOString(), steps: [] };
const log = (step, extra = {}) => { const row = { step, ...extra, at: new Date().toISOString() }; proof.steps.push(row); console.log(JSON.stringify(row)); };
const sol = async () => (await conn.getBalance(owner)) / 1e9;
log("start", { solBalance: await sol() });

async function sendVersioned(b64) {
  const tx = VersionedTransaction.deserialize(Buffer.from(b64, "base64"));
  if (!tx.message.staticAccountKeys[0].equals(owner)) throw new Error("built transaction is not for this wallet");
  tx.sign([wallet]);
  const sig = await conn.sendRawTransaction(tx.serialize(), { maxRetries: 3 });
  const latest = await conn.getLatestBlockhash();
  const r = await conn.confirmTransaction({ signature: sig, ...latest }, "confirmed");
  if (r.value.err) throw new Error(`${sig} failed: ${JSON.stringify(r.value.err)}`);
  return sig;
}
async function sendLegacy(ixs) {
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
  if (!flag("--sweep-only") && flag("--perps")) {
    const jup = await import("../../desk/main/chains/jupperps.mjs");
    if (!mainnet) log("Jupiter Perps: mainnet only (its keepers fill on mainnet); skipped on the fork");
    else for (const side of ["long", "short"]) {
      const before = new Set((await jup.positions(owner.toBase58())).map(p => p.position));
      const open = await jup.buildOpen({ owner: owner.toBase58(), market: "SOL", side, usd: 10, leverage: 1.1 });
      const openSig = await sendVersioned(open.unsignedTx);
      log(`Jupiter Perps SOL ${side} open request ($10 USDC, 1.1x)`, { signature: openSig, explorer: explorer(openSig) });
      const pos = await until(async () => (await jup.positions(owner.toBase58())).find(p => p.market === "SOL" && p.side === side && !before.has(p.position)), 120000, "keeper fill");
      log(`Jupiter Perps SOL ${side} filled by Jupiter's keeper`, { position: pos.position, entryPrice: pos.entryPrice, notionalUsd: pos.notionalUsd });
      const close = await jup.buildClose({ owner: owner.toBase58(), position: pos.position, expectedSide: side, expectedNotionalUsd: pos.notionalUsd });
      const closeSig = await sendVersioned(close.unsignedTx);
      log(`Jupiter Perps SOL ${side} close request`, { signature: closeSig, explorer: explorer(closeSig) });
      await until(async () => !(await jup.positions(owner.toBase58())).some(p => p.position === pos.position), 120000, "keeper close");
      log(`Jupiter Perps SOL ${side} closed`, { solBalance: await sol() });
    }
  }
  if (!flag("--sweep-only") && flag("--meme")) {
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
  if (ret) {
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
  const out = new URL(`../../docs/proof/${mainnet ? "mainnet" : "mainnet-rehearsal"}.json`, import.meta.url);
  await mkdir(new URL("../../docs/proof/", import.meta.url), { recursive: true });
  await writeFile(out, JSON.stringify(proof, null, 2) + "\n");
  console.log(`proof written: docs/proof/${mainnet ? "mainnet" : "mainnet-rehearsal"}.json`);
}

async function sendLegacyB64(b64) {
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
