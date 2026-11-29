#!/usr/bin/env node
// MIT · Copyright (c) 2026 Nivesh Gajengi
/** FILM: cut the live takes into docs/film/xorr-product-film.mp4 (1920 × 1080, H.264 + AAC, ≤ 3:00).
 * Only cuts: every frame comes from a take as recorded (desk takes pillarboxed at their 1440 × 900 size scaled to
 * 1080 high, pad takes nearest-neighbour from the firmware renderer's 640 × 480, explorer pages as captured). A zoom
 * is a crop of at least 1067 × 667 of the 1440 × 900 frame (≤ 1.35x), measured from a still. Sound: the pad takes'
 * own earcon tracks, the desk events' earcons from docs/audio/earcons, the Chatterbox narration lines, the desk's
 * own spoken answer (MIC), and the synthesized bed (tools/film/bed.mjs) ducked under the voice.
 *
 *   node tools/film/assemble.mjs <takesDir> <voDir> <cardPng> <out.mp4> [--preview]
 * Writes <out>.edl.json: every segment's source, in/out and its start in the film. */
import path from "node:path";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const [takes, vo, card, outArg, flag] = process.argv.slice(2), out = outArg && path.resolve(outArg);
if (!out) { console.error("usage: assemble.mjs <takesDir> <voDir> <cardPng> <out.mp4> [--preview]"); process.exit(2); }
const preview = flag === "--preview";
const root = fileURLToPath(new URL("../../", import.meta.url));
const EAR = path.join(root, "docs/audio/earcons");
const work = out + ".parts"; rmSync(work, { recursive: true, force: true }); mkdirSync(work, { recursive: true });

// kind: desk (1440×900 webm) | pad (640×480 mp4 + earcons.wav) | still (png)
// vo: [line, offset]; fx: [earcon, offset, gainDb]; lift: offset where the bed lifts; zoom: [x, y, w] in 1440×900 (h = w·0.625).
const EDL = [
  { beat: "Landing", src: "landing-1.webm", in: 0.8, out: 9.3, vo: [["L01", 0.4]] },
  { beat: "Desk: sign the grant", src: "chat-1.webm", in: 2.0, out: 8.3, vo: [["L02", 0.2]], fx: [["accept", 5.55]] },
  { beat: "Desk: talk, it trades", src: "chat-1.webm", in: 9.2, out: 17.6, vo: [["L03", 0.3], ["L04b", 6.6]], fx: [["fill", 6.6]], lift: 6.6 },
  { beat: "Explorer: the BONK fill on the fork", src: "chat-1.webm", in: 21.3, out: 25.2 },
  { beat: "Markets: every venue", src: "venues-1.webm", in: 11.8, out: 14.2, vo: [["L05", 2.1]] },
  { beat: "Markets: Phoenix order book", src: "venues-1.webm", in: 19.2, out: 22.6 },
  { beat: "Autopilot: long SOL 1x -> Phoenix, pad-signed", src: "venues-1.webm", in: 23.6, out: 31.4, vo: [["L06", 2.4]], fx: [["select", 7.0]] },
  { beat: "Autopilot: 5x refused over the cap", src: "venues-1.webm", in: 33.6, out: 38.8, fx: [["refuse", 3.66]] },
  { beat: "Explorer: Phoenix Flight fill (Phoenix fork)", src: "phoenix-2.webm", in: 3.0, out: 6.2, vo: [["L07", 0.3]] },
  { beat: "Explorer: Flight -> Phoenix Eternal logs (zoom)", src: "phoenix-2.webm", in: 6.2, out: 10.9, zoom: [320, 200, 1120] },
  { beat: "Rules: buy the dip, sell the high", src: "rules-1.webm", in: 1.5, out: 9.6, vo: [["L08", 0.3]], fx: [["fill", 8.2]] },
  { beat: "Rules: the $4 rule", src: "rules-1.webm", in: 11.6, out: 18.4, vo: [["L09", 3.6]] },
  { beat: "Rules: fired on their own", src: "rules-1.webm", in: 20.5, out: 24.4, fx: [["refuse", 0.6]] },
  { beat: "Explorer: PerTradeCapExceeded in the program log", src: "rules-1.webm", in: 28.3, out: 30.6 },
  { beat: "Explorer: the log line (zoom)", src: "rules-1.webm", in: 30.8, out: 35.6, zoom: [320, 200, 1120] },
  { beat: "Strategy market: hire Momo", src: "hire-1.webm", in: 4.0, out: 11.6, vo: [["L10", 0.4]] },
  { beat: "Strategy market: two paid signals", src: "hire-1.webm", in: 20.8, out: 31.0, vo: [["L11", 1.6]], fx: [["fill", 6.4], ["fill", 6.9]] },
  { beat: "Explorer: a payment to Momo", src: "hire-1.webm", in: 32.4, out: 34.9 },
  { beat: "Explorer: Momo's USDC, read from chain", src: "hire-1.webm", in: 40.0, out: 43.2, zoom: [160, 120, 1120] },
  { beat: "Pad: every key", src: "pad-desk-1/keys", kind: "pad", in: 0.3, out: 29.5, vo: [["L12", 0.2], ["L13", 5.2], ["L14", 16.9]] },
  { beat: "Pad: MIC", src: "pad-desk-2/mic", kind: "pad", in: 0.0, out: 11.3, vo: [["L16", -1.6]], extra: [["Q16", 0.5, 0], ["reply", 3.17, 0]] },
  { beat: "Pad: KILL", src: "pad-kill-1", kind: "pad", in: 0.0, out: 5.7, vo: [["L17", 0.1]] },
  { beat: "Desk: everything stopped", src: "killed-1.webm", in: 6.2, out: 12.2 },
  { beat: "pm-AMM: YES on SOL above 80", src: "pmamm-1.webm", in: 1.5, out: 9.6, vo: [["L18", 0.4]], fx: [["fill", 7.4]] },
  { beat: "Explorer: the pm-AMM trade", src: "pmamm-1.webm", in: 15.3, out: 18.4 },
  { beat: "Close: the pad on the desk", src: "device-1.webm", in: 5.0, out: 9.0, vo: [["L19", 0.3]] },
  { beat: "Close card + honesty line", src: card, kind: "still", dur: 7.4, vo: [["L20b", 1.0]] },
];

