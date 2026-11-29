// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Phoenix dry run with no money: build every transaction of `prove.mjs --phoenix` (register,
 * deposit $10, market order at the minimum size, reduce-only close, withdraw) plus the desk
 * ticket's limit and post-only orders, and run each through simulateTransaction on mainnet with
 * signature checks off. Nothing is signed or sent.
 *
 * A fresh wallet cannot be simulated past "register" (it has no SOL, no USDC and no Phoenix
 * account), so each step runs as a PUBLIC mainnet address already in the state that step needs,
 * picked live from Phoenix's own fills and labelled in the output:
 *   register        an address that has SOL and no Phoenix trader yet
 *   deposit         a registered trader that holds USDC in its wallet
 *   order / close / withdraw / limit / post-only   a registered trader with collateral
 *
 *   node tools/mainnet/phoenix-sim.mjs [--rpc <mainnet RPC>]   -> docs/proof/phoenix-sim.json */
import { writeFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(new URL("../../desk/package.json", import.meta.url));
const { Connection, PublicKey } = require("@solana/web3.js");
const { getAssociatedTokenAddressSync } = require("@solana/spl-token");
const px = await import("../../desk/main/chains/phoenix-trade.mjs");
const { createPhoenixClient } = await import(new URL("../../desk/node_modules/@ellipsis-labs/rise/dist/index.js", import.meta.url));

const args = process.argv.slice(2), opt = f => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null; };
// The repo's gitignored .env may hold XORR_MAINNET_RPC (XORR's paid mainnet proxy); never printed.
try { process.loadEnvFile(new URL("../../.env", import.meta.url)); } catch {}
const rpc = opt("--rpc") || process.env.SOLANA_RPC || process.env.XORR_MAINNET_RPC || "https://api.mainnet-beta.solana.com";
const conn = new Connection(rpc, { commitment: "confirmed", disableRetryOnRateLimit: false });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const out = { kind: "phoenix mainnet simulation (sigVerify off, nothing signed or sent)", rpc: new URL(rpc).host,
  genesis: await conn.getGenesisHash(), started: new Date().toISOString(), exchange: null, actors: {}, steps: [] };
if (out.genesis !== "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d") throw new Error("needs a mainnet RPC");
out.exchange = await px.exchangeKeys();

