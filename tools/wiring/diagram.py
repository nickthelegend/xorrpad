#!/usr/bin/env python3
# MIT · Copyright (c) 2026 Nivesh Gajengi
"""Draw the hand-wired v1 wiring diagram from firmware/xorrpad/config.h (the pins the firmware really uses).

    python3 tools/wiring/diagram.py            -> docs/images/circuit.png

Every GPIO number on the picture is parsed from config.h, so the drawing cannot drift from the firmware.
"""
import re
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
cfg = (ROOT / "firmware/xorrpad/config.h").read_text()
pin = lambda name: int(re.search(rf"#define {name}\s+(-?\d+)", cfg).group(1))
arr = lambda name: [int(x) for x in re.search(rf"{name}\[[^\]]*\]\s*=\s*\{{([^}}]*)\}}", cfg).group(1).split(",")]
ROWS, COLS = arr("ROW_PINS"), arr("COL_PINS")

W, H = 1840, 1270
BG, PANEL, LINE, INK, MUTED, LAV, DASH = (8, 8, 11), (22, 21, 30), (60, 56, 80), (245, 244, 250), (150, 146, 170), (183, 160, 255), (110, 100, 150)
img = Image.new("RGB", (W, H), BG)
d = ImageDraw.Draw(img)
def font(size, bold=False):
    for f in (["/System/Library/Fonts/Supplemental/Arial Bold.ttf"] if bold else []) + ["/System/Library/Fonts/Helvetica.ttc", "/System/Library/Fonts/Supplemental/Arial.ttf", "/Library/Fonts/Arial.ttf"]:
        try: return ImageFont.truetype(f, size)
        except OSError: pass
    return ImageFont.load_default()
F_T, F_H, F_P, F_S = font(34, True), font(22, True), font(18), font(15)

def box(x, y, w, h, title, sub=None, dashed=False):
    if dashed:
        for i in range(x, x + w, 14): d.line([(i, y), (min(i + 7, x + w), y)], DASH, 2); d.line([(i, y + h), (min(i + 7, x + w), y + h)], DASH, 2)
        for j in range(y, y + h, 14): d.line([(x, j), (x, min(j + 7, y + h))], DASH, 2); d.line([(x + w, j), (x + w, min(j + 7, y + h))], DASH, 2)
    else:
        d.rounded_rectangle([x, y, x + w, y + h], 14, fill=PANEL)
    d.text((x + 18, y + 14), title, INK, F_H)
    if sub: d.text((x + 18, y + 44), sub, MUTED, F_S)

ESP_X, ESP_W, ESP_Y, ESP_H = 760, 320, 160, 1010
LEFT_X, LEFT_W, RIGHT_X, RIGHT_W = 70, 430, 1340, 430
esp_left, esp_right = [], []

def module(side, y, title, sub, pins, power, dashed=False):
    """pins: [(module pin, gpio)]; drawn as straight lines to the ESP32 edge at the same height."""
    x, w = (LEFT_X, LEFT_W) if side == "L" else (RIGHT_X, RIGHT_W)
    h = 88 + 34 * len(pins) + (28 if power else 0)
    box(x, y, w, h, title, sub, dashed)
    for i, (name, gpio) in enumerate(pins):
        py = y + 92 + 34 * i
        if side == "L":
            d.text((x + 24, py - 10), name, INK, F_P)
            x0, x1 = x + w, ESP_X
            esp_left.append((py, gpio))
        else:
            d.text((x + w - 24 - d.textlength(name, font=F_P), py - 10), name, INK, F_P)
            x0, x1 = ESP_X + ESP_W, x
        col = DASH if dashed else LAV
        if dashed:
            for s in range(min(x0, x1), max(x0, x1), 12): d.line([(s, py), (s + 6, py)], col, 2)
        else:
            d.line([(x0, py), (x1, py)], col, 2)
        d.ellipse([x0 - 4, py - 4, x0 + 4, py + 4], fill=col)
        if side == "R": esp_right.append((py, gpio))
    if power: d.text((x + 24, y + h - 34), power, MUTED, F_S)
    return y + h

d.text((70, 48), "xorrpad v1 · hand-wired prototype wiring", INK, F_T)
d.text((70, 96), "Every GPIO below is read from firmware/xorrpad/config.h. All grounds common; 3V3 from the DevKit.", MUTED, F_P)

