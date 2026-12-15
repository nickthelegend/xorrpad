// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Phase "fork" of brain.fork.e2e.test.mjs on tools/localfork/start.sh: predict up (pm-AMM), preset, trending spot buy,
 * kill (FLATTEN ALL). Fork-only funding with throwaway keys; every fill is signed after the pad's YES. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import path from "node:path";
import {Connection,Keypair,PublicKey} from "@solana/web3.js";
import {getOrCreateAssociatedTokenAccount,mintTo} from "@solana/spl-token";
import {AnchorProvider,Wallet} from "@anchor-lang/core";
import {PmAmmClient} from "@pm-amm/sdk";
import {isLocalForkGenesis} from "../main/localfork.mjs";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", MUSDC = "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ";
const PMAMM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");

export async function fork({deskOnFork, saveSection, turn, wait}) {
  const rpc = process.env.SOLANA_RPC, conn = new Connection(rpc, "confirmed"), genesis = await conn.getGenesisHash();
  assert.ok(isLocalForkGenesis(genesis, rpc)); assert.equal(process.env.PMAMM_RPC, rpc);
  const key = async f => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(path.join(process.env.XORR_LOCALFORK_DIR, "keys", f), "utf8"))));
  const authority = await key("mint-authority.json"), trader = await key("trader.json");
  const fund = async (who, mint, raw) => { const a = await getOrCreateAssociatedTokenAccount(conn, authority, new PublicKey(mint), who); await mintTo(conn, authority, new PublicKey(mint), a.address, authority, raw); };
  // A one-hour pm-AMM market on BTC, created on the fork by its throwaway trader (as demo.mjs / the film rig do).
  const pm = PmAmmClient.fromProvider(new AnchorProvider(conn, new Wallet(trader), {commitment: "confirmed"}), PMAMM, new PublicKey(MUSDC));
  const market = (await pm.send.createMarket({name: "BTC up in the next hour", durationSecs: 3600, initialPriceBps: 5000, depositUsdc: 50})).marketPda.toString();
  const {FlattenPadSimulator} = await import("../../tools/padsim/flatten.mjs");
  // Firmware 4 (FLATTEN ALL); set before the hello, as tools/padsim/predict.mjs does.
  class Pad4 extends FlattenPadSimulator { constructor(o) { super(o); this.firmware = "4.0.0"; } }
  await deskOnFork(Pad4, dir => ({sessionStateFile: path.join(dir, "native-state")}), async ({pad, call, say, server}) => {
    await call("/memory/seed", {limits: {allow: ["pmamm:" + market + ":yes", "pmamm:" + market + ":no", "SOL", "BONK", "USDC"], max_trade_usd: 25, max_day_usd: 100, max_leverage: 10}});
    const who = new PublicKey((await call("/session-wallet", {})).publicKey); process.env.SOLANA_ADDRESS = who.toBase58();
    await call("/wallet/mode", {mode: "session"});
    await conn.confirmTransaction(await conn.requestAirdrop(who, 2e9), "confirmed");
    for (const m of [USDC, MUSDC]) await fund(who, m, 25_000_000);
    const brain = await call("/brain?ping=1");
    assert.equal(brain.state, "connected", brain.error);
    const steps = [], blocked = [];
    /** A gated signal on the pad: YES, the pad's native review, then the receipt on the fork. */
    const yesOnSignal = async (start, signalId) => {
      const shown = await wait(() => pad.history.slice(start).find(m => m.type === "signal" && (!signalId || m.signalId === signalId)), 60000, "signal on the pad");
      pad.review = null; const t0 = Date.now(), after = pad.history.length;
      await pad.key("yes", {heldMs: 800});
      // YES releases the trade. The desk then signs with its own local key (session wallet on this Mac), or, for a
      // pad-owned order, the pad's native signer reviews and signs it too.
      const receiptOf = () => pad.history.slice(after).find(m => m.type === "receipt" && m.signature);
      await wait(() => pad.review || receiptOf(), 90000, "pad review or receipt");
      let yes = {heldMs: 800, signer: "desk key on this Mac (session wallet), released by the pad's YES"};
      if (pad.review && !receiptOf()) {
        const review = pad.review; assert.ok(review.ok, JSON.stringify(review));
        const signed = await pad.approveSign({heldMs: 3800}); assert.ok(signed.ok, signed.error);
        yes = {heldMs: 3800, signer: "pad native signer", reviewRows: review.reviewRows, padMessageHash: signed.messageHash};
      }
      const receipt = await wait(receiptOf, 90000, "receipt");
      const tx = await conn.getTransaction(receipt.signature, {maxSupportedTransactionVersion: 0});
      assert.ok(tx); assert.equal(tx.meta.err, null);
      return {shown: {signalId: shown.signalId, market: shown.market, side: shown.side, sizeUsd: shown.sizeUsd, venue: shown.venue},
        yes, fill: {signature: receipt.signature, slot: tx.slot, network: "local fork", yesToFillMs: Date.now() - t0}};
    };

    // 1. "btc up fifteen minutes five dollars" -> predict BTC up $5 -> pm-AMM YES on the fork.
    {
      const start = pad.history.length, out = await say("predict-btc-15m");
      assert.equal(out.intents[0]?.type, "predict", `heard "${out.transcript}" as ${JSON.stringify(out.intents)}`);
      assert.equal(out.intents[0].asset, "BTC"); assert.equal(out.intents[0].direction, "up");
      const r = out.results[0]; assert.ok(r.ok, r.detail); assert.equal(r.market, market);
      const done = await yesOnSignal(start, r.signalId);
      steps.push({useCase: "predict up", ...turn("predict-btc-15m", out), ...done});
      console.log(`predict: "${out.transcript}" -> ${done.fill.signature}`);
    }
    // 2. "make my preset ten dollars three x" -> callPreset in the desk's agent settings (no fill: a setting).
    {
      const out = await say("preset-10-3x");
      assert.equal(out.intents[0]?.type, "preset");
      const s = await call("/agent/settings");
      assert.deepEqual(s.callPreset, {usd: 10, leverage: 3});
      steps.push({useCase: "preset change", ...turn("preset-10-3x", out), readBack: {callPreset: s.callPreset}, fill: null, note: "A setting: stored in the desk's agent settings, read back from GET /agent/settings. Nothing to sign."});
    }
    // 3. "buy five dollars of the top trending coin" -> CoinGecko trending #1 -> buy_trending (route_trade inside the grant).
    {
      const start = pad.history.length, out = await say("buy-trending");
      assert.equal(out.intents[0]?.type, "buy"); assert.equal(out.intents[0].token, "trending");
      const r = out.results[0];
      if (r.ok && r.signalId && !r.proposal) {
        const done = await yesOnSignal(start, r.signalId).catch(e => ({error: e.message}));
        steps.push({useCase: "trending spot buy", ...turn("buy-trending", out), ...done});
        if (done.error) blocked.push({useCase: "trending spot buy", why: done.error});
      } else {
        steps.push({useCase: "trending spot buy", ...turn("buy-trending", out), fill: null});
        blocked.push({useCase: "trending spot buy", why: r.detail});
      }
      console.log(`trending: "${out.transcript}" -> ${r.ok ? "routed" : "BLOCKED: " + r.detail}`);
    }
    // 4. "kill everything" -> the pad latches KILL, the desk stops, FLATTEN ALL on the pad -> YES -> the outcome sells.
    {
      const start = pad.history.length, out = await say("kill-everything");
      assert.equal(out.intents[0]?.type, "kill");
      assert.ok(out.results[0].ok, out.results[0].detail);
      await wait(() => pad.killed, 10000, "pad kill latch");
      assert.ok(server.padlink.killed.has(pad.device));
      const plan = await wait(() => pad.flatten && !["reading", "building"].includes(pad.flatten.state) && pad.flatten, 120000, "FLATTEN ALL plan on the pad");
      console.log("flatten plan:", JSON.stringify({state: plan.state, legs: plan.legs, outcomes: plan.outcomes, perps: plan.perps, orders: plan.orders, message: plan.message, rows: plan.rows}).slice(0, 700));
      const step = {useCase: "kill", ...turn("kill-everything", out), padKilled: true, flatten: {planId: plan.id, state: plan.state, outcomes: plan.outcomes, perps: plan.perps, orders: plan.orders, fingerprint: plan.fingerprint, rows: plan.rows, message: plan.message}};
      if (plan.state === "awaiting") {
        const after = pad.history.length, t0 = Date.now();
        pad.review = null;
        await pad.key("yes", {heldMs: 800});
        const receiptOf = () => pad.history.slice(after).find(m => m.type === "receipt" && m.signature);
        await wait(() => receiptOf() || (pad.review && pad.flatten?.state === "executing"), 90000, "flatten leg: pad review or receipt");
        if (!receiptOf()) { const signed = await pad.approveSign({heldMs: 3800}); assert.ok(signed.ok, signed.error); step.flatten.padMessageHash = signed.messageHash; }
        const receipt = await wait(receiptOf, 90000, "flatten receipt");
        const tx = await conn.getTransaction(receipt.signature, {maxSupportedTransactionVersion: 0});
        assert.ok(tx); assert.equal(tx.meta.err, null);
        step.fill = {signature: receipt.signature, slot: tx.slot, network: "local fork", yesToFillMs: Date.now() - t0, what: "FLATTEN ALL: reduce-only, signed on the pad"};
        console.log(`kill: "${out.transcript}" -> flatten ${receipt.signature}`);
      } else {
        step.fill = null;
        blocked.push({useCase: "kill → FLATTEN ALL fill", why: `the pad's FLATTEN ALL plan is "${plan.state}" (${(plan.rows || []).join(", ") || "no legs"}): ${plan.message || "nothing to flatten"}`});
      }
      steps.push(step);
      void start;
    }
    await saveSection("fork", {network: "tools/localfork/start.sh (pm-AMM, Meteora DLMM, XORR grant program on a mainnet/devnet fork)", genesis, rpc, market,
      pad: "paired native firmware simulator (FlattenPadSimulator, firmware 4.0.0)", at: new Date().toISOString(), steps, blocked});
    assert.equal(server.padlink.killed.size, 1);
  });
}
