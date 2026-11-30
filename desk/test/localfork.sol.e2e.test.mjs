// MIT · Copyright (c) 2026 Nivesh Gajengi
/** LOCAL FORK: SOL spot from the pad, through the session wallet. Nothing is mocked.
 *
 * The fork holds mainnet snapshots of the SOL/USDC Meteora DLMM pools the desk's spot path quotes
 * (tools/localfork/dump-mainnet.mjs, the top three by TVL from Meteora's API), with the real DLMM program.
 * The pad's BUY on SOL reaches a decision that names Meteora and its fee, ✓ fills it on the fork, /portfolio
 * reads the SOL back, memory remembers the position (RISK, GRID, PORTFOLIO read it), and SELL sells it (capped to
 * what the wallet holds; its base amount is kept when ✓ re-quotes it).
 *
 * Runs only with tools/localfork/start.sh up and its exported env (otherwise it skips). Every fill is
 * labelled `localfork`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { PadSimulatorV2 } from "../../tools/padsim/v2.mjs";

const require = createRequire(import.meta.url);
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { getOrCreateAssociatedTokenAccount, mintTo } = require("@solana/spl-token");

const RPC = process.env.SOLANA_RPC, DIR = process.env.XORR_LOCALFORK_DIR;
const USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TOKEN = "localfork-sol-test";
const key = async (f) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(path.join(DIR, "keys", f), "utf8"))));
const until = async (fn, ms = 20000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw Error("timeout"); await delay(20); } };

test("LOCAL FORK: pad BUY SOL fills on a mainnet-snapshot Meteora SOL/USDC pool, reads back and is remembered, SELL fills", { timeout: 600000 }, async (t) => {
  if (process.env.XORR_LOCALFORK !== "1" || !RPC || !DIR) return t.skip("Setup required: tools/localfork/start.sh and its env");
  const conn = new Connection(RPC, "confirmed");
  try { if ((await conn.getGenesisHash()) !== process.env.XORR_LOCALFORK_GENESIS) return t.skip("local fork genesis mismatch"); }
  catch { return t.skip("Setup required: local fork validator not reachable"); }
  const snapshot = JSON.parse(await readFile(path.join(DIR, "accounts/mainnet/snapshot.json"), "utf8"));
  if (!snapshot.solPools?.length) return t.skip("Setup required: restart tools/localfork/start.sh so it snapshots the SOL/USDC pools");
  for (const p of snapshot.solPools) assert.ok(await conn.getAccountInfo(new PublicKey(p.pool)), `SOL/USDC pool ${p.pool} loaded on the fork`);

  const dir = await mkdtemp(path.join(tmpdir(), "xorr-localfork-sol-"));
  process.env.XORR_USER_DATA = dir; process.env.PAD_TOKEN = TOKEN;
  const { createServer, state } = await import("../main/server.mjs");
  const { Memory } = await import("../main/memory.mjs");
  const mem = new Memory({ db: path.join(dir, "memory.db") }), server = createServer(mem);
  const pad = new PadSimulatorV2({ device: "localfork-sol-pad", serial: true });
  const headers = { authorization: "Bearer " + TOKEN };
  if (process.env.LOCALFORK_DEBUG) pad.on("message", (m) => { if (["result", "error", "signal", "receipt", "signal_state"].includes(m.type)) console.log("pad<-", JSON.stringify(m).slice(0, 400)); });
  try {
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const get = async (p) => { const r = await fetch(origin + p, { headers }); const j = await r.json(); assert.ok(r.ok, `${p}: ${JSON.stringify(j)}`); return j; };

    const authority = await key("mint-authority.json");
    const owner = new PublicKey((await server.executor.agentWalletIdentity({ create: true })).address);
    await conn.confirmTransaction(await conn.requestAirdrop(owner, 1e9), "confirmed");
    const ata = await getOrCreateAssociatedTokenAccount(conn, authority, USDC, owner);
    await mintTo(conn, authority, USDC, ata.address, authority, 20_000_000);
    server.executor.setMode("session");

    await pad.listen(8728);
    const peer = server.padlink.attach(net.createConnection(8728, "127.0.0.1"), "usb");
    await until(() => peer.candidate || server.padlink.pendingPairings.has(pad.device));
    server.padlink.pair(pad.pairing); await until(() => peer.verified && pad.verified);
    await mem.setReference("risk/limits", { allow: ["SOL"], max_trade_usd: 10, max_day_usd: 50 });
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
      return { signal, receipt };
    };
    const solHeld = async () => (await get("/portfolio")).balances.SOL?.amount ?? 0;

    await pad.key("SOL"); await delay(300);
    state.sizeUsd = 5;
    const before = await solHeld();
    const buy = await fill("SOL buy", () => pad.key("buy"));
    assert.equal(buy.signal.trusted.venue, "meteora", "fork routing chose the venue that can fill here");
    assert.ok(Number(buy.signal.trusted.fee) > 0, `the decision states Meteora's fee in USD: ${buy.signal.trusted.fee}`);
    const bought = await solHeld();
    assert.ok(bought > before, `read back: SOL on /portfolio went ${before} -> ${bought}`);
    console.log(`LOCAL FORK Meteora SOL/USDC buy $5: ${buy.receipt.signature} -> ${bought} SOL held`);
    const remembered = (await mem.recallBrief()).positions?.SOL;
    assert.ok(remembered?.qty > 0 && remembered.avg_entry_usd > 0, `the fill is remembered as a position: ${JSON.stringify(remembered)}`);

    state.sizeUsd = 5;
    const sell = await fill("SOL sell", () => pad.key("sell"));
    const after = await solHeld();
    assert.ok(after < bought, `read back: SOL sold, ${bought} -> ${after}`);
    console.log(`LOCAL FORK Meteora SOL/USDC sell: ${sell.receipt.signature} -> ${after} SOL held`);
    const left = (await mem.recallBrief()).positions?.SOL?.qty ?? 0;
    assert.ok(left < remembered.qty, `the sell reduces the remembered position: ${remembered.qty} -> ${left}`);
  } finally {
    server.padlink.close(); server.signals.close(); await pad.close().catch(() => {});
    await new Promise((r) => server.close(r)); mem.stop(); await rm(dir, { recursive: true, force: true });
  }
});
