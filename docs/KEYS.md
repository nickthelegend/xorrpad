# Every key on the xorrpad

Fourteen keys and a knob. Each one has a real job on the desk, a short animation
on the pad's screen (LVGL 9.2, in XORR's look, with the XORR ghost) and its own earcon. Nothing on the pad moves money by
itself: agent keys, BUY, SELL, SCAN and a spoken order all raise a decision
through the same `propose()` gate, and only ✓ executes one, through the
executor, while the desk is armed.

**Where it lives**

- Pad: `firmware/xorrpad/agents.h` (matrix cells), `keymap.h` (desk remaps),
  `logic/keys.h` (class, earcon, agent tap/hold), `logic/key-anim.h` and
  `ui.h` `drawKeyAnim()` / `keySheet()` (animations and the answer sheet, drawn with the
  kit in `src/ui/xp_ui.h`), `xorrpad.ino` `onKey()` / `sendKey()` / `loop()`.
- Desk: every key goes pad → `padlink.mjs` → `POST /key` → `desk/main/pad-keys.mjs`.
  The on-screen keys post to the same route, so a dead switch never blocks a demo.
  The Device screen's **Every key** panel (`desk/app/src/components/PadKeys.jsx`)
  shows each key's last answer live.
- Earcons: one table, `firmware/xorrpad/logic/earcons-table.h`, synthesized on the
  pad (`logic/earcons.h`), in the desk's mirror (`desk/renderer/ui/earcons.mjs`) and
  as WAVs by `node tools/earcons/generate.mjs` → `docs/audio/earcons/`.
