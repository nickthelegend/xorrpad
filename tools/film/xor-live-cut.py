# MIT · Copyright (c) 2026 Nivesh Gajengi
"""Cut the XOR Live film (Long Tail · AI Agents) from its live takes and the narration WAVs.

Cuts only: no speed changes, no redraws of program output. Sources:
  tour   the hosted XOR Live page (tools/film/xor-live-tour.mjs): LIVE
  badge  the badge app on the live simulator, a real fill on a local copy of mainnet (badge-tour-take.mjs): SIM
  pad    xorrpad voice turns on the film rig's desk on a local mainnet fork (voice-pad.sh): FORK. Each turn plays the
         spoken question (Chatterbox voice) at the mic-open frame and the desk's own spoken reply (Deepgram Aura) at the
         frame the pad starts speaking. The pad renders frame by frame, so the agent's thinking time is not shown.
Text is drawn only as labels, the spoken question and the end card (Pillow; this ffmpeg has no drawtext).

    python3 tools/film/xor-live-cut.py <filmDir> <outDir>
filmDir holds tour1/, badge4/, voice/ (pad2/ and the question WAVs) and cut2/vo/ (narration).
"""
import json, subprocess, sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

film, out = Path(sys.argv[1]), Path(sys.argv[2])
seg_dir = out / "segments"; seg_dir.mkdir(parents=True, exist_ok=True)
W, H, FPS = 1920, 1080, 30
VO = film / "cut2" / "vo"
PAD = film / "voice" / "pad2"
HN = "/System/Library/Fonts/HelveticaNeue.ttc"
font = lambda size, bold=False: ImageFont.truetype(HN, size, index=1 if bold else 0)

LIVE, SIM, FORK = "LIVE · XOR Live, hosted", "SIM · badge app, local copy of mainnet", "FORK · xorrpad desk, local mainnet fork"
# (name, kind, source, start, end, label, [(wav, offset_s, gain)], question text for pad turns)
SHOTS = [
    ("01-live-tape", "video", film / "tour1" / "tour.webm", 0.5, 9.2, LIVE, [(VO / "n1.wav", 0.3, 1.0)], None),
    ("02-live-decisions", "video", film / "tour1" / "tour.webm", 30.1, 37.5, LIVE, [], None),
    ("03-badge-signal", "video", film / "badge5" / "badge-tour.webm", 1.0, 10.4, SIM, [(VO / "n2.wav", 0.3, 1.0)], None),
    ("04-badge-tabs", "video", film / "badge5" / "badge-tour.webm", 10.4, 20.0, SIM, [(VO / "n3.wav", 0.3, 1.0)], None),
    ("05-badge-buy", "video", film / "badge5" / "badge-tour.webm", 21.0, 42.0, SIM, [(VO / "n4.wav", 1.2, 1.0)], None),
    ("06-badge-trades", "video", film / "badge5" / "badge-tour.webm", 46.5, 54.0, SIM, [(VO / "n5.wav", 0.6, 1.0)], None),
    ("07-pad-intro", "padstill", PAD / "01-q1", 0, 3.2, FORK, [(VO / "n6.wav", 0.2, 1.0)], None),
    ("08-pad-size", "pad", PAD / "01-q1", 0, None, FORK, [], "Set my trade size to ten dollars."),
    ("09-pad-backtest", "pad", PAD / "03-q3b", 0, None, FORK, [], "Backtest every book strategy on SOL over the last month."),
    ("10-pad-trigger", "pad", PAD / "04-q4b", 0, None, FORK, [], "When SOL drops below fifty, short ten dollars at two x."),
    ("11-pad-buy", "pad", PAD / "07-q5b-yes", 0, None, FORK, [], "Buy ten dollars of Bonk."),
    ("12-end", "card", None, 0, 5.5, None, [(VO / "n7.wav", 0.4, 1.0)], None),
]
QWAV = {"01-q1": "q1", "03-q3b": "q3b", "04-q4b": "q4b", "07-q5b-yes": "q5b-yes"}

