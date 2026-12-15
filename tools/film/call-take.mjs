#!/usr/bin/env node
// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Strategy calls on the pad, end to end, filmed through the firmware's own renderer (tools/uipreview/keyframes).
 *
 * The real desk (createServer) pairs an encrypted CrewPadSimulator, follows the call feed (call-subscriber.mjs:
 * the hosted brain when XORR_BRAIN_URL answers, else XORR_CALLS=local, said in the log) and waits for REAL calls
 * from live CoinGecko prices. Each answer in --answers is given to the next call it can be given to:
 *   agree / fade  a SOL call (the Phoenix fork trades SOL): BUY ↑ or SELL ↓ -> the perp ticket at the preset ->
 *                 the clear-sign review, YES held 800 ms -> the fork's fill signature, read back from the fork
 *   skip          any call: ✗ -> journaled
 * Before the calls it films the home chart moving for --chart seconds (live CoinGecko ticks).
 *
 *   SOLANA_RPC=http://127.0.0.1:8750 XORR_PHOENIX_FORK_DIR=<fork dir> COINGECKO_API_KEY=… \
 *     node tools/film/call-take.mjs --out <dir> [--answers agree,skip,fade] [--chart 26] [--until <ISO>] [--proof docs/proof/x.json]
 *
 * Writes <out>/chart/ and <out>/call-<n>-<answer>/: screen.mp4 (1920x1080, the 2x panel centred), stills (2x),
 * manifest.json. Ports: desk 8755, pad link 8754 (the fork uses 8750-8753). */
import path from "node:path";
import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { mkdtemp, rm, mkdir, writeFile, readFile } from "node:fs/promises";
import { readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { wav } from "../earcons/generate.mjs";

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const out = path.resolve(arg("out", "")), answers = arg("answers", "agree,skip,fade").split(",").filter(Boolean), chartSec = Number(arg("chart", 26));
const until = Date.parse(arg("until", new Date(Date.now() + 90 * 60000).toISOString())), proofFile = arg("proof", null);
// --chart-warm <min>: film the chart only after the desk has streamed CoinGecko that long, so its 30-minute window is all
// live ticks rather than the 5-minute history it starts from (0 films it straight away).
const chartWarmMs = Number(arg("chart-warm", 0)) * 60000, startedAt = Date.now();
const deskPort = Number(arg("desk-port", 8755)), padPort = Number(arg("pad-port", 8754));
// --voice 01-long-sol,05-close-half,09-close-all [--kill]: spoken orders through the pad's MIC to the hosted brain, each ticket
// signed with YES held and filled on the fork; --kill then holds KILL for 2 s. WAVs (16 kHz mono) from --cmds <dir>.
const voiceIds = arg("voice", "") ? arg("voice", "").split(",") : [], killTake = process.argv.includes("--kill");
const cmdsDir = arg("cmds", "/Volumes/Extreme SSD/Projects/grokbot/films/xorrpad-dec15/cmds");
if (!arg("out")) { console.error("usage: call-take.mjs --out <dir> [--answers agree,skip,fade] [--chart 26] [--until ISO] [--proof file]"); process.exit(2); }
const root = fileURLToPath(new URL("../../", import.meta.url));
// --sim-only: no fork. Every call (SOL too) goes to the Jupiter Perps ticket, reviewed on the pad and simulated on mainnet;
// nothing is signed or sent. Needs XORR_MAINNET_RPC and the public simulation owner in JUPPERPS_AUTHORITY.
const simOnly = process.argv.includes("--sim-only");
if (simOnly) { delete process.env.XORR_PHOENIX_FORK_DIR; delete process.env.XORR_LOCALFORK; delete process.env.XORR_ALLOW_MAINNET; process.env.SOLANA_RPC = process.env.XORR_MAINNET_RPC || ""; }
for (const k of simOnly ? ["XORR_MAINNET_RPC", "JUPPERPS_AUTHORITY", "COINGECKO_API_KEY"] : ["SOLANA_RPC", "XORR_PHOENIX_FORK_DIR", "COINGECKO_API_KEY"]) if (!process.env[k]) { console.error(`Setup required: ${k}`); process.exit(2); }

// The call source: the hosted brain when its feed answers, else this desk's own scanner, said out loud.
if (!process.env.XORR_CALLS && process.env.XORR_BRAIN_URL) {
  try {
    const r = await fetch(process.env.XORR_BRAIN_URL.replace(/\/+$/, "") + "/v1/calls/latest", { headers: { authorization: `Bearer ${process.env.XORR_BRAIN_TOKEN || ""}` }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw Error(`HTTP ${r.status}`);
    process.env.XORR_CALLS = "brain";
  } catch (e) { console.log(`call-take: the brain's /v1/calls/latest failed (${e.message}); using XORR_CALLS=local`); process.env.XORR_CALLS = "local"; }
}
process.env.XORR_CALLS ||= "local";
console.log(`call-take: call source = ${process.env.XORR_CALLS === "local" ? "LOCAL CallScanner in this desk (CoinGecko)" : process.env.XORR_BRAIN_URL}`);

const { Connection, Keypair, PublicKey, Transaction, TransactionInstruction, ComputeBudgetProgram } = (await import("../../desk/node_modules/@solana/web3.js/lib/index.cjs.js")).default;
const rpc = process.env.SOLANA_RPC, c = new Connection(rpc, "confirmed");
let dir = null, data = null, meta = {}, flows = null;
if (!simOnly) {
process.env.XORR_LOCALFORK_GENESIS = await c.getGenesisHash();
const { isLocalForkGenesis } = await import("../../desk/main/localfork.mjs");
if (!isLocalForkGenesis(process.env.XORR_LOCALFORK_GENESIS, rpc)) throw Error("SOLANA_RPC is not a local fork");
dir = process.env.XORR_PHOENIX_FORK_DIR; data = name => JSON.parse(readFileSync(path.join(dir, name + ".json"), "utf8"));
meta = data("meta"); flows = data("flows");
// The fork's Phoenix trader: register and deposit 45 USDC once (as desk/test/pad-perp-fork.test.mjs does).
if (!(await c.getAccountInfo(new PublicKey(meta.traderPda)))) {
  const trader = Keypair.fromSecretKey(Uint8Array.from(data("trader"))), onboarder = Keypair.fromSecretKey(Uint8Array.from(data("onboarder")));
  for (const who of [trader, onboarder]) await c.confirmTransaction(await c.requestAirdrop(who.publicKey, 2e9), "confirmed");
  for (const ix of flows.deposit) { const b = Buffer.from(ix.data, "base64"); if (b.length === 16) { b.writeBigUInt64LE(45000000n, 8); ix.data = b.toString("base64"); } }
  for (const [flow, signers] of [[flows.register, [trader, onboarder]], [flows.deposit, [trader]]]) {
    const tx = new Transaction({ feePayer: trader.publicKey, ...await c.getLatestBlockhash() }).add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1000000 }),
      ...flow.map(i => new TransactionInstruction({ programId: new PublicKey(i.programId), data: Buffer.from(i.data, "base64"), keys: i.keys.map(k => ({ ...k, pubkey: new PublicKey(k.pubkey) })) })));
    tx.sign(...signers);
    const sig = await c.sendRawTransaction(tx.serialize());
    if ((await c.confirmTransaction(sig, "confirmed")).value.err) throw Error("fork trader setup failed");
    console.log(`call-take: fork trader ${flow === flows.register ? "registered" : "funded"} ${sig}`);
  }
}
}

