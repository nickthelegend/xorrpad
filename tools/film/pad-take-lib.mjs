// MIT · Copyright (c) 2026 Nivesh Gajengi
/** FILM: press the pad beat's keys on a paired pad simulator and film its screen through the firmware's own
 * renderer (tools/uipreview/keyframes: ui.h + presentation.h, 2x RGB565) on a 30 fps virtual clock, with the
 * earcons from the firmware's table at the frames they played. Adapted from tools/padsim/keys-capture.mjs; the
 * order follows docs/FILM.md (knob, agent keys, hold, BUY -> ✓, SELL -> ✗, SCAN, PORTFOLIO), then MIC and KILL
 * as their own parts. MIC plays a recorded question into the pad's voice stream and keeps the desk's spoken
 * answer (tts records, Chatterbox) as reply.wav. Every answer is the live desk's. */
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { parseEarcons, renderEarcon } from "../../desk/renderer/ui/earcons.mjs";
import { wav } from "../earcons/generate.mjs";
import { AGENT_KEYS } from "../padsim/v2.mjs";

/** pad: a paired PadSimulatorV2 (or SessionPadSimulator); inbox: every record the desk sent it since the last take;
 * latest: Map of the latest status / pulse records (primes the screen). Returns padTake({part, out, speech}). */
