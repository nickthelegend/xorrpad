// MIT · Copyright (c) 2026 Nivesh Gajengi
/** LOCAL FORK open → read back → close, from the pad, through the session wallet. Nothing is mocked.
 *
 *   predictions  pm-AMM (real devnet program bytes): pad YES buys outcome shares; /pm/positions reads
 *                them back from the fork; the pad's `:close` key sells exactly the shares held.
 *   memes        Meteora DLMM (real mainnet program bytes + a mainnet snapshot of the BONK/USDC pool):
 *                pad BUY on Bonk; /portfolio reads the BONK balance back from the fork; pad SELL sells
 *                exactly the on-chain balance (never more than is held).
 *   perps        Phoenix and Jupiter Perps cannot run on a fork (see README): the router must refuse
 *                them with the reason instead of returning a quote that could never fill.
 *
 * Runs only with tools/localfork/start.sh up and its exported env (otherwise it skips). Every fill is
 * labelled `localfork`; none of this is devnet or mainnet traction.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { PadSimulatorV2 } from "../../tools/padsim/v2.mjs";

const require = createRequire(import.meta.url);
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { getOrCreateAssociatedTokenAccount, mintTo } = require("@solana/spl-token");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");

const RPC = process.env.PMAMM_RPC, DIR = process.env.XORR_LOCALFORK_DIR;
const PROGRAM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const MUSDC = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const BONK = new PublicKey("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
const TOKEN = "localfork-trade-test";
const key = async (f) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(path.join(DIR, "keys", f), "utf8"))));
const until = async (fn, ms = 20000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw Error("timeout"); await delay(20); } };

test("LOCAL FORK: predictions and memes open, read back and close from the pad; perps refuse with the reason", { timeout: 600000 }, async (t) => {
  if (process.env.XORR_LOCALFORK !== "1" || !RPC || !DIR || process.env.SOLANA_RPC !== RPC) return t.skip("Setup required: tools/localfork/start.sh and its env");
  const conn = new Connection(RPC, "confirmed");
  try { if ((await conn.getGenesisHash()) !== process.env.XORR_LOCALFORK_GENESIS) return t.skip("local fork genesis mismatch"); }
  catch { return t.skip("Setup required: local fork validator not reachable"); }

  const dir = await mkdtemp(path.join(tmpdir(), "xorr-localfork-trade-"));
  process.env.XORR_USER_DATA = dir; process.env.PAD_TOKEN = TOKEN;
  const { createServer, state } = await import("../main/server.mjs");
  const { Memory } = await import("../main/memory.mjs");
  const mem = new Memory({ db: path.join(dir, "memory.db") }), server = createServer(mem);
  const pad = new PadSimulatorV2({ device: "localfork-trade-pad", serial: true });
  const headers = { authorization: "Bearer " + TOKEN };
  const proof = [];
  if (process.env.LOCALFORK_DEBUG) pad.on("message", (m) => { if (["result", "error", "signal", "receipt", "signal_state"].includes(m.type)) console.log("pad<-", JSON.stringify(m).slice(0, 300)); });
  try {
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const get = async (p) => { const r = await fetch(origin + p, { headers }); const j = await r.json(); assert.ok(r.ok, `${p}: ${JSON.stringify(j)}`); return j; };

    // Session wallet funded on the fork only: SOL by airdrop, mUSDC and USDC by the local mint authority.
    const trader = await key("trader.json"), authority = await key("mint-authority.json");
    const owner = new PublicKey((await server.executor.agentWalletIdentity({ create: true })).address);
    await conn.confirmTransaction(await conn.requestAirdrop(owner, 2e9), "confirmed");
    for (const mint of [MUSDC, USDC]) {
      const ata = await getOrCreateAssociatedTokenAccount(conn, authority, mint, owner);
      await mintTo(conn, authority, mint, ata.address, authority, 50_000_000);
    }
    server.executor.setMode("session");

    const client = PmAmmClient.fromProvider(new AnchorProvider(conn, new Wallet(trader), { commitment: "confirmed" }), PROGRAM, MUSDC);
    const { marketPda } = await client.send.createMarket({ name: "SOL>=80 in 1h (local fork)", durationSecs: 3600, initialPriceBps: 5000, depositUsdc: 100 });
    const market = new PublicKey(marketPda), action = `pmamm:${market.toBase58()}:yes`;

    await pad.listen(8729);
    const peer = server.padlink.attach(net.createConnection(8729, "127.0.0.1"), "usb");
    await until(() => peer.candidate || server.padlink.pendingPairings.has(pad.device));
    server.padlink.pair(pad.pairing); await until(() => peer.verified && pad.verified);
    await mem.setReference("risk/limits", { allow: ["Bonk", action], max_trade_usd: 10, max_day_usd: 50 });
    state.armed = true; server.padlink.setOptions({ holdThreshold: 0 });

    const fill = async (label, press) => {
      const n = pad.history.length; await press();
      const signal = await pad.waitFor((m) => m.type === "signal" || m.type === "error", { after: n, timeout: 90000 });
      assert.equal(signal.type, "signal", `${label}: ${JSON.stringify(signal)}`);
      pad.pressConfirm(); await delay(820); pad.confirm();
      const receipt = await pad.waitFor((m) => m.type === "receipt", { after: n, timeout: 120000 });
      const tx = await conn.getTransaction(receipt.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      assert.ok(tx && tx.meta.err === null, `${label}: confirmed on the local fork`);
      assert.equal(receipt.cluster, "localfork");
      assert.match(receipt.explorer, /cluster=custom&customUrl=/);
      return { signal, receipt };
    };

    // ── Predictions: open, read back, close ──────────────────────────────────────────────
    state.sizeUsd = 2;
    const open = await fill("pm-AMM open", () => pad.key(action));
    assert.equal(open.signal.trusted.side, "yes");
    const held = (await get(`/pm/positions?owner=${owner.toBase58()}`)).positions.find((p) => p.market === market.toBase58());
    assert.ok(held && held.yes > 0, "read back: YES shares on /pm/positions");
    proof.push({ venue: "pm-AMM", step: "open (pad YES, $2)", signature: open.receipt.signature, readBack: `${held.yes} YES` });
    const close = await fill("pm-AMM close", () => pad.key(`${action}:close`));
    assert.equal(close.signal.trusted.side, "sell");
    const after = (await get(`/pm/positions?owner=${owner.toBase58()}`)).positions.find((p) => p.market === market.toBase58());
    assert.equal(after?.yes ?? 0, 0, "read back: every YES share sold");
    proof.push({ venue: "pm-AMM", step: "close (pad :close, all shares)", signature: close.receipt.signature, readBack: "0 YES" });

    // ── Memes: BONK on Meteora DLMM, open, read back, close ──────────────────────────────
    const bonk = async () => (await get("/portfolio")).balances[BONK.toBase58()]?.amount ?? (await get("/portfolio")).balances.Bonk?.amount ?? 0;
    await pad.key("Bonk"); await delay(300);
    state.sizeUsd = 2;
    const buy = await fill("BONK buy", () => pad.key("buy"));
    assert.equal(buy.signal.trusted.venue, "meteora", "fork routing chose the venue that can fill here");
    const bought = await bonk();
    assert.ok(bought > 0, "read back: BONK balance on /portfolio from the fork");
    proof.push({ venue: "Meteora DLMM", step: "open (pad BUY Bonk, $2 USDC)", signature: buy.receipt.signature, readBack: `${bought} BONK` });
    state.sizeUsd = 5; // more than is held: the sell is capped to the on-chain balance
    const sell = await fill("BONK sell", () => pad.key("sell"));
    assert.equal(await bonk(), 0, "read back: the whole BONK balance was sold, nothing more");
    proof.push({ venue: "Meteora DLMM", step: "close (pad SELL, capped to holdings)", signature: sell.receipt.signature, readBack: "0 BONK" });

    // ── Perps: refused on the fork with the exact reason, never quoted as fillable ───────
    const perp = await fetch(origin + "/route?kind=perp&market=SOL&side=long&size=2&leverage=2", { headers }).then((r) => r.json());
    assert.equal(perp.best, null);
    for (const v of ["phoenix", "jupperps"]) assert.match(perp.alternatives.find((a) => a.venue === v)?.error || "", /local fork/);

    await mkdir(new URL("../../docs/proof/", import.meta.url), { recursive: true });
    await writeFile(new URL("../../docs/proof/localfork-trades.json", import.meta.url),
      JSON.stringify({ cluster: "localfork", rpc: RPC, genesis: process.env.XORR_LOCALFORK_GENESIS, at: new Date().toISOString(), owner: owner.toBase58(), market: market.toBase58(), trades: proof }, null, 2) + "\n");
    for (const p of proof) console.log(`LOCAL FORK ${p.venue} ${p.step}: ${p.signature} -> ${p.readBack}`);
  } catch (e) {
    for (const s of server.signals.list()) console.log("signal", s.id, s.state, s.ruleId || "", s.error || "");
    throw e;
  } finally {
    server.padlink.close(); server.signals.close(); await pad.close().catch(() => {});
    await new Promise((r) => server.close(r)); mem.stop(); await rm(dir, { recursive: true, force: true });
  }
});
