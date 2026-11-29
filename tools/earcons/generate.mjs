#!/usr/bin/env node
// MIT · Copyright (c) 2026 Nivesh Gajengi
// Write every pad earcon as a 16 kHz mono 16-bit WAV, synthesized from the one
// table the firmware compiles (firmware/xorrpad/logic/earcons-table.h): two sine
// cues with 3 ms raised-cosine edges. renderEarcon() is the desk mirror's
// synthesis, which desk/test/pad-earcons.test.mjs holds to within one PCM step
// of the firmware's own samples. No voice here: speech is Chatterbox's job.
//
//   node tools/earcons/generate.mjs [outDir]     default docs/audio/earcons
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseEarcons, renderEarcon } from "../../desk/renderer/ui/earcons.mjs";

const RATE = 16000;
export function wav(pcm, rate = RATE) {
  const data = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength), h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + data.length, 4); h.write("WAVE", 8); h.write("fmt ", 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}
export async function earconTable() {
  return parseEarcons(await readFile(new URL("../../firmware/xorrpad/logic/earcons-table.h", import.meta.url), "utf8"));
}
// Which key plays which earcon (firmware/xorrpad/logic/keys.h keyChime and the call sites).
export const KEY_EARCONS = Object.freeze({
  select: "agent keys (MOMENTUM GRID DCA RISK YIELD REBALANCE), agent hold",
  buy: "BUY", sell: "SELL", accept: "✓ CONFIRM sent", refuse: "✗ REFUSE", fill: "receipt: the fill landed",
  kill_hold: "KILL pressed (hold two seconds)", kill: "KILL latched", alert: "desk error / price alert",
  mic_open: "MIC (or knob) held: recording starts", mic_close: "MIC released: recording sent",
  scan: "SCAN", ledger: "PORTFOLIO", tick: "knob detent (when enabled)", liq_alarm: "liquidation guard", cooldown: "tilt cooldown",
});

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const out = pathToFileURL(path.resolve(process.argv[2] || fileURLToPath(new URL("../../docs/audio/earcons", import.meta.url))) + "/");
  await mkdir(out, { recursive: true });
  const table = await earconTable(), manifest = [];
  for (const [name, e] of Object.entries(table)) {
    const bytes = wav(renderEarcon(e, 100));
    await writeFile(new URL(`${name}.wav`, out), bytes);
    manifest.push({ name, file: `${name}.wav`, plays: KEY_EARCONS[name] || "", cues: e.cues.map(([hz, ms]) => ({ hz, ms })), peak: e.peak,
                    samples: (bytes.length - 44) / 2, sha256: createHash("sha256").update(bytes).digest("hex") });
  }
  await writeFile(new URL("manifest.json", out), JSON.stringify({ source: "firmware/xorrpad/logic/earcons-table.h", sampleRate: RATE,
    synthesis: "two sine cues, 3 ms raised-cosine edges, phase restarts per cue (logic/earcons.h earconSample)", earcons: manifest }, null, 2) + "\n");
  console.log(`Wrote ${manifest.length} earcons to ${fileURLToPath(out)}`);
}