y = module("L", 260, "INMP441 microphone", "I2S RX · 16 kHz mono", [("SCK", pin("MIC_SCK")), ("WS", pin("MIC_WS")), ("SD", pin("MIC_SD"))], "VDD to 3V3 · GND to GND · L/R to GND")
y = module("L", y + 40, "MAX98357A amp + speaker", "I2S TX · 4–8 Ω speaker on the + / − terminals", [("BCLK", pin("SPK_BCLK")), ("LRC", pin("SPK_LRC")), ("DIN", pin("SPK_DIN"))], "Vin to 3V3 · GND to GND · SD to 3V3 (enable)")
y = module("L", y + 40, "EC11 rotary encoder (optional)", "the knob · not wired on the pictured prototype", [("A", pin("KNOB_A")), ("B", pin("KNOB_B")), ("SW", pin("KNOB_SW"))], "C (common) to GND · pull-ups in firmware", dashed=True)

y = module("R", 260, "ILI9341 2.8\" TFT 320×240 (SPI)", "LCDwiki MSP2807 · touch and SDO unconnected",
           [("CS", pin("TFT_CS")), ("RESET", pin("TFT_RST")), ("DC", pin("TFT_DC")), ("SDI (MOSI)", pin("TFT_MOSI")), ("SCK", pin("TFT_SCK")), ("LED", pin("TFT_BLK"))], "VCC to 3V3 · GND to GND")
my = y + 40
y = module("R", my, "Key matrix · 14 MX switches", "rows INPUT_PULLUP, columns driven low in turn",
           [(f"Row {i}", g) for i, g in enumerate(ROWS)] + [(f"Col {i}", g) for i, g in enumerate(COLS)], None)

# The ESP32-S3 with the pins it actually uses.
d.rounded_rectangle([ESP_X, ESP_Y, ESP_X + ESP_W, ESP_Y + ESP_H], 18, fill=(30, 26, 46), outline=LAV, width=3)
d.text((ESP_X + 24, ESP_Y + 20), "ESP32-S3", INK, F_T)
d.text((ESP_X + 24, ESP_Y + 64), "DevKitC-1 · WROOM-1 N16R8", MUTED, F_P)
d.text((ESP_X + 24, ESP_Y + 88), "16 MB flash · 8 MB OPI PSRAM", MUTED, F_P)
for py, g in esp_left: d.text((ESP_X + 14, py - 10), f"GPIO {g}", LAV, F_P)
for py, g in esp_right:
    t = f"GPIO {g}"; d.text((ESP_X + ESP_W - 14 - d.textlength(t, font=F_P), py - 10), t, LAV, F_P)
d.text((ESP_X + 24, ESP_Y + ESP_H - 96), f"WS2812 status LED · GPIO {pin('STATUS_LED')}", INK, F_S)
d.text((ESP_X + 24, ESP_Y + ESP_H - 70), "(on the DevKit)", MUTED, F_S)
d.text((ESP_X + 24, ESP_Y + ESP_H - 40), "USB-C power + flashing", MUTED, F_S)

# The matrix itself: which key sits where (firmware/README.md table), under the matrix box.
gx, gy, cs = RIGHT_X + 30, y + 30, 90
keys = [["K1 mic", "K2", "K3", None], ["K4", "K5", "K6", "K7"], ["K8", "K9", "K10", "K11"], ["K12", "K13", "K14", None]]
d.text((gx, gy - 4), "Key positions (Row × Col)", MUTED, F_S)
for r, row in enumerate(keys):
    for c, k in enumerate(row):
        x0, y0 = gx + c * (cs + 6), gy + 22 + r * 40
        if k: d.rounded_rectangle([x0, y0, x0 + cs, y0 + 32], 6, fill=PANEL); d.text((x0 + 10, y0 + 7), k, INK, F_S)
        else: d.text((x0 + 10, y0 + 7), "—", LINE, F_S)
d.text((70, H - 40), "Hand-wired v1: no matrix diodes (one key at a time). The PCB draft (hardware/) adds a 1N4148W per key.  MIT · xorrpad", MUTED, F_S)

out = ROOT / "docs/images/circuit.png"
out.parent.mkdir(parents=True, exist_ok=True)
img.save(out, optimize=True)
print(out, img.size)
