# MIT · Copyright (c) 2026 Nivesh Gajengi
"""Cut 3 of the XOR Live film (Long Tail · AI Agents): CoinGecko first, XOR deciding on camera, then its two homes.

Cuts only: no speed changes, no redraws of program output. Jump cuts inside a shot (the wait for an answer, the steps
between badge screens) are named in the shot's second label line. Sources (all real runs):
  tour   the hosted XOR Live page (xor-live-tour3.mjs): LIVE. "Hear XOR" audio is the page's own /api/voice (Aura).
  webpad the web pad at /pad (pad-web-take.mjs): LIVE. Questions typed on screen; answers are the page's own Aura audio,
         laid where the page played them (a long answer is cut at a sentence end).
  badge  the badge's XORR app on the live simulator (badge-trending-take.mjs): SIM, a throwaway wallet pays on a local
         validator holding copies of the route's mainnet accounts.
  pad    one voice turn on the xorrpad film rig's desk (voice-pad.sh, from cut 2): FORK, a local mainnet fork.
Text drawn on top: the provenance label, one context line, subtitles of the narration, the pad's spoken question, the
end card (Pillow; this ffmpeg has no drawtext). Narration: local Chatterbox (voice am_adam), cut3/vo/*.wav.

    python3 tools/film/xor-live-cut3.py <filmDir> <outDir>
"""
import json, re, subprocess, sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

film, out = Path(sys.argv[1]), Path(sys.argv[2])
seg_dir = out / "segments"; seg_dir.mkdir(parents=True, exist_ok=True)
W, H, FPS = 1920, 1080, 30
VO = out / "vo"
LINES = json.loads((out / "lines.json").read_text())
HN = "/System/Library/Fonts/HelveticaNeue.ttc"
font = lambda size, bold=False: ImageFont.truetype(HN, size, index=1 if bold else 0)

LIVE, WEB = "LIVE · XOR Live, hosted", "LIVE · web pad, hosted (no wallet)"
SIM, FORK = "SIM · badge app, local validator", "FORK · xorrpad desk, local mainnet fork"
T5, T4 = film / "tour5" / "tour.webm", film / "tour4" / "tour.webm"
P2, P4 = film / "webpad2", film / "webpad4"
B = film / "badge9" / "badge.webm"
PADQ = film / "voice" / "pad2" / "02-q2"