def run(*a): subprocess.run([str(x) for x in a], check=True)
def dur(p): return float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(p)], capture_output=True, text=True, check=True).stdout)

def label_png(text, path):
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(im); f = font(24, True)
    w = d.textlength(text, font=f); d.rounded_rectangle((48, 40, 48 + w + 40, 88), 24, fill=(10, 9, 14, 210)); d.text((68, 50), text, font=f, fill=(190, 182, 245))
    im.save(path)

def pad_frame(question, path):
    """Dark stage, a plain bezel for the pad's 640×480 screen (scaled 1.7× to 1088×816), and the spoken question."""
    im = Image.new("RGBA", (W, H), (11, 10, 16, 255)); d = ImageDraw.Draw(im)
    x, y, sw, sh = (W - 1088) // 2, 200, 1088, 816
    d.rounded_rectangle((x - 36, y - 36, x + sw + 36, y + sh + 36), 48, fill=(28, 26, 36))
    d.rounded_rectangle((x - 6, y - 6, x + sw + 6, y + sh + 6), 14, fill=(0, 0, 0))
    if question:
        f = font(44); t = f"“{question}”"; w = d.textlength(t, font=f); d.text(((W - w) / 2, 92), t, font=f, fill=(245, 245, 250))
        s = font(22); n = "spoken into the pad (Chatterbox voice) · the agent's own reply is Deepgram Aura · thinking time not shown"
        w2 = d.textlength(n, font=s); d.text(((W - w2) / 2, 1040), n, font=s, fill=(130, 128, 145))
    im.save(path)
    return x, y

def end_card(path):
    im = Image.new("RGB", (W, H), (0, 0, 0)); d = ImageDraw.Draw(im)
    lines = [("XOR Live", font(96, True), (255, 255, 255), 330), ("An AI agent for Solana's long tail, on the Breakpoint badge and the xorrpad", font(36), (200, 198, 215), 470),
             ("xor-live.201-18-198-162.sslip.io", font(34, True), (171, 159, 242), 590), ("github.com/nickthelegend/xorrpad", font(34), (200, 198, 215), 650),
             ("Data by CoinGecko", font(28), (130, 128, 145), 790)]
    for t, f, c, yy in lines: w = d.textlength(t, font=f); d.text(((W - w) / 2, yy), t, font=f, fill=c)
    im.save(path)

