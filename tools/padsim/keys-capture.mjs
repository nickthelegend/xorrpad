#!/usr/bin/env node
// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * keys-capture — press every key on the pad, in order, against a real desk, and
 * film what the pad's screen draws and what its speaker plays.
 *
 *   make -C tools/uipreview keyframes      (done for you if missing)
 *   node tools/padsim/keys-capture.mjs [--out docs/screens/keys] [--no-video] [--one-x]
 *                                      [--receipt-replay docs/proof/localfork-trades.json]
 *
 * The desk is the real server (createServer) on loopback with an isolated memory
 * and no wallet; the pad is PadSimulatorV2 on the encrypted link, so every key
 * goes pad -> padlink -> POST /key -> pad-keys.mjs and back exactly as the
 * hardware's does. Every record the desk sends the pad is fed to the firmware's
 * own ui.h + presentation.h (tools/uipreview/keyframes) on a virtual 30 fps
 * clock. Earcons come from the firmware's table. Answers are whatever the desk
 * really said: a missing wallet or provider shows up as its Setup required line.
 *
 * Writes <out>/NN-<key>.png (one still per key, mid-animation, 2x), keys-tour.mp4
 * (640x480 frames shown at 960x720 with the earcons) and manifest.json; with
 * --one-x, each still also at the panel's own 320x240 in <out>/1x/. No key here
 * fills a trade (there is no wallet), so --receipt-replay shows the receipt
 * screen from a recorded fill instead: the first signature in that proof file,
 * sent as the receipt record the desk sends (explorer URL from the desk's own
 * explorerTx), saved as receipt-replay.png and named so in the manifest; the
 * resting positions page follows as positions-resting.png.
 */
