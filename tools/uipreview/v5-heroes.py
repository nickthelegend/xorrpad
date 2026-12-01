#!/usr/bin/env python3
# MIT · Copyright (c) 2026 Nivesh Gajengi
"""Copy the six v5 hero screens out of a keys capture into docs/screens/v5, at 320x240 and @2x, with provenance.

  node tools/padsim/keys-capture.mjs --one-x --receipt-replay docs/proof/localfork-trades.json
  python3 tools/uipreview/v5-heroes.py
"""
import hashlib, json, os, shutil
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
KEYS, OUT = os.path.join(ROOT, 'docs/screens/keys'), os.path.join(ROOT, 'docs/screens/v5')
m = json.load(open(os.path.join(KEYS, 'manifest.json')))
if 'receiptReplay' not in m:
    raise SystemExit('Setup required: capture with --one-x --receipt-replay docs/proof/localfork-trades.json')
steps = {s['still']: s for s in m['steps']}
r = m['receiptReplay']
HEROES = [
    ('market-pulse', '00-market-pulse.png', 'the resting screen before the first key: the live SOL quote and its hourly closes from the desk'),
    ('buy-decision', next(s for s in steps if s.endswith('-buy.png')), "BUY at the knob's size: the desk's live decision (side, size, price, fee, venue, compare code); the capture refuses it with NO"),
    ('receipt', r['still'], f"{r['note']} Source: {r['source']} ({r['cluster']}, {r['at']}, {r['step']})."),
    ('positions', r['positions']['still'], r['positions']['note'] + "; with no wallet the desk reports no positions and each perp venue's setup"),
    ('agent-answer', next(s for s in steps if s.endswith('-grid.png')), "GRID tapped: the desk's answer, scrolling in its row when longer"),
    ('kill', next(s for s in steps if s.endswith('-kill.png')), "KILL held 2 s and latched: the desk's FLATTEN ALL plan (what KILL stopped, the counts, each venue's setup)"),
]
os.makedirs(OUT, exist_ok=True)
sha = lambda p: hashlib.sha256(open(p, 'rb').read()).hexdigest()
screens = []
for name, still, what in HEROES:
    shutil.copyfile(os.path.join(KEYS, '1x', still), os.path.join(OUT, name + '.png'))
    shutil.copyfile(os.path.join(KEYS, still), os.path.join(OUT, name + '@2x.png'))
    screens.append({'screen': name, 'from': 'docs/screens/keys/' + still, 'desk_answer': steps.get(still, {}).get('answer'), 'what': what,
                    'sha256': {f: sha(os.path.join(OUT, f)) for f in (name + '.png', name + '@2x.png')}})
json.dump({'renderer': 'Compiled from the real firmware code: firmware/xorrpad/ui.h with LVGL 9.2, firmware/lv_conf.h, the kit (src/ui), '
                       'fonts (src/fonts) and art (src/art), built for the host by tools/uipreview (lvhost.h flushes to memory instead of '
                       'the ILI9341). The ESP32-S3 build compiles the same files.',
           'capture': 'node tools/padsim/keys-capture.mjs --one-x --receipt-replay docs/proof/localfork-trades.json '
                      '(a live desk on loopback, isolated memory, no wallet)',
           'capturedAt': m['capturedAt'], 'size': '320x240 (the panel) and @2x (nearest-neighbour)', 'screens': screens},
          open(os.path.join(OUT, 'manifest.json'), 'w'), indent=2)
print('\n'.join(f"{s['screen']:13} <- {s['from']}" for s in screens))
