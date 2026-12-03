#!/usr/bin/env node
// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * keys-capture-fork — every key on a FUNDED desk: the film rig (tools/film/rig.mjs) on the local fork
 * (tools/localfork/start.sh, chain lock v2), so BUY routes to Meteora with its fee and fills, PORTFOLIO and the
 * positions page show the SOL it bought, the agent keys evaluate that position, SELL fills, and KILL stops a running
 * bot and a running rule. The rig films each part through the firmware's own renderer (tools/uipreview/keyframes).
 *
 *   tools/padsim/capture-screens.sh --voice [--out docs/screens/keys]
 *   node tools/padsim/keys-capture-fork.mjs --part fork-keys --through portfolio --out /tmp/xorr-portfolio
 *
 * Parts, in order: fork-keys (knob, BUY -> YES fills, PORTFOLIO, positions, the six agent keys and GRID's detail
 * page, MOMENTUM held on, SELL -> YES fills, SCAN); then a grant (BONK on Meteora, $3 a trade, signed on the pad)
 * and one buy-the-dip rule at half the price, so it never fires; MIC (a question spoken by macOS `say`); KILL and
 * its FLATTEN ALL plan and detail page. Writes <out>/NN-*.png (2x), <out>/1x/, keys-tour.mp4 and manifest.json.
 */