# (name, kind, source, in, out, label, context line, [(audio, offset in shot, audio start, audio length or None)], [(vo key, offset in shot)])
SHOTS = [
    ("01-call", "video", T5, 0.5, 27.6, LIVE, "XOR's open call · “Hear XOR”: the page speaks it (Deepgram Aura)",
     [(film / "tour5" / "voice-d7f81d.mp3", 10.1, 0, None)], [("v01", 0.3)]),
    ("02-tape", "video", T4, 12.6, 19.0, LIVE, "every swap on the pools it watches, from CoinGecko's WebSocket", [], [("v02", 0.4)]),
    ("03-decide", "video", T4, 23.2, 36.4, LIVE, "a decision arriving live: “thinking…”, then every tool call and the call; the ledger line counts it", [], [("v03", 0.3)]),
    ("04-taken", "video", T4, 45.7, 55.6, LIVE, "positions (sim = simulated badge fill) and the last CoinGecko scan", [], [("v04", 0.1)]),
    ("05-pad-trending", "video", P2 / "pad.webm", 2.0, 9.9, WEB, "the xorrpad's own voice agent · questions typed", [], [("v05", 1.2)]),
    ("06-pad-trending-answer", "video", P2 / "pad.webm", 19.6, 38.2, WEB, "answer spoken by the page (Aura), cut at a sentence end · wait for the voice cut",
     [(P2 / "speech-1.mp3", 0, 0, 18.4)], []),
    ("07-pad-buy", "video", P2 / "pad.webm", 101.0, 104.0, WEB, "a trade over the confirm limit waits for a spoken yes", [], [("v07", 0.5)]),
    ("08-pad-buy-held", "video", P2 / "pad.webm", 107.3, 108.6, WEB, "a trade over the confirm limit waits for a spoken yes · waits cut", [], []),
    ("09-pad-buy-say", "video", P2 / "pad.webm", 111.7, 118.2, WEB, "a trade over the confirm limit waits for a spoken yes · waits cut",
     [(P2 / "speech-3.mp3", 0, 0, None)], []),
    ("10-pad-yes", "video", P2 / "pad.webm", 121.1, 122.4, WEB, "“yes”: a real Jupiter quote, then the web pad stops: it can't sign", [], []),
    ("11-pad-yes-say", "video", P2 / "pad.webm", 126.0, 134.4, WEB, "“yes”: a real Jupiter quote, then the web pad stops: it can't sign · waits cut",
     [(P2 / "speech-4.mp3", 0, 0, None)], []),
    ("12-badge-trending", "video", B, 18.4, 26.4, SIM, "Trending: CoinGecko's trending Solana pools · cuts between steps", [], [("v09", 0.2)]),
    ("13-badge-qr", "video", B, 28.9, 34.0, SIM, "SELECT: a buy of that exact mint, as a Solana Pay QR · cuts between steps", [], [("v10", 0.6)]),
    ("14-badge-filled", "video", B, 38.2, 46.6, SIM, "a throwaway wallet pays on a local validator with copies of mainnet accounts", [], [("v11", 0.3)]),
    ("15-badge-xor", "video", B, 1.0, 9.6, SIM + " · XOR's 11:34 UTC call", "the XOR tab: XOR's call, taken on a simulated badge (proof: docs/proof/xor-loop-2026-12-15.json)", [], [("v08", 0.3)]),
    ("16-pad-record", "video", P4 / "pad.webm", 5.0, 10.6, WEB, "the pad's voice agent · question typed", [], [("v06", 0.3)]),
    ("17-pad-record-answer", "video", P4 / "pad.webm", 25.04, 45.8, WEB, "XOR's graded record, spoken by the page (Aura) · last sentence cut · wait for the voice cut",
     [(P4 / "speech-1.mp3", 0, 0, 20.55)], []),
    ("18-pad-hw", "pad", PADQ, 0, 4.3, FORK, None, [], []),
    ("19-end", "card", None, 0, 5.0, None, None, [], [("v13", 0.4)]),
]
PADQ_TEXT = "What is XOR watching on the long tail right now?"

def run(*a):
    """ffmpeg, retried once: on this Mac a memory watchdog can stop a long encode (exit 255)."""
    for attempt in (1, 2):
        r = subprocess.run([str(x) for x in a])
        if r.returncode == 0: return
        if attempt == 2: raise subprocess.CalledProcessError(r.returncode, a)
def dur(p): return float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(p)], capture_output=True, text=True, check=True).stdout)

def wrap(d, text, f, width):
    lines, cur = [], ""
    for w in text.split():
        t = f"{cur} {w}".strip()
        if cur and d.textlength(t, font=f) > width: lines.append(cur); cur = w
        else: cur = t
    return lines + ([cur] if cur else [])

def label_png(text, sub, path):
    """Provenance label and one context line, in the empty left margin (x < 340) beside the full-width app screen."""
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(im); f, s = font(22, True), font(18)
    big, small = wrap(d, text, f, 276), wrap(d, sub, s, 276) if sub else []
    h = 18 + 30 * len(big) + (10 + 25 * len(small) if small else 0) + 12
    d.rounded_rectangle((24, 28, 330, 28 + h), 16, fill=(10, 9, 14, 220))
    y = 44
    for t in big: d.text((40, y), t, font=f, fill=(190, 182, 245)); y += 30
    y += 10
    for t in small: d.text((40, y), t, font=s, fill=(205, 203, 218)); y += 25
    im.save(path)

def pad_frame(question, path):
    """Dark stage, a plain bezel for the pad's 640×480 screen (scaled 1.7× to 1088×816), and the spoken question."""
    im = Image.new("RGBA", (W, H), (11, 10, 16, 255)); d = ImageDraw.Draw(im)
    x, y, sw, sh = (W - 1088) // 2, 200, 1088, 816
    d.rounded_rectangle((x - 36, y - 36, x + sw + 36, y + sh + 36), 48, fill=(28, 26, 36))
    d.rounded_rectangle((x - 6, y - 6, x + sw + 6, y + sh + 6), 14, fill=(0, 0, 0))
    f = font(44); t = f"“{question}”"; w = d.textlength(t, font=f); d.text(((W - w) / 2, 92), t, font=f, fill=(245, 245, 250))
    s = font(22); n = "spoken into the pad (Chatterbox voice) · the agent's reply is Deepgram Aura · thinking time not shown · reply cut after its first sentence"
    w2 = d.textlength(n, font=s); d.text(((W - w2) / 2, 1040), n, font=s, fill=(130, 128, 145))
    im.save(path)
    return x, y

