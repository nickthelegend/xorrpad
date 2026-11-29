// MIT · Copyright (c) 2026 Nivesh Gajengi
// Single synthesis table: enum, wire name, first Hz/ms, second Hz/ms, peak PCM.
EARCON(Accept, accept, 1000, 40, 1400, 60, 8000)
EARCON(Refuse, refuse, 700, 50, 450, 70, 8000)
EARCON(Fill, fill, 1400, 50, 1900, 90, 8000)
EARCON(Error, alert, 250, 60, 250, 100, 8000)
EARCON(Kill, kill, 350, 100, 180, 160, 10000)
EARCON(LiqAlarm, liq_alarm, 1800, 140, 650, 180, 10000)
EARCON(Cooldown, cooldown, 880, 90, 440, 140, 8000)
EARCON(Tick, tick, 2200, 8, 0, 0, 3000)
// Per-key earcons (docs/KEYS.md). Same two-cue synthesis, so the pad, the desk
// mirror and tools/earcons WAVs all render these exact samples.
EARCON(Select, select, 1320, 30, 1760, 45, 6000)
EARCON(Buy, buy, 880, 50, 1320, 80, 8000)
EARCON(Sell, sell, 1320, 50, 880, 80, 8000)
EARCON(KillHold, kill_hold, 300, 90, 320, 140, 7000)
EARCON(MicOpen, mic_open, 1200, 40, 1600, 40, 6000)
EARCON(MicClose, mic_close, 1600, 40, 1200, 40, 6000)
EARCON(Scan, scan, 1100, 30, 2000, 60, 6000)
EARCON(Ledger, ledger, 660, 40, 990, 50, 6000)
