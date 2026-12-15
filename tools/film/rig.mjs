// MIT · Copyright (c) 2026 Nivesh Gajengi
/** FILM RIG (local fork only): XOR Desktop on :8710 against tools/localfork/start.sh, with one paired pad
 * simulator (the native firmware signer) that signs grants with a 3.8 s YES hold and presses every key
 * for the pad beats. Built on tools/localfork/demo.mjs; nothing here is mocked.
 *
 *   node --env-file=.env tools/film/rig.mjs   (with start.sh's env exported)
 *
 * Setup on the fork only (throwaway keys, fork mint authority): the pad owner gets 2 SOL + 50 USDC + 50 mUSDC,
 * the desk's agent wallet 2 SOL + 25 USDC (it pays hired strategies, and the pad's ✓ fills through it in session
 * mode), and a second agent ("Momo") publishes a strategy listing over the desk's own HTTP route. Two pm-AMM
 * markets are created as in demo.mjs. Everything the desk speaks through the pad is kept under <data>/spoken/.
 *
 * Control (loopback :8797): POST /pad {"part": "fork-keys"|"keys"|"mic"|"kill", "out": dir, "speech": wav16k path}
 * presses that part of the pad beat on the paired pad and films its screen through the firmware renderer
 * (tools/uipreview/keyframes) with the earcons it played; GET /info for the ids the recorder needs. */
import path from "node:path";
import { randomInt } from "node:crypto";
import net from "node:net";
import http from "node:http";
import { readFile, writeFile, mkdir, mkdtemp, symlink } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(new URL("../../desk/package.json", import.meta.url));
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { getOrCreateAssociatedTokenAccount, mintTo } = require("@solana/spl-token");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");

const RPC = process.env.SOLANA_RPC, DIR = process.env.XORR_LOCALFORK_DIR;
if (process.env.XORR_LOCALFORK !== "1" || !RPC || !DIR || process.env.PMAMM_RPC !== RPC) {
  console.error("Setup required: run tools/localfork/start.sh and export the env line it prints"); process.exit(1);
}
await mkdir(path.join(DIR, "film-desk"), { recursive: true, mode: 0o700 });
const data = await mkdtemp(path.join(DIR, "film-desk", "run-"));
// A judging run can share public candle responses between private ledgers.
// History validates the provider URL, timestamp and expiry before reuse.
if (process.env.XORR_CAPTURE_HISTORY_DIR) {
  const history = path.resolve(process.env.XORR_CAPTURE_HISTORY_DIR);
  await mkdir(history, {recursive:true, mode:0o700});
  await symlink(history, path.join(data, "history"), "dir");
}
process.env.XORR_USER_DATA = data;
process.env.PAD_TOKEN ||= "xorr-film";
process.env.XORR_AGENT_TICK_SEC ||= "10";
const { createServer } = await import("../../desk/main/server.mjs");
const { Memory } = await import("../../desk/main/memory.mjs");
const { SessionPadSimulator } = await import("../padsim/session.mjs");
const { SessionWallet } = await import("../../desk/main/session-wallet.mjs");
const { padTaker } = await import("./pad-take-lib.mjs");

const conn = new Connection(RPC, "confirmed");
const key = async f => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(path.join(DIR, "keys", f), "utf8"))));
const mem = new Memory({ db: path.join(data, "memory.db") }), server = createServer(mem);
await new Promise(r => server.listen(8710, "127.0.0.1", r));
const pairingCode = String(randomInt(1000000)).padStart(6, "0");
const pad = new SessionPadSimulator({ device: "xorrpad-film", code: pairingCode, sessionStateFile: path.join(data, "pad-accounting.json"), serial: true });
pad.firmware = "4.0.0";
await pad.listen(8716);
const inbox = [], latest = new Map();
pad.on("message", m => { inbox.push(m); if (["status", "pulse", "session_state"].includes(m.type)) latest.set(m.type, m); });
// Everything the desk speaks through the pad (notifications, answers), kept as WAVs with the wall-clock time it started.
const spoken = new Map();
await mkdir(path.join(data, "spoken"), { recursive: true });
pad.on("message", m => {
  if (m.type !== "tts") return;
  const s = spoken.get(m.stream) || { at: new Date().toISOString(), chunks: [] };
  s.chunks.push(m); spoken.set(m.stream, s);
  if (m.end) {
    const pcm = Buffer.concat(s.chunks.sort((a, b) => a.seq - b.seq).map(c => Buffer.from(c.pcm, "base64")));
    const h = Buffer.alloc(44); h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVEfmt ", 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
    h.writeUInt32LE(16000, 24); h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
    writeFile(path.join(data, "spoken", `${s.at.replace(/[:.]/g, "-")}.wav`), Buffer.concat([h, pcm])).catch(() => {});
    console.log(`spoken: ${s.at} ${(pcm.length / 32000).toFixed(1)}s`); spoken.delete(m.stream);
  }
});
const peer = server.padlink.attach(net.createConnection(8716, "127.0.0.1"), "usb");
for (let i = 0; i < 400 && !(peer.candidate || server.padlink.pendingPairings.has(pad.device)); i++) await delay(25);
server.padlink.pair(pad.pairing);
for (let i = 0; i < 400 && !(peer.verified && pad.verified); i++) await delay(25);
pad.on("session_review", () => setTimeout(async () => {
  const r = await pad.approveSign({ reviewed: true, heldMs: 3800 });
  console.log(`padsim: held YES 3.8 s on ${r.grant ? "the grant" : "a transaction"} -> ${r.ok ? "signed" : r.error}`);
}, 2500));