def end_card(path):
    im = Image.new("RGB", (W, H), (0, 0, 0)); d = ImageDraw.Draw(im)
    lines = [("XOR Live", font(96, True), (255, 255, 255), 300), ("An AI agent for Solana's long tail, on the Breakpoint badge and the xorrpad", font(36), (200, 198, 215), 440),
             ("xor-live.201-18-198-162.sslip.io", font(34, True), (171, 159, 242), 560), ("xor-live.201-18-198-162.sslip.io/pad  ·  the pad in your browser", font(30), (171, 159, 242), 615),
             ("github.com/nickthelegend/xorrpad", font(34), (200, 198, 215), 680), ("Data by CoinGecko", font(30, True), (200, 198, 215), 800)]
    for t, f, c, yy in lines: w = d.textlength(t, font=f); d.text(((W - w) / 2, yy), t, font=f, fill=c)
    im.save(path)

def sub_png(text, path):
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(im); f = font(30)
    w = d.textlength(text, font=f); x = (W - w) / 2
    d.rounded_rectangle((x - 18, 1004, x + w + 18, 1050), 10, fill=(0, 0, 0, 190)); d.text((x, 1010), text, font=f, fill=(250, 250, 252))
    im.save(path)

def chunks(text, limit=78):
    """Subtitle pieces: sentences, then clauses, at most `limit` characters."""
    out = []
    for sent in re.split(r"(?<=[.!?])\s+", text.strip()):
        parts, cur = re.split(r"(?<=[,:;])\s+", sent), ""
        for p in parts:
            if cur and len(cur) + 1 + len(p) > limit: out.append(cur); cur = p
            else: cur = f"{cur} {p}".strip()
        if cur: out.append(cur)
    return out

shotlist, narration, t_at = [], [], 0.0
for name, kind, src, start, end, label, sub, audio, vo in SHOTS:
    outp = seg_dir / f"{name}.mp4"
    narration += [(k, t_at + off) for k, off in vo]
    lab = seg_dir / f"{name}-label.png"
    if label: label_png(label, sub, lab)
    if kind == "video":
        length = end - start
        ins = ["-ss", start, "-t", length, "-i", src, "-i", lab]
        vf = "[0:v]fps=30,scale=1920:1080,format=yuv420p[v0];[v0][1:v]overlay=0:0[v]"; audio_base = 2
        clips = audio
    elif kind == "pad":
        m = json.loads((src / "manifest.json").read_text())
        steps = json.loads((src.parent / f"{src.name}.json").read_text())["steps"]
        speech = next(s["speechAtFrame"] for s in steps if s.get("speechAtFrame")) / FPS
        mic = next(s["frame"] for s in m["sounds"] if s["kind"] == "mic_open") / FPS
        length = speech + end + 0.4   # the reply up to the end of its first sentence
        frame_png = seg_dir / f"{name}-frame.png"; x, y = pad_frame(PADQ_TEXT, frame_png)
        ins = ["-i", src / "screen.mp4", "-loop", "1", "-t", length, "-i", frame_png, "-i", lab]
        vf = f"[0:v]fps=30,scale=1088:816:flags=lanczos,tpad=stop_mode=clone:stop_duration=30[p];[1:v][p]overlay={x}:{y}[b];[b][2:v]overlay=0:0,format=yuv420p[v]"
        audio_base = 3
        clips = [(src / "earcons.wav", 0, 0, None), (film / "voice" / "q2.wav", mic, 0, None), (src / "reply.wav", speech, 0, end)]
    else:
        length = end; card = seg_dir / f"{name}.png"; end_card(card)
        ins = ["-loop", "1", "-t", length, "-i", card]; vf = "[0:v]fps=30,format=yuv420p[v]"; audio_base = 1; clips = []
    a_args, a_parts, a_tags = [], [], []
    for i, (p, off, a0, alen) in enumerate(clips):
        a_args += ["-i", p]; ms = int(off * 1000)
        trim = f"atrim={a0}:{a0 + alen},afade=t=out:st={a0 + alen - 0.15}:d=0.15," if alen else (f"atrim={a0}," if a0 else "")
        a_parts.append(f"[{audio_base + i}:a]{trim}asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,adelay={ms}|{ms}[a{i}]"); a_tags.append(f"[a{i}]")
    bed = f"anullsrc=r=48000:cl=stereo,atrim=0:{length}[bed]"
    afilter = ";".join(a_parts + [bed, "".join(a_tags) + f"[bed]amix=inputs={len(a_tags) + 1}:normalize=0:duration=longest,atrim=0:{length}[a]"])
    run("ffmpeg", "-loglevel", "error", "-y", *ins, *a_args, "-filter_complex", vf + ";" + afilter, "-map", "[v]", "-map", "[a]",
        "-t", f"{length:.3f}", "-r", FPS, "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", outp)
    real = dur(outp)
    shotlist.append((name, str(src.relative_to(film)) if src else "card", start, end if kind == "video" else None, label, round(real, 2), t_at))
    t_at += real
    print(f"{name}: {real:.2f}s (ends {t_at:.1f})")

