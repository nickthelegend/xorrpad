#!/usr/bin/env python3
# MIT · Copyright (c) 2026 Nivesh Gajengi
"""Bake the pad's LVGL art into C: the XORR ghost frames, the XORR mark and the market logos.

  python3 tools/padart/make-pad-art.py --xorr ../xorr-v2 [--logos-c <edition logos.c>] [--logo-png SYM=path ...]

Ghost frames come from the XORR app's own art (assets/art/scenes, the onboarding ghost), cropped to what is drawn and
stored as LVGL I8 images: a 256-colour palette with alpha, one byte a pixel, decoded whole when drawn
(LV_BIN_DECODER_RAM_LOAD). The mark is drawn from the app's vector (src/ui/XorrLogo.tsx: a lavender falling stroke, a
white rising stroke over it with a gap, a lavender point). Logos are 40 px RGB565A8.
Writes firmware/xorrpad/src/art/xp_art.c and xp_art.h.
"""
import argparse, os, re, sys
from PIL import Image, ImageDraw

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'firmware', 'xorrpad', 'src', 'art')

# name -> (scene file, size in px). Big frames own a whole state; small ones sit in a card beside an answer.
GHOSTS = {
    'kill': ('kill-switch.png', 72), 'offline': ('offline.png', 72), 'listen': ('empty-inbox.png', 72),
    'success': ('filled.png', 72), 'idle': ('agent-paused.png', 72), 'scan': ('search.png', 64),
    'empty': ('empty-positions.png', 72), 'fixing': ('fixing.png', 72), 'pair': ('onb-keys.png', 72),
    'fund': ('deposit.png', 64), 'cooldown': ('loss.png', 72), 'alerts': ('alerts-empty.png', 72),
    'agent': ('call-megaphone.png', 60), 'think': ('agent-thinking.png', 60), 'paused': ('agent-paused.png', 60),
    'boton': ('onb-markets.png', 60), 'kill_s': ('kill-switch.png', 56),
}

def crop(im):
    box = im.getchannel('A').point(lambda a: 255 if a > 8 else 0).getbbox()
    return im.crop(box) if box else im