export async function padTaker({ pad, inbox, latest, root }) {
  const FPS = 30, FRAME_MS = Math.round(1000 / FPS);
  const rgb565 = (rgb) => ((rgb >> 8) & 0xf800) | ((rgb >> 5) & 0x07e0) | ((rgb >> 3) & 0x001f);
  const TINT = { momentum: 0x5b93ff, grid: 0xc79bff, dca: 0xf0be55, risk: 0xb58cff, yield: 0xc8f53c, rebalance: 0x5ad9e8 };
  const table = parseEarcons(await readFile(path.join(root, "firmware/xorrpad/logic/earcons-table.h"), "utf8"));
  const keyframesBin = path.join(root, "tools/uipreview/keyframes");

  async function padTake({ part, out, speech, oneX = false, through }) {
    await mkdir(out, { recursive: true });
    const kf = spawn(keyframesBin, [], { stdio: ["pipe", "pipe", "inherit"] }), answers = [];
    createInterface({ input: kf.stdout }).on("line", l => answers.shift()?.(JSON.parse(l)));
    const call = cmd => new Promise(res => { answers.push(res); kf.stdin.write(JSON.stringify(cmd) + "\n"); });
    let t = 1000, frames = 0, errorShown = null, seen = 0;
    const steps = [], sounds = [], speechChunks = [];
    let replyText = null, replyBrain = null, voiceOff = "";
    const takeComplete = Symbol("last requested still");
    // Prime the screen with the desk's latest status and pulse, then everything the desk sends from now on.
    inbox.length = 0;
    for (const m of latest.values()) if (m.type !== "session_state") await call({ cmd: "record", record: m });
    let flattenState = null;
    const onMsg = m => { if (m.type === "tts") speechChunks.push(m); if (m.type === "reply") { replyText = m.text; replyBrain = m.brain || null; voiceOff = m.voiceOff || ""; } if (m.type === "flatten") flattenState = m.state; };
    pad.on("message", onMsg);
    const ff = spawn("ffmpeg", ["-v", "error", "-y", "-f", "image2pipe", "-framerate", String(FPS), "-i", "-", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "14", path.join(out, "screen.mp4")], { stdio: ["pipe", "inherit", "inherit"] });
    // A killed encoder (the memory watchdog stops ffmpeg under pressure) must fail this take, not the desk process.
    let ffError = null;
    ff.stdin.on("error", e => { ffError = e; });
    ff.on("exit", (code, sig) => { if (code || sig) ffError ||= Error(`ffmpeg exited ${code ?? sig}`); });
    const frameFile = path.join(out, ".frame.png");
    async function render(n, still) {
      for (let i = 0; i < n; i++) {
        t += FRAME_MS;
        await call({ cmd: "clock", millis: t });
        for (const record of inbox.splice(0)) {
          if (record.type === "tts") continue;
          if (record.type === "receipt") earcon("fill");   // the firmware plays `fill` on a receipt
          await call({ cmd: "record", record });
        }
        const r = await call({ cmd: "render", out: frameFile, scale: 2 });
        if (!r.ok) throw Error("keyframes: " + r.error);
        errorShown = r.error ?? null;
        if (ffError) throw Error(`pad take encoder failed: ${ffError.message}`);
        await new Promise(res => ff.stdin.write(readFileSync(frameFile), () => res()));
        if (still && i === still.at) {
          spawnSync("ffmpeg", ["-v", "error", "-y", "-i", frameFile, path.join(out, still.file)]); still.view = r.view; still.price = r.price > 0 ? r.price : null;
          // oneX: the same frame at the panel's own 320x240 as well (<out>/1x/)
          if (oneX) { await mkdir(path.join(out, "1x"), { recursive: true }); await call({ cmd: "render", out: path.join(out, "1x", still.file), scale: 1 }); }
        }
        frames++;
      }
    }
    const result = id => pad.waitFor(m => m.type === "result" && m.id === id, { timeout: 150000 });
    /** A still of the screen with no key pressed (`name`), optionally waiting up to `ms` for a view. */
    async function resting(name, { view = null, ms = 14000, priced = false } = {}) {
      for (let i = 0; (view || priced) && i < ms / FRAME_MS; i++) {
        const r = await call({ cmd: "render" });
        if ((!view || r.view === view) && (!priced || (r.price > 0 && r.chart >= 2))) break;
        await render(1);
      }
      const still = { at: 1, file: `${String(steps.length + 1).padStart(2, "0")}-${name}.png` };
      await render(2, still);
      steps.push({ n: steps.length + 1, key: null, resting: name, frame: frames, still: still.file, view: still.view, marketPrice: still.price });
      console.log(`  pad ${still.file.padEnd(26)} (resting)`);
    }
    /** The knob click that opens the detail page behind the screen now, a still of it, and the click that closes it. */
    async function detail(name) {
      const o = await call({ cmd: "detail" });
      if (!o.opened) { console.log(`  pad ${name}: no detail page here`); return; }
      const still = { at: 4, file: `${String(steps.length + 1).padStart(2, "0")}-${name}.png` };
      await render(24, still);
      steps.push({ n: steps.length + 1, key: "knob", detail: name, frame: frames, still: still.file, view: "detail" });
      console.log(`  pad ${still.file.padEnd(26)} (knob: detail)`);
      await call({ cmd: "detail_close" }); await render(4);
    }
    const earcon = kind => sounds.push({ frame: frames, kind });
    async function press(name, { anim, tint = 0, value = -1, setting, label, earconKind, send, frames: count = 30, stillAt = 8, settle = 300 }) {
      let dismissed = null;
      if (errorShown && name !== "kill") { dismissed = errorShown; await call({ cmd: "wake" }); await render(8); }
      await call({ cmd: "anim", kind: anim, start: t + FRAME_MS, tint, value, setting, label });
      if (earconKind) earcon(earconKind);
      const step = { n: steps.length + 1, key: name, anim, earcon: earconKind ?? null, frame: frames, at: new Date().toISOString(), ...(dismissed ? { dismissedFirst: dismissed } : {}) };
      if (send) {
        const id = await send();
        const answer = await result(id);
        step.ok = answer.ok; step.answer = answer.ok ? (answer.summary ?? "ok") : answer.error;
        await delay(settle);
      }
      const still = { at: stillAt, file: `${String(steps.length + 1).padStart(2, "0")}-${name}.png` };
      if (typeof count === "function") count = count(step.answer || "");
      await render(count, still);
      const trusted = still.view === "decision" && pad.signal?.trusted;
      if (trusted) step.quote = {market:trusted.market,side:trusted.side,price:trusted.price,fee:trusted.fee};
      steps.push({ ...step, still: still.file, view: still.view });
      console.log(`  pad ${still.file.padEnd(26)} ${step.ok === false ? "refused: " : ""}${step.answer ?? ""}`);
      if (name === through) throw takeComplete;
    }
    async function hold(kind, ms, value, name) {
      const n = Math.round(ms / FRAME_MS);
      for (let i = 1; i <= n; i++) {
        const progress = value(i / n);
        await call({ cmd: "hold", [kind]: progress });
        if (name && i === Math.ceil(n * 0.7)) {
          const still = {at: 0, file: `${String(steps.length + 1).padStart(2, "0")}-${name}.png`};
          await render(1, still);
          steps.push({n: steps.length + 1, key: name, progress, frame: frames, still: still.file, view: "kill_hold"});
        } else await render(1);
      }
      await call({ cmd: "hold", kill: 0, agent: 0 });
    }
    const awaiting = () => pad.signal?.state === "awaiting" && Date.now() < pad.signal.expiresAt;
    try {
      await render(15);
      if (part === "keys") {
        // The knob: click through size -> market -> leverage -> slippage, turn to scroll the market, set the size.
        await press("knob-click-market", { anim: "knob", value: 0, label: "MARKET", frames: 14, stillAt: 4 });
        await press("knob-market-next", { anim: "knob", value: 1, label: "MARKET", earconKind: "tick", send: () => pad.knob("market", { delta: 1, sizeUsd: 5 }) });
        await press("knob-market-previous", { anim: "knob", value: -1, label: "MARKET", earconKind: "tick", send: () => pad.knob("market", { delta: -1, sizeUsd: 5 }) });
        for (const mode of ["LEVERAGE", "SLIPPAGE", "SIZE"]) await press(`knob-click-${mode.toLowerCase()}`, { anim: "knob", value: 0, label: mode, frames: 10, stillAt: 4 });
        await press("knob-size", { anim: "knob", value: 1, setting: 5, label: "SIZE 5", earconKind: "tick", send: () => pad.knob("size", { value: 5, sizeUsd: 5 }) });
        for (const agent of AGENT_KEYS) {
          await press(agent, { anim: "select", tint: rgb565(TINT[agent]), label: agent.toUpperCase(), earconKind: "select", send: () => pad.key(agent), frames: 40, stillAt: 9 });
          if (awaiting()) await press(`${agent}-refuse`, { anim: "refuse", label: "NO / REFUSE", earconKind: "refuse", send: () => pad.key("no") });
        }
        for (const phase of ["on", "off"]) {
          await call({ cmd: "anim", kind: "none", start: t, tint: rgb565(TINT.momentum) });
          await hold("agent", 525, p => p);
          await press(`momentum-hold-${phase}`, { anim: "bot_toggle", tint: rgb565(TINT.momentum), label: "MOMENTUM BOT", earconKind: "select", send: () => pad.hold("momentum"), frames: 36, stillAt: 20 });
          if (awaiting()) await press("momentum-bot-refuse", { anim: "refuse", label: "NO / REFUSE", earconKind: "refuse", send: () => pad.key("no") });
        }
        // BUY raises the decision with its fee; ✓ sends it to the executor. SELL, then ✗.
        await press("buy", { anim: "buy", label: "BUY", earconKind: "buy", send: () => pad.key("buy"), frames: 60, stillAt: 30 });
        if (awaiting()) await press("yes", { anim: "confirm", label: "CONFIRMED", earconKind: "accept", send: () => pad.key("yes", { heldMs: 800 }), frames: 60, stillAt: 20, settle: 1500 });
        await press("sell", { anim: "sell", label: "SELL", earconKind: "sell", send: () => pad.key("sell"), frames: 50, stillAt: 25 });
        await press("no", { anim: "refuse", label: "NO / REFUSE", earconKind: "refuse", send: awaiting() ? () => pad.key("no") : null, frames: 30 });
        await press("scan", { anim: "scan", label: "SCAN", earconKind: "scan", send: () => pad.key("base"), frames: 75, stillAt: 30 });
        t += 8200;
        if (awaiting()) await press("scan-refuse", { anim: "refuse", label: "NO / REFUSE", earconKind: "refuse", send: () => pad.key("no") });
        await press("portfolio", { anim: "portfolio", label: "PORTFOLIO", earconKind: "ledger", send: () => pad.key("portfolio"), frames: 70, stillAt: 30 });
        await call({ cmd: "dismiss" });
      } else if (part === "fork-keys") {
        await resting("market-pulse", { view: "home", priced: true, ms: 30000 });
        // On a funded desk (tools/film/rig.mjs): the knob, BUY -> its decision and fee -> ✓ fills, PORTFOLIO shows the
        // position, the six agent keys evaluate it, MOMENTUM held on (left running for KILL), SELL -> ✓ fills, SCAN.
        await press("knob-click-market", { anim: "knob", value: 0, label: "MARKET", frames: 12, stillAt: 4 });
        await press("knob-market-next", { anim: "knob", value: 1, label: "MARKET", earconKind: "tick", send: () => pad.knob("market", { delta: 1, sizeUsd: 5 }), frames: 22 });
        await press("knob-market-previous", { anim: "knob", value: -1, label: "MARKET", earconKind: "tick", send: () => pad.knob("market", { delta: -1, sizeUsd: 5 }), frames: 22 });
        for (const mode of ["LEVERAGE", "SLIPPAGE", "SIZE"]) await press(`knob-click-${mode.toLowerCase()}`, { anim: "knob", value: 0, label: mode, frames: 8, stillAt: 4 });
        await press("knob-size", { anim: "knob", value: 1, setting: 5, label: "SIZE 5", earconKind: "tick", send: () => pad.knob("size", { value: 5, sizeUsd: 5 }), frames: 22 });
        await press("buy", { anim: "buy", label: "BUY", earconKind: "buy", send: () => pad.key("buy"), frames: 60, stillAt: 35 });
        if (awaiting()) await press("yes", { anim: "confirm", label: "CONFIRMED", earconKind: "accept", send: () => pad.key("yes", { heldMs: 800 }), frames: 70, stillAt: 45, settle: 3000 });
        await call({cmd: "dismiss_receipt"});
        await press("portfolio", { anim: "portfolio", label: "PORTFOLIO", earconKind: "ledger", send: () => pad.key("portfolio"), frames: 75, stillAt: 40, settle: 1500 });
        await call({ cmd: "dismiss" });
        await render(150);   // the answer sheet closes
        await resting("positions", { view: "positions" });
        for (const agent of AGENT_KEYS) {
          await press(agent, { anim: "select", tint: rgb565(TINT[agent]), label: agent.toUpperCase(), earconKind: "select", send: () => pad.key(agent), stillAt: 30,
            // RISK's answer is opened on its detail page while it is still up
            frames: agent === "risk" ? 45 : answer => Math.round(FPS * (0.9 + Math.max(0, answer.length - 24) * 0.11 + 0.7)) });
          if (agent === "risk") await detail("risk-detail");
          if (awaiting()) await press(`${agent}-refuse`, { anim: "refuse", label: "NO / REFUSE", earconKind: "refuse", send: () => pad.key("no"), frames: 24 });
        }
        await call({ cmd: "anim", kind: "none", start: t, tint: rgb565(TINT.momentum) });
        await hold("agent", 525, p => p);
        await press("momentum-hold-on", { anim: "bot_toggle", tint: rgb565(TINT.momentum), label: "MOMENTUM BOT", earconKind: "select", send: () => pad.hold("momentum"), frames: 36, stillAt: 20 });
        if (awaiting()) await press("momentum-bot-refuse", { anim: "refuse", label: "NO / REFUSE", earconKind: "refuse", send: () => pad.key("no"), frames: 24 });
        await press("sell", { anim: "sell", label: "SELL", earconKind: "sell", send: () => pad.key("sell"), frames: 55, stillAt: 35 });
        if (awaiting()) await press("sell-yes", { anim: "confirm", label: "CONFIRMED", earconKind: "accept", send: () => pad.key("yes", { heldMs: 800 }), frames: 70, stillAt: 45, settle: 3000 });
        await call({cmd: "dismiss_receipt"});
        // A new rehearsal desk has an empty history cache. Load actual completed candles at the
        // provider's normal pace before starting the same 40-second scan the hardware requests.
        const {warmScanHistory} = await import("../../desk/main/scan.mjs");
        await warmScanHistory();
        await press("scan", { anim: "scan", label: "SCAN", earconKind: "scan", send: () => pad.key("base"), frames: 75, stillAt: 30 });
        t += 8200;
        if (awaiting()) await press("scan-refuse", { anim: "refuse", label: "NO / REFUSE", earconKind: "refuse", send: () => pad.key("no"), frames: 24 });
      } else if (part === "mic") {
        // Hold MIC and speak (the owner's voice is a recorded WAV played into the mic path); release; the desk answers aloud.
        const w = readFileSync(speech), pcm = w.subarray(44);
        speechChunks.length = 0;   // only what the desk says from here on
        await call({ cmd: "listening", on: true });
        await press("mic-open", { anim: "mic_open", label: "MIC OPEN", earconKind: "mic_open", frames: Math.round((pcm.length / 32000) * FPS), stillAt: 10 });
        await call({ cmd: "listening", on: false });
        const t0 = frames;
        await press("mic-close", { anim: "mic_close", label: "SENT TO AGENT", earconKind: "mic_close", send: () => pad.talk(pcm), frames: 30, stillAt: 6 });
        await detail("mic-detail");
        // Wait for the spoken answer in real time (one frame per ~33 ms), up to 90 s.
        for (let i = 0; i < 2700 && !voiceOff && !speechChunks.some(c => c.end && c.stream === speechChunks[0].stream); i++) { const t1 = Date.now(); await render(1); await delay(Math.max(0, 33 - (Date.now() - t1))); }
        steps.at(-1).speechAtFrame = frames;
        steps.at(-1).replyText = replyText;
        steps.at(-1).brain = replyBrain;
        steps.at(-1).voiceOff = voiceOff;
        const answer = speechChunks.filter(c => c.stream === speechChunks[0]?.stream);
        speechChunks.splice(0, speechChunks.length, ...answer);
        const ms = speechChunks.reduce((n, c) => n + Buffer.from(c.pcm, "base64").length / 32, 0);
        await render(Math.round((ms / 1000) * FPS) + 20);
        steps.at(-1).waitFrames = steps.at(-1).speechAtFrame - t0;
      } else if (part === "kill") {
        earcon("kill_hold");
        await hold("kill", 2000, p => p, "kill-hold");
        await call({ cmd: "latch" });
        await press("kill", { anim: "kill_done", label: "KILLED", earconKind: "kill", send: () => { const before = pad.history.length; pad.kill(2000); return pad.history[before]?.id ?? `${pad.device}:${pad.seq}`; }, frames: 150, settle: 2500, stillAt: 6 });
        // The desk reads live inventory before it sends the FLATTEN ALL plan: film that wait in real time, then hold the plan.
        for (let i = 0; i < 900 && !(flattenState && flattenState !== "building"); i++) { const t1 = Date.now(); await render(1); await delay(Math.max(0, 33 - (Date.now() - t1))); }
        steps.at(-1).flattenState = flattenState; steps.at(-1).flattenAtFrame = frames;
        await render(120);
        await resting("kill-plan");
        await detail("kill-detail");
      }
      await render(20);
    } catch (error) {
      if (error !== takeComplete) throw error;
    } finally {
      pad.off("message", onMsg);
      kf.stdin.end(); ff.stdin.end(); if (ff.exitCode == null && ff.signalCode == null) await new Promise(r => ff.once("close", r));
    }
    const rate = 16000, track = new Int16Array(Math.ceil((frames / FPS) * rate) + rate);
    const mix = (pcm, at) => { for (let i = 0; i < pcm.length && at + i < track.length; i++) track[at + i] = Math.max(-32768, Math.min(32767, track[at + i] + pcm[i])); };
    for (const { frame, kind } of sounds) mix(renderEarcon(table[kind], 80), Math.round((frame / FPS) * rate));
    await writeFile(path.join(out, "earcons.wav"), wav(track, rate));
    if (speechChunks.length) {
      const buf = Buffer.concat(speechChunks.sort((a, b) => a.seq - b.seq).map(c => Buffer.from(c.pcm, "base64")));
      await writeFile(path.join(out, "reply.wav"), wav(new Int16Array(buf.buffer, buf.byteOffset, buf.length >> 1), 16000));
    }
    const manifest = { part, fps: FPS, frames, capturedAt: new Date().toISOString(), desk: "the film rig's desk on the local fork", sounds: sounds.map(s => ({ ...s, seconds: +(s.frame / FPS).toFixed(2) })), steps };
    await writeFile(path.join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
    return manifest;
  }
  return padTake;
}