const run = (args, what) => { const r = spawnSync("ffmpeg", ["-v", "error", "-y", ...args], { encoding: "utf8", maxBuffer: 1 << 26 }); if (r.status !== 0) throw Error(`${what}: ${r.stderr}`); };
const W = preview ? 960 : 1920, Hh = preview ? 540 : 1080, vcodec = preview ? ["-c:v", "libx264", "-preset", "veryfast", "-crf", "28"] : ["-c:v", "libx264", "-preset", "slow", "-crf", "17"];
let T = 0; const timeline = [], cues = [];
EDL.forEach((s, i) => {
  const kind = s.kind || (s.src.endsWith(".png") ? "still" : "desk"), file = path.join(work, `${String(i).padStart(2, "0")}.mp4`);
  const dur = kind === "still" ? s.dur : +(s.out - s.in).toFixed(3);
  let vf;
  if (kind === "desk") {
    const z = s.zoom ? `crop=${s.zoom[2]}:${Math.round(s.zoom[2] * 0.625)}:${s.zoom[0]}:${s.zoom[1]},` : "";
    const dh = Hh, dw = Math.round(Hh * 1.6);
    vf = `${z}scale=${dw}:${dh}:flags=lanczos,pad=${W}:${Hh}:(ow-iw)/2:0:black,fps=30,format=yuv420p`;
    run(["-ss", String(s.in), "-to", String(s.out), "-i", path.join(takes, s.src), "-an", "-vf", vf, ...vcodec, file], s.beat);
  } else if (kind === "pad") {
    vf = `scale=${Math.round(Hh * 4 / 3)}:${Hh}:flags=neighbor,pad=${W}:${Hh}:(ow-iw)/2:0:black,fps=30,format=yuv420p`;
    run(["-ss", String(s.in), "-to", String(s.out), "-i", path.join(takes, s.src, "screen.mp4"), "-an", "-vf", vf, ...vcodec, file], s.beat);
    cues.push({ file: path.join(takes, s.src, "earcons.wav"), at: T - s.in, gain: -6, trimStart: 0 });
  } else {
    run(["-loop", "1", "-t", String(dur), "-i", s.src, "-vf", `scale=${W}:${Hh},fps=30,format=yuv420p`, ...vcodec, file], s.beat);
  }
  for (const [id, off] of s.vo || []) cues.push({ file: path.join(vo, `${id}.wav`), at: T + off, gain: 0, vo: true, id });
  for (const [e, off, g = -10] of s.fx || []) cues.push({ file: path.join(EAR, `${e}.wav`), at: T + off, gain: g });
  for (const [id, off, g] of s.extra || []) cues.push({ file: id === "reply" ? path.join(takes, s.src, "reply.wav") : path.join(vo, `${id}.wav`), at: T + off - (s.in || 0), gain: g, id });
  timeline.push({ n: i + 1, start: +T.toFixed(2), end: +(T + dur).toFixed(2), beat: s.beat, source: kind === "still" ? path.basename(s.src) : s.src, in: s.in ?? null, out: s.out ?? null, zoom: s.zoom ? +(1440 / s.zoom[2]).toFixed(3) : null,
    vo: (s.vo || []).map(v => v[0]), lift: s.lift != null ? +(T + s.lift).toFixed(2) : undefined, file });
  T += dur;
});
const total = +T.toFixed(2), lift = timeline.find(x => x.lift != null)?.lift ?? 20;
console.log(`assemble: ${EDL.length} segments, ${total}s, bed lift at ${lift}s`);
if (total > 180) throw Error(`over 3:00: ${total}s`);