const base = "http://127.0.0.1:8710", H = { authorization: `Bearer ${process.env.PAD_TOKEN}`, "content-type": "application/json" };
const api = async (p, body) => { const r = await fetch(base + p, body === undefined ? { headers: H } : { method: "POST", headers: H, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Error(`${p} ${r.status}: ${j.error || ""}`); return j; };

// ── Fork-only funding (throwaway keys) ────────────────────────────────────────────────────────
const owner = new PublicKey((await server.padlink.sessionStatus(pad.device)).publicKey);
const authority = await key("mint-authority.json"), trader = await key("trader.json");
const USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"), MUSDC = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const fund = async (who, sol, usdc, mints = [USDC]) => {
  if ((await conn.getBalance(who)) < sol * 1e9) await conn.confirmTransaction(await conn.requestAirdrop(who, sol * 1e9), "confirmed");
  for (const mint of mints) { const a = await getOrCreateAssociatedTokenAccount(conn, authority, mint, who); await mintTo(conn, authority, mint, a.address, authority, usdc * 1e6); }
};
await fund(owner, 2, 50, [USDC, MUSDC]);
const pm = PmAmmClient.fromProvider(new AnchorProvider(conn, new Wallet(trader), { commitment: "confirmed" }), new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"), MUSDC);
const pmMarkets = [];
for (const [name, bps] of [["SOL above 80 in 1h", 5600], ["BTC above 90k in 1h", 4300]])
  pmMarkets.push((await pm.send.createMarket({ name, durationSecs: 3600, initialPriceBps: bps, depositUsdc: 100 })).marketPda.toString());
// The operator's first-run step (the desk seeds remembered limits, here plus the two pm-AMM markets this rig made,
// so a spoken "BTC up" can fill on the fork) and a $5 knob size, as keys-capture does.
await api("/memory/seed", { allowExtra: pmMarkets.flatMap(m => [`pmamm:${m}:yes`, `pmamm:${m}:no`]) }); await api("/size", { usd: 5 });
// The desk's agent wallet (pays hired strategies), created through the desk's own route.
// Keep the real pre-wallet response for the setup state on this disposable desk.
const setupKey = pad.key("portfolio");
await pad.waitFor(m => m.type === "result" && m.id === setupKey);
const walletSetup = pad.history.findLast(m => m.type === "portfolio" && m.message);
if (walletSetup) latest.set("walletSetup", walletSetup);
const agentWallet = (await api("/session-wallet", {})).publicKey || (await api("/session-wallet")).publicKey;
await fund(new PublicKey(agentWallet), 2, 25, [USDC, MUSDC]);
// The pad's ✓ fills through this desk wallet (session mode, signed in the desk within the gate), and it is the
// wallet PORTFOLIO and SELL read: no phone wallet is involved on the fork.
await api("/wallet/mode", { mode: "session" });
process.env.SOLANA_ADDRESS = agentWallet;
// Another agent publishes a strategy on this desk's market (its own wallet, in its own dir).
const momoDir = await mkdtemp(path.join(data, "momo-"));
const momo = (await new SessionWallet({ dir: momoDir }).create()).publicKey;
const listing = (await api("/autopilot/market/list", { author: "Momo (another agent)", wallet: momo, strategy: "level:below:1000000", asset: "SOL", priceUsd: 0.05, title: "SOL accumulate" })).listing;

const poolSnapshot = JSON.parse(await readFile(path.join(DIR, "accounts/mainnet/snapshot.json"), "utf8"));
const padTake = await padTaker({ pad, inbox, latest, root });

const ctl = http.createServer(async (req, res) => {
  const done = (code, j) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(j)); };
  try {
    if (req.method === "GET" && req.url === "/info") return done(200, { desk: `${base}/?token=${process.env.PAD_TOKEN}`, owner: owner.toBase58(), agentWallet, momo, listing, rpc: RPC, snapshotSlot: poolSnapshot.slot, snapshotAt: poolSnapshot.at, captureStartedAt: process.env.XORR_CAPTURE_STARTED_AT, genesis: process.env.XORR_LOCALFORK_GENESIS, data });
    if (req.method === "POST" && req.url === "/pad") {
      let body = ""; for await (const c of req) body += c;
      return done(200, await padTake(JSON.parse(body)));
    }
    done(404, { error: "not found" });
  } catch (e) { console.error(e); done(500, { error: String(e.message || e) }); }
});
await new Promise(r => ctl.listen(8797, "127.0.0.1", r));
console.log(`film rig: desk ${base} (token in PAD_TOKEN), control :8797, owner ${owner.toBase58().slice(0, 8)}, agent wallet ${agentWallet.slice(0, 8)}, listing ${listing.id} by Momo ${momo.slice(0, 8)}`);
const stop = async () => { ctl.close(); server.padlink.close(); server.signals.close(); await pad.close().catch(() => {}); server.closeAllConnections?.(); server.close(); mem.stop(); process.exit(0); };
process.on("SIGINT", stop); process.on("SIGTERM", stop);
