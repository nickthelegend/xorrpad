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
  { beat: "Landing: the pad hero, then scroll", src: "landing-1.webm", in: 0.6, out: 8.1, vo: [["L01", 0.4]] },
  { beat: "Desk: sign the grant on the pad", src: "chat-1.webm", in: 2.0, out: 8.4, vo: [["L02", 0.2]], fx: [["accept", 5.56]] },
  { beat: "Desk: type to Autopilot", src: "chat-1.webm", in: "@type-0.2", out: "@send+0.9", vo: [["L03", 0.3]] },
  { beat: "Desk: the answer lands (fill + alert)", src: "chat-1.webm", in: "@answer-0.7", out: "@answer+2.0", vo: [["L04", 0.5]], fx: [["fill", 0.7]], lift: 0.7 },
  { beat: "Explorer: the BONK fill on the fork", src: "chat-1.webm", in: "@explorer-loaded-0.4", out: "@explorer-loaded+3.2" },
  { beat: "Markets: venue strip incl. Pacifica + Jupiter Prediction (zoom)", src: "venues-1.webm", in: "@markets-0.4", out: "@markets+3.4", zoom: [0, 0, 1120], vo: [["L05", 2.0]] },
  { beat: "Markets: Phoenix order book", src: "venues-1.webm", in: "@book-3.0", out: "@book+0.4" },
  { beat: "Autopilot: a 5x long refused over the $3 cap, before anything is signed", src: "venues-1.webm", in: "@autopilot-0.1", out: "@answer+1.8", fx: [["refuse", "@answer"]] },
  { beat: "Explorer: Phoenix Flight fill (Phoenix fork)", src: "phoenix-1.webm", in: "@explorer-loaded-0.3", out: "@explorer-logs", vo: [["L07", 0.3]] },
  { beat: "Explorer: Flight -> Phoenix Eternal logs (zoom)", src: "phoenix-1.webm", in: "@explorer-logs", out: "@explorer-logs+3.6", zoom: [320, 200, 1120] },
  { beat: "Rules: buy the dip, sell the high", src: "rules-1.webm", in: "@type-0.1", out: "@send+0.3", vo: [["L08", 0.3]] },
  { beat: "Rules: set", src: "rules-1.webm", in: "@answer-0.4", out: "@answer+1.0" },
  { beat: "Rules: the $4 rule", src: "rules-1.webm", in: "@type#2-0.1", out: "@send#2+0.3", vo: [["L09", 0.6]] },
  { beat: "Rules: fired on their own", src: "rules-1.webm", in: "@fired-4.0", out: "@fired+1.2", fx: [["refuse", 1.0]] },
  { beat: "Explorer: PerTradeCapExceeded in the program log (zoom)", src: "rules-1.webm", in: "@explorer-logs+0.1", out: "@explorer-logs+4.6", zoom: [320, 200, 1120] },
  { beat: "Strategy market: hire Momo", src: "hire-1.webm", in: "@type-0.1", out: "@type+2.8", vo: [["L10", 0.3]] },
  { beat: "Strategy market: hired", src: "hire-1.webm", in: "@answer-0.4", out: "@answer+1.0" },
  { beat: "Strategy market: hired, the signals arrive", src: "hire-1.webm", in: "@board", out: "@board+2.0", vo: [["L11b", 1.8]] },
  { beat: "Strategy market: two paid signals", src: "hire-1.webm", in: "@paid-1.0", out: "@paid+2.6", fx: [["fill", 1.0]] },
  { beat: "Explorer: Momo's USDC token account, balance 0.1 (zoom)", src: "momo-1.webm", in: "@explorer+3.2", out: "@explorer+6.6", zoom: [160, 120, 1120] },
  { beat: "Pad: knob (market, leverage, slippage, size), BUY -> CHECK with venue and fee -> ✓ -> RECEIPT, PORTFOLIO", src: "pad-keys-1", kind: "pad", in: 0.5, out: "@portfolio+2.5",
    vo: [["L12", 0.1], ["L13", "@buy+0.4"], ["L14", "@portfolio+1.3"]] },
  { beat: "Pad: MOMENTUM, its whole answer scrolling", src: "pad-keys-1", kind: "pad", in: "@momentum", out: "@grid" },
  { beat: "Pad: GRID", src: "pad-keys-1", kind: "pad", in: "@grid", out: "@grid+1.8" },
  { beat: "Pad: DCA raises a decision, ✗ refuses it", src: "pad-keys-1", kind: "pad", in: "@dca", out: "@dca-refuse+0.5" },
  { beat: "Pad: RISK, its whole answer scrolling", src: "pad-keys-1", kind: "pad", in: "@risk", out: "@yield" },
  { beat: "Pad: YIELD", src: "pad-keys-1", kind: "pad", in: "@yield", out: "@yield+1.8" },
  { beat: "Pad: REBALANCE", src: "pad-keys-1", kind: "pad", in: "@rebalance", out: "@momentum-hold-on-0.6" },
  { beat: "Pad: hold MOMENTUM (bot on), SELL -> ✓ -> RECEIPT, SCAN", src: "pad-keys-1", kind: "pad", in: "@momentum-hold-on-0.6", out: "@scan+2.0", vo: [["L15", "@sell"]] },
  { beat: "Pad: MIC, asked aloud, answered by Haiku in Chatterbox through the pad", src: "pad-mic-1", kind: "pad", in: 0.0, out: "@reply-end+0.6", vo: [["L16", -1.9]], extra: [["Q16", 0.5, -2], ["reply", "@reply", 0]] },
  { beat: "Pad: KILL: the 2 s hold, latch", src: "pad-kill-1", kind: "pad", in: 0.0, out: "@kill+1.4", vo: [["L17", 0.1]] },
  { beat: "Pad: FLATTEN ALL leads with what KILL stopped (cut over the live-inventory wait)", src: "pad-kill-1", kind: "pad", in: "@flatten-0.3", out: "@flatten+3.4" },
  { beat: "Desk: everything stopped", src: "killed-1.webm", in: "@rules-2.0", out: "@bots-0.9", extra: [["kill-spoken", "@rules-1.1", 0]] },
  { beat: "pm-AMM: YES on SOL above 80", src: "pmamm-1.webm", in: "@type-0.1", out: "@send+0.4", vo: [["L18", 0.2]] },
  { beat: "pm-AMM: filled", src: "pmamm-1.webm", in: "@answer-0.4", out: "@answer+2.4", fx: [["fill", 0.4]] },
  { beat: "Explorer: the pm-AMM trade", src: "pmamm-1.webm", in: "@explorer-loaded-0.2", out: "@explorer-loaded+2.8" },
  { beat: "Close: the pad on the desk", src: "device-1.webm", in: 4.4, out: 9.2, vo: [["L19", 0.9]] },
  { beat: "Close card + honesty line", src: card, kind: "still", dur: 7.0, vo: [["L20", 0.6]] },
];