def fit(im, size):
    im = crop(im.convert('RGBA'))
    s = size / max(im.size)
    w, h = max(1, round(im.size[0] * s)), max(1, round(im.size[1] * s))
    im = im.resize((w, h), Image.LANCZOS)
    out = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    out.paste(im, ((size - w) // 2, size - h))  # sit on the floor of the box
    return out

def i8(name, im):
    q = im.quantize(colors=256, method=Image.FASTOCTREE, dither=Image.NONE)
    pal = q.getpalette('RGBA') if hasattr(q, 'getpalette') else None
    try:
        pal = q.getpalette(rawmode='RGBA')
    except TypeError:
        pass
    n = len(pal) // 4
    pal = pal + [0, 0, 0, 0] * (256 - n)
    w, h = im.size
    data = bytearray()
    for i in range(256):  # LVGL palette entries are lv_color32_t: B, G, R, A
        r, g, b, a = pal[i * 4:i * 4 + 4]
        data += bytes([b, g, r, a])
    data += q.tobytes()
    return emit(name, data, w, h, 'LV_COLOR_FORMAT_I8', w)

def rgb565a8(name, im):
    im = im.convert('RGBA')
    w, h = im.size
    rgb, alpha = bytearray(), bytearray()
    for r, g, b, a in zip(*[iter(im.tobytes())] * 4):
        v = ((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3)
        rgb += bytes([v & 0xFF, v >> 8])
        alpha.append(a)
    return emit(name, rgb + alpha, w, h, 'LV_COLOR_FORMAT_RGB565A8', w * 2)

def emit(name, data, w, h, cf, stride):
    rows = [', '.join('0x%02x' % b for b in data[i:i + 24]) for i in range(0, len(data), 24)]
    return (f'static LV_ATTRIBUTE_LARGE_CONST const uint8_t {name}_px[{len(data)}] = {{\n  ' + ',\n  '.join(rows) + '\n};\n'
            f'const lv_image_dsc_t {name} = {{\n  .header = {{.magic = LV_IMAGE_HEADER_MAGIC, .cf = {cf}, .w = {w}, .h = {h}, .stride = {stride}}},\n'
            f'  .data_size = sizeof {name}_px,\n  .data = {name}_px,\n}};\n')

def mark(size):
    # The XORR mark at 4x, then down: src/ui/XorrLogo.tsx geometry in a 100-unit box.
    S = size * 4
    im = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    k = S / 100
    def line(p, q, width, col):
        d.line([(p[0] * k, p[1] * k), (q[0] * k, q[1] * k)], fill=col, width=round(width * k))
        for c in (p, q):
            r = width * k / 2
            d.ellipse([c[0] * k - r, c[1] * k - r, c[0] * k + r, c[1] * k + r], fill=col)
    lav, ink = (0xAB, 0x9F, 0xF2, 255), (0xF7, 0xF7, 0xF8, 255)
    line((25, 27), (73, 75), 17, lav)
    # the gap the rising stroke cuts: punch it out (the stage is black, the mark sits on it)
    gap = Image.new('L', (S, S), 0)
    gd = ImageDraw.Draw(gap)
    gd.line([(25 * k, 75 * k), (73 * k, 27 * k)], fill=255, width=round(27 * k))
    for c in ((25, 75), (73, 27)):
        r = 27 * k / 2
        gd.ellipse([c[0] * k - r, c[1] * k - r, c[0] * k + r, c[1] * k + r], fill=255)
    a = im.getchannel('A')
    a.paste(0, mask=gap)
    im.putalpha(a)
    d = ImageDraw.Draw(im)
    line((25, 75), (73, 27), 17, ink)
    r = 6.5 * k
    d.ellipse([84 * k - r, 16 * k - r, 84 * k + r, 16 * k + r], fill=lav)
    im = im.crop(im.getchannel('A').getbbox())  # the mark's own extent, so `size` is the drawn size
    return im.resize((size, round(size * im.size[1] / im.size[0])), Image.LANCZOS)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--xorr', required=True, help='the XORR app repo (xorr-v2)')
    ap.add_argument('--logos-c', help='an existing generated logos.c (40 px RGB565A8) to take arrays from')
    ap.add_argument('--logo-png', action='append', default=[], help='SYM=path to a logo PNG')
    a = ap.parse_args()
    scenes = os.path.join(a.xorr, 'assets', 'art', 'scenes')
    os.makedirs(OUT, exist_ok=True)
    c = ['/* Generated by tools/padart/make-pad-art.py. Do not edit.',
         ' * Ghost frames: the XORR app\'s own art (xorr-v2 assets/art/scenes). Logos are trademarks of their owners,',
         ' * shown to identify the asset traded. Copyright (c) 2026 Nivesh Gajengi. MIT License. */',
         '#include "xp_art.h"', '']
    h = ['/* The pad\'s baked art (tools/padart/make-pad-art.py). Copyright (c) 2026 Nivesh Gajengi. MIT License. */',
         '#pragma once', '#include "lvgl.h"', '#ifdef __cplusplus', 'extern "C" {', '#endif']
    for name, (f, size) in GHOSTS.items():
        sym = f'xp_ghost_{name}'
        c.append(i8(sym, fit(Image.open(os.path.join(scenes, f)), size)))
        h.append(f'extern const lv_image_dsc_t {sym}; /* {f}, {size} px */')
    for size in (16, 28):  # xp_mark_16 sits in the status bar, xp_mark_28 on the boot card
        sym = f'xp_mark_{size}'
        c.append(rgb565a8(sym, mark(size)))
        h.append(f'extern const lv_image_dsc_t {sym};')
    logos = []
    if a.logos_c:
        src = open(a.logos_c).read()
        for m in re.finditer(r'\{"([A-Z0-9]+)", &ou_logo_([A-Z0-9]+)\}', src):
            key = m.group(1)
            px = re.search(r'static const uint8_t ou_logo_%s_px\[\d+\] = \{.*?\};' % key, src, re.S)
            if not px:
                continue
            c.append(px.group(0).replace('static const uint8_t ou_logo_', 'static LV_ATTRIBUTE_LARGE_CONST const uint8_t xp_logo_'))
            c.append(f'static const lv_image_dsc_t xp_logo_{key} = {{\n  .header = {{.magic = LV_IMAGE_HEADER_MAGIC, .cf = LV_COLOR_FORMAT_RGB565A8, .w = 40, .h = 40, .stride = 80}},\n  .data_size = sizeof xp_logo_{key}_px,\n  .data = xp_logo_{key}_px,\n}};\n')
            logos.append(key)
    for spec in a.logo_png:
        key, path = spec.split('=', 1)
        im = Image.open(path).convert('RGBA').resize((40, 40), Image.LANCZOS)
        c.append(rgb565a8(f'xp_logo_{key}', im).replace('const lv_image_dsc_t', 'static const lv_image_dsc_t', 1))
        logos = [k for k in logos if k != key] + [key]
    c.append('const xp_logo_t XP_LOGOS[] = {')
    c += [f'  {{"{k}", &xp_logo_{k}}},' for k in logos]
    c.append('};')
    c.append(f'const int XP_LOGO_N = {len(logos)};')
    h += ['typedef struct {', '  const char *key;', '  const lv_image_dsc_t *img;', '} xp_logo_t;',
          'extern const xp_logo_t XP_LOGOS[];', 'extern const int XP_LOGO_N;', '#ifdef __cplusplus', '}', '#endif']
    open(os.path.join(OUT, 'xp_art.c'), 'w').write('\n'.join(c) + '\n')
    open(os.path.join(OUT, 'xp_art.h'), 'w').write('\n'.join(h) + '\n')
    print('ghosts', len(GHOSTS), 'logos', len(logos), ' '.join(logos))

if __name__ == '__main__':
    main()