- Film frames: `node tools/padsim/keys-capture.mjs --one-x --receipt-replay docs/proof/localfork-trades.json`
  → `docs/screens/keys/` (2x stills, `1x/` at the panel's 320x240, `keys-tour.mp4`).

## The keys

Cell = scanned matrix cell `(row, col)` in `agents.h`. Tests: **F** = native
firmware test in `firmware/test/keys.cpp` (or the file named), **D** = desk test
in `desk/test/pad-keys.test.mjs` against a running desk, **P** = the encrypted
pad path in the same file.

| Key | Cell | Id sent | Job | Pad screen | Earcon | Animation | Proof |
|---|---|---|---|---|---|---|---|
| MOMENTUM | (0,0) | `momentum` tap, `momentum:hold` hold | Tap: select the bot and run its evaluator on the market in hand (live quote + 24h change from hourly pool history); a signal becomes a decision that waits on ✓. Hold 0.7 s: start or stop the bot (re-evaluates every 60 s, every signal still waits on ✓). | The answer sheet: the agent's name over the desk's answer, e.g. `MOMENTUM` / `SOL +0.8% over 24h is inside the ±2% trigger`, scrolling in place when longer than the row; a decision opens the ✓/✗ screen | `select` | The ghost thinks inside a lavender ring, then speaks the answer; a held key fills the ring, then the ghost at work (BOT ON) or asleep (BOT OFF) | F: tap/hold gesture, dispatch; D: every agent, hold on/off; P: hold over the link |
| GRID | (0,1) | `grid`, `grid:hold` | Same, with the grid evaluator (ladder from the remembered entry). | as above | `select` | as above | F, D |
| DCA | (0,2) | `dca`, `dca:hold` | Same, recurring-buy evaluator. | as above | `select` | as above | F, D, P |
| RISK | (1,0) | `risk`, `risk:hold` | Same, stop-loss evaluator. | as above | `select` | as above | F, D |
| YIELD | (1,1) | `yield`, `yield:hold` | Same, idle-cash evaluator. | as above | `select` | as above | F, D, P |
| REBALANCE | (1,2) | `rebalance`, `rebalance:hold` | Same, target-weight evaluator. | as above | `select` | as above | F, D |
| ✗ NO | (2,0) | `no` | Refuse the pending decision (journaled as the operator's answer). | `Refused`; back home | `refuse` | A red ✗ draws in | F; D: refuses BUY's decision; `pad-v2.e2e` |
| ✓ YES | (2,1) | `yes` (trusted tap, or 800 ms hold above the threshold) | Execute the pending decision through the executor. The only key that can cause a fill. | Decision screen (hold-to-sign ring when a hold is required) → `CONFIRMED`, then the receipt or the executor's refusal | `accept` (`fill` on the receipt) | A lavender ✓ draws in and rings open out | F; D: reaches the real executor (`Setup required: SOLANA_ADDRESS` with no wallet); `pad-v2.e2e` |
| BUY | (2,2) | `buy` | Open a buy on the market in hand at the knob's size. | Decision screen | `buy` | A green ↑ rises | F; D |
| SCAN | (2,3) | `base` | Run the strategy book across every market; the top setup becomes a decision. | SCAN card for 8 s (first key only dismisses it) | `scan` | The ghost with its magnifier inside a lavender ring | F; D; `pad-scan.test.mjs` |
| KILL | (3,0) | `kill` (local latch first) | Hold 2 s: latch the pad, disarm the desk, cancel every decision, stop every pad bot and the Autopilot; the desk then offers a reduce-only FLATTEN ALL plan on the pad. | A red ring fills round the ghost over the hold, then KILLED / FLATTEN ALL | `kill_hold` on press, `kill` on latch | Hold ring, then red rings and a burning edge | F: ring progress, reset, `kill-switch.cpp`; D: stops bots, refuses trades after; `pad-flatten.test.mjs` |
| MIC | (3,1) | voice stream (`/voice`); desk: `mic` + `{text}` | Hold to talk to the agent: an order goes through the gate and waits on ✓, anything else is answered by the agent's brain. | LISTENING with the listening ghost and the live waveform; the reply | `mic_open`, `mic_close` | A ring opens outward / folds in round the ghost | D: typed order, empty request refused; `voice.cpp`; capture shows the pad path |
| SELL | (3,2) | `sell` | Open a sell at the knob's size, never more than the wallet holds on chain. | Decision screen | `sell` | A red ↓ falls | F; D |
| PORTFOLIO | (3,3) | `portfolio` (hold 1 s: `fund`) | Positions and P&L of the signing wallet (hold: the funding QR). | Portfolio card | `ledger` | Ledger rows rule in | F; D; `pad-mirror.test.mjs` |
| Knob click | encoder switch | — | Cycle size → market → leverage → slippage. Long press: push-to-talk (as MIC). | The knob sheet: Size / Market / Leverage / Slippage chips, the live one lavender, its value ($, ×, bps) | — | The chip moves | F: `keys.cpp`, `knob.cpp` |
| Knob turn | encoder | `knob` with mode, value or delta, sizeUsd | Size: set the trade size (capped by the remembered per-trade limit). Market: scroll the market in hand through the pinned xStocks and SOL (`market` `{delta}`). Leverage / slippage: carried on the next BUY/SELL. | The knob sheet with the desk's answer (`MARKET SOL`, `size 6`) | `tick` (when enabled in Sounds) | `next →` / `previous` | F: market detents never change size; D: both directions, bad detent refused; P: over the link |

Other keys a desk keymap can bind (`autopilot`, `ability:<id>`, a market
symbol, `profile:next`, `layer:next`, `voice`) keep their existing jobs; they
animate as a plain select. Agents no longer carry an orb colour on the pad: the look
is XORR's one lavender accent, and green and red mean only up / down, a fill, BUY / SELL,
a refuse or KILL.

## Sounds

Two sine cues with 3 ms raised-cosine edges, 16 kHz mono, at the Sounds volume,
muted by mute and quiet hours. MIC open/close play blocking so the cue finishes
before recording starts. Files: `docs/audio/earcons/*.wav`, `manifest.json`.

| Earcon | Cues (Hz/ms) | Plays on |
|---|---|---|
| `select` | 1320/30 → 1760/45 | agent keys, agent hold |
| `buy` | 880/50 → 1320/80 | BUY |
| `sell` | 1320/50 → 880/80 | SELL |
| `accept` | 1000/40 → 1400/60 | ✓ sent |
| `refuse` | 700/50 → 450/70 | ✗, tilt guard refusing ✓ |
| `kill_hold` | 300/90 → 320/140 | KILL pressed |
| `kill` | 350/100 → 180/160 | KILL latched |
| `scan` | 1100/30 → 2000/60 | SCAN |
| `ledger` | 660/40 → 990/50 | PORTFOLIO |
| `mic_open` / `mic_close` | 1200→1600 / 1600→1200, 40 ms each | MIC |
| `fill`, `alert`, `liq_alarm`, `cooldown`, `tick` | unchanged | receipt, errors, guards, knob |

## Proof

- `sh firmware/test/run.sh`: 326 cases / 6,533 assertions pass (two new: the pixel
  marquee and its hold time, and glyph folding), plus 22 mirror-view checks.
- `node --test desk/test/padlink*.test.mjs`: 10 pass, 1 skip that needs a funded devnet
  wallet. `pad-mirror` (16), `portfolio-screen` (1) and `model3d` (6) pass: they hold the
  shipped `firmware-screen.wasm` to tools/uipreview's native build of the same LVGL
  `ui.h`, byte for byte, and decode the Fund QR.
- Firmware compiles for the ESP32-S3 (arduino-cli, release build): 2,497,546 bytes
  (79% of the 3 MB app partition), globals 67,724 bytes. Not flashed.
- `docs/screens/keys/`: one still per key (2x, and `1x/` at 320x240), `keys-tour.mp4`
  (with earcons) and `manifest.json` holding the desk's answer to each press, from
  `node tools/padsim/keys-capture.mjs --one-x --receipt-replay docs/proof/localfork-trades.json`.
  `00-market-pulse.png` is the resting screen before the first key. No key in the capture
  fills a trade (there is no wallet), so `receipt-replay.png` is a recorded localfork fill
  (`docs/proof/localfork-trades.json`, 2026-11-28) sent as the desk's receipt record, and
  `positions-resting.png` is the positions page with no key held. `device-keys-1440.png` /
  `-375.png` show the Device screen panel.

## What the capture shows today

These are the desk's real answers at capture time, not bugs in the keys:

- BUY and agent decisions reach the pad's ✓ screen (`19-buy.png`, `11-dca.png`, and
  MOMENTUM's own in `08-momentum.png`): market,
  venue, size, price, fingerprint and **FEE UNKNOWN**. Jupiter's quote no longer reports
  a per-hop fee (`routePlan[].swapInfo.feeAmount`), so its route fees sit inside the
  quoted price and cannot be shown separately; the pad says so rather than showing 0.
  A Meteora DLMM route, or a Jupiter quote that states its fees, shows the fee in USD.
  The capture refuses BUY with ✗. SELL is refused by the gate (`SELL SOL $0 REJECT`):
  with no wallet there is nothing to sell, so no ✓ press is filmed.
- MIC transcribes locally with whisper.cpp when no Deepgram key is set; it answers `Setup required` only when neither is available.
  The capture sends silence (`heard nothing — no answer invented`); at capture time the
  desk's spoken answer needed Chatterbox, which was not running, so `25-mic-close.png`
  shows `Setup required: CHATTERBOX_URL`.
- SCAN runs the strategy book on SOL and the pinned xStocks from their own Solana pool
  candles (GeckoTerminal). GeckoTerminal paces public requests, so one SCAN reads the
  markets in order within 40 s and names the rest; at capture time it read 3 of 18, and
  with BTC below its 200-day mean the gated strategies were off (`no setup on 3 of 18
  markets`). The next SCAN in the same hour continues from cache.
- With no wallet, PORTFOLIO answers `Create your agent wallet in XOR Desktop`, and
  KILL's FLATTEN ALL lists the venue setup each one needs.
- GeckoTerminal rate-limits pool history. Past the 6 s budget, an agent answers
  `pool history did not answer within 6s` instead of waiting.

## Not yet proven on hardware

The board was not connected. Nothing here was flashed. Of the matrix cells,
row 0 and row 1, BUY and SCAN were measured with `firmware/keytest`; ✓, ✗,
PORTFOLIO, MIC and KILL are unverified, and SELL has a cold joint that has never
fired (its cell is a guess). Speaker playback, the TFT frame rate during an
animation (LVGL draws each frame whole into PSRAM, then one SPI blit) and the encoder
on real detents are untested on the device.
