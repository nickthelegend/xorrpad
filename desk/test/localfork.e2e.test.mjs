// MIT · Copyright (c) 2026 Nivesh Gajengi
/** LOCAL FORK end to end: real pm-AMM program bytecode (cloned from devnet into a local validator),
 * real transactions, real fills. Nothing is mocked; nothing here is devnet or mainnet traction.
 *
 * Runs only when tools/localfork/start.sh is up and these are set (otherwise it skips):
 *   XORR_LOCALFORK=1  XORR_LOCALFORK_GENESIS=<local genesis>  PMAMM_RPC=http://127.0.0.1:8930
 *   XORR_LOCALFORK_DIR=<dir holding keys/trader.json and keys/mint-authority.json>
 *
 * Path covered: encrypted v2 pad key `pmamm:<market>:yes` → desk proposal with a live fork quote →
 * hold-YES on the pad → session wallet signs under the gate's one-shot permit → submitted →
 * confirmed → receipt on the pad. Then opt-in auto-accept (capped) fills a second proposal with no
 * key press, and a proposal over the cap is still held for a human.
 */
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
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");

const RPC = process.env.PMAMM_RPC, DIR = process.env.XORR_LOCALFORK_DIR;
const PROGRAM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const MUSDC = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const TOKEN = "localfork-e2e-test";
const key = async (f) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(path.join(DIR, "keys", f), "utf8"))));
const until = async (fn, ms = 20000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw Error("timeout"); await delay(20); } };