const work = await mkdtemp(path.join(tmpdir(), "xorr-call-take-"));
process.env.PAD_TOKEN = "call-take-" + process.pid; process.env.XORR_USER_DATA = work;
const { createServer } = await import("../../desk/main/server.mjs");
const { Memory } = await import("../../desk/main/memory.mjs");
const { CrewPadSimulator } = await import("../padsim/crew.mjs");
const mem = new Memory({ db: path.join(work, "memory.db") }), server = createServer(mem);
// --sim-only uses the session pad (the native session driver reviews a simulation request, as in
// desk/test/pad-jupiter-sim.test.mjs); the fork run uses the crew pad (the native crew driver co-signs Phoenix orders).
const { SessionPadSimulator } = await import("../padsim/session.mjs");
const { base58 } = await import("../../desk/main/pad-v2.mjs");
const pad = simOnly ? new SessionPadSimulator({ device: "xorrpad-calls", serial: true, sessionStateFile: path.join(work, "pad-session") })
  : new CrewPadSimulator({ device: "xorrpad-calls", serial: true });
// The crew pad has no session wallet. It answers the desk's session-status read with no venue key, so a Jupiter Perps
// ticket uses the public simulation owner (JUPPERPS_AUTHORITY, as in desk/test/pad-jupiter-sim.test.mjs). Nothing signs.
if (!simOnly) pad.on("message", m => { if (m?.type === "session_status") pad.send({ type: "session_state", requestId: m.requestId, ok: true, configured: false }); });
pad.firmware = "4.0.0";
const inbox = [], seen = [];
pad.on("message", m => { inbox.push(m); seen.push({ at: Date.now(), m }); });
const until_ = async (fn, ms = 30000) => { for (let i = 0; i < ms / 20; i++) { const v = fn(); if (v) return v; await delay(20); } throw Error("condition timeout"); };