import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { mkdtemp, mkdir, rm, readFile, writeFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { parseEarcons, renderEarcon } from "../../desk/renderer/ui/earcons.mjs";
import { wav } from "../earcons/generate.mjs";
import { PadSimulatorV2, AGENT_KEYS } from "./v2.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const args = process.argv.slice(2);
const outDir = path.resolve(args.includes("--out") ? args[args.indexOf("--out") + 1] : path.join(root, "docs/screens/keys"));
const video = !args.includes("--no-video"), oneX = args.includes("--one-x");
const receiptReplay = args.includes("--receipt-replay") ? path.resolve(args[args.indexOf("--receipt-replay") + 1]) : null;
let replayed = null;
const FPS = 30, FRAME_MS = Math.round(1000 / FPS);
const haveFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;

// Agent orb colours, as firmware/xorrpad/logic/key-anim.h agentTint() draws them.
const rgb565 = (rgb) => ((rgb >> 8) & 0xf800) | ((rgb >> 5) & 0x07e0) | ((rgb >> 3) & 0x001f);
const TINT = { momentum: 0x5b93ff, grid: 0xc79bff, dca: 0xf0be55, risk: 0xb58cff, yield: 0xc8f53c, rebalance: 0x5ad9e8 };

const keyframesBin = path.join(root, "tools/uipreview/keyframes");
if (!existsSync(keyframesBin)) {
  const made = spawnSync("make", ["-C", path.join(root, "tools/uipreview"), "keyframes"], { stdio: "inherit" });
  if (made.status !== 0) throw Error("Setup required: build tools/uipreview/keyframes (Adafruit_GFX + ArduinoJson in ~/Documents/Arduino/libraries)");
}

const work = await mkdtemp(path.join(tmpdir(), "xorr-keys-film-"));
process.env.PAD_TOKEN = "keys-capture-" + process.pid;
process.env.XORR_USER_DATA = work;
for (const k of ["SOLANA_ADDRESS", "PHOENIX_AUTHORITY", "JUPPERPS_AUTHORITY"]) delete process.env[k];
const { createServer } = await import("../../desk/main/server.mjs");
const { Memory } = await import("../../desk/main/memory.mjs");
const { stopPadBots } = await import("../../desk/main/pad-keys.mjs");
const table = parseEarcons(await readFile(path.join(root, "firmware/xorrpad/logic/earcons-table.h"), "utf8"));

const mem = new Memory({ db: path.join(work, "memory.db") }), server = createServer(mem);
const pad = new PadSimulatorV2({ device: "keys-film", serial: true, stateFile: path.join(work, "pad-public.json") });
pad.firmware = "4.0.0";
const kf = spawn(keyframesBin, [], { stdio: ["pipe", "pipe", "inherit"] });
const kfAnswers = [];
createInterface({ input: kf.stdout }).on("line", (l) => kfAnswers.shift()?.(JSON.parse(l)));
const call = (cmd) => new Promise((resolve) => { kfAnswers.push(resolve); kf.stdin.write(JSON.stringify(cmd) + "\n"); });

let ffmpeg, frames = 0, t = 1000, inbox = [], errorShown = null;
const steps = [], sounds = [];
pad.on("message", (m) => inbox.push(m));
const until = async (fn, ms = 30000) => { for (let i = 0; i < ms / 20; i++) { if (fn()) return; await delay(20); } throw Error("capture condition timeout"); };

async function render(n, still) {
  for (let i = 0; i < n; i++) {
    t += FRAME_MS;
    for (const record of inbox.splice(0)) await call({ cmd: "record", record });
    await call({ cmd: "clock", millis: t });
    const file = path.join(work, "frame.png");
    const r = await call({ cmd: "render", out: file, scale: 2 });
    if (!r.ok) throw Error("keyframes: " + r.error);
    errorShown = r.error ?? null;
    if (ffmpeg) await new Promise((res) => ffmpeg.stdin.write(readFileSync(file), res));
    if (still && i === still.at) {
      const target = path.join(outDir, still.file);
      if (haveFfmpeg) { const c = spawnSync("ffmpeg", ["-v", "error", "-y", "-i", file, target]); if (c.status !== 0) throw Error("ffmpeg still failed"); }
      else await writeFile(target, await readFile(file));
      if (oneX) {
        await mkdir(path.join(outDir, "1x"), { recursive: true });
        const one = await call({ cmd: "render", out: path.join(outDir, "1x", still.file), scale: 1 });
        if (!one.ok) throw Error("keyframes: " + one.error);
      }
      still.view = r.view; still.anim = r.anim;
    }
    frames++;
  }
}

const result = (id) => pad.waitFor((m) => m.type === "result" && m.id === id, { timeout: 150000 });
function earcon(kind) { sounds.push({ frame: frames, kind }); }

/** One key: start its animation and earcon, send it, wait for the desk's answer, film it. */
async function press(n, name, { anim, tint = 0, value = -1, label, earconKind, send, frames: count = 30, stillAt = 8 }) {
  // On the pad, a key pressed over ACTION NEEDED only clears it (accessibility.h); press once more for real.
  let dismissed = null;
  if (errorShown && name !== "kill") { dismissed = errorShown; await call({ cmd: "wake" }); await render(8); }
  await call({ cmd: "anim", kind: anim, start: t + FRAME_MS, tint, value, label });
  if (earconKind) earcon(earconKind);
  const step = { n, key: name, anim, earcon: earconKind ?? null, ...(dismissed ? { dismissedFirst: dismissed } : {}) };
  if (send) {
    const id = await send();
    const answer = await result(id);
    step.ok = answer.ok; step.answer = answer.ok ? (answer.summary ?? "ok") : answer.error;
    if (answer.bot !== undefined) step.bot = answer.bot;
    await delay(300);   // let status/signal/scan records that follow the answer arrive
  }
  const still = { at: stillAt, file: `${String(n).padStart(2, "0")}-${name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.png` };
  await render(count, still);
  steps.push({ ...step, still: still.file, view: still.view });
  console.log(`  ${still.file.padEnd(28)} ${step.ok === false ? "refused: " : ""}${step.answer ?? ""}`);
}
async function hold(kind, ms, value) {
  const n = Math.round(ms / FRAME_MS);
  for (let i = 1; i <= n; i++) { await call({ cmd: "hold", [kind]: value(i / n) }); await render(1); }
  await call({ cmd: "hold", kill: 0, agent: 0 });
}

try {
  await mkdir(outDir, { recursive: true });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`, headers = { authorization: `Bearer ${process.env.PAD_TOKEN}`, "content-type": "application/json" };
  // The operator's first-run step (the desk seeds remembered limits), and a $5 size so nothing here is large.
  await fetch(base + "/memory/seed", { method: "POST", headers, body: "{}" });
  await fetch(base + "/size", { method: "POST", headers, body: JSON.stringify({ usd: 5 }) });
  await pad.listen(8715);
  const peer = server.padlink.attach(net.createConnection(8715, "127.0.0.1"), "usb");
  await until(() => peer.candidate); server.padlink.pair(pad.pairing); await until(() => peer.verified && pad.verified);
  // Let the desk send its first status and market pulse, as a pad sitting on the desk would have.
  await until(() => inbox.some((m) => m.type === "pulse"), 20000).catch(() => {});
  await delay(5500);
  if (video && haveFfmpeg) {
    ffmpeg = spawn("ffmpeg", ["-v", "error", "-y", "-f", "image2pipe", "-framerate", String(FPS), "-i", "-",
      "-vf", "scale=960:720:flags=neighbor", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20", path.join(work, "silent.mp4")], { stdio: ["pipe", "inherit", "inherit"] });
  }
  console.log("keys-capture: pressing every key against a live desk");
  const resting = { at: 19, file: "00-market-pulse.png" };
  await render(20, resting);   // the resting screen: market pulse, before any key
  let n = 1;

  // The knob: click into market mode, turn to the market in hand, back to size, one detent.
  await press(n++, "knob-click-market", { anim: "knob", value: 0, label: "MARKET", earconKind: null, frames: 14, stillAt: 4 });
  await press(n++, "knob-market-next", { anim: "knob", value: 1, label: "MARKET", earconKind: "tick", send: () => pad.knob("market", { delta: 1, sizeUsd: 5 }) });
  await press(n++, "knob-market-previous", { anim: "knob", value: -1, label: "MARKET", earconKind: "tick", send: () => pad.knob("market", { delta: -1, sizeUsd: 5 }) });
  for (const mode of ["LEVERAGE", "SLIPPAGE", "SIZE"]) await press(n++, `knob-click-${mode.toLowerCase()}`, { anim: "knob", value: 0, label: mode, frames: 10, stillAt: 4 });
  await press(n++, "knob-size", { anim: "knob", value: 1, label: "SIZE 6", earconKind: "tick", send: () => pad.knob("size", { value: 6, sizeUsd: 6 }) });

  // Agent keys: select and evaluate; a decision they raise is refused with ✗ so the next starts clean.
  for (const agent of AGENT_KEYS) {
    await press(n++, agent, { anim: "select", tint: rgb565(TINT[agent]), label: agent.toUpperCase(), earconKind: "select", send: () => pad.key(agent), frames: 40, stillAt: 24 });
    if (pad.signal?.state === "awaiting" && Date.now() < pad.signal.expiresAt)
      await press(n++, `${agent}-refuse`, { anim: "refuse", label: "NO / REFUSE", earconKind: "refuse", send: () => pad.key("no") });
  }
  // Hold an agent key: the ring fills, then the bot starts; hold again to stop it.
  for (const phase of ["on", "off"]) {
    await call({ cmd: "anim", kind: "none", start: t, tint: rgb565(TINT.momentum) });
    await hold("agent", 525, (p) => p);
    await press(n++, `momentum-hold-${phase}`, { anim: "bot_toggle", tint: rgb565(TINT.momentum), label: "MOMENTUM BOT", earconKind: "select", send: () => pad.hold("momentum"), frames: 36, stillAt: 20 });
    if (pad.signal?.state === "awaiting" && Date.now() < pad.signal.expiresAt)
      await press(n++, "momentum-bot-refuse", { anim: "refuse", label: "NO / REFUSE", earconKind: "refuse", send: () => pad.key("no") });
  }
  // BUY at the knob's size, refused with ✗; SELL, confirmed with ✓.
  await press(n++, "buy", { anim: "buy", label: "BUY", earconKind: "buy", send: () => pad.key("buy"), frames: 40 });
  if (pad.signal?.state === "awaiting") await press(n++, "no", { anim: "refuse", label: "NO / REFUSE", earconKind: "refuse", send: () => pad.key("no") });
  await press(n++, "sell", { anim: "sell", label: "SELL", earconKind: "sell", send: () => pad.key("sell"), frames: 40 });
  if (pad.signal?.state === "awaiting") await press(n++, "yes", { anim: "confirm", label: "CONFIRMED", earconKind: "accept", send: () => pad.key("yes", { heldMs: 800 }), frames: 45, stillAt: 9 });
  // SCAN runs the book; its card stays eight seconds, then the pad returns home.
  await press(n++, "scan", { anim: "scan", label: "SCAN", earconKind: "scan", send: () => pad.key("base"), frames: 60, stillAt: 14 });
  t += 8200;   // the first key on a live SCAN card only dismisses it (onKey), so let it time out
  if (pad.signal?.state === "awaiting" && Date.now() < pad.signal.expiresAt)
    await press(n++, "scan-refuse", { anim: "refuse", label: "NO / REFUSE", earconKind: "refuse", send: () => pad.key("no") });
  // PORTFOLIO: positions and P&L for the signing wallet.
  await press(n++, "portfolio", { anim: "portfolio", label: "PORTFOLIO", earconKind: "ledger", send: () => pad.key("portfolio"), frames: 50, stillAt: 10 });
  await call({ cmd: "dismiss" });
  if (receiptReplay) {
    const proof = JSON.parse(await readFile(receiptReplay, "utf8"));
    const trade = proof.trades?.find((x) => x.signature);
    if (!trade) throw Error("receipt-replay: no signature in " + receiptReplay);
    const { explorerTx } = await import("../../desk/main/localfork.mjs");
    const record = { type: "receipt", signalId: "replayed", signature: trade.signature, explorer: explorerTx(trade.signature, proof.cluster, proof.rpc) };
    await call({ cmd: "record", record });
    const still = { at: 9, file: "receipt-replay.png" };
    await render(10, still);
    replayed = { still: still.file, view: still.view, source: path.relative(root, receiptReplay), cluster: proof.cluster, at: proof.at, step: trade.step, signature: trade.signature,
      note: "A recorded fill replayed as the desk's receipt record; not a new trade." };
    console.log(`  ${still.file.padEnd(28)} replayed ${proof.cluster} fill ${trade.signature.slice(0, 8)}...`);
    t += 15100;   // the receipt card holds 15 s; let it close before the next key
    await render(1);
    // and the resting positions page, which the home screen alternates with every 6 s
    if (Math.floor(t / 6000) % 2 === 0) t += 6000 - (t % 6000);
    const positions = { at: 4, file: "positions-resting.png" };
    await render(5, positions);
    replayed.positions = { still: positions.file, view: positions.view, note: "the positions page the home screen alternates with, no key held" };
  }
  // MIC: hold, speak, release. The recording is real silence: nothing is invented, and the desk answers it.
  await call({ cmd: "listening", on: true });
  await press(n++, "mic-open", { anim: "mic_open", label: "MIC OPEN", earconKind: "mic_open", frames: 30, stillAt: 6 });
  await call({ cmd: "listening", on: false });
  await press(n++, "mic-close", { anim: "mic_close", label: "SENT TO AGENT", earconKind: "mic_close", send: () => pad.talk(Buffer.alloc(16000)), frames: 40, stillAt: 6 });
  // KILL: the ring fills over the full two-second hold, then the latch.
  earcon("kill_hold");
  await hold("kill", 2000, (p) => p);
  await call({ cmd: "latch" });
  await press(n++, "kill", { anim: "kill_done", label: "KILLED", earconKind: "kill", send: () => { const before = pad.history.length; pad.kill(2000); return pad.history[before]?.id ?? `${pad.device}:${pad.seq}`; }, frames: 50, stillAt: 34 });
  await render(20);
} finally {
  stopPadBots();
  server.padlink.close(); await pad.close(); await new Promise((r) => server.close(r)); mem.stop();
  kf.stdin.end();
  if (ffmpeg) { ffmpeg.stdin.end(); await new Promise((r) => ffmpeg.once("close", r)); }
}

// The earcons at the frames they were pressed, at the pad's default volume.
const rate = 16000, track = new Int16Array(Math.ceil((frames / FPS) * rate) + rate);
for (const { frame, kind } of sounds) {
  const pcm = renderEarcon(table[kind], 80), at = Math.round((frame / FPS) * rate);
  for (let i = 0; i < pcm.length && at + i < track.length; i++) track[at + i] = Math.max(-32768, Math.min(32767, track[at + i] + pcm[i]));
}
await writeFile(path.join(work, "earcons.wav"), wav(track, rate));
if (ffmpeg) {
  const mux = spawnSync("ffmpeg", ["-v", "error", "-y", "-i", path.join(work, "silent.mp4"), "-i", path.join(work, "earcons.wav"),
    "-c:v", "copy", "-c:a", "aac", "-b:a", "96k", "-shortest", path.join(outDir, "keys-tour.mp4")]);
  if (mux.status !== 0) throw Error("ffmpeg mux failed: " + mux.stderr);
}
await writeFile(path.join(outDir, "manifest.json"), JSON.stringify({
  renderer: "firmware/xorrpad/ui.h (LVGL 9.2) + presentation.h via tools/uipreview/keyframes, 2x RGB565" + (oneX ? "; 1x/ at 320x240" : ""),
  desk: "desk/main/server.mjs createServer on loopback, isolated memory, limits seeded with /memory/seed, no wallet",
  pad: "tools/padsim/v2.mjs PadSimulatorV2 over the encrypted serial link",
  provenance: "Every answer is the live desk's; quotes, history and scans come from live providers at capture time. No fill was executed: no wallet is configured, and the executor says so.",
  capturedAt: new Date().toISOString(), fps: FPS, frames, video: ffmpeg ? "keys-tour.mp4" : null,
  earcons: sounds.map((s) => ({ ...s, seconds: +(s.frame / FPS).toFixed(2) })), steps,
  resting: { still: "00-market-pulse.png", note: "the resting screen before the first key" },
  ...(replayed ? { receiptReplay: replayed } : {}),
}, null, 2) + "\n");
console.log(`keys-capture: ${steps.length} key steps, ${frames} frames -> ${outDir}`);
await rm(work, { recursive: true, force: true });
delete process.env.XORR_USER_DATA;
process.exit(0);