// Cut points may name a take's own marks (takes.mjs writes them, seconds from the video's start): "@answer#2+0.6" is
// 0.6 s after the second `answer` mark. Pad takes resolve "@reply" / "@reply-end" from the MIC manifest and reply.wav.
import { readFileSync, existsSync } from "node:fs";
const probe = f => Number(spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f], { encoding: "utf8" }).stdout);
function at(seg, v) {
  if (typeof v === "number") return v;
  const m = /^@([\w-]+)(?:#(\d+))?([+-]\d+(?:\.\d+)?)?$/.exec(v);
  if (!m) throw Error(`bad cut point ${v} in ${seg.beat}`);
  const [, ev, nth = "1", delta = "0"] = m;
  let t;
  if (seg.kind === "pad") {
    const man = JSON.parse(readFileSync(path.join(takes, seg.src, "manifest.json"), "utf8"));
    if (ev === "reply" || ev === "reply-end") {
      const mic = man.steps.find(x => x.speechAtFrame != null);
      if (!mic) throw Error(`${seg.src}: no spoken answer in the manifest`);
      t = mic.speechAtFrame / man.fps + (ev === "reply-end" ? probe(path.join(takes, seg.src, "reply.wav")) : 0);
    } else if (ev === "flatten") {
      const k = man.steps.find(x => x.flattenAtFrame != null);
      if (!k) throw Error(`${seg.src}: no FLATTEN ALL plan in the manifest`);
      t = k.flattenAtFrame / man.fps;
    } else {
      const step = man.steps.find(x => x.key === ev);   // a pad key press, by its manifest name
      if (!step) throw Error(`${seg.src}: no key ${ev}`);
      t = step.frame / man.fps;
    }
  } else {
    const marks = JSON.parse(readFileSync(path.join(takes, seg.src.replace(/\.webm$/, ".json")), "utf8")).marks.filter(x => x.event === ev);
    if (marks.length < Number(nth)) throw Error(`${seg.src}: no mark ${ev}#${nth}`);
    t = marks[Number(nth) - 1].t;
  }
  return +(t + Number(delta)).toFixed(3);
}
for (const seg of EDL) {
  if (seg.in != null) seg.in = at(seg, seg.in);
  if (seg.out != null) seg.out = at(seg, seg.out);
  if (seg.out != null && !(seg.out > seg.in)) throw Error(`empty segment: ${seg.beat} ${seg.in} -> ${seg.out}`);
  for (const f of seg.fx || []) if (typeof f[1] === "string") f[1] = +(at(seg, f[1]) - seg.in).toFixed(3);
  for (const v of seg.vo || []) if (typeof v[1] === "string") v[1] = +(at(seg, v[1]) - seg.in).toFixed(3);
  for (const x of seg.extra || []) if (typeof x[1] === "string") x[1] = at(seg, x[1]);
}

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
    cues.push({ file: path.join(takes, s.src, "earcons.wav"), at: T, gain: -6, window: [s.in, dur] });   // only this segment's part of the take's earcons
  } else {
    run(["-loop", "1", "-t", String(dur), "-i", s.src, "-vf", `scale=${W}:${Hh},fps=30,format=yuv420p`, ...vcodec, file], s.beat);
  }
  for (const [id, off] of s.vo || []) cues.push({ file: path.join(vo, `${id}.wav`), at: T + off, gain: 0, vo: true, id });
  for (const [e, off, g = -10] of s.fx || []) cues.push({ file: path.join(EAR, `${e}.wav`), at: T + off, gain: g });
  for (const [id, off, g] of s.extra || []) cues.push({ file: id === "reply" ? path.join(takes, s.src, "reply.wav") : id === "kill-spoken" ? path.join(takes, "pad-kill-1", "kill-spoken.wav") : path.join(vo, `${id}.wav`), at: T + off - (s.in || 0), gain: g, id });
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
  const trim = c.window ? `atrim=start=${c.window[0]}:duration=${c.window[1]},asetpts=PTS-STARTPTS,` : skip ? `atrim=start=${skip},asetpts=PTS-STARTPTS,` : "";
  parts.push(`[${k + 1}:a]aresample=48000,aformat=channel_layouts=stereo,${trim}volume=${c.gain}dB,adelay=${delay}|${delay}[c${k}]`);
  (c.vo || ["reply", "Q16", "kill-spoken"].includes(c.id) ? voLabels : fxLabels).push(`[c${k}]`);
});
parts.push(`${voLabels.join("")}amix=inputs=${voLabels.length}:normalize=0,asplit=2[voice][key]`);
parts.push(`[0:a]volume=-15dB[bedraw]`, `[bedraw][key]sidechaincompress=threshold=0.02:ratio=6:attack=40:release=500[bed]`);
parts.push(`[voice][bed]${fxLabels.join("")}amix=inputs=${2 + fxLabels.length}:normalize=0,atrim=0:${total},afade=t=out:st=${(total - 1.5).toFixed(2)}:d=1.5,loudnorm=I=-16:TP=-1.5:LRA=11[mix]`);
run([...inputs, "-filter_complex", parts.join(";"), "-map", "[mix]", "-ar", "48000", "-c:a", "pcm_s16le", path.join(work, "mix.wav")], "mix");
run(["-i", path.join(work, "video.mp4"), "-i", path.join(work, "mix.wav"), "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-shortest", out], "mux");
writeFileSync(out + ".edl.json", JSON.stringify({ total, lift, segments: timeline.map(({ file, ...x }) => x), cues: cues.map(c => ({ ...c, file: path.basename(c.file), at: +c.at.toFixed(2) })) }, null, 2) + "\n");
rmSync(work, { recursive: true, force: true });
console.log(`assemble: ${out}`);