// ---- the renderer: one keyframes process for the whole session, its clock = real time since start ----
const kf = spawn(path.join(root, "tools/uipreview/keyframes"), [], { stdio: ["pipe", "pipe", "inherit"] }), replies = [];
createInterface({ input: kf.stdout }).on("line", l => replies.shift()?.(JSON.parse(l)));
const call = cmd => new Promise(res => { replies.push(res); kf.stdin.write(JSON.stringify(cmd) + "\n"); });
const t0 = Date.now(), now = () => 1000 + (Date.now() - t0);
const frameFile = path.join(work, "frame.png");
let chartOnly = false; // the chart take: calls wait in `seen` for the call takes
async function feed() {
  await call({ cmd: "clock", millis: now() });
  for (const r of inbox.splice(0)) if (r.type !== "tts" && !(chartOnly && r.type === "hardware" && r.page === "call")) await call({ cmd: "record", record: r });
}
/** A segment: real-time frames at 30 fps into <dir>/screen.mp4 (1920x1080), with named 2x stills. */
function segment(dir) {
  const ff = spawn("ffmpeg", ["-v", "error", "-y", "-f", "image2pipe", "-framerate", "30", "-i", "-", "-vf", "scale=1440:1080:flags=neighbor,pad=1920:1080:240:0:black",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "14", path.join(dir, "screen.mp4")], { stdio: ["pipe", "inherit", "inherit"] });
  let frames = 0; const stills = [], marks = [];
  return {
    frames: () => frames, stills, marks,
    mark(name, extra = {}) { marks.push({ name, frame: frames, seconds: +(frames / 30).toFixed(2), at: new Date().toISOString(), ...extra }); console.log(`  ${path.basename(dir)} ${(frames / 30).toFixed(1)}s ${name}`); },
    async frame(still) {
      const t1 = Date.now();
      await feed();
      const r = await call({ cmd: "render", out: frameFile, scale: 2 });
      if (!r.ok) throw Error("keyframes: " + r.error);
      await new Promise(res => ff.stdin.write(readFileSync(frameFile), () => res()));
      if (still) { spawnSync("ffmpeg", ["-v", "error", "-y", "-i", frameFile, path.join(dir, still)]); stills.push({ file: still, frame: frames, view: r.view, price: r.price }); }
      frames++;
      await delay(Math.max(0, 33 - (Date.now() - t1)));
      return r;
    },
    async run(seconds, still) { let r; const n = Math.round(seconds * 30); for (let i = 0; i < n; i++) r = await this.frame(still && i === Math.min(n - 1, 15) ? still : null); return r; },
    async until(fn, maxSeconds) { for (let i = 0; i < maxSeconds * 30; i++) { const v = fn(); if (v) return v; await this.frame(); } return null; },
    async close() { ff.stdin.end(); await new Promise(r => ff.once("close", r)); },
  };
}

const proof = { at: new Date().toISOString(), network: simOnly ? "no fork: Jupiter Perps mainnet simulation, nothing sent" : "local fork (Phoenix, mainnet state)", rpc: simOnly ? "mainnet RPC (XORR_MAINNET_RPC, read and simulate only)" : rpc, genesis: process.env.XORR_LOCALFORK_GENESIS,
  forkedFromSlot: meta.forkedFromSlot, callSource: process.env.XORR_CALLS === "local" ? "local CallScanner (CoinGecko WebSocket + REST) in the desk" : process.env.XORR_BRAIN_URL,
  chart: null, calls: [], unanswered: [] };