// Find real public actors from Phoenix's latest SOL fills.
const phx = createPhoenixClient({ apiUrl: "https://perp-api.phoenix.trade", auth: false, ws: false, exchangeMetadata: { stream: false, rpc: { enabled: false } } });
const fills = (await phx.api.trades().getMarketFills("SOL", { limit: 25 })).data;
phx.dispose();
const signersSeen = [];
for (const f of fills) {
  const tx = await conn.getTransaction(f.transactionSignature, { maxSupportedTransactionVersion: 0 }).catch(() => null);
  await sleep(250);
  if (!tx) continue;
  const m = tx.transaction.message;
  for (const k of m.staticAccountKeys.slice(0, m.header.numRequiredSignatures)) if (!signersSeen.includes(k.toBase58())) signersSeen.push(k.toBase58());
  if (signersSeen.length >= 14) break;
}
async function usdcOf(owner) {
  const ata = getAssociatedTokenAddressSync(USDC, new PublicKey(owner), true);
  const b = await conn.getTokenAccountBalance(ata).catch(() => null);
  return b ? Number(b.value.uiAmount) : 0;
}
let registerActor, depositActor, tradeActor, closeActor;
for (const s of signersSeen) {
  const st = await px.traderStatus(s).catch(() => null); await sleep(200);
  if (!st) continue;
  const lamports = await conn.getBalance(new PublicKey(s)); await sleep(200);
  if (!st.registered && lamports > 0.05e9 && !registerActor) registerActor = { address: s, solBalance: lamports / 1e9, why: "has SOL, no Phoenix trader" };
  if (st.registered && st.collateralUsd > 20 && !tradeActor) {
    const sol = st.positions.find(p => p.market === "SOL");
    tradeActor = { address: s, collateralUsd: st.collateralUsd, solBaseLots: sol ? sol.baseLots : "0", why: "registered, has collateral" };
  }
  if (st.registered && st.positions.length && !closeActor) closeActor = { address: s, positions: st.positions.length, why: "registered, holds open positions" };
  if (st.registered && !depositActor) { const u = await usdcOf(s); await sleep(200); if (u >= 10) depositActor = { address: s, usdcInWallet: u, why: "registered, holds USDC" }; }
}
tradeActor ??= null;
// When the latest fills don't contain an address in the needed state, try known public addresses, each checked
// live for that state (never assumed): XORR's own fee payer for register, a large public Phoenix USDC holder for deposit.
for (const s of ["6usPSsycKfrcmEc8zxmRmjVvUCGu2Ygf89RHk7peauhc", "kkUbnzG1DZxyEHZ9uwMgcZAL1PC7R4xKCEyBjBX7JNX"]) {
  if (registerActor) break;
  const st = await px.traderStatus(s).catch(() => null), lamports = await conn.getBalance(new PublicKey(s));
  if (st && !st.registered && lamports > 0.05e9) registerActor = { address: s, solBalance: lamports / 1e9, why: "has SOL, no Phoenix trader (known public address, checked live)" };
}
for (const s of ["1imt7zeK3mE17dvdfztuEDhfoCUwnK8RVcjRzxnXLba"]) {
  if (depositActor) break;
  const st = await px.traderStatus(s).catch(() => null), u = st?.registered ? await usdcOf(s) : 0;
  if (u >= 10) depositActor = { address: s, usdcInWallet: u, why: "registered, holds USDC (known public address, checked live)" };
}
out.actors = { register: registerActor || null, deposit: depositActor || null, trade: tradeActor, close: closeActor || null };
console.log("actors", JSON.stringify(out.actors));

async function step(name, actor, build) {
  const row = { step: name, actor: actor?.address || null };
  try {
    if (!actor) throw new Error("no public mainnet address in the needed state was found in the latest fills; rerun later");
    const built = await build(actor.address);
    const { tx, microLamports, cuLimit } = await px.transaction({ connection: conn, payer: built.payer || actor.address, instructions: built.instructions, cuLimit: built.cuLimit, budget: built.budget !== false });
    const sim = await px.simulate(conn, tx);
    Object.assign(row, built.meta || {}, { ok: sim.ok, err: sim.err, unitsConsumed: sim.unitsConsumed, cuLimit, microLamports,
      programs: [...new Set(built.instructions.map(i => i.programId.toBase58()))], slot: sim.slot, logs: sim.logs });
  } catch (e) { Object.assign(row, { ok: false, error: e.message.slice(0, 400) }); }
  out.steps.push(row);
  console.log(row.ok ? "PASS" : "FAIL", name, row.unitsConsumed ?? "", row.err ? JSON.stringify(row.err) : row.error || "");
  await sleep(500);
  return row;
}

