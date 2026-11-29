// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Phoenix perps on a LOCAL mainnet fork, step 2 of 2 (run by tools/phoenix-fork/run.sh): the steps build.mjs wrote,
 * as REAL transactions on the local validator only (refuses mainnet's genesis):
 *   register -> deposit 50 USDC -> open a SOL long -> close it reduce-only -> withdraw 45 USDC,
 *   then the trader registers as XORR's Flight builder and a player registers, deposits and opens + closes through
 *   Flight, paying the builder its fee into the trader's Phoenix account.
 * Writes docs/proof/phoenix-fork.json (signatures, compute units, collateral before/after). No real money. */
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(new URL("../../desk/package.json", import.meta.url));
const { ComputeBudgetProgram, Connection, Keypair, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } = require("@solana/web3.js");
const R = await import(new URL("../../desk/node_modules/@ellipsis-labs/rise/dist/index.js", import.meta.url));

const PROOF = new URL("../../docs/proof/phoenix-fork.json", import.meta.url);
const RPC = process.env.XORR_PHOENIX_FORK_RPC || "http://127.0.0.1:8970";
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(RPC)) throw new Error("the fork runner sends only to a local validator");
process.chdir(process.env.XORR_PHOENIX_FORK_DIR);
const c = new Connection(RPC, "confirmed");
const genesis = await c.getGenesisHash();
if (genesis === "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d") throw new Error("refusing: this is mainnet");
const kp = f => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f, "utf8"))));
const trader = kp("trader.json"), onb = kp("onboarder.json"), player = kp("player.json");
const meta = JSON.parse(fs.readFileSync("meta.json", "utf8"));
const flows = JSON.parse(fs.readFileSync("flows.json", "utf8"));
const de = ixs => ixs.map(i => new TransactionInstruction({ programId: new PublicKey(i.programId), data: Buffer.from(i.data, "base64"),
  keys: i.keys.map(k => ({ ...k, pubkey: new PublicKey(k.pubkey) })) }));
const big = (_k, v) => (typeof v === "bigint" ? v.toString() : v);

for (const k of [trader.publicKey, onb.publicKey, player.publicKey]) { const s = await c.requestAirdrop(k, 2e9); await c.confirmTransaction(s, "confirmed"); }
const traderOf = async pda => {
  const a = await c.getAccountInfo(new PublicKey(pda));
  if (!a) return null;
  const t = R.decodeTrader(a.data);
  return { collateralQuoteLots: BigInt(t.state.quoteLotCollateral), positions: JSON.parse(JSON.stringify(t.positions.entries ?? [], big)) };
};
const usdc = async ata => (await c.getTokenAccountBalance(new PublicKey(ata)).catch(() => ({ value: { uiAmount: null } }))).value.uiAmount;

const steps = [];
async function step(name, ixs, signers, watch) {
  const before = await traderOf(watch.pda), walletBefore = await usdc(watch.ata);
  const { blockhash } = await c.getLatestBlockhash("confirmed");
  const msg = new TransactionMessage({ payerKey: signers[0].publicKey, recentBlockhash: blockhash,
    instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 }), ...de(ixs)] }).compileToV0Message();
  const tx = new VersionedTransaction(msg); tx.sign(signers);
  const row = { step: name, ok: false };
  try {
    const sig = await c.sendTransaction(tx, { skipPreflight: true });
    const conf = await c.confirmTransaction(sig, "confirmed");
    const got = await c.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    const after = await traderOf(watch.pda), walletAfter = await usdc(watch.ata);
    Object.assign(row, { ok: !conf.value.err, err: conf.value.err, signature: sig, slot: got?.slot ?? null, computeUnits: got?.meta?.computeUnitsConsumed ?? null,
      programs: [...new Set(de(ixs).map(i => i.programId.toBase58()))],
      collateralQuoteLots: { before: before?.collateralQuoteLots?.toString() ?? null, after: after?.collateralQuoteLots?.toString() ?? null },
      walletUsdc: { before: walletBefore, after: walletAfter }, positionsAfter: after?.positions ?? null });
    if (!row.ok) row.logTail = (got?.meta?.logMessages ?? []).slice(-8);
  } catch (e) { row.error = String(e.message).slice(0, 300); }
  steps.push(row);
  console.log(`${row.ok ? "OK  " : "FAIL"} ${name}${row.signature ? ` ${row.signature} (${row.computeUnits} CU)` : ""} collateral ${row.collateralQuoteLots?.before} -> ${row.collateralQuoteLots?.after}, wallet USDC ${row.walletUsdc?.before} -> ${row.walletUsdc?.after}${row.error ? ` ${row.error}` : ""}${row.err ? ` ${JSON.stringify(row.err)}` : ""}`);
  return row.ok;
}