shotlist, narration, t_at = [], [], 0.0
for name, kind, src, start, end, label, audio, question in SHOTS:
    outp = seg_dir / f"{name}.mp4"
    # Narration runs across cuts: it is mixed over the whole film after the concat, at the shot's start + offset.
    narration += [(p, t_at + off, g) for p, off, g in audio if p.parent == VO]
    audio = [a for a in audio if a[0].parent != VO]
    lab = seg_dir / f"{name}-label.png"
    if label: label_png(label, lab)
    if kind == "video":
        length = end - start
        ins = ["-ss", start, "-t", length, "-i", src]
        vf = "[0:v]fps=30,scale=1920:1080,format=yuv420p[v0]"
        if label: ins += ["-i", lab]; audio_base = 2; vf += ";[v0][1:v]overlay=0:0[v]"
        else: audio_base = 1; vf += ";[v0]null[v]"
    elif kind in ("pad", "padstill"):
        m = json.loads((src / "manifest.json").read_text())
        frame_png = seg_dir / f"{name}-frame.png"; x, y = pad_frame(question, frame_png)
        if kind == "pad":
            steps = json.loads((src.parent / f"{src.name}.json").read_text())["steps"]
            speech = next((s.get("speechAtFrame") for s in steps if s.get("speechAtFrame")), None)
            length = m["frames"] / FPS
            mic = next(s["frame"] for s in m["sounds"] if s["kind"] == "mic_open") / FPS
            audio += [(src / "earcons.wav", 0, 1.0), (film / "voice" / f"{QWAV[src.name]}.wav", mic, 1.0)]
            if speech and (src / "reply.wav").exists():
                audio.append((src / "reply.wav", speech / FPS, 1.0)); length = max(length, speech / FPS + dur(src / "reply.wav") + 0.4)
            ins = ["-i", src / "screen.mp4"]
        else:
            length = end
            ins = ["-i", src / "screen.mp4"]
        ins += ["-loop", "1", "-t", length, "-i", frame_png, "-i", lab]
        pad_v = "[0:v]fps=30,scale=1088:816:flags=lanczos,tpad=stop_mode=clone:stop_duration=30[p]" if kind == "pad" else "[0:v]trim=end_frame=1,loop=loop=-1:size=1,fps=30,scale=1088:816:flags=lanczos[p]"
        vf = f"{pad_v};[1:v][p]overlay={x}:{y}[b];[b][2:v]overlay=0:0,format=yuv420p[v]"
        audio_base = 3
    else:  # card
        length = end; card = seg_dir / f"{name}.png"; end_card(card)
        ins = ["-loop", "1", "-t", length, "-i", card]; vf = "[0:v]fps=30,format=yuv420p[v]"; audio_base = 1
    a_args, a_parts, a_tags = [], [], []
    for i, (p, off, g) in enumerate(audio):
        a_args += ["-i", p]; ms = int(off * 1000)
        a_parts.append(f"[{audio_base + i}:a]aresample=48000,aformat=channel_layouts=stereo,volume={g},adelay={ms}|{ms}[a{i}]"); a_tags.append(f"[a{i}]")
    bed = f"anullsrc=r=48000:cl=stereo,atrim=0:{length}[bed]"
    afilter = ";".join(a_parts + [bed, "".join(a_tags) + f"[bed]amix=inputs={len(a_tags) + 1}:normalize=0:duration=longest,atrim=0:{length}[a]"])
    run("ffmpeg", "-loglevel", "error", "-y", *ins, *a_args, "-filter_complex", vf + ";" + afilter, "-map", "[v]", "-map", "[a]",
        "-t", f"{length:.3f}", "-r", FPS, "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", outp)
    shotlist.append((name, kind, str(src.relative_to(film)) if src else "card", start, round(length + (start if kind == "video" else 0), 2), label, round(length, 2)))
    t_at += round(length * FPS) / FPS
    print(f"{name}: {length:.1f}s")

lst = seg_dir / "concat.txt"; lst.write_text("".join(f"file '{seg_dir / (s[0] + '.mp4')}'\n" for s in shotlist))
final = out / "xor-live-longtail.mp4"
joined = seg_dir / "joined.mp4"
run("ffmpeg", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", lst, "-c", "copy", joined)
n_in, n_parts = [], []
for i, (p, at, g) in enumerate(narration):
    n_in += ["-i", p]; ms = int(at * 1000)
    n_parts.append(f"[{i + 1}:a]aresample=48000,aformat=channel_layouts=stereo,volume={g},adelay={ms}|{ms}[n{i}]")
mix = ";".join(n_parts + ["[0:a]" + "".join(f"[n{i}]" for i in range(len(narration))) + f"amix=inputs={len(narration) + 1}:normalize=0:duration=first[a]"])
run("ffmpeg", "-loglevel", "error", "-y", "-i", joined, *n_in, "-filter_complex", mix, "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", final)
for p, at, _ in narration: print(f"narration {p.name} {at:.1f}–{at + dur(p):.1f}s")
total = dur(final)
md = ["# XOR Live film: shot list", "", f"Total {total:.1f} s. Cuts only, no speed changes. Every frame is a real run; text added = labels, the spoken questions, the end card.", "",
      "| # | Shot | Source | In | Out | Label | Length |", "|---|---|---|---|---|---|---|"]
for i, (name, kind, src, a, b, label, length) in enumerate(shotlist, 1): md.append(f"| {i} | {name} | {src} | {a} | {b} | {label or ''} | {length} s |")
md += ["", "Pad turns: the pad renders frame by frame; the agent's thinking time between the question and the reply is not shown. The spoken question is a Chatterbox voice; the reply is the desk's own Deepgram Aura audio."]
(out / "SHOTS.md").write_text("\n".join(md) + "\n")
print(f"{final} {total:.1f}s")