// 1. register (Phoenix's no-referral onboarding; the onboarder's co-signature is what send-register-ixs adds)
await step("register trader (build-register-ixs, maxPositions 32)", registerActor, async a => {
  const r = await px.buildRegister({ authority: a, maxPositions: 32 });
  return { instructions: r.instructions, budget: false, meta: { includeRegisterTrader: r.includeRegisterTrader, traderPda: r.traderPda, traderOnboarder: r.traderOnboarder, signers: r.signers } };
});
// 2. deposit $10 USDC (create PhUSD ATA, Ember USDC->PhUSD, DepositFunds)
await step("deposit $10 USDC", depositActor, async a => ({ instructions: await px.depositInstructions({ authority: a, usd: 10 }), meta: { usd: 10 } }));
// 3. market order at the minimum size: 1 base lot of SOL (0.01 SOL)
await step("market buy SOL-PERP, 1 base lot (minimum)", tradeActor, async a => {
  const o = await px.orderInstruction({ authority: a, market: "SOL", side: "buy", type: "market", lots: 1 });
  return { instructions: [o.instruction], cuLimit: 1400000, meta: { baseUnits: o.baseUnits, limitPrice: o.limitPrice, notionalUsd: o.notionalUsd, feeUsd: o.notionalUsd * o.takerFeeRate } };
});
// Open then close in ONE simulated transaction. A fresh trader is flat, so prove.mjs buys then sells
// reduce-only; a public trader that is already short SOL is simulated the mirror way (sell, then
// reduce-only buy), because a reduce-only sell would have no long to reduce.
await step("round trip in one transaction: open 1 lot, close it reduce-only", tradeActor, async a => {
  const short = BigInt(tradeActor.solBaseLots) < 0n, open = short ? "sell" : "buy", close = short ? "buy" : "sell";
  const o = await px.orderInstruction({ authority: a, market: "SOL", side: open, type: "market", lots: 1 });
  const c = await px.orderInstruction({ authority: a, market: "SOL", side: close, type: "market", lots: 1, reduceOnly: true });
  return { instructions: [o.instruction, c.instruction], cuLimit: 1400000,
    meta: { open, close: `${close} reduce-only`, actorSolBaseLotsBefore: tradeActor.solBaseLots,
      note: "market orders are all-or-nothing IOC; a reduce-only order that would add exposure is refused on chain (0x600c OrderReduceOnlyIncreaseExposure)" } };
});
// 4. close the actor's whole real position in one market (reduce-only, fresh snapshot)
await step("close a whole open position (reduce-only, fresh snapshot)", closeActor, async a => {
  const st = await px.traderStatus(a);
  const p = st.positions.find(x => x.market === "SOL") || st.positions[0];
  if (!p) throw new Error("trade actor has no open position");
  const o = await px.closeInstruction({ authority: a, market: p.market });
  return { instructions: [o.instruction], cuLimit: 1400000, meta: { market: o.market, side: o.side, baseUnits: o.baseUnits, notionalUsd: o.notionalUsd } };
});
// 5. desk ticket: limit and post-only, 5% away from mid so they rest on the book
const mark = (await (await import("../../desk/main/chains/phoenix.mjs")).price("SOL"));
await step("limit buy SOL-PERP 1 lot at mark -5% (desk ticket)", tradeActor, async a => {
  const o = await px.orderInstruction({ authority: a, market: "SOL", side: "buy", type: "limit", lots: 1, price: +(mark * 0.95).toFixed(2) });
  return { instructions: [o.instruction], cuLimit: 1400000, meta: { limitPrice: o.limitPrice } };
});
await step("post-only sell SOL-PERP 1 lot at mark +5% (desk ticket)", tradeActor, async a => {
  const o = await px.orderInstruction({ authority: a, market: "SOL", side: "sell", type: "post", lots: 1, price: +(mark * 1.05).toFixed(2) });
  return { instructions: [o.instruction], cuLimit: 1400000, meta: { limitPrice: o.limitPrice } };
});
// 6. withdraw $10 (PhUSD -> Ember -> USDC back to the wallet)
await step("withdraw $10 to USDC", tradeActor, async a => ({ instructions: await px.withdrawInstructions({ authority: a, usd: 10 }), meta: { usd: 10 } }));

out.finished = new Date().toISOString();
out.summary = { passed: out.steps.filter(s => s.ok).length, total: out.steps.length };
await mkdir(new URL("../../docs/proof/", import.meta.url), { recursive: true });
await writeFile(new URL("../../docs/proof/phoenix-sim.json", import.meta.url), JSON.stringify(out, null, 2) + "\n");
console.log(`${out.summary.passed}/${out.summary.total} simulated OK -> docs/proof/phoenix-sim.json`);
