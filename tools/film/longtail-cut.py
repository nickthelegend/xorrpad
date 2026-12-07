# MIT · Copyright (c) 2026 Nivesh Gajengi
"""Cut the Long Tail film from one live take (tools/film/longtail-take.mjs) and the narration WAVs.

Cuts only: no speed changes, no redraws. Each segment is a span of the live recording (desk, pad screen or the
Explorer page); a cut that jumps over a wait inside the take is listed in the shot list it writes. Text is drawn only
on the end card (Pillow; this ffmpeg has no drawtext).

    python3 tools/film/longtail-cut.py <takeDir> <voDir> <outDir>
"""
import json, subprocess, sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

take, vo, out = (Path(a) for a in sys.argv[1:4])
out.mkdir(parents=True, exist_ok=True)
W, H, FPS = 1920, 1080, 30
# (name, source, start, end, narration, narration offset)
SHOTS = [
    ("01-tail-pressed", "desk", 0.0, 11.5, "n1", 0.3),
    ("02-results-land", "desk", 37.5, 49.0, "n2", 0.2),
    ("03-pick-and-deep-reads", "desk", 49.0, 62.5, "n3", 0.3),
    ("04-pad-decision-yes", "pad", 0.0, 7.3, "n4", 0.5),
    ("05-call-filled", "desk", 61.0, 66.5, "n5", 0.3),
    ("06-explorer", "explorer", 2.0, 12.5, "n6", 0.3),
    ("07-end-card", "card", 0.0, 7.5, "n7", 0.4),
]
SRC = {"desk": take / "desk.webm", "pad": take / "pad" / "screen.mp4", "explorer": take / "page-1.webm", "demo": take / "demo" / "demo.webm"}
# A take may carry its own cut (cut.json): {"shots": [[name, source, start, end, narration|null, offset], ...],
# "live": [{"wav": path, "shot": name, "offset": s, "label": "..."}]}: live audio from the take (the desk's own speech).
CUT = json.loads((take / "cut.json").read_text()) if (take / "cut.json").exists() else {}
if CUT.get("shots"): SHOTS = [tuple(x) for x in CUT["shots"]]
LIVE = CUT.get("live", [])

def run(*a): subprocess.run(a, check=True)

def end_card(path):
    im = Image.new("RGB", (W, H), (0, 0, 0)); d = ImageDraw.Draw(im)
    big = ImageFont.truetype("/System/Library/Fonts/HelveticaNeue.ttc", 92, index=1)
    mid = ImageFont.truetype("/System/Library/Fonts/HelveticaNeue.ttc", 44)
    small = ImageFont.truetype("/System/Library/Fonts/HelveticaNeue.ttc", 28)
    lav, ink, muted = (171, 159, 242), (247, 247, 248), (160, 160, 170)
    d.text((160, 330), "xorrpad", font=big, fill=ink)
    d.text((160, 450), "XOR reads the long tail.", font=mid, fill=lav)
    d.text((160, 530), "Data by CoinGecko  ·  Jupiter v6 on Solana  ·  open source (MIT)", font=mid, fill=ink)
    d.text((160, 610), "github.com/nickthelegend/xorrpad", font=mid, fill=muted)
    d.text((160, 680), "Live demo: xorrpad-longtail.vercel.app", font=mid, fill=muted)
    d.text((160, 900), "Recorded live on a local fork of Solana mainnet running the real Jupiter and Pump.fun programs. No mainnet funds moved.", font=small, fill=muted)
    im.save(path)

segs, shotlist = [], []
for i, (name, src, a, b, n, off) in enumerate(SHOTS):
    dur = b - a
    seg = out / f"{name}.mp4"
    if src.startswith("still:"):
        # A frame the take itself rendered (e.g. the pad's decision screen), held: listed as a hold in the shot list.
        img = take / src[6:]
        run("ffmpeg", "-v", "error", "-y", "-loop", "1", "-t", str(dur), "-i", str(img), "-vf", f"scale=-2:{H}:flags=neighbor,pad={W}:{H}:(ow-iw)/2:0:black,fps={FPS}", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "16", str(seg))
    elif src == "card":
        png = out / "end-card.png"; end_card(png)
        run("ffmpeg", "-v", "error", "-y", "-loop", "1", "-t", str(dur), "-i", str(png), "-r", str(FPS), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "16", str(seg))
    else:
        if src == "pad":
            vf = f"scale=-2:{H}:flags=neighbor,pad={W}:{H}:(ow-iw)/2:0:black,fps={FPS}"
        else:
            vf = f"scale=-2:{H}:flags=lanczos,pad={W}:{H}:(ow-iw)/2:0:black,fps={FPS}"
        run("ffmpeg", "-v", "error", "-y", "-ss", str(a), "-t", str(dur), "-i", str(SRC[src]), "-vf", vf, "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "16", str(seg))
    segs.append(seg)
    shotlist.append({"shot": name, "source": src, "from": a, "to": b, "seconds": round(dur, 2), "narration": n})

lst = out / "segments.txt"; lst.write_text("".join(f"file '{s}'\n" for s in segs))
video = out / "video.mp4"
run("ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(lst), "-c", "copy", str(video))

# Narration at each shot's start (+ offset), the pad's own earcons under the pad shot.
t, inputs, filters, starts = 0.0, [], [], {}
labels_live = []
for i, (name, src, a, b, n, off) in enumerate(SHOTS):
    starts[name] = t
    if n:
        inputs += ["-i", str(vo / f"{n}.wav")]
        filters.append(f"[{len(inputs)//2 - 1}:a]aresample=48000,adelay={int((t + off) * 1000)}|{int((t + off) * 1000)}[a{i}]")
    if src == "pad":
        inputs += ["-i", str(take / "pad" / "earcons.wav")]
        filters.append(f"[{len(inputs)//2 - 1}:a]aresample=48000,volume=0.5,adelay={int(t * 1000)}|{int(t * 1000)}[e{i}]")
    t += b - a
for j, l in enumerate(LIVE):
    at = starts[l["shot"]] + l["offset"]
    inputs += ["-i", l["wav"]]
    filters.append(f"[{len(inputs)//2 - 1}:a]aresample=48000,volume=1.15,adelay={int(at * 1000)}|{int(at * 1000)}[l{j}]")
    labels_live.append(f"[l{j}]")
    shotlist.append({"live_audio": l.get("label", "live"), "at_seconds": round(at, 2), "wav": Path(l["wav"]).name})
labels = "".join(f"[a{i}]" for i, s in enumerate(SHOTS) if s[4]) + "".join(f"[e{i}]" for i, s in enumerate(SHOTS) if s[1] == "pad") + "".join(labels_live)
count = sum(1 for s in SHOTS if s[4]) + sum(1 for s in SHOTS if s[1] == "pad") + len(LIVE)
filters.append(f"{labels}amix=inputs={count}:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11[aout]")
audio = out / "audio.wav"
run("ffmpeg", "-v", "error", "-y", *inputs, "-filter_complex", ";".join(filters), "-map", "[aout]", "-t", str(t), "-ar", "48000", str(audio))
final = out / "xorrpad-longtail.mp4"
run("ffmpeg", "-v", "error", "-y", "-i", str(video), "-i", str(audio), "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", str(final))
(out / "shots.json").write_text(json.dumps({"total_seconds": round(t, 2), "shots": shotlist}, indent=1))
print(final, round(t, 2))
