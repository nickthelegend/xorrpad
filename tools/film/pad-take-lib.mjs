// MIT · Copyright (c) 2026 Nivesh Gajengi
/** FILM: press the pad beat's keys on a paired pad simulator and film its screen through the firmware's own
 * renderer (tools/uipreview/keyframes: ui.h + presentation.h, 2x RGB565) on a 30 fps virtual clock, with the
 * earcons from the firmware's table at the frames they played. Adapted from tools/padsim/keys-capture.mjs; the
 * order follows docs/FILM.md (knob, agent keys, hold, BUY -> ✓, SELL -> ✗, SCAN, PORTFOLIO), then MIC and KILL
 * as their own parts. MIC plays a recorded question into the pad's voice stream and keeps the desk's spoken
 * answer (tts records, Chatterbox) as reply.wav. Every answer is the live desk's. */
import path from "node:path";
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { parseEarcons, renderEarcon } from "../../desk/renderer/ui/earcons.mjs";
import { wav } from "../earcons/generate.mjs";
import { AGENT_KEYS } from "../padsim/v2.mjs";

// The desk produces the text result after its local speech attempt finishes.
export function captureResultTimeout(part, speechTimeoutMs) {
  if (part === "mic" && Number.isFinite(speechTimeoutMs)) return Math.max(150000, speechTimeoutMs + 30000);
  if (part === "xor") return 330000; // waits up to 4 min for XOR Live's call to reach the pad
  return 150000;
}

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
    // Optionally render the same live inputs with the pre-fix firmware for states
    // without an archived still. Inputs go directly between local processes.
    const baseline = process.env.XORR_BEFORE_RENDERER
      ? spawn(process.env.XORR_BEFORE_RENDERER, [], {stdio: ["pipe", "ignore", "inherit"]}) : null;
    const beforeDir = path.join(out, "before");
    if (baseline) await mkdir(beforeDir, {recursive:true});
    const before = cmd => baseline?.stdin.write(JSON.stringify(cmd) + "\n");
    const call = cmd => new Promise(res => {
      if (cmd.cmd !== "render") before(cmd);
      answers.push(res); kf.stdin.write(JSON.stringify(cmd) + "\n");
    });
    let t = 1000, frames = 0, errorShown = null, seen = 0;
    const steps = [], sounds = [], speechChunks = [];
    let replyText = null, replyBrain = null, replyAction = null, voiceOff = "";
    const takeComplete = Symbol("last requested still");
    // Prime the screen with the desk's latest status and pulse, then everything the desk sends from now on.
    inbox.length = 0;
    for (const [type,m] of latest) if (type !== "walletSetup" && m.type !== "session_state") await call({ cmd: "record", record: m });
    let flattenState = null;
    const onMsg = m => { if (m.type === "tts") speechChunks.push(m); if (m.type === "reply") { replyText = m.text; replyBrain = m.brain || null; replyAction = m.action || null; voiceOff = m.voiceOff || ""; } if (m.type === "flatten") flattenState = m.state; };
    pad.on("message", onMsg);
    const ff = spawn("ffmpeg", ["-v", "error", "-y", "-f", "image2pipe", "-framerate", String(FPS), "-i", "-", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "14", path.join(out, "screen.mp4")], { stdio: ["pipe", "inherit", "inherit"] });
    // A killed encoder (the memory watchdog stops ffmpeg under pressure) must fail this take, not the desk process.
    let ffError = null;
    ff.stdin.on("error", e => { ffError = e; });
    ff.on("exit", (code, sig) => { if (code || sig) ffError ||= Error(`ffmpeg exited ${code ?? sig}`); });
    const frameFile = path.join(out, ".frame.png");
    async function render(n, still, startup = {}) {
      for (let i = 0; i < n; i++) {
        t += FRAME_MS;
        await call({ cmd: "clock", millis: t });
        for (const record of inbox.splice(0)) {
          if (record.type === "tts") continue;
          if (record.type === "receipt") earcon("fill");   // the firmware plays `fill` on a receipt
          await call({ cmd: "record", record });
        }
        const r = await call({ cmd: "render", ...startup, out: frameFile, scale: 2, labels: still && i === still.at });
        if (!r.ok) throw Error("keyframes: " + r.error);
        errorShown = r.error ?? null;
        if (ffError) throw Error(`pad take encoder failed: ${ffError.message}`);
        await new Promise(res => ff.stdin.write(readFileSync(frameFile), () => res()));
        if (still && i === still.at) {
          before({cmd:"render", ...startup, out:path.join(beforeDir,still.file), scale:2});
          spawnSync("ffmpeg", ["-v", "error", "-y", "-i", frameFile, path.join(out, still.file)]); still.view = r.view; still.labels = r.labels; still.price = r.price > 0 ? r.price : null;
          // oneX: the same frame at the panel's own 320x240 as well (<out>/1x/)
          if (oneX) { await mkdir(path.join(out, "1x"), { recursive: true }); await call({ cmd: "render", ...startup, out: path.join(out, "1x", still.file), scale: 1 }); }
        }
        frames++;
      }
    }
    const resultTimeout = captureResultTimeout(part, Number(process.env.CHATTERBOX_TIMEOUT_MS));
    const result = id => pad.waitFor(m => m.type === "result" && m.id === id, { timeout: resultTimeout });
    /** A still of the screen with no key pressed (`name`), optionally waiting up to `ms` for a view. */
    async function resting(name, { view = null, ms = 14000, priced = false } = {}) {
      for (let i = 0; (view || priced) && i < ms / FRAME_MS; i++) {
        const r = await call({ cmd: "render" });
        if ((!view || r.view === view) && (!priced || (r.price > 0 && r.chart >= 2))) break;
        await render(1);
      }
      const still = { at: 1, file: `${String(steps.length + 1).padStart(2, "0")}-${name}.png` };
      await render(2, still);
      steps.push({ n: steps.length + 1, key: null, resting: name, frame: frames, still: still.file, labels:still.labels, view: still.view, marketPrice: still.price });
      console.log(`  pad ${still.file.padEnd(26)} (resting)`);
    }
    /** The knob click that opens the detail page behind the screen now, a still of it, and the click that closes it. */
    async function detail(name) {
      const openedAt = t;
      const o = await call({ cmd: "detail" });
      if (!o.opened) { console.log(`  pad ${name}: no detail page here`); return; }
      const still = { at: 4, file: `${String(steps.length + 1).padStart(2, "0")}-${name}.png` };
      await render(24, still);
      steps.push({ n: steps.length + 1, key: "knob", detail: name, frame: frames, still: still.file, labels:still.labels, view: "detail" });
      console.log(`  pad ${still.file.padEnd(26)} (knob: detail)`);
      for (let page = 2; page <= o.pages; page++) {
        t = openedAt + (page - 1) * 6000;
        await state(name + "-page-" + page);
        if (steps.at(-1).view !== "detail") throw Error("Detail interrupted on page " + page);
      }
      await call({ cmd: "detail_close" }); await render(4);
    }
    async function state(name, startup = {}) {
      const still = { at: 0, file: `${String(steps.length + 1).padStart(2, "0")}-${name}.png` };
      await render(1, still, startup);
      steps.push({ n: steps.length + 1, key: null, resting: name, frame: frames, still: still.file, labels:still.labels, view: still.view });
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
      steps.push({ ...step, still: still.file, labels:still.labels, view: still.view });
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
          steps.push({n: steps.length + 1, key: name, progress, frame: frames, still: still.file, labels:still.labels, view: "kill_hold"});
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
        // A sweep crossing an hourly candle boundary has warmed two different
        // windows. Finish the new window before taking the interactive still.
        const hour = () => Math.floor(Date.now() / 3600000);
        const started = hour();
        await warmScanHistory();
        if (hour() !== started) await warmScanHistory();
        await press("scan", { anim: "scan", label: "SCAN", earconKind: "scan", send: () => pad.key("base"), frames: 75, stillAt: 30 });
        t += 8200;
        if (awaiting()) await press("scan-refuse", { anim: "refuse", label: "NO / REFUSE", earconKind: "refuse", send: () => pad.key("no"), frames: 24 });
      } else if (part === "tail") {
        // The long-tail agent (desk/main/longtail): TAIL reads CoinGecko's Solana pools and raises at most one call; when it
        // does, the decision is on the pad and ✓ fills it through Jupiter on the fork. A pass is filmed as it is.
        await resting("tail-ready", { view: "home", priced: true, ms: 3000 });
        await press("tail", { anim: "scan", label: "TAIL", earconKind: "scan", send: () => pad.key("tail"), frames: 90, stillAt: 45, settle: 1500 });
        // XOR may pass; the owner can then take a survivor from the desk. Wait up to a minute for a decision to land.
        for (let k = 0; k < 60 && !awaiting(); k++) { await render(6); await delay(1000); }
        if (awaiting()) {
          await state("tail-decision");
          await press("tail-yes", { anim: "confirm", label: "CONFIRMED", earconKind: "accept", send: () => pad.key("yes", { heldMs: 800 }), frames: 90, stillAt: 60, settle: 5000 });
        }
        await state("tail-after");
      } else if (part === "yes") {
        // A ticket the voice agent put on the pad (a MIC turn): the owner holds ✓ to take it; nothing else signs.
        await resting("yes-ready", { view: "home", priced: true, ms: 1500 });
        for (let k = 0; k < 30 && !awaiting(); k++) { await render(6); await delay(1000); }
        if (!awaiting()) throw new Error("no ticket is waiting on the pad for ✓ (did the voice turn propose one?)");
        await state("yes-decision");
        await press("yes", { anim: "confirm", label: "CONFIRMED", earconKind: "accept", send: () => pad.key("yes", { heldMs: 800 }), frames: 90, stillAt: 60, settle: 5000 });
        await state("yes-after");
      } else if (part === "xor") {
        // XOR Live (apps/xor-live): the hosted agent made a call from CoinGecko's live trades; the desk follows it
        // (desk/main/longtail/xorlive.mjs) and puts it on the pad as a spoken decision. Nothing is pressed until the call
        // is on the pad; ✓ fills it through Jupiter on the fork and the desk reports the fill back to XOR Live.
        await resting("xor-ready", { view: "home", priced: true, ms: 3000 });
        for (let k = 0; k < 240 && !awaiting(); k++) { await render(6); await delay(1000); }
        if (!awaiting()) throw new Error("XOR Live's call never reached the pad (is the desk following XOR_LIVE_URL, and is the call still open?)");
        await state("xor-decision");
        await press("xor-yes", { anim: "confirm", label: "CONFIRMED", earconKind: "accept", send: () => pad.key("yes", { heldMs: 800 }), frames: 90, stillAt: 60, settle: 5000 });
        await state("xor-after");
      } else if (part === "book") {
        // BOOK (desk/main/pad-keys.mjs padBook): the market in hand's top of book on Imperial and Phoenix, read live from
        // mainnet; the status row shows the desk's own summary. Then BUY raises a perp decision for the market in hand.
        await resting("book-ready", { view: "home", priced: true, ms: 2500 });
        await press("book", { anim: "scan", label: "BOOK", earconKind: "scan", send: () => pad.key("book"), frames: 240, stillAt: 90, settle: 800 });
        await resting("book-after", { view: "home", priced: true, ms: 4000 });
      } else if (part === "states") {
        // The public QR and code belong to this throwaway pad, which the rig actually paired.
        await state("boot", { startup: "boot" });
        await state("pairing", { startup: "pairing", code: pad.code, qr: pad.qr });
        const qrHash = value => createHash("sha256").update(value).digest("hex");
        steps.at(-1).qrHash = qrHash(pad.qr);
        const setup = latest.get("walletSetup");
        if (!setup) throw Error("Missing pre-wallet portfolio response");
        await call({ cmd: "record", record: setup });
        await state("portfolio-setup"); await call({cmd: "dismiss"});
        await call({ cmd: "journal", open: true });
        if ((await call({ cmd: "render" })).entries !== 0) throw Error("Journal already contains decisions");
        await state("journal-empty");
        await call({ cmd: "journal", open: false });
        await resting("positions-empty", { view: "positions", ms: 16000 });
        if ((await call({cmd:"render"})).positions !== 0) throw Error("Expected a genuinely empty book");
        await press("fund", { anim: "portfolio", label: "FUND", send: () => pad.key("fund"), stillAt: 24, frames: 32 });
        const request = pad.history.findLast(m => m.type === "fund");
        if (!request?.uri) throw Error("Desk did not send its funding address");
        steps.at(-1).qrHash = qrHash(request.uri);
        await call({ cmd: "dismiss" });
        await press("journal-buy", { anim: "buy", label: "BUY", send: () => pad.key("buy") });
        if (!awaiting()) throw Error("No live decision for journal");
        await press("journal-decline", { anim: "refuse", label: "NO / REFUSE", send: () => pad.key("no") });
        t += 9000; await render(1);
        await call({ cmd: "journal", open: true });
        if (!(await call({ cmd: "render" })).entries) throw Error("Journal did not record the decision");
        await state("journal");
        await call({ cmd: "journal", open: false });
        t += 60000; await render(1);
        // Use the desk's latest ambient record, with the firmware's idle threshold.
        const ambient = pad.history.findLast(m => m.type === "ambient") ?? await pad.waitFor(m => m.type === "ambient");
        await call({ cmd: "record", record: ambient });
        if (!(await call({ cmd: "ambient", open: true })).opened) throw Error("Firmware did not enter ambient");
        await state("ambient");
        steps.at(-1).solHourlyClose = ambient.price ?? null;
        await call({ cmd: "ambient", open: false });
        // The desk accepts cent-denominated sizes. Fill one on this fork to
        // exercise the home meter with a real, non-integral spend.
        const sized = await result(pad.knob("size", {value:4.25, sizeUsd:4.25}));
        if (!sized.ok) throw Error("Desk declined the fractional size");
        await press("budget-buy", {anim:"buy", label:"BUY", send:() => pad.key("buy"), stillAt:20});
        if (!awaiting()) throw Error("The funded desk did not offer the budget trade");
        const budgetStart = pad.history.length;
        await press("budget-fill", {anim:"confirm", label:"CONFIRMED", send:() => pad.key("yes", {heldMs:800}), stillAt:20, settle:1500});
        const budget = await pad.waitFor(m => m.type === "pulse" && m.spentToday > 0 && m.dayLimit > 0, {after:budgetStart, timeout:45000});
        t += 18000;
        await resting("home-spent", {view:"home", priced:true, ms:24000});
        const shown = await call({cmd:"render"});
        Object.assign(steps.at(-1), {spentUsd:budget.spentToday, limitUsd:budget.dayLimit, renderedSpentUsd:shown.spentUsd});
        await call({cmd:"journal", open:true});
        if ((await call({cmd:"render"})).journalResult !== "filled") throw Error("Missing confirmed journal receipt");
        await state("journal-filled"); await call({cmd:"journal", open:false});
        // Ask the desk to revoke on this fresh no-grant rig. The reason is its actual response.
        const start = pad.history.length;
        pad.key("desk:revoke");
        const isError = m => m.type === "hardware" && m.page === "error";
        const failure = pad.history.slice(start).find(isError) ?? await pad.waitFor(isError, {timeout: 30000});
        await call({ cmd: "record", record: failure }); await state("desk-error");
        // Disconnect this private rig's pad after its last action.
        pad.stream.destroy(); await state("offline", {startup: "offline"});
      } else if (part === "scan-cold") {
        // Press SCAN immediately on the newly paired desk, before its public history is warm.
        await press("scan-cold", {anim:"scan", label:"SCAN", send:() => pad.key("base"), frames:48, stillAt:30});
        const record = pad.history.findLast(m => m.type === "scan");
        if (!record) throw Error("Cold scan did not reach the pad");
        steps.at(-1).marketCounts = {checked:record.checkedCount, setups:record.setupCount, unavailable:record.unavailableCount};
      } else if (part === "bots") {
        // Exercise the alternate market too. A live proposal retains screen priority.
        const nextMarket = await result(pad.knob("market", {delta:1, sizeUsd:5}));
        if (!nextMarket.ok) throw Error("The desk could not switch markets");
        for (const agent of AGENT_KEYS) {
          for (const phase of ["on", "off"]) {
            await hold("agent", 725, p => p);
            await press(`${agent}-bot-${phase}`, { anim: "bot_toggle", tint: rgb565(TINT[agent]),
              label: agent.toUpperCase(), send: () => pad.hold(agent), frames: 34, stillAt: 25 });
            if (awaiting()) await press(`${agent}-${phase}-decline`, { anim: "refuse", label: "NO / REFUSE", send: () => pad.key("no") });
          }
        }
        // A funded SOL proposal and the other market's no-trade answer are
        // distinct, legitimate states of the same key.
        for (const agent of AGENT_KEYS) {
          await press(`${agent}-alternate-answer`, {anim:"select", label:agent.toUpperCase(),
            tint:rgb565(TINT[agent]), send:() => pad.key(agent), frames:40, stillAt:32});
          if (awaiting()) await press(`${agent}-alternate-decline`, {
            anim:"refuse", label:"NO / REFUSE", send:() => pad.key("no")});
        }
        const previousMarket = await result(pad.knob("market", {delta:-1, sizeUsd:5}));
        if (!previousMarket.ok) throw Error("The desk could not return to the funded market");
        for (const agent of AGENT_KEYS) {
          await press(`${agent}-answer`, { anim: "select", label: agent.toUpperCase(), tint: rgb565(TINT[agent]),
            send: () => pad.key(agent), frames: 40, stillAt: 32 });
          // If this evaluator has no proposal, decline a real manual BUY with
          // that agent selected. Keep its source explicit in the capture names.
          const automatic = awaiting();
          if (!automatic) await press(`${agent}-manual-buy`, {anim:"buy", label:"BUY", send:() => pad.key("buy")});
          if (awaiting()) await press(`${agent}-${automatic ? "answer" : "manual"}-decline`, {
            anim: "refuse", label: "NO / REFUSE", send: () => pad.key("no")});
        }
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
        const detailStep = steps.find(s => s.detail === "mic-detail");
        detailStep.speechAtFrame = frames;
        detailStep.replyText = replyText;
        detailStep.brain = replyBrain;
        detailStep.replyAction = replyAction;
        detailStep.voiceOff = voiceOff;
        const answer = speechChunks.filter(c => c.stream === speechChunks[0]?.stream);
        speechChunks.splice(0, speechChunks.length, ...answer);
        const ms = speechChunks.reduce((n, c) => n + Buffer.from(c.pcm, "base64").length / 32, 0);
        await render(Math.round((ms / 1000) * FPS) + 20);
        detailStep.waitFrames = detailStep.speechAtFrame - t0;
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
      if (baseline) {
        const done = new Promise((resolve,reject) => {
          baseline.once("error",reject);
          baseline.once("close",code => code === 0 ? resolve() : reject(Error("Baseline renderer exited " + code)));
        });
        baseline.stdin.end(); await done;
      }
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