test("LOCAL FORK: pad YES and capped auto-accept both fill real pm-AMM trades through the session wallet", { timeout: 300000 }, async (t) => {
  if (process.env.XORR_LOCALFORK !== "1" || !RPC || !DIR) return t.skip("Setup required: tools/localfork/start.sh and its env");
  const conn = new Connection(RPC, "confirmed");
  try { if ((await conn.getGenesisHash()) !== process.env.XORR_LOCALFORK_GENESIS) return t.skip("local fork genesis mismatch"); }
  catch { return t.skip("Setup required: local fork validator not reachable"); }

  const dir = await mkdtemp(path.join(tmpdir(), "xorr-localfork-"));
  process.env.XORR_USER_DATA = dir; process.env.PAD_TOKEN = TOKEN; process.env.SOLANA_RPC = RPC;
  const { createServer, state } = await import("../main/server.mjs");
  const { Memory } = await import("../main/memory.mjs");
  const mem = new Memory({ db: path.join(dir, "memory.db") }), server = createServer(mem);
  const pad = new PadSimulatorV2({ device: "localfork-pad", serial: true });
  const headers = { authorization: "Bearer " + TOKEN, "content-type": "application/json" };
  if (process.env.LOCALFORK_DEBUG) pad.on("message", (m) => { if (["result", "error", "signal", "receipt", "signal_state"].includes(m.type)) console.log("pad<-", JSON.stringify(m).slice(0, 300)); });
  try {
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const origin = `http://127.0.0.1:${server.address().port}`;

    // 1. A market made with the real program (creator = throwaway local trader key).
    const trader = await key("trader.json"), authority = await key("mint-authority.json");
    const client = PmAmmClient.fromProvider(new AnchorProvider(conn, new Wallet(trader), { commitment: "confirmed" }), PROGRAM, MUSDC);
    const { marketPda } = await client.send.createMarket({ name: "SOL>=80 in 1h (local fork)", durationSecs: 3600, initialPriceBps: 5000, depositUsdc: 100 });
    const market = new PublicKey(marketPda);

    // 2. The desk's own agent/session wallet, funded on the fork only.
    const created = await server.executor.agentWalletIdentity({ create: true }); // the desk's own session wallet
    const owner = new PublicKey(created.address);
    await conn.confirmTransaction(await conn.requestAirdrop(owner, 2e9), "confirmed");
    const ata = await getOrCreateAssociatedTokenAccount(conn, authority, MUSDC, owner);
    await mintTo(conn, authority, MUSDC, ata.address, authority, 50_000_000);
    server.executor.setMode("session");

    // 3. Encrypted v2 pad, paired.
    await pad.listen(8728);
    const peer = server.padlink.attach(net.createConnection(8728, "127.0.0.1"), "usb");
    await until(() => peer.candidate || server.padlink.pendingPairings.has(pad.device));
    server.padlink.pair(pad.pairing); await until(() => peer.verified && pad.verified);

    const action = `pmamm:${market.toBase58()}:yes`;
    await mem.setReference("risk/limits", { allow: ["SOL", action], max_trade_usd: 10, max_day_usd: 50 });
    state.armed = true; state.sizeUsd = 2;
    server.padlink.setOptions({ holdThreshold: 0 });
    const yesMint = client.yesMint(market);
    const yesBalance = async () => Number((await conn.getParsedTokenAccountsByOwner(owner, { mint: yesMint })).value[0]?.account.data.parsed.info.tokenAmount.amount || 0);

    // 4. Manual: key -> live fork quote on the pad -> hold YES -> session signs -> confirmed receipt.
    const n0 = pad.history.length; pad.key(action);
    const signal = await pad.waitFor((m) => m.type === "signal" || m.type === "error", { after: n0, timeout: 90000 });
    assert.equal(signal.type, "signal", JSON.stringify(signal));
    assert.equal(signal.trusted.side, "yes");
    pad.pressConfirm(); await delay(820); pad.confirm();
    const receipt = await pad.waitFor((m) => m.type === "receipt", { after: n0, timeout: 120000 });
    const tx = await conn.getTransaction(receipt.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    assert.ok(tx && tx.meta.err === null, "fill confirmed on the local fork");
    assert.equal(receipt.cluster, "localfork");
    assert.match(receipt.explorer, /cluster=custom&customUrl=/);
    const afterManual = await yesBalance();
    assert.ok(afterManual > 0, "session wallet received YES shares");
    console.log(`LOCAL FORK fill 1 (pad YES): ${receipt.signature} YES=${afterManual / 1e6}`);

    // 5. Opt-in auto-accept for pm-AMM predictions, capped at $5: fills with no key press.
    // Auto-accepted trades are always spoken first, through local Chatterbox (CHATTERBOX_URL, default :8004);
    // warm the local model so its cold load doesn't outlive the 60 s signal.
    await fetch(new URL("/v1/audio/speech", process.env.CHATTERBOX_URL || "http://127.0.0.1:8004"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ input: "Auto-accepting.", response_format: "wav" }) }).catch(() => {});
    await fetch(origin + "/permissions", { method: "POST", headers, body: JSON.stringify({ autoAccept: { venues: { pmamm: true }, kinds: { predict: true } }, maxTradeUsd: 5, maxDayUsd: 20, alwaysAskAboveUsd: 5 }) });
    const n1 = pad.history.length; pad.key(action);
    const auto = await pad.waitFor((m) => m.type === "receipt", { after: n1, timeout: 120000 });
    assert.notEqual(auto.signature, receipt.signature);
    const tx2 = await conn.getTransaction(auto.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    assert.ok(tx2 && tx2.meta.err === null);
    assert.ok((await yesBalance()) > afterManual, "auto-accepted fill added YES shares");
    console.log(`LOCAL FORK fill 2 (auto-accept, capped): ${auto.signature}`);

    // 6. Over the $5 per-trade cap: refused by the permission gate, never signed or sent.
    state.sizeUsd = 8;
    const before = await yesBalance(), n2 = pad.history.length; pad.key(action);
    const refused = await pad.waitFor((m) => (m.type === "signal_state" && m.state === "refused") || m.type === "receipt", { after: n2, timeout: 90000 });
    assert.equal(refused.type, "signal_state", "no receipt for a proposal over the cap");
    assert.equal(refused.reason, "permissions.per_trade");
    await delay(3000);
    assert.equal(await yesBalance(), before, "nothing was filled over the cap");
  } catch (e) {
    for (const s of server.signals.list()) console.log("signal", s.id, s.state, s.ruleId || "", s.error || "");
    throw e;
  } finally {
    server.padlink.close(); server.signals.close(); await pad.close().catch(() => {});
    await new Promise((r) => server.close(r)); mem.stop(); await rm(dir, { recursive: true, force: true });
  }
});
