#!/usr/bin/env python3
"""Render the XORR mark (xorr-v2 landing/src/components/XorrMark.tsx, 2026-11-19) as PNGs for the badge.

The badge draws PNGs with no alpha blending, so every image is opaque on the app's ground colour.
Geometry, in the mark's 100-unit box: falling stroke (25,27)->(73,75) lavender, rising stroke
(25,75)->(73,27) white, stroke 17, a 27-wide gap in the ground colour under the rising stroke,
and a lavender point at (84,16) r 6.5.
"""
import os, sys
from PIL import Image, ImageDraw, ImageFont

LAV, WHITE = (0xAB, 0x9F, 0xF2), (0xF7, 0xF7, 0xF8)
SS = 8  # supersampling

def line(d, p1, p2, w, color, k):
    (x1, y1), (x2, y2) = [(x * k, y * k) for x, y in (p1, p2)]
    d.line([(x1, y1), (x2, y2)], fill=color, width=round(w * k))
    r = w * k / 2
    for x, y in ((x1, y1), (x2, y2)):
        d.ellipse([x - r, y - r, x + r, y + r], fill=color)

def mark(size, ground, tight=True):
    # Tight box: the glyph's own frame "16 9 75 75".
    ox, oy, box = (16, 9, 75) if tight else (0, 0, 100)
    k = size * SS / box
    img = Image.new("RGB", (size * SS, size * SS), ground)
    d = ImageDraw.Draw(img)
    sh = lambda p: (p[0] - ox, p[1] - oy)
    line(d, sh((25, 27)), sh((73, 75)), 17, LAV, k)
    line(d, sh((25, 75)), sh((73, 27)), 27, ground, k)
    line(d, sh((25, 75)), sh((73, 27)), 17, WHITE, k)
    cx, cy = sh((84, 16)); r = 6.5 * k
    d.ellipse([cx * k - r, cy * k - r, cx * k + r, cy * k + r], fill=LAV)
    return img.resize((size, size), Image.LANCZOS)

def wordmark(height, ground, font_path):
    # Mark standing in for the X, then "ORR" in Inter Bold (as XorrWordmark draws it).
    m = mark(round(height * 1.15), ground)
    font = ImageFont.truetype(font_path, round(height * 1.05 * SS))
    tmp = ImageDraw.Draw(Image.new("RGB", (1, 1)))
    l, t, r, b = tmp.textbbox((0, 0), "ORR", font=font)
    gap = round(height * 0.12)
    W = m.width + gap + (r - l) // SS + 2
    H = max(m.height, height + 4)
    big = Image.new("RGB", (W * SS, H * SS), ground)
    d = ImageDraw.Draw(big)
    d.text(((m.width + gap) * SS - l, (H * SS - (b - t)) // 2 - t), "ORR", font=font, fill=WHITE)
    img = big.resize((W, H), Image.LANCZOS)
    img.paste(m, (0, (H - m.height) // 2))
    return img

if __name__ == "__main__":
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
    font = sys.argv[1] if len(sys.argv) > 1 else "/Volumes/Extreme SSD/Projects/xorr-v2/assets/fonts/Inter-Bold.ttf"
    ground = (0x0A, 0x0A, 0x0C)
    os.makedirs(f"{root}/app/art", exist_ok=True)
    # The badge's PNGs: a palette keeps them small (the docs: ~1 byte a pixel while decoding).
    for name, img in {
        "art/wordmark.png": wordmark(20, ground, font),
        "art/mark-64.png": mark(64, ground),
        "art/mark-24.png": mark(24, ground),
    }.items():
        img.quantize(colors=64, method=Image.Quantize.MEDIANCUT).save(f"{root}/app/{name}", optimize=True)
        print(name, img.size, os.path.getsize(f"{root}/app/{name}"), "bytes")
    # The Solana Pay icon wallets show: the mark on black, untight frame like the app icon.
    icon = mark(192, (0, 0, 0), tight=False)
    icon.save(f"{root}/server/public/icon.png", optimize=True)
    print("server/public/icon.png", icon.size)