try {
  await new Promise(r => server.listen(deskPort, "127.0.0.1", r));
  const base = `http://127.0.0.1:${deskPort}`, headers = { authorization: `Bearer ${process.env.PAD_TOKEN}`, "content-type": "application/json" };
  // The owner's remembered limits for this rehearsal: perps up to 5x on SOL / BTC / ETH, $25 a trade (decide() reads them).
  const limits = { max_trade_usd: 25, max_day_usd: 100, max_leverage: 5, allow: ["SOL", "BTC", "ETH", "USDC"] };
  await fetch(base + "/memory/seed", { method: "POST", headers, body: JSON.stringify({ limits }) });
  proof.limits = limits;
  await pad.listen(padPort);
  const peer = server.padlink.attach(net.createConnection(padPort, "127.0.0.1"), "usb");
  await until_(() => peer.candidate || server.padlink.pendingPairings.has(pad.device)); server.padlink.pair(pad.pairing);
  await until_(() => peer.verified && pad.verified);
  console.log("call-take: pad paired; waiting for the live chart");
  // Voice takes start at once (the fork's Phoenix quotes are freshest right after it starts); the others wait for the live chart.
  if (!(voiceIds.length && !chartSec)) {
  await until_(() => seen.some(s => s.m.type === "tick" && s.m.closes?.length), 60000);
  await until_(() => seen.some(s => s.m.type === "pulse" && s.m.live === true), 30000).catch(() => console.log("call-take: no live pulse yet"));
  }
  await mkdir(out, { recursive: true });

  // (b) the home chart moving: real time, live CoinGecko ticks at ~1 Hz, the window rolling every 15 s.
  let chartDone = false;
  const recordChart = async () => { chartDone = true;
    const stream = server.callDesk.prices?.status?.() || null;
    const d = path.join(out, "chart"); await mkdir(d, { recursive: true }); const s = segment(d); chartOnly = true;
    await call({ cmd: "record", record: { type: "hardware", page: "" } });
    const from = seen.length; s.mark("start");
    await s.run(0.6, "01-home-live.png");
    const prices = [];
    for (let i = 0; i < chartSec * 30; i++) { const r = await s.frame(i === chartSec * 30 - 1 ? "02-home-live-end.png" : null); if (i % 30 === 0) prices.push(r.price); }
    s.mark("end"); await s.close(); chartOnly = false;
    const ticks = seen.slice(from).filter(x => x.m.type === "tick").map(x => ({ at: new Date(x.at).toISOString(), market: x.m.market, price: x.m.price, closes: x.m.closes?.length || 0, roll: x.m.roll === true }));
    proof.chart = { seconds: chartSec, market: ticks[0]?.market, ticks: ticks.length, distinctPrices: new Set(ticks.map(t => t.price)).size, renderedPricePerSecond: prices, first: ticks[0], last: ticks.at(-1), source: "CoinGecko" };
    await writeFile(path.join(d, "manifest.json"), JSON.stringify({ part: "chart", fps: 30, frames: s.frames(), marks: s.marks, stills: s.stills, ticks }, null, 2) + "\n");
    console.log(`call-take: chart ${ticks.length} ticks, ${proof.chart.distinctPrices} distinct prices`);
    proof.chart.warmMinutes = +((Date.now() - startedAt) / 60000).toFixed(1); proof.chart.stream = stream;
  };
  if (!chartSec) chartDone = true;
  else if (!chartWarmMs) await recordChart();
  else console.log(`call-take: chart after ${chartWarmMs / 60000} min of live CoinGecko (${new Date(startedAt + chartWarmMs).toISOString()})`);

  // ---- voice takes: hold MIC, the utterance goes to the hosted brain on release, its intent becomes a ticket on the pad ----
  if (voiceIds.length || killTake) {
    const turns = [], events = [];
    server.signals.on("event", e => { if (e.type === "brain_turn") turns.push({ at: Date.now(), ...e }); if (["kill", "kill_sync", "killed", "pad_kill"].includes(e.type) || /kill/i.test(e.type)) events.push({ at: Date.now(), type: e.type }); });
    const { wavToPadPcm } = await import("../../desk/main/pad-pcm.mjs");
    proof.voice = [];
    const speechAfter = async (fromIdx, d) => {
      const firstTts = await (async () => { for (let i = 0; i < 240; i++) { const x = seen.slice(fromIdx).find(y => y.m.type === "tts"); if (x) return x; await delay(500); } return null; })();
      if (!firstTts) return { error: (seen.slice(fromIdx).find(y => y.m.type === "reply" || y.m.type === "error")?.m?.text) || "no speech from the desk within 120 s" };
      for (let i = 0; i < 240 && !seen.some(y => y.m.type === "tts" && y.m.stream === firstTts.m.stream && y.m.end); i++) await delay(500);
      const chunks = seen.filter(y => y.m.type === "tts" && y.m.stream === firstTts.m.stream).sort((a, b) => a.m.seq - b.m.seq);
      const buf = Buffer.concat(chunks.map(y => Buffer.from(y.m.pcm || "", "base64")));
      if (buf.length) await writeFile(path.join(d, "speech.wav"), wav(new Int16Array(buf.buffer, buf.byteOffset, buf.length >> 1), 16000));
      return { stream: firstTts.m.stream, firstChunkAfterReleaseMs: firstTts.at - seen[fromIdx]?.at, seconds: +(buf.length / 32000).toFixed(2), complete: chunks.some(y => y.m.end), file: buf.length ? "speech.wav" : null };
    };
    let n = 0;
    for (const id of voiceIds) {
      n++;
      const d = path.join(out, `voice-${n}-${id.replace(/^\d+-/, "")}`); await mkdir(d, { recursive: true }); const s = segment(d);
      const pcm = wavToPadPcm(await readFile(path.join(cmdsDir, id + ".wav"))), secs = pcm.length / 32000;
      const step = { take: path.basename(d), wav: id + ".wav", audioSeconds: +secs.toFixed(2) };
      await s.run(1.0, "01-home.png");
      const turnFrom = turns.length;
      // The owner holds MIC and speaks: the pad shows Listening for as long as the phrase lasts. The desk (brain mode)
      // buffers the pad's PCM and sends the utterance to the hosted brain when MIC is released, so it is sent then.
      await call({ cmd: "anim", kind: "mic", start: now(), tint: 0, value: -1, label: "MIC" });
      await call({ cmd: "listening", on: true }); s.mark("MIC held (listening)", { wav: id + ".wav" });
      await s.run(Math.max(1.2, secs), "02-listening.png");
      await call({ cmd: "listening", on: false });
      const from = seen.length, tRel = Date.now();
      await pad.talk(pcm); s.mark("MIC released: the utterance goes to the hosted brain");
      let turn = await s.until(() => turns[turnFrom], 45);
      if (!turn) throw Error(`no brain turn for ${id}`);
      s.mark(`brain heard "${turn.transcript}" -> ${turn.intents.map(i => i.type).join(", ") || "nothing"}`);
      Object.assign(step, { transcript: turn.transcript, intents: turn.intents, results: turn.results, timings: turn.timings, brain: turn.brain && { host: turn.brain.host, state: turn.brain.state, rttMs: turn.brain.rttMs }, releaseToBrainTurnMs: turn.at - tRel });
      let next = await s.until(() => seen.slice(from).find(x => x.m.type === "hardware" && x.m.page === "perp" && x.m.id)?.m, 20);
      if (!next && existsSync(path.join(cmdsDir, "02-yes.wav")) && turn.results?.some(r => /yes|confirm/i.test(r.detail || ""))) {
        // The desk asked for a spoken confirm: say "Yes." the same way.
        const yesFrom = seen.length, tf = turns.length;
        await call({ cmd: "listening", on: true }); s.mark("MIC held: \"Yes.\""); const yes = wavToPadPcm(await readFile(path.join(cmdsDir, "02-yes.wav")));
        await s.run(Math.max(1.0, yes.length / 32000)); await call({ cmd: "listening", on: false }); await pad.talk(yes);
        turn = await s.until(() => turns[tf], 45); step.spokenConfirm = turn && { transcript: turn.transcript, intents: turn.intents, results: turn.results, timings: turn.timings };
        next = await s.until(() => seen.slice(yesFrom).find(x => x.m.type === "hardware" && x.m.page === "perp" && x.m.id)?.m, 20);
      }
      if (!next) { s.mark("no ticket: " + JSON.stringify(turn.results).slice(0, 200)); await s.run(3.0, "03-no-ticket.png"); }
      else {
        s.mark("ticket", { ticket: next.id }); await s.run(2.5, "03-ticket.png");
        const fromSign = seen.length; pad.review = null;
        pad.send({ type: "key", edge: "down", id: `voice-sign-${n}`, action: "desk:perp_sign", ticket: next.id });
        const review = await s.until(() => pad.review, 30);
        if (!review?.ok) throw Error("no clear-sign review: " + JSON.stringify(review));
        s.mark("review");
        const rows = review.reviewRows, sel = Math.max(0, rows.findIndex(r => r.startsWith("Desk quote:")));
        await call({ cmd: "review", rows, reviewed: true, heldMs: 0, selected: sel, localFork: true, remainingMs: review.remainingMs, fingerprint: review.fingerprint });
        await s.run(1.2, "04-review.png");
        for (let i = 1; i <= 114; i++) { await call({ cmd: "review", rows, reviewed: true, heldMs: Math.round(3800 * i / 114), selected: sel, localFork: true, remainingMs: review.remainingMs, fingerprint: review.fingerprint }); await s.frame(i === 80 ? "05-hold-yes.png" : null); }
        const approval = await pad.approveCrew({ reviewed: true, heldMs: 3800 });
        if (!approval.ok) throw Error("approval refused: " + approval.error);
        s.mark("YES held 3.8 s (approved)", { messageHash: approval.messageHash }); const tYes = Date.now();
        await call({ cmd: "review_done" });
        const fill = await s.until(() => seen.slice(fromSign).find(x => x.m.type === "hardware" && x.m.page !== "perp")?.m, 60);
        if (fill?.page !== "perp_fill") throw Error("no fill: " + JSON.stringify(fill));
        s.mark("FILLED", { signature: fill.signature });
        await s.run(3.0, "06-filled.png");
        const tx = await c.getTransaction(fill.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
        Object.assign(step, { ticket: { id: next.id, venue: next.venue, network: next.network, headline: next.headline, side: next.side, size: next.size, leverage: next.leverage, summary: next.summary },
          review: { rows: rows.length, heldMs: 3800, messageHash: approval.messageHash },
          fill: { signature: fill.signature, slot: tx?.slot, err: tx?.meta?.err ?? null, yesToFillMs: Date.now() - tYes, messageHashMatches: tx ? createHash("sha256").update(tx.transaction.message.serialize()).digest("hex") === approval.messageHash : null, headline: fill.headline } });
        inbox.length = 0; await call({ cmd: "record", record: { type: "hardware", page: "" } });
      }
      await s.run(1.0);
      await s.close();
      step.speech = await speechAfter(from, d);
      step.marks = s.marks; step.stills = s.stills.map(x => ({ ...x, file: path.relative(out, path.join(d, x.file)) }));
      await writeFile(path.join(d, "manifest.json"), JSON.stringify({ part: "voice", fps: 30, frames: s.frames(), ...step }, null, 2) + "\n");
      proof.voice.push(step);
      console.log(`call-take: voice ${id} "${step.transcript}" -> ${step.intents?.map(i => i.type).join(",")} ${step.fill ? "· " + step.fill.signature : ""}`);
    }
    if (killTake) {
      const d = path.join(out, `voice-${n + 1}-kill`); await mkdir(d, { recursive: true }); const s = segment(d);
      const pulse = [...seen].reverse().find(x => x.m.type === "pulse")?.m;
      const step = { take: path.basename(d), positionsBefore: pulse?.positions ?? null };
      await s.run(1.0, "01-home.png");
      const from = seen.length; s.mark("KILL held");
      for (let i = 1; i <= 60; i++) { await call({ cmd: "hold", kill: i / 60, agent: 0 }); await s.frame(i === 40 ? "02-kill-hold.png" : null); }
      await call({ cmd: "hold", kill: 0, agent: 0 }); await call({ cmd: "latch" });
      pad.kill(2000); s.mark("KILL latched after 2 s: the pad disarms locally, then tells the desk");
      await s.run(3.0, "03-killed.png");
      const deskSaw = await until_(() => seen.slice(from).find(x => /kill/.test(x.m.type)), 10000).catch(() => null);
      const status = await fetch(base + "/pad", { headers }).then(r => r.json()).catch(e => ({ error: e.message }));
      Object.assign(step, { deskReply: deskSaw?.m?.type ?? null, deskArmedAfter: status.armed ?? null, deskKilledAfter: server.padlink.killed?.has?.(pad.device) ?? null });
      await s.close();
      step.marks = s.marks; step.stills = s.stills.map(x => ({ ...x, file: path.relative(out, path.join(d, x.file)) }));
      await writeFile(path.join(d, "manifest.json"), JSON.stringify({ part: "kill", fps: 30, frames: s.frames(), ...step }, null, 2) + "\n");
      proof.voice.push(step); console.log(`call-take: kill · desk armed after: ${step.deskArmedAfter}`);
    }
  }

  const todo = [...answers], handled = new Set();
  let n = 0;
  while (todo.length && Date.now() < until) {
    // Wait (not filming) for a CALL page the desk sent that is still up on the pad.
    const open = () => seen.filter(x => x.m.type === "hardware" && x.m.page === "call" && !handled.has(x.m.id)).map(x => x.m)
      .filter(m => server.callDesk.calls.get(m.id)?.state === "shown" && Date.parse(server.callDesk.calls.get(m.id).expiresAt) - Date.now() > 20000).at(-1);
    let rec = null;
    while (Date.now() < until && !(rec = open())) { if (!chartDone && Date.now() - startedAt >= chartWarmMs) await recordChart(); await delay(250); }
    if (!rec) break;
    handled.add(rec.id);
    const callInfo = server.callDesk.calls.get(rec.id);
    // Every call takes the next answer: SOL fills on the Phoenix fork, BTC / ETH go to the Jupiter Perps ticket (mainnet simulation).
    const answer = todo[0];
    if (!answer) { console.log(`call-take: ${rec.headline} (${rec.symbol}) left to expire: the fork fills SOL only and ${todo.join("/")} remain`); proof.unanswered.push({ call: callInfo && server.callDesk.view(callInfo), why: "the fork trades SOL only; no skip left to give" }); continue; }
    todo.splice(todo.indexOf(answer), 1); n++;
    const d = path.join(out, `call-${n}-${answer}`); await mkdir(d, { recursive: true }); const s = segment(d);
    // Show the home screen a moment, then the CALL record lands (its countdown as it stands now).
    for (let i = inbox.length - 1; i >= 0; i--) if (inbox[i].type === "hardware" && inbox[i].page === "call") inbox.splice(i, 1);
    await s.run(1.0, "01-home.png");
    inbox.push({ ...rec, ttl: Math.round((Date.parse(callInfo.expiresAt) - Date.now()) / 1000) });
    s.mark("call arrives", { call: rec.id });
    await s.run(3.0, "02-call.png");
    const keyName = answer === "agree" ? "buy" : answer === "fade" ? "sell" : "refuse";
    await call({ cmd: "anim", kind: keyName, start: now(), tint: 0, value: -1, label: answer === "agree" ? "BUY" : answer === "fade" ? "SELL" : "NO / SKIP" });
    const from = seen.length;
    pad.send({ type: "key", edge: "down", id: `call-key-${n}`, action: `desk:call_${answer}`, ticket: rec.id });
    s.mark(`${keyName.toUpperCase()} pressed (desk:call_${answer})`);
    const next = await s.until(() => seen.slice(from).find(x => x.m.type === "hardware")?.m, 60);
    const step = { answer, key: keyName, call: callInfo && server.callDesk.view(callInfo), page: next?.page ?? null, headline: next?.headline, detail: next?.detail };
    if (answer === "skip") { await s.run(2.0, "03-skipped.png"); s.mark("skipped"); }
    else if (next?.page === "perp" && next.id) {
      s.mark("ticket", { ticket: next.id }); await s.run(2.5, "03-ticket.png");
      const fromSign = seen.length;
      pad.send({ type: "key", edge: "down", id: `call-sign-${n}`, action: "desk:perp_sign", ticket: next.id });
      let review = await s.until(() => pad.review, 30);
      if (simOnly && review?.reviewRows?.length && pad.request) {
        const h = createHash("sha256").update(Buffer.from(pad.request.message, "hex")).digest();
        review = { ...review, ok: true, messageHash: h.toString("hex"), fingerprint: base58(h).slice(0, 6), remainingMs: pad.request.remainingMs };
      }
      if (!review?.ok) throw Error("no clear-sign review: " + JSON.stringify(review));
      s.mark("review");
      const rows = review.reviewRows, sel = Math.max(0, rows.findIndex(r => r.startsWith("Desk quote:")));
      const sim = next.venue === "Jupiter Perps";
      await call({ cmd: "review", rows, reviewed: true, heldMs: 0, selected: sel, localFork: !sim, remainingMs: review.remainingMs, fingerprint: review.fingerprint });
      await s.run(1.5, "04-review.png");
      for (let i = 1; i <= 24; i++) { await call({ cmd: "review", rows, reviewed: true, heldMs: Math.round(3800 * i / 24), selected: sel, localFork: !sim, remainingMs: review.remainingMs, fingerprint: review.fingerprint }); await s.frame(i === 18 ? "05-hold-yes.png" : null); }
      let approval;
      if (sim) {
        // A simulation review: the native crew driver approves the reviewed message, and the pad answers clear_approval
        // (what the firmware sends for a review that signs nothing). The desk then simulates on mainnet and sends nothing.
        if (!simOnly) throw Error("a Jupiter simulation review needs --sim-only (the session pad)");
        await pad.approveReview({ reviewed: true, heldMs: 800 });   // the native session driver's clear_approve, then clear_approval
        pad.review = null; approval = { ok: true, messageHash: review.messageHash };
      } else approval = await pad.approveCrew({ reviewed: true, heldMs: 800 });
      if (!approval.ok) throw Error("approval refused: " + approval.error);
      s.mark("YES held 800 ms (approved)", { messageHash: approval.messageHash });
      await call({ cmd: "review_done" });
      const fill = await s.until(() => seen.slice(fromSign).find(x => x.m.type === "hardware" && x.m.page !== "perp")?.m, 60);
      if (sim) {
        if (fill?.headline !== "Request simulated") throw Error("no simulation: " + JSON.stringify(fill));
        const row = k => fill.rows?.find(r => r[0] === k)?.[1];
        s.mark("SIM: Request simulated (mainnet simulation · not sent)", { slot: row("Slot"), computeUnits: row("Compute units") });
        await s.run(3.0, "06-simulated.png");
        Object.assign(step, { ticket: { id: next.id, venue: next.venue, network: next.network, side: next.side, size: next.size, leverage: next.leverage, summary: next.summary, liquidation: next.liquidation },
          review: { rows, messageHash: approval.messageHash }, simulation: { label: "mainnet simulation · not sent", headline: fill.headline, slot: row("Slot"), computeUnits: row("Compute units"), transport: row("Transport"), owner: process.env.JUPPERPS_AUTHORITY, detail: fill.detail } });
        inbox.length = 0; await call({ cmd: "record", record: { type: "hardware", page: "" } });
      } else {
      if (fill?.page !== "perp_fill") throw Error("no fill: " + JSON.stringify(fill));
      s.mark("FILLED", { signature: fill.signature });
      await s.run(3.0, "06-filled.png");
      const tx = await c.getTransaction(fill.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
      Object.assign(step, { ticket: { id: next.id, venue: next.venue, network: next.network, side: next.side, size: next.size, leverage: next.leverage, summary: next.summary, liquidation: next.liquidation },
        review: { rows, messageHash: approval.messageHash }, fill: { signature: fill.signature, slot: tx?.slot, err: tx?.meta?.err ?? null, messageHashMatches: tx ? createHash("sha256").update(tx.transaction.message.serialize()).digest("hex") === approval.messageHash : false, inputs: fill.inputs, headline: fill.headline } });
      // Close the position again (the existing Close 100% ticket) so the next call starts flat.
      const menuFrom = seen.length;
      pad.send({ type: "key", edge: "down", id: `call-tools-${n}`, action: "desk:perp_tools", venue: "Phoenix", symbol: "SOL" });
      const menu = await until_(() => seen.slice(menuFrom).find(x => x.m.type === "hardware")?.m, 30000);
      const closeFrom = seen.length;
      pad.send({ type: "key", edge: "down", id: `call-close-${n}`, action: "desk:ticket_action", ticket: menu.id, command: "full" });
      const closeTicket = await until_(() => seen.slice(closeFrom).find(x => x.m.type === "hardware")?.m, 30000);
      if (closeTicket.id) {
        const closeSign = seen.length;
        pad.send({ type: "key", edge: "down", id: `call-close-sign-${n}`, action: "desk:perp_sign", ticket: closeTicket.id });
        await until_(() => pad.review, 30000); const ok = await pad.approveCrew({ reviewed: true, heldMs: 800 });
        const closed = await until_(() => seen.slice(closeSign).find(x => x.m.type === "hardware")?.m, 60000);
        step.closedAfter = { signature: closed.signature || null, page: closed.page, approved: ok.ok };
      } else step.closedAfter = { page: closeTicket.page, detail: closeTicket.detail };
      inbox.length = 0; await call({ cmd: "record", record: { type: "hardware", page: "" } });
      }
    } else { s.mark(`no ticket: ${next?.headline} ${next?.detail || ""}`); await s.run(3.0, "03-no-ticket.png"); }
    await s.close();
    // The spoken call (Chatterbox through the desk's pad speech path): the first tts stream after the call landed.
    const spoke = seen.findIndex(x => x.m === rec);
    const firstTts = await (async () => { for (let i = 0; i < 240; i++) { const x = seen.slice(spoke).find(y => y.m.type === "tts"); if (x) return x; await delay(500); } return null; })();
    if (firstTts) {
      for (let i = 0; i < 240 && !seen.some(y => y.m.type === "tts" && y.m.stream === firstTts.m.stream && y.m.end); i++) await delay(500);
      const chunks = seen.filter(y => y.m.type === "tts" && y.m.stream === firstTts.m.stream).sort((a, b) => a.m.seq - b.m.seq);
      const buf = Buffer.concat(chunks.map(y => Buffer.from(y.m.pcm || "", "base64")));
      if (buf.length) await writeFile(path.join(d, "speech.wav"), wav(new Int16Array(buf.buffer, buf.byteOffset, buf.length >> 1), 16000));
      step.speech = { stream: firstTts.m.stream, firstChunkAfterCallMs: firstTts.at - seen[spoke].at, seconds: +(buf.length / 32000).toFixed(2), complete: chunks.some(y => y.m.end), file: buf.length ? "speech.wav" : null };
    } else step.speech = { error: (seen.slice(spoke).find(y => y.m.type === "reply" || y.m.type === "error")?.m?.text) || "no speech from the desk within 120 s" };
    step.marks = s.marks; step.stills = s.stills.map(x => ({ ...x, file: path.relative(out, path.join(d, x.file)) }));
    await writeFile(path.join(d, "manifest.json"), JSON.stringify({ part: `call-${answer}`, fps: 30, frames: s.frames(), ...step }, null, 2) + "\n");
    proof.calls.push(step);
    console.log(`call-take: ${answer} done${step.fill ? " · " + step.fill.signature : ""}`);
  }
  if (!chartDone && chartSec) { while (Date.now() - startedAt < chartWarmMs && Date.now() < until) await delay(1000); await recordChart(); }

  proof.remaining = todo;
  proof.callDesk = server.callDesk.status();
  delete proof.callDesk.prices; // counts only below
  proof.feed = server.callDesk.prices?.status?.();
  proof.journal = (await mem.eventsBetween({ limit: 200 }).catch(() => [])).filter(e => /CALL_/.test(JSON.stringify(e.acted || ""))).map(e => ({ at: e.ts ?? e.at, acted: e.acted }));
} finally {
  if (proofFile) await writeFile(proofFile, JSON.stringify(proof, null, 2) + "\n");
  await writeFile(path.join(out, "proof.json"), JSON.stringify(proof, null, 2) + "\n").catch(() => {});
  kf.stdin.end();
  server.callDesk?.stop(); server.padlink.close(); server.signals?.close?.(); await pad.close(); server.closeAllConnections?.();
  await new Promise(r => server.close(r)); mem.stop();
  await rm(work, { recursive: true, force: true });
}
process.exit(0);