import path from "node:path";
import { request } from "node:http";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readdir, readFile, writeFile, copyFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const args = process.argv.slice(2);
if (args[0]==="--hardware") {
  if (args.length<2) throw Error("Pass a hardware fork proof file");
  const {captureHardware}=await import("./hardware-capture.mjs");
  captureHardware(args.slice(1));process.exit(0);
}
const outDir = path.resolve(args.includes("--out") ? args[args.indexOf("--out") + 1] : path.join(root, "docs/screens/keys"));
const CTL = "http://127.0.0.1:8797", DESK = "http://127.0.0.1:8710";
const H = { authorization: `Bearer ${process.env.PAD_TOKEN || "xorr-film"}`, "content-type": "application/json" };
const desk = async (p, body) => {
  const r = await fetch(DESK + p, body === undefined ? { headers: H } : { method: "POST", headers: H, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Error(`${p} ${r.status}: ${j.error || ""}`); return j;
};
const take = async (part, out, extra = {}) => {
  console.log(`keys-capture-fork: ${part}`);
  // A cold public candle read can take several minutes. Wait for the private
  // rig to finish filming and propagate either its error or a closed connection.
  const response = await new Promise((resolve, reject) => {
    const req = request(CTL + "/pad", { method: "POST", headers: { "content-type": "application/json" } }, resolve);
    req.setTimeout(0);
    req.on("error", reject);
    req.end(JSON.stringify({ part, out, oneX: true, ...extra }));
  });
  const chunks = [];
  for await (const chunk of response) chunks.push(chunk);
  const result = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (response.statusCode !== 200) throw Error(`${part}: ${result.error}`);
  return result;
};

const expectedGenesis = process.env.XORR_LOCALFORK_GENESIS;
const info = expectedGenesis ? await fetch(CTL + "/info").then(r => r.json()).catch(() => null) : null;
if (!info && !process.env.XORR_CAPTURE_STARTED_AT) {
  const script = path.join(root,"tools/padsim/capture-screens.sh");
  const startVoice = !args.includes("--part") || args.includes("--voice");
  const launched = spawnSync(script,[...(startVoice ? ["--voice"] : []),...args.filter(arg=>arg!=="--voice")],{stdio:"inherit"});
  process.exit(launched.status ?? 1);
}
if (!info) throw Error("Private capture desk did not start");
if (info.genesis !== expectedGenesis || (process.env.XORR_CAPTURE_STARTED_AT && info.captureStartedAt !== process.env.XORR_CAPTURE_STARTED_AT)) {
  throw Error("Capture desk belongs to a different fork run");
}
if (info.captureStartedAt && !(Date.parse(info.snapshotAt) >= Date.parse(info.captureStartedAt))) {
  throw Error("Pool snapshot predates this capture run");
}
if (!args.includes("--part") && !info.captureStartedAt) {
  throw Error("Start the funded capture with tools/padsim/capture-screens.sh --voice to refresh the pool");
}
// A focused recapture follows the same live key sequence through the requested still.
if (args.includes("--part")) {
  if (!args.includes("--out")) throw Error("A focused capture needs its own --out directory");
  const part = args[args.indexOf("--part") + 1];
  if (!["fork-keys", "mic", "kill", "states", "bots", "scan-cold"].includes(part)) throw Error("Unknown fork capture part");
  const arg = name => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
  const through = arg("--through");
  const manifest = await take(part, outDir, { through, speech: arg("--speech") });
  if (through && !manifest.steps.some(s => s.key === through)) throw Error("Missing requested still: " + through);
  manifest.fork = {genesis: info.genesis, snapshotSlot: info.snapshotSlot, snapshotAt: info.snapshotAt};
  await writeFile(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  process.exit(0);
}
// The parts' raw takes stay in the (gitignored) build folder, so a failed run can be looked at.
await mkdir(path.join(root, "firmware/build"), { recursive: true });
const work = await mkdtemp(path.join(root, "firmware/build/keys-fork-"));
try {
  const parts = [];
  parts.push({ part: "fork-keys", dir: path.join(work, "fork-keys"), manifest: await take("fork-keys", path.join(work, "fork-keys")) });

  // A running rule for KILL to stop: a grant on the fork (signed on the pad), then a dip rule far below the price.
  // BONK on Meteora when the fork's snapshot pool is in the live catalog, else the rig's pm-AMM market.
  const catalog = await desk("/grant/catalog");
  const bonk = catalog.memes.find(m => m.token === "BONK"), outcome = catalog.outcomes?.[0];
  const market = bonk || outcome;
  if (!market) throw Error(`Setup required: a grant market on the fork (catalog errors: ${(catalog.errors || []).join("; ") || "none"})`);
  const grant = await desk("/grant").catch(() => ({}));
  if (!grant.open) await desk("/grant/open", { markets: [market.address], perTradeUsd: 3, totalUsd: 12, expiresInMin: 60 });
  const rule = await desk("/autopilot/tool", { name: "add_rule", arguments: bonk
    ? { mode: "dip", market: "BONK", venue: "meteora", pct: 50, usd: 2, maxFires: 1 }
    : { mode: "dip", market: outcome.address, venue: "pmamm", side: "yes", pct: 50, usd: 2, maxFires: 1 } });
  if (rule.ok === false || !rule.rule) throw Error(`add_rule: ${rule.error || JSON.stringify(rule).slice(0, 200)}`);
  console.log(`keys-capture-fork: rule ${rule.rule?.id ?? "?"} on ${rule.rule?.market ?? "BONK"}`);

  // MIC: a question in macOS `say`'s voice, 16 kHz mono, played into the pad's mic stream.
  const aiff = path.join(work, "question.aiff"), wav = path.join(work, "question.wav");
  if (spawnSync("say", ["-v", "Samantha", "-o", aiff, "How is my SOL position doing?"]).status === 0 &&
      spawnSync("ffmpeg", ["-v", "error", "-y", "-i", aiff, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wav]).status === 0)
    parts.push({ part: "mic", dir: path.join(work, "mic"), manifest: await take("mic", path.join(work, "mic"), { speech: wav }) });
  else console.log("keys-capture-fork: no `say` or ffmpeg, MIC skipped");

  parts.push({ part: "kill", dir: path.join(work, "kill"), manifest: await take("kill", path.join(work, "kill")) });

  // One numbered set of stills across the parts, one tour video, one manifest.
  // Replace the previous capture's stills, 1x/ and tour; the Device-screen panel shots beside them stay.
  await mkdir(outDir, { recursive: true });
  for (const f of await readdir(outDir)) if (/^\d\d-.*\.png$|^(receipt-replay|positions-resting)\.png$|^keys-tour\.mp4$/.test(f)) await rm(path.join(outDir, f));
  await rm(path.join(outDir, "1x"), { recursive: true, force: true });
  await mkdir(path.join(outDir, "1x"), { recursive: true });
  const steps = [], videos = [];
  let n = 0;
  for (const p of parts) {
    for (const s of p.manifest.steps) {
      n++;
      const name = `${String(n).padStart(2, "0")}-${s.still.replace(/^\d+-/, "")}`;
      await copyFile(path.join(p.dir, s.still), path.join(outDir, name));
      if (existsSync(path.join(p.dir, "1x", s.still))) await copyFile(path.join(p.dir, "1x", s.still), path.join(outDir, "1x", name));
      if (existsSync(path.join(p.dir, "before", s.still))) {
        await mkdir(path.join(outDir, "before"), { recursive:true });
        await copyFile(path.join(p.dir, "before", s.still), path.join(outDir, "before", name));
      }
      steps.push({ ...s, n, part: p.part, still: name });
    }
    const muxed = path.join(work, `${p.part}.mp4`);
    const mux = spawnSync("ffmpeg", ["-v", "error", "-y", "-i", path.join(p.dir, "screen.mp4"), "-i", path.join(p.dir, "earcons.wav"),
      "-vf", "scale=960:720:flags=neighbor", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20", "-c:a", "aac", "-b:a", "96k", "-shortest", muxed]);
    if (mux.status === 0) videos.push(muxed);
  }
  if (videos.length) {
    const list = path.join(work, "list.txt");
    await writeFile(list, videos.map(v => `file '${v}'`).join("\n"));
    spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", path.join(outDir, "keys-tour.mp4")]);
  }
  await writeFile(path.join(outDir, "manifest.json"), JSON.stringify({
    renderer: "firmware/xorrpad/ui.h (LVGL 9.2) + presentation.h via tools/uipreview/keyframes, 2x RGB565; 1x/ at 320x240",
    desk: "tools/film/rig.mjs: the real desk on loopback against tools/localfork/start.sh (chain lock v2), owner and desk wallet funded on the fork only, session-mode fills",
    pad: "the rig's SessionPadSimulator over the encrypted serial link",
    provenance: "Every answer, quote, fee, fill, position and KILL summary is the live desk's on the local fork at capture time (mainnet reads only). Fills are fork transactions, not mainnet trades.",
    poolSnapshot: {slot: info.snapshotSlot, at: info.snapshotAt, runStartedAt:info.captureStartedAt}, genesis: info.genesis,
    capturedAt: new Date().toISOString(), rule: rule.rule ? { id: rule.rule.id, mode: rule.rule.mode, market: rule.rule.market, pct: rule.rule.pct } : null,
    video: videos.length ? "keys-tour.mp4" : null, parts: parts.map(p => ({ part: p.part, frames: p.manifest.frames })), steps,
  }, null, 2) + "\n");
  console.log(`keys-capture-fork: ${steps.length} stills -> ${outDir}`);
  await rm(work, {recursive:true, force:true});
} catch (e) {
  console.error(`keys-capture-fork: failed; the takes so far are in ${work}`); throw e;
}
