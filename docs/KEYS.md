# Every key on the xorrpad

Fourteen keys and a knob. Each one has a real job on the desk, a short animation
on the pad's screen (LVGL 9.2, in XORR's look, with the XORR ghost) and its own earcon. Nothing on the pad moves money by
itself: agent keys, BUY, SELL, SCAN and a spoken order all raise a decision
through the same `propose()` gate, and only ✓ executes one, through the
executor, while the desk is armed.

**Where it lives**

- Pad: `firmware/xorrpad/agents.h` (matrix cells), `keymap.h` (desk remaps),
  `logic/keys.h` (class, earcon, agent tap/hold), `logic/key-anim.h` and
  `ui.h` `drawAnswer()` (an agent key's answer screen), `drawKeyAnim()` / `keySheet()` (the other
  keys' animations), `detailText()` (the knob's detail page), drawn with the kit in `src/ui/xp_ui.h`;
  `xorrpad.ino` `onKey()` / `sendKey()` / `loop()`.
- Main screen vs detail: every main screen shows the desk's six-word `headline` for an answer
  (`desk/main/pad-keys.mjs` `keyHeadline()`, `desk/main/pad-headline.mjs`); a knob click opens the
  full answer (or SCAN's summary, FLATTEN ALL's venue notes, the positions page's venue notes) on a
  detail page, and a knob click or any key closes it.
- Desk: every key goes pad → `padlink.mjs` → `POST /key` → `desk/main/pad-keys.mjs`.
  The on-screen keys post to the same route, so a dead switch never blocks a demo.
  The Device screen's **Every key** panel (`desk/app/src/components/PadKeys.jsx`)
  shows each key's last answer live.
- Earcons: one table, `firmware/xorrpad/logic/earcons-table.h`, synthesized on the
  pad (`logic/earcons.h`), in the desk's mirror (`desk/renderer/ui/earcons.mjs`) and
  as WAVs by `node tools/earcons/generate.mjs` → `docs/audio/earcons/`.
- Film frames: on a funded local fork, `node tools/padsim/keys-capture-fork.mjs` (with
  `tools/localfork/start.sh` and `tools/film/rig.mjs` up) → `docs/screens/keys/` (2x stills, `1x/` at the
  panel's 320x240, `keys-tour.mp4`). `tools/padsim/keys-capture.mjs` still captures against a desk with no
  wallet.

## The keys

Cell = scanned matrix cell `(row, col)` in `agents.h`. Tests: **F** = native
firmware test in `firmware/test/keys.cpp` (or the file named), **D** = desk test
in `desk/test/pad-keys.test.mjs` against a running desk, **P** = the encrypted
pad path in the same file.

| Key | Cell | Id sent | Job | Pad screen | Earcon | Animation | Proof |
|---|---|---|---|---|---|---|---|
| MOMENTUM | (0,0) | `momentum` tap, `momentum:hold` hold | Tap: select the bot and run its evaluator on the market in hand (live quote + 24h change from hourly pool history); a signal becomes a decision that waits on ✓. Hold 0.7 s: start or stop the bot (re-evaluates every 60 s, every signal still waits on ✓). | The answer screen: the ghost, the agent's name and the desk's headline (`No position past its stop`), pills `Ask again` / `Hold: bot on`; the full line on the knob's detail page; a decision opens the ✓/✗ screen | `select` | The ghost thinks inside a lavender ring, then speaks the answer; a held key fills the ring, then the ghost at work (BOT ON) or asleep (BOT OFF) | F: tap/hold gesture, dispatch; D: every agent, hold on/off; P: hold over the link |
| GRID | (0,1) | `grid`, `grid:hold` | Same, with the grid evaluator (ladder from the remembered entry). | as above | `select` | as above | F, D |
| DCA | (0,2) | `dca`, `dca:hold` | Same, recurring-buy evaluator. | as above | `select` | as above | F, D, P |
| RISK | (1,0) | `risk`, `risk:hold` | Same, stop-loss evaluator. | as above | `select` | as above | F, D |
| YIELD | (1,1) | `yield`, `yield:hold` | Same, idle-cash evaluator. | as above | `select` | as above | F, D, P |
| REBALANCE | (1,2) | `rebalance`, `rebalance:hold` | Same, target-weight evaluator. | as above | `select` | as above | F, D |
| ✗ NO | (2,0) | `no` | Refuse the pending decision (journaled as the operator's answer). | `Refused`; back home | `refuse` | A red ✗ draws in | F; D: refuses BUY's decision; `pad-v2.e2e` |
| ✓ YES | (2,1) | `yes` (trusted tap, or 800 ms hold above the threshold) | Execute the pending decision through the executor. The only key that can cause a fill. | Decision screen (hold-to-sign ring when a hold is required) → `CONFIRMED`, then the receipt or the executor's refusal | `accept` (`fill` on the receipt) | A lavender ✓ draws in and rings open out | F; D: reaches the real executor (`Setup required: SOLANA_ADDRESS` with no wallet); `pad-v2.e2e` |
| BUY | (2,2) | `buy` | Open a buy on the market in hand at the knob's size. | Decision screen | `buy` | A green ↑ rises | F; D |
| SCAN | (2,3) | `base` | Run the strategy book across every market; the top setup becomes a decision. | SCAN card for 8 s (first key only dismisses it) | `scan` | The ghost with its magnifier inside a lavender ring | F; D; `pad-scan.test.mjs` |
| KILL | (3,0) | `kill` (local latch first) | Hold 2 s: latch the pad, disarm the desk, cancel every decision, stop every pad bot and the Autopilot; the desk then offers a reduce-only FLATTEN ALL plan on the pad. | A red ring fills round the ghost over the hold, then `Stopped` with what KILL stopped (`1 bot · 1 rule · 0 hires`) and `Latch on` | `kill_hold` on press, `kill` on latch | Hold ring, then red rings and a burning edge | F: ring progress, reset, `kill-switch.cpp`; D: stops bots, refuses trades after; `pad-flatten.test.mjs` |
| MIC | (3,1) | voice stream (`/voice`); desk: `mic` + `{text}` | Hold to talk to the agent: an order goes through the gate and waits on ✓, anything else is answered by the agent's brain. | `Listening…` with the ghost and `Release to send`; then the reply's headline, the full reply on the knob's detail page | `mic_open`, `mic_close` | A ring opens outward / folds in round the ghost | D: typed order, empty request refused; `voice.cpp`; capture shows the pad path |
| SELL | (3,2) | `sell` | Open a sell at the knob's size, never more than the wallet holds on chain. | Decision screen | `sell` | A red ↓ falls | F; D |
| PORTFOLIO | (3,3) | `portfolio` (hold 1 s: `fund`) | Positions and P&L of the signing wallet (hold: the funding QR). | Portfolio card | `ledger` | Ledger rows rule in | F; D; `pad-mirror.test.mjs` |
| Knob click | encoder switch | — | Cycle size → market → leverage → slippage. Long press: push-to-talk (as MIC). | The knob sheet: Size / Market / Leverage / Slippage chips, the live one lavender, its value ($, ×, bps) | — | The chip moves | F: `keys.cpp`, `knob.cpp` |
| Knob turn | encoder | `knob` with mode, value or delta, sizeUsd | Size: set the trade size (capped by the remembered per-trade limit). Market: scroll the market in hand through the pinned xStocks and SOL (`market` `{delta}`). Leverage / slippage: carried on the next BUY/SELL. | The knob sheet: the live setting's value, or the market now in hand (`SPYx`) | `tick` (when enabled in Sounds) | `next →` / `previous` | F: market detents never change size; D: both directions, bad detent refused; P: over the link |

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

- `sh firmware/test/run.sh`: native cases pass (see TESTING.md for the count), plus 22
  mirror-view checks; new cases cover the pixel marquee, glyph folding, the venue-setup
  count and KILL's one-row summary.
- `node --test desk/test/pad-headline.test.mjs`: every headline is six words or fewer and
  is built from the evaluation, not the sentence.
- `node --test desk/test/padlink*.test.mjs`, `pad-mirror`, `portfolio-screen` and `model3d`
  pass: the shipped `firmware-screen.wasm` matches tools/uipreview's native build of the same
  LVGL `ui.h`, byte for byte, and the Fund QR decodes.
- `docs/screens/keys/`: one still per step (2x, and `1x/` at 320x240), `keys-tour.mp4` (with
  earcons) and `manifest.json` holding the desk's answer to each press. Captured on the local
  fork (chain lock v2): the rig funds the owner and the desk wallet on the fork only, BUY and
  SELL fill there through the desk wallet in session mode, and KILL stops the MOMENTUM bot left
  running and one buy-the-dip rule added for the purpose (half the price, so it never fires).
  Resting stills: `01-market-pulse.png`, `12-positions.png`, `32-kill-plan.png`. Detail pages:
  `20-risk-detail.png`, `30-mic-detail.png`, `33-kill-detail.png`. `device-keys-1440.png` /
  `-375.png` show the Device screen panel.

## What the capture shows today

These are the desk's real answers on the fork at capture time, not bugs in the keys:

- BUY routes to Meteora with its fee (`09-buy.png`); YES fills it on the fork and the receipt
  says `Bought $5 SOL` (`10-yes.png`); the positions page then holds that SOL with its P&L
  (`12-positions.png`). SELL fills too (`26-sell-yes.png`). Fills are fork transactions.
- MOMENTUM, GRID and DCA raise decisions on that position, which the capture refuses with ✗;
  RISK, YIELD and REBALANCE answer with their headline.
- MIC: the question is macOS `say` played into the mic stream and transcribed locally; the
  desk's spoken answer needs Chatterbox, which was not running, so the pad says `Needs setup`
  and the detail page shows `Setup required: CHATTERBOX_URL`.
- SCAN read 3 of 18 markets in its 40 s budget (GeckoTerminal paces public requests) and
  found no setup.
- Phoenix needs a registered trader on the fork, so the positions page and FLATTEN ALL show
  `1 venue needs setup`; the note itself is on the detail page.
- The BONK pool the fork's snapshot holds was no longer in Meteora's live top five, so the
  rule KILL stopped is on the rig's pm-AMM market.

## Not yet proven on hardware

The board was not connected. Nothing here was flashed. Of the matrix cells,
row 0 and row 1, BUY and SCAN were measured with `firmware/keytest`; ✓, ✗,
PORTFOLIO, MIC and KILL are unverified, and SELL has a cold joint that has never
fired (its cell is a guess). Speaker playback, the TFT frame rate during an
animation (LVGL draws each frame whole into PSRAM, then one SPI blit) and the encoder
on real detents are untested on the device.

## Hardware desk

Hold the knob and tap PORTFOLIO before push-to-talk starts to open Autopilot.
Release the knob, turn to select a pill and click to use it. A matrix key closes
the page. KILL retains its latch. Trade now runs one scheduler pass against
the current alerts, rules and bots. Pause stops the scheduler.

In Limits, turn to a row, click to edit, turn to change it and click to finish.
Set limits or Update opens the actual transaction. Turn through every decoded
row and hold YES for 3.8 seconds. Revoke uses the same review. The initial
deposit and lifetime cap equal the proposed daily cap. An update preserves
the lifetime cap and prior spending. The daily counter resets at midnight UTC.

A price alert or trading rule opens Alert hit and plays the existing alert
earcon. Turn to Buy $5 or Dismiss and click. Buy proposes the alerted asset
at $5 even when the knob is set to another size or market. Compare the code
on the decision screen and press YES to authorize it.

Hold the knob and tap BUY for Perps. The Phoenix fork opens SOL. Outside
that rehearsal, the desk requests a Jupiter SOL quote. Turn to Size or
Leverage, click to edit, then turn and click again. Long and Short request
fresh quotes. Turn to Markets / position and click to read entry, mark,
liquidation and PnL. Market selects the venue and instrument. On a position,
turn past Detail for half close, full close, deposit or withdrawal. Jupiter
also offers TP and SL. For an existing trigger, select its price, then edit.
Set the trigger price or collateral amount before
Review. Detail explains a missing quote.

Review shows the venue summary and decoded instructions. Read every row.
Hold YES for 800 ms for Phoenix fork approval or Jupiter simulation.
The registered Phoenix rehearsal trader signs the approved transaction.
A funded Jupiter venue owner uses the pad's separate attended key and a
3.8-second hold. The desk passes the owner-signed bytes to Jupiter's relay.

Hold the knob and tap SELL for Prediction. The shared fork opens XORR Markets.
Outside the fork the pad opens Jupiter Prediction. Turn to YES or NO to see
its cents price. Browse opens the round's close time, Previous, Next, Positions,
venue selection and Detail. On Jupiter a Down order buys the Down outcome's
YES contract. Each outcome uses its own venue price.

For XORR Markets, click the $5 outcome, compare the code and press YES. Read
the decoded transaction and hold YES for 3.8 seconds. The pad’s venue owner
signs. Positions shows shares, average paid, mark and PnL. Claim appears
on a winning, resolved position. Click it, review the payout and hold YES.
A missing basis appears as a dash. For Jupiter simulation, read every row
and hold YES for 800 ms. Knob + SCAN also opens the prediction ticket on
boards with the documented SELL switch fault.

Authorize each market side in the desk risk limits before buying. The outcome
identifiers are `pmamm:<market>:yes` and `pmamm:<market>:no`.
