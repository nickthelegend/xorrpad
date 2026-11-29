#!/usr/bin/env node
// MIT · Copyright (c) 2026 Nivesh Gajengi
/** FILM: the pad beat against a desk with live mainnet quotes (read-only) and no wallet, the same setup as
 * tools/padsim/keys-capture.mjs: the real server (createServer) on loopback with an isolated memory, limits seeded
 * with /memory/seed, a $5 knob size, and PadSimulatorV2 on the encrypted link. Nothing can fill: with no wallet the
 * executor answers ✓ with its Setup required line.
 *
 *   node tools/film/pad-take.mjs <outDir> [questionWav16k]
 *
 * Writes <outDir>/keys/ and, with a question WAV (16 kHz mono s16, 44-byte header), <outDir>/mic/: screen.mp4,
 * earcons.wav, manifest.json, stills, and mic/reply.wav (the desk's spoken answer). MIC needs Chatterbox on :8004. */
import path from "node:path";
import net from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const [outDir, question] = process.argv.slice(2);
if (!outDir) { console.error("usage: pad-take.mjs <outDir> [questionWav16k]"); process.exit(2); }
const root = fileURLToPath(new URL("../../", import.meta.url));
const work = await mkdtemp(path.join(tmpdir(), "xorr-pad-film-"));
process.env.PAD_TOKEN = "pad-film-" + process.pid;
process.env.XORR_USER_DATA = work;
for (const k of ["SOLANA_ADDRESS", "PHOENIX_AUTHORITY", "JUPPERPS_AUTHORITY", "SOLANA_RPC", "XORR_LOCALFORK"]) delete process.env[k];
const { createServer } = await import("../../desk/main/server.mjs");
const { Memory } = await import("../../desk/main/memory.mjs");
const { stopPadBots } = await import("../../desk/main/pad-keys.mjs");
const { PadSimulatorV2 } = await import("../padsim/v2.mjs");
const { padTaker } = await import("./pad-take-lib.mjs");

const mem = new Memory({ db: path.join(work, "memory.db") }), server = createServer(mem);
const pad = new PadSimulatorV2({ device: "xorrpad-film", serial: true, stateFile: path.join(work, "pad-public.json") });
pad.firmware = "4.0.0";
const inbox = [], latest = new Map();
pad.on("message", m => { inbox.push(m); if (["status", "pulse"].includes(m.type)) latest.set(m.type, m); });
const until = async (fn, ms = 30000) => { for (let i = 0; i < ms / 20; i++) { if (fn()) return; await delay(20); } throw Error("condition timeout"); };
try {
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`, headers = { authorization: `Bearer ${process.env.PAD_TOKEN}`, "content-type": "application/json" };
  await fetch(base + "/memory/seed", { method: "POST", headers, body: "{}" });
  await fetch(base + "/size", { method: "POST", headers, body: JSON.stringify({ usd: 5 }) });
  await pad.listen(8715);
  const peer = server.padlink.attach(net.createConnection(8715, "127.0.0.1"), "usb");
  await until(() => peer.candidate); server.padlink.pair(pad.pairing); await until(() => peer.verified && pad.verified);
  await until(() => inbox.some(m => m.type === "pulse"), 20000).catch(() => {});
  await delay(5500);
  const padTake = await padTaker({ pad, inbox, latest, root });
  const parts = (process.env.FILM_PARTS || "keys,mic").split(",");
  if (parts.includes("keys")) { console.log("pad-take: keys"); await padTake({ part: "keys", out: path.join(outDir, "keys") }); }
  if (question && parts.includes("mic")) { console.log("pad-take: mic"); await padTake({ part: "mic", out: path.join(outDir, "mic"), speech: question }); }
} finally {
  stopPadBots();
  server.padlink.close(); await pad.close(); await new Promise(r => server.close(r)); mem.stop();
  await rm(work, { recursive: true, force: true });
}
process.exit(0);