// Video: concat the parts.
writeFileSync(path.join(work, "list.txt"), timeline.map(x => `file '${x.file}'`).join("\n") + "\n");
run(["-f", "concat", "-safe", "0", "-i", path.join(work, "list.txt"), "-c", "copy", path.join(work, "video.mp4")], "concat");

// Sound: the bed, then every cue at its time; the bed ducks under the voice.
const bed = path.join(work, "bed.wav");
const b = spawnSync("node", [path.join(root, "tools/film/bed.mjs"), bed, String(Math.ceil(total + 1)), String(lift)], { encoding: "utf8" });
if (b.status !== 0) throw Error("bed: " + b.stderr);
const inputs = ["-i", bed], parts = [], voLabels = [], fxLabels = [];
cues.forEach((c, k) => {
  inputs.push("-i", c.file);
  const delay = Math.max(0, Math.round(c.at * 1000)), skip = c.at < 0 ? -c.at : 0;
  parts.push(`[${k + 1}:a]aresample=48000,aformat=channel_layouts=stereo,${skip ? `atrim=start=${skip},asetpts=PTS-STARTPTS,` : ""}volume=${c.gain}dB,adelay=${delay}|${delay}[c${k}]`);
  (c.vo || c.id === "reply" || c.id === "Q16" ? voLabels : fxLabels).push(`[c${k}]`);
});
parts.push(`${voLabels.join("")}amix=inputs=${voLabels.length}:normalize=0,asplit=2[voice][key]`);
parts.push(`[0:a]volume=-15dB[bedraw]`, `[bedraw][key]sidechaincompress=threshold=0.02:ratio=6:attack=40:release=500[bed]`);
parts.push(`[voice][bed]${fxLabels.join("")}amix=inputs=${2 + fxLabels.length}:normalize=0,atrim=0:${total},afade=t=out:st=${(total - 1.5).toFixed(2)}:d=1.5,loudnorm=I=-16:TP=-1.5:LRA=11[mix]`);
run([...inputs, "-filter_complex", parts.join(";"), "-map", "[mix]", "-ar", "48000", "-c:a", "pcm_s16le", path.join(work, "mix.wav")], "mix");
run(["-i", path.join(work, "video.mp4"), "-i", path.join(work, "mix.wav"), "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-shortest", out], "mux");
writeFileSync(out + ".edl.json", JSON.stringify({ total, lift, segments: timeline.map(({ file, ...x }) => x), cues: cues.map(c => ({ ...c, file: path.basename(c.file), at: +c.at.toFixed(2) })) }, null, 2) + "\n");
rmSync(work, { recursive: true, force: true });
console.log(`assemble: ${out}`);
