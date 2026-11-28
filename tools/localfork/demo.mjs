// MIT · Copyright (c) 2026 Nivesh Gajengi
/** LOCAL FORK demo desk: XOR Desktop on :8710 with a paired pad simulator backed by the native
 * firmware signer. For filming and judging without a board. Run after tools/localfork/start.sh with
 * its env exported:
 *
 *   SIBYL_PY=$PWD/.venv/bin/python node tools/localfork/demo.mjs
 *
 * The simulated owner holds YES for 3.8 s on every grant or revoke the pad is shown (printed as
 * "padsim: held YES"); a real pad needs a person. The pad key is funded on the fork only. */
import path from "node:path";
import net from "node:net";
import { readFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(new URL("../../desk/package.json", import.meta.url));
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { getOrCreateAssociatedTokenAccount, mintTo } = require("@solana/spl-token");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");

const RPC = process.env.SOLANA_RPC, DIR = process.env.XORR_LOCALFORK_DIR;
if (process.env.XORR_LOCALFORK !== "1" || !RPC || !DIR || process.env.PMAMM_RPC !== RPC) {
  console.error("Setup required: run tools/localfork/start.sh and export the env line it prints"); process.exit(1);
}
// A fresh desk per run: the simulator's signing key lives only in RAM, so a grant from an earlier run
// could not be revoked by this one.
const { mkdtemp } = await import("node:fs/promises");
await mkdir(path.join(DIR, "demo-desk"), { recursive: true, mode: 0o700 });
const data = await mkdtemp(path.join(DIR, "demo-desk", "run-"));
process.env.XORR_USER_DATA = data;
process.env.PAD_TOKEN ||= "xorr-localfork-demo";
const { createServer } = await import("../../desk/main/server.mjs");
const { Memory } = await import("../../desk/main/memory.mjs");
const { SessionPadSimulator } = await import("../padsim/session.mjs");

const conn = new Connection(RPC, "confirmed");
const key = async f => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(path.join(DIR, "keys", f), "utf8"))));
const mem = new Memory({ db: path.join(data, "memory.db") }), server = createServer(mem);
await new Promise(r => server.listen(Number(process.env.PORT || 8710), "127.0.0.1", r));
const pad = new SessionPadSimulator({ device: "xorrpad-demo", sessionStateFile: path.join(data, "pad-accounting.json"), serial: true });
await pad.listen(8716);
const peer = server.padlink.attach(net.createConnection(8716, "127.0.0.1"), "usb");
for (let i = 0; i < 400 && !(peer.candidate || server.padlink.pendingPairings.has(pad.device)); i++) await new Promise(r => setTimeout(r, 25));
server.padlink.pair(pad.pairing);
for (let i = 0; i < 400 && !(peer.verified && pad.verified); i++) await new Promise(r => setTimeout(r, 25));
pad.on("session_review", () => setTimeout(async () => {
  const r = await pad.approveSign({ reviewed: true, heldMs: 3800 });
  console.log(`padsim: held YES 3.8 s on ${r.grant ? "the grant" : "a transaction"} -> ${r.ok ? "signed" : r.error}`);
}, 2500));

const owner = new PublicKey((await server.padlink.sessionStatus(pad.device)).publicKey);
const authority = await key("mint-authority.json"), trader = await key("trader.json");
if ((await conn.getBalance(owner)) < 1e9) await conn.confirmTransaction(await conn.requestAirdrop(owner, 2e9), "confirmed");
for (const mint of ["3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"]) {
  const a = await getOrCreateAssociatedTokenAccount(conn, authority, new PublicKey(mint), owner);
  await mintTo(conn, authority, new PublicKey(mint), a.address, authority, 50_000_000);
}
const pm = PmAmmClient.fromProvider(new AnchorProvider(conn, new Wallet(trader), { commitment: "confirmed" }), new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"), new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"));
for (const [name, bps] of [["SOL above 80 in 1h", 5600], ["BTC above 90k in 1h", 4300]])
  await pm.send.createMarket({ name, durationSecs: 3600, initialPriceBps: bps, depositUsdc: 100 });

console.log(`XOR Desktop (local fork): http://127.0.0.1:${server.address().port}/?token=${process.env.PAD_TOKEN}#autopilot`);
console.log(`pad owner ${owner.toBase58()} funded on the fork with 50 USDC + 50 mUSDC; Ctrl-C to stop`);
const stop = async () => { server.padlink.close(); server.signals.close(); await pad.close().catch(() => {}); server.closeAllConnections?.(); server.close(); mem.stop(); process.exit(0); };
process.on("SIGINT", stop); process.on("SIGTERM", stop);
void here;
