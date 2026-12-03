#!/usr/bin/env python3
# MIT · Copyright (c) 2026 Nivesh Gajengi
"""The v5 hero screens and a 2x contact sheet of every captured screen, from the funded-fork keys capture.

  node tools/padsim/keys-capture-fork.mjs        (fork + film rig up; see that file)
  python3 tools/uipreview/v5-heroes.py [extra.png ...]

Heroes (docs/screens/v5/<name>.png at 320x240 and <name>@2x.png): market, the BUY check, the receipt of its fill,
positions holding what it bought, an agent key's answer, and KILL's stopped screen. contact-sheet.png puts every
2x still of the capture side by side (plus any extra PNGs named on the command line, such as the data-free boot and
offline frames from tools/uipreview/preview).
"""
import hashlib, json, os, re, shutil, sys
from PIL import Image, ImageDraw

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
KEYS, OUT = os.path.join(ROOT, 'docs/screens/keys'), os.path.join(ROOT, 'docs/screens/v5')
m = json.load(open(os.path.join(KEYS, 'manifest.json')))
if 'parts' not in m:
    raise SystemExit('Setup required: capture with tools/padsim/keys-capture-fork.mjs (a funded fork desk)')
stills = [s['still'] for s in m['steps']]
def pick(pattern, why):
    for s in stills:
        if re.search(pattern, s):
            return s
    raise SystemExit(f'no still matches {pattern} ({why})')
HEROES = [
    ('market', pick(r'-market-pulse\.png$', 'resting'), 'the resting market screen: the live SOL quote and its hourly closes'),
    ('buy-check', pick(r'-buy\.png$', 'BUY'), "BUY at the knob's size: the desk's Meteora decision with its fee and compare code"),
    ('receipt', pick(r'-yes\.png$', 'YES'), "YES held: the receipt of that BUY's fill on the local fork"),
    ('positions', pick(r'-positions\.png$', 'resting positions'), 'the positions page holding the SOL the BUY filled'),
    ('agent-answer', pick(r'-risk\.png$', 'agent key'), "an agent key's answer on that position, as the desk's headline"),
    ('kill', pick(r'-kill-plan\.png$', 'KILL'), 'KILL held and latched: what it stopped on the desk (a running bot and rule)'),
]
os.makedirs(OUT, exist_ok=True)
sha = lambda p: hashlib.sha256(open(p, 'rb').read()).hexdigest()
steps = {s['still']: s for s in m['steps']}
screens = []
for name, still, what in HEROES:
    shutil.copyfile(os.path.join(KEYS, '1x', still), os.path.join(OUT, name + '.png'))
    shutil.copyfile(os.path.join(KEYS, still), os.path.join(OUT, name + '@2x.png'))
    screens.append({'screen': name, 'from': 'docs/screens/keys/' + still, 'desk_answer': steps[still].get('answer'), 'what': what,
                    'sha256': {f: sha(os.path.join(OUT, f)) for f in (name + '.png', name + '@2x.png')}})

hardware = {}
for proof in sorted(__import__('glob').glob(os.path.join(ROOT, 'docs/proof/pad-*-fork.json'))) + [os.path.join(ROOT,'docs/proof',n) for n in ('pad-perps.json','pad-predict.json') if os.path.isfile(os.path.join(ROOT,'docs/proof',n))]:
    record = json.load(open(proof))
    for record in [record] + ([{**record['mainnet'], 'at': record['mainnet']['steps'][0]['at']}] if isinstance(record.get('mainnet'), dict) and 'records' in record['mainnet'] else []):
        frames = record.get('frames', [])
        for i, frame in enumerate(record.get('records', []) + [{'page': r['name'], 'row': r['rows'][r['selected']]} for r in record.get('reviews', [])]):
            name = frames[i]['name'] if i < len(frames) else frame['page']
            if os.path.exists(os.path.join(OUT, name + '@2x.png')):
                hardware[name] = {'screen': name, 'from': os.path.relpath(proof, ROOT),
                                  'what': 'Paired pad venue record', 'capturedAt': record['at'], 'desk_answer': frame,
                                  'sha256': {f: sha(os.path.join(OUT, f)) for f in (name+'.png', name+'@2x.png')}}
screens.extend(hardware.values())

# the contact sheet: every 2x still, four across, captioned
tiles = [(s, os.path.join(KEYS, s)) for s in stills] + [(os.path.basename(p), p) for p in sys.argv[1:]]
tiles += [(name+'.png', os.path.join(OUT, name+'@2x.png')) for name in hardware]
cols, tw, th, pad, cap = 4, 640, 480, 12, 28
rows = (len(tiles) + cols - 1) // cols
sheet = Image.new('RGB', (cols * (tw + pad) + pad, rows * (th + cap + pad) + pad), (24, 24, 28))
d = ImageDraw.Draw(sheet)
for i, (label, path) in enumerate(tiles):
    x, y = pad + (i % cols) * (tw + pad), pad + (i // cols) * (th + cap + pad)
    im = Image.open(path).convert('RGB')
    if im.size != (tw, th):
        im = im.resize((tw, th), Image.NEAREST)
    sheet.paste(im, (x, y))
    d.text((x + 4, y + th + 6), label[:-4], fill=(200, 200, 210))
sheet.save(os.path.join(OUT, 'contact-sheet.png'))

json.dump({'renderer': 'Compiled from the real firmware code: firmware/xorrpad/ui.h with LVGL 9.2, firmware/lv_conf.h, the kit '
                       '(src/ui), fonts (src/fonts) and art (src/art), built for the host by tools/uipreview. The ESP32-S3 build '
                       'compiles the same files.',
           'capture': m['desk'], 'provenance': m['provenance'], 'capturedAt': m['capturedAt'],
           'size': '320x240 (the panel) and @2x (nearest-neighbour)', 'contactSheet': 'contact-sheet.png (key tour and hardware desk fork captures)',
           'screens': screens}, open(os.path.join(OUT, 'manifest.json'), 'w'), indent=2)
print('\n'.join(f"{s['screen']:13} <- {s['from']}" for s in screens))
print(f'contact sheet: {len(tiles)} screens')
