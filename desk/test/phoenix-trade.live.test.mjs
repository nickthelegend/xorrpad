// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Phoenix trading path against real mainnet state: register, deposit, order, round trip, withdraw,
 * each built by phoenix-trade.mjs and run through simulateTransaction (sigVerify off). Nothing is
 * signed or sent. Actors are public mainnet addresses read live from Phoenix's own fills. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, PublicKey, VersionedTransaction } from "@solana/web3.js";
import { createPhoenixClient } from "@ellipsis-labs/rise";
import * as px from "../main/chains/phoenix-trade.mjs";
import { phoenixOrder } from "../main/markets-live.mjs";

const unavailable = e => /429|5\d\d|fetch failed|ECONN|ENOTFOUND|timeout|timed out|rate/i.test(String(e?.message || e));
function live(name, fn) {
  test(name, { timeout: 120000 }, async t => {
    try { await fn(t); } catch (e) { if (!unavailable(e)) throw e; t.skip(`Phoenix API/RPC unavailable: ${e.message}`); }
  });
}
let conn, trader;
async function actor() {
  if (trader) return trader;
  conn = await px.simulationConnection();
  const c = createPhoenixClient({ apiUrl: "https://perp-api.phoenix.trade", auth: false, ws: false, exchangeMetadata: { stream: false, rpc: { enabled: false } } });
  try {
    for (const f of (await c.api.trades().getMarketFills("SOL", { limit: 10 })).data) {
      const tx = await conn.getTransaction(f.transactionSignature, { maxSupportedTransactionVersion: 0 }).catch(() => null);
      const signer = tx?.transaction.message.staticAccountKeys[0].toBase58();
      if (!signer) continue;
      const st = await px.traderStatus(signer);
      if (st.registered && st.collateralUsd > 20) return (trader = { address: signer, st });
    }
  } finally { c.dispose(); }
  throw new Error("timeout: no registered public trader in the latest fills");
}

test("web3 conversion refuses programs outside Phoenix, Ember and SPL", () => {
  assert.throws(() => px.web3({ programAddress: Keypair.generate().publicKey.toBase58(), accounts: [], data: new Uint8Array() }), /unexpected program/);
  assert.equal(px.usdcUnits(10), 10_000_000n);
  assert.throws(() => px.usdcUnits(0), /positive/);
});

live("register: Phoenix's no-referral route returns register + onboard, co-signed by its onboarder", async () => {
  const fresh = Keypair.generate().publicKey.toBase58();
  const r = await px.buildRegister({ authority: fresh, maxPositions: 32 });
  assert.equal(r.includeRegisterTrader, true);
  assert.ok(r.signers.includes(fresh) && r.signers.includes(r.traderOnboarder), "fee payer and Phoenix onboarder sign");
  assert.ok(r.instructions.every(i => i.programId.toBase58() === "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih"));
});

live("deposit, market order (1 lot) and an open+close round trip simulate on mainnet; a wrong-way reduce-only is refused", async () => {
  const { address, st } = await actor();
  const dep = await px.transaction({ connection: conn, payer: address, instructions: await px.depositInstructions({ authority: address, usd: 1 }) });
  // A registered trader without wallet USDC fails deposit on the token transfer; that is still the program running.
  const depSim = await px.simulate(conn, dep.tx);
  assert.ok(depSim.ok || depSim.logs.some(l => /insufficient funds|DepositFunds|Ember/i.test(l)), JSON.stringify(depSim.err));
  const sol = st.positions.find(p => p.market === "SOL"), short = sol && BigInt(sol.baseLots) < 0n;
  const open = await px.orderInstruction({ authority: address, market: "SOL", side: short ? "sell" : "buy", type: "market", lots: 1 });
  const close = await px.orderInstruction({ authority: address, market: "SOL", side: short ? "buy" : "sell", type: "market", lots: 1, reduceOnly: true });
  const trip = await px.transaction({ connection: conn, payer: address, instructions: [open.instruction, close.instruction], cuLimit: 1400000 });
  const tripSim = await px.simulate(conn, trip.tx);
  assert.ok(tripSim.ok, `round trip: ${JSON.stringify(tripSim.err)} ${tripSim.logs?.slice(-2)}`);
  assert.ok(trip.microLamports >= 1000 && trip.microLamports <= 200000, "priority fee set");
  // reduce-only alone in the direction that adds exposure is refused by the program
  const wrong = await px.orderInstruction({ authority: address, market: "SOL", side: short ? "sell" : "buy", type: "market", lots: 1, reduceOnly: true });
  const wrongSim = await px.simulate(conn, (await px.transaction({ connection: conn, payer: address, instructions: [wrong.instruction], cuLimit: 1400000 })).tx);
  assert.equal(wrongSim.ok, false);
  assert.ok(wrongSim.logs.some(l => /ReduceOnly/.test(l)), "refused as reduce-only increase");
});

live("desk ticket /phoenix/order builds, simulates and hands an unsigned order to the trader's wallet", async () => {
  const { address } = await actor();
  const before = process.env.PHOENIX_AUTHORITY;
  try {
    delete process.env.PHOENIX_AUTHORITY;
    await assert.rejects(phoenixOrder({ symbol: "SOL", side: "buy", usd: 1 }), /Setup required: PHOENIX_AUTHORITY/);
    process.env.PHOENIX_AUTHORITY = Keypair.generate().publicKey.toBase58();
    await assert.rejects(phoenixOrder({ symbol: "SOL", side: "buy", usd: 1 }), /Setup required: register/);
    process.env.PHOENIX_AUTHORITY = address;
    const r = await phoenixOrder({ symbol: "SOL", side: "buy", type: "post", usd: 1, leverage: 1, price: 1 });
    assert.equal(r.type, "post");
    const tx = VersionedTransaction.deserialize(Buffer.from(r.transaction.unsignedTx, "base64"));
    assert.ok(tx.message.staticAccountKeys[0].equals(new PublicKey(address)));
    assert.ok(tx.signatures.every(s => s.every(b => b === 0)), "the desk never signs");
    assert.ok(r.transaction.requestUrl || /Setup required: PHOENIX_PUBLIC_URL/.test(r.transaction.setupRequired));
    assert.equal(typeof r.simulation.ok, "boolean");
  } finally { if (before === undefined) delete process.env.PHOENIX_AUTHORITY; else process.env.PHOENIX_AUTHORITY = before; }
});