lst = seg_dir / "concat.txt"; lst.write_text("".join(f"file '{seg_dir / (s[0] + '.mp4')}'\n" for s in shotlist))
joined = seg_dir / "joined.mp4"
run("ffmpeg", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", lst, "-c", "copy", joined)

# Narration over the whole film, and its subtitles (each piece timed by its share of the line's characters).
subs = []
for k, at in narration:
    d = dur(VO / f"{k}.wav"); pieces = chunks(LINES[k]); total = sum(len(p) for p in pieces); t = at
    for p in pieces: span = d * len(p) / total; subs.append((p, t, t + span)); t += span
n_in, n_parts = [], []
for i, (k, at) in enumerate(narration):
    n_in += ["-i", VO / f"{k}.wav"]; ms = int(at * 1000)
    n_parts.append(f"[{i + 1}:a]aresample=48000,aformat=channel_layouts=stereo,adelay={ms}|{ms}[n{i}]")
s_in, s_parts, prev = [], [], "[0:v]"
base = 1 + len(narration)
for j, (p, a, b) in enumerate(subs):
    png = seg_dir / f"sub-{j:02d}.png"; sub_png(p, png); s_in += ["-i", png]
    tag = f"[s{j}]"; s_parts.append(f"{prev}[{base + j}:v]overlay=0:0:enable='between(t,{a:.3f},{b:.3f})'{tag}"); prev = tag
mix = ";".join(n_parts + ["[0:a]" + "".join(f"[n{i}]" for i in range(len(narration))) + f"amix=inputs={len(narration) + 1}:normalize=0:duration=first,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[a]"] + s_parts)
final = out / "xor-live-longtail.mp4"
run("ffmpeg", "-loglevel", "error", "-y", "-i", joined, *n_in, *s_in, "-filter_complex", mix, "-map", prev, "-map", "[a]",
    "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-r", FPS, "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", final)
total = dur(final)
md = ["# XOR Live film, cut 3: shot list", "", f"Total {total:.1f} s. Cuts only, no speed changes. Every frame is a real run; text added = labels, subtitles of the narration, the pad's spoken question, the end card.", "",
      "| # | At | Shot | Source | In | Out | Label | Length |", "|---|---|---|---|---|---|---|---|"]
for i, (name, src, a, b, label, length, at) in enumerate(shotlist, 1): md.append(f"| {i} | {at:.1f} | {name} | {src} | {a} | {b if b is not None else ''} | {label or ''} | {length} s |")
md += ["", "## Narration (Chatterbox, am_adam)", ""] + [f"- {at:.1f} s · {k}: {LINES[k]}" for k, at in narration]
(out / "SHOTS.md").write_text("\n".join(md) + "\n")
print(f"{final} {total:.1f}s")