const T = { pda: meta.traderPda, ata: meta.ata }, Pw = { pda: meta.playerTraderPda, ata: meta.playerAta };
const order = [
  ["register trader", flows.register, [trader, onb], T],
  ["deposit 50 USDC", flows.deposit, [trader], T],
  [`open SOL long (${meta.order.lots} lots)`, flows.open, [trader], T],
  ["close it reduce-only", flows.close, [trader], T],
  ["withdraw 45 USDC", flows.withdraw, [trader], T],
  [`register the trader as XORR's Flight builder (${meta.flight.builderFeeBps} bps)`, flows.registerBuilder, [trader], T],
  ["register a player", flows.registerPlayer, [player, onb], Pw],
  ["player deposits 50 USDC", flows.depositPlayer, [player], Pw],
  ["player opens SOL long through Flight", flows.flightOpen, [player], Pw],
  ["player closes reduce-only through Flight", flows.flightClose, [player], Pw],
];
const builderFees = [];
for (const [name, ixs, signers, watch] of order) {
  const builderBefore = (await traderOf(meta.traderPda))?.collateralQuoteLots ?? null;
  const ok = await step(name, ixs, signers, watch);
  if (name.includes("through Flight")) {
    const builderAfter = (await traderOf(meta.traderPda))?.collateralQuoteLots ?? null;
    if (builderBefore !== null && builderAfter !== null) {
      builderFees.push({ step: name, builderCollateralBefore: builderBefore.toString(), builderCollateralAfter: builderAfter.toString(), feeQuoteLots: (builderAfter - builderBefore).toString() });
      console.log(`     builder fee into the trader's Phoenix account: +${builderAfter - builderBefore} quote lots`);
    }
  }
  if (!ok && !process.env.KEEP_GOING) break;
}

const proof = {
  kind: "Phoenix perps on a local mainnet fork: XORR's desk-built trader flow and a Flight (builder code) order flow as real transactions on a local validator loaded with mainnet's accounts (no real money)",
  at: new Date().toISOString(), validator: process.env.XORR_AGAVE_VERSION || "agave 4.5", forkGenesis: genesis, forkedFromSlot: meta.forkedFromSlot,
  builtWith: "desk/main/chains/phoenix-trade.mjs (buildRegister, depositInstructions, orderInstruction, withdrawInstructions, registerBuilder; Flight via XORR_PHOENIX_BUILDER semantics)",
  trader: meta.trader, traderPda: meta.traderPda, player: meta.player, playerTraderPda: meta.playerTraderPda, order: meta.order,
  patches: ["Phoenix global configuration: acknowledged restart slot " + meta.patches.globalConfigAckRestartSlot.from + " -> 0 (the local LastRestartSlot sysvar)",
    "Phoenix onboarder Permission copied to a throwaway local onboarder key", "trader and player USDC token accounts written with 50 USDC each"],
  steps, summary: { passed: steps.filter(s => s.ok).length, total: order.length },
  flight: { ...meta.flight, builder: meta.trader, builderFees },
  final: { trader: await traderOf(meta.traderPda), player: await traderOf(meta.playerTraderPda), traderWalletUsdc: await usdc(meta.ata), playerWalletUsdc: await usdc(meta.playerAta) },
};
fs.writeFileSync(PROOF, JSON.stringify(proof, big, 2) + "\n");
console.log(`${proof.summary.passed}/${proof.summary.total} OK -> docs/proof/phoenix-fork.json`);
process.exit(proof.summary.passed === proof.summary.total ? 0 : 1);
