#!/usr/bin/env node
// MIT · Copyright (c) 2026 Nivesh Gajengi
/** FILM: the music bed, synthesized here (nothing downloaded): slow additive chords (D minor 9, B-flat major 7,
 * F major 7, C 6/9, eight seconds each, raised-cosine crossfades) with a little detune drift; at `lift` seconds a
 * second layer comes in (the chord an octave up, and a soft 72 bpm pulse on the root), which is the lift when the
 * first fill lands. 48 kHz stereo 16-bit WAV, peak near -12 dBFS; the mix sets the final level.
 *
 *   node tools/film/bed.mjs <out.wav> <seconds> <liftSeconds> */
import { writeFileSync } from "node:fs";

const [out, secArg, liftArg] = process.argv.slice(2);
if (!out) { console.error("usage: bed.mjs <out.wav> <seconds> <liftSeconds>"); process.exit(2); }
const SR = 48000, dur = Number(secArg || 180), lift = Number(liftArg || 23), N = Math.ceil(dur * SR);
const hz = m => 440 * 2 ** ((m - 69) / 12);
// MIDI voicings, low to high.
const CHORDS = [[38, 50, 53, 57, 60, 64], [34, 46, 50, 53, 57, 62], [41, 48, 53, 57, 60, 64], [36, 48, 52, 57, 62, 64]];
const SPAN = 8, FADE = 2.5;
const L = new Float32Array(N), R = new Float32Array(N);
const smooth = x => x <= 0 ? 0 : x >= 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * x);
for (let c = 0; c * SPAN < dur + SPAN; c++) {
  const chord = CHORDS[c % CHORDS.length], t0 = c * SPAN - FADE / 2, t1 = (c + 1) * SPAN + FADE / 2;
  const a = Math.max(0, Math.floor(t0 * SR)), b = Math.min(N, Math.ceil(t1 * SR));
  chord.forEach((m, k) => {
    const f = hz(m), pan = 0.5 + (k / (chord.length - 1) - 0.5) * 0.6, amp = (k === 0 ? 0.11 : 0.06) / (1 + k * 0.15);
    const det = 1 + (k % 2 ? 0.0012 : -0.0009), ph = k * 1.7 + c;
    for (let i = a; i < b; i++) {
      const t = i / SR, env = smooth((t - t0) / FADE) * smooth((t1 - t) / FADE);
      const drift = 1 + 0.0007 * Math.sin(2 * Math.PI * 0.11 * t + k);
      let s = Math.sin(2 * Math.PI * f * drift * t + ph) + 0.5 * Math.sin(2 * Math.PI * f * det * t + ph * 2);
      // After the lift: the same voicing an octave up, quieter, slowly breathing.
      if (k > 0 && t > lift) s += smooth((t - lift) / 3) * 0.35 * Math.sin(2 * Math.PI * 2 * f * t + ph) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 0.07 * t + k));
      const v = s * amp * env;
      L[i] += v * (1 - pan) * 2; R[i] += v * pan * 2;
    }
  });
  // The pulse: a soft sine thump on the chord's root, 72 bpm, after the lift.
  const root = hz(chord[0] + 12), beat = 60 / 72;
  for (let bt = Math.ceil(Math.max(t0, lift) / beat) * beat; bt < Math.min(t1, dur); bt += beat) {
    const s0 = Math.floor(bt * SR), len = Math.floor(0.45 * SR), g = 0.07 * smooth((bt - lift) / 4);
    for (let j = 0; j < len && s0 + j < N; j++) {
      const t = j / SR, env = Math.min(1, t / 0.012) * Math.exp(-t * 7);
      const x = g * env * Math.sin(2 * Math.PI * root * t);
      L[s0 + j] += x; R[s0 + j] += x;
    }
  }
}
// Global fade in / out, then normalise to -12 dBFS.
let peak = 0;
for (let i = 0; i < N; i++) { const t = i / SR, g = smooth(t / 2.5) * smooth((dur - t) / 4); L[i] *= g; R[i] *= g; peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i])); }
const norm = 0.25 / (peak || 1), buf = Buffer.alloc(44 + N * 4);
buf.write("RIFF", 0); buf.writeUInt32LE(36 + N * 4, 4); buf.write("WAVEfmt ", 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(N * 4, 40);
for (let i = 0; i < N; i++) { buf.writeInt16LE(Math.round(L[i] * norm * 32767), 44 + i * 4); buf.writeInt16LE(Math.round(R[i] * norm * 32767), 46 + i * 4); }
writeFileSync(out, buf);
console.log(`bed: ${dur}s, lift at ${lift}s -> ${out}`);
