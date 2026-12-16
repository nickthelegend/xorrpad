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
| ✓ YES | (2,1) | `yes` (trusted tap, or 800 ms hold above the threshold) | Execute the pending decision through the executor. The only pad key that can cause a fill (Permissions auto-accept, the session Autopilot and an open grant's agent fill inside their own limits without it). | Decision screen (hold-to-sign ring when a hold is required) → `CONFIRMED`, then the receipt or the executor's refusal | `accept` (`fill` on the receipt) | A lavender ✓ draws in and rings open out | F; D: reaches the real executor (`Setup required: SOLANA_ADDRESS` with no wallet); `pad-v2.e2e` |
| BUY | (2,2) | `buy` | Open a buy on the market in hand at the knob's size. | Decision screen | `buy` | A green ↑ rises | F; D |
| SCAN | (2,3) | `base` | Run the strategy book across every market; the top setup becomes a decision. | SCAN card for 8 s (first key only dismisses it) | `scan` | The ghost with its magnifier inside a lavender ring | F; D; `pad-scan.test.mjs` |
| KILL | (3,0) | `kill` (local latch first) | Hold 2 s: latch the pad, disarm the desk, cancel every decision, stop every pad bot and the Autopilot; the desk then offers a reduce-only FLATTEN ALL plan on the pad. | A red ring fills round the ghost over the hold, then `Stopped` with what KILL stopped (`1 bot · 1 rule · 0 hires`) and `Latch on` | `kill_hold` on press, `kill` on latch | Hold ring, then red rings and a burning edge | F: ring progress, reset, `kill-switch.cpp`; D: stops bots, refuses trades after; `pad-flatten.test.mjs` |
| MIC | (3,1) | voice stream (`/voice`); desk: `mic` + `{text}` | Hold to talk to the agent: an order goes through the gate and waits on ✓ (with a grant open, a trade inside the grant's caps runs without it); anything else is answered by the agent's brain. | `Listening…` with the ghost and `Release to send`; then the reply's headline, the full reply on the knob's detail page | `mic_open`, `mic_close` | A ring opens outward / folds in round the ghost | D: typed order, empty request refused; `voice.cpp`; capture shows the pad path |
| SELL | (3,2) | `sell` | Open a sell at the knob's size, never more than the wallet holds on chain. | Decision screen | `sell` | A red ↓ falls | F; D |
| PORTFOLIO | (3,3) | `portfolio` (hold 1 s: `fund`) | Positions and P&L of the signing wallet (hold: the funding QR). | Portfolio card | `ledger` | Ledger rows rule in | F; D; `pad-mirror.test.mjs` |
| Knob click | encoder switch | — | On home, a click opens the Journal; with the knob sheet open it cycles size → market → leverage → slippage. Long press: push-to-talk (as MIC). | The knob sheet: Size / Market / Leverage / Slippage chips, the live one lavender, its value ($, ×, bps) | — | The chip moves | F: `keys.cpp`, `knob.cpp` |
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

The native suite covers display formatting, detail pagination, QR validation, view priorities and the bytes used for approval. The browser mirror uses the same LVGL source. The QR tests decode the actual pairing and funding images at the panel’s 320×240 resolution.

The capture rig funds its owner and desk wallet on a private fork. The pad buys and sells through the desk, reads the resulting position and receipts, and stops a running bot and trading rule on KILL. The venue rehearsals cover grants, risk limits, the alert and ticket pages. Jupiter venue records identify their unsigned simulations. [Key capture manifest](screens/keys/manifest.json) · [Venue capture manifest](screens/v5/manifest.json)

- Compare the selected market, BUY check, fill and resulting position. [Home](screens/keys/01-market-pulse.png) · [BUY](screens/keys/09-buy.png) · [Receipt](screens/keys/10-yes.png) · [Positions](screens/keys/12-positions.png)
- Each agent key has an answer, a declined proposal and both bot switch states. The manifest records when the operator requested a trade to exercise the decline. [RISK answer](screens/keys/18-risk.png) · [Bot off](screens/keys/52-momentum-bot-off.png)
- MIC includes a locally transcribed question, an actual Haiku reply and a spoken Chatterbox take. Separate takes record an unavailable service and a real synthesis timeout. [Listening](screens/keys/27-mic-open.png) · [Answer](screens/keys/28-mic-close.png) · [Detail](screens/keys/29-mic-detail.png) · [Voice off](screens/keys/87-mic-close-voice-off.png) · [Voice busy](screens/keys/90-mic-close-voice-busy.png) · [Gate refusal](screens/keys/93-mic-close-gate-refusal.png)
- The cold and warmed scans preserve the public candle coverage available during each take. [Cold SCAN](screens/keys/86-scan-cold.png) · [Warmed SCAN](screens/keys/26-scan.png)
- KILL captures the physical hold gesture, the desk acknowledgement and the full stop report. [Hold](screens/keys/31-kill-hold.png) · [Stopped](screens/keys/33-kill-plan.png) · [Detail](screens/keys/34-kill-detail.png)

The captioned sheet includes the main screens, clear-sign pages, disconnected desk and empty states. The judge records individual scores and any states that require external credentials. [Contact sheet](screens/v5/contact-sheet.png) · [Screen scores](SCREENS-JUDGE.md) · [Before and after](screens/before-after/INDEX.md)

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

## Strategy calls (the CALL page)

A strategy call is a rule from the strategy book holding on live CoinGecko prices for BTC, ETH or SOL
(`desk/main/strategy-calls.mjs`). Momentum fires when the price moves 0.25% or more in 5 minutes and leaves the
prior hour's range. Fade fires when the price sits 2.2 standard deviations or more from its 100-minute mean and has
stopped extending. The hosted brain runs the scanner and streams the calls (`/v1/calls/stream`). The desk follows
that stream (`desk/main/call-subscriber.mjs`, `XORR_BRAIN_URL`). For development, `XORR_CALLS=local` runs the
scanner on the desk instead. The desk logs which source it uses.

The pad shows one call at a time, and the call chimes. The page shows the ghost, NEW CALL, "BTC moving up", the
strategy, the reason and the preset (`$10 · 5x long`, from `callPreset` in agent settings), with a countdown. Its
key hints are BUY ↑ agree, SELL ↓ fade and ✗ skip. The desk also speaks the call (Chatterbox) and adds it as a
Notifications row.

| Key on the CALL page | Sent | What happens |
|---|---|---|
| BUY ↑ / ✓ YES | `desk:call_agree` | Opens a perp ticket in the call's direction at the preset, after `decide()` |
| SELL ↓ | `desk:call_fade` | Same, in the opposite direction |
| ✗ NO | `desk:call_skip` | Journals the skip (`CALL_SKIPPED`). Nothing trades. |
| KILL | (unchanged) | Stops everything. A killed desk refuses agree and fade. |
| any other key | (unchanged) | Closes the page |

Agree and fade open the existing perp ticket (`pad-perp-ticket.mjs`). Nothing signs until the owner reads the
clear-sign review and holds YES. SOL calls fill on the Phoenix fork when `XORR_PHOENIX_FORK_DIR` is set. BTC and
ETH calls open the Jupiter Perps ticket, which is a mainnet simulation unless mainnet is enabled. The firmware
mapping lives in `firmware/xorrpad/logic/call.h` and is tested in `firmware/test/call.cpp`. The desk side is
tested in `desk/test/call-subscriber.test.mjs`, and the rules in `desk/test/strategy-calls.test.mjs` against
recorded CoinGecko tapes. [Proof on the fork](proof/xorrpad-calls-2026-12-15.json) ·
[Stills](screens/calls/)

**Live chart.** On the home screen, SOL, BTC and ETH show a rolling 30-minute window of live CoinGecko prices: 120
points, one per 15 s. The desk sends a smoothed `tick` record about once a second, so the price, the live dot and its
tag follow every CoinGecko update. When a 15 s bucket closes, the tick carries `roll` and the pad shifts the window one
point left. The whole window is re-sent every minute. The line is coloured by the window's direction. The change pill
reads "24h" (for example "-4.36% 24h") because it is the 24 h figure, not the window's. The caption reads
"30 MIN · LIVE · DATA · COINGECKO", and the CALL page shows "Data · CoinGecko". CoinGecko's history is 5-minute at best,
so until the stream has run for 30 minutes the oldest part of the window is drawn straight between those 5-minute
prices. With nothing open, the pad stays on the live chart instead of flipping to an empty positions page. Fills
still happen at the venue's price, shown on the ticket.

**Rehearsal.** Run `tools/film/call-take.mjs` against a real desk and a paired pad simulator to answer real calls and
film them. Pass `--sim-only` to send every call to the Jupiter Perps ticket (a mainnet simulation, nothing signed or
sent). Without it, SOL calls fill on a local Phoenix fork (`XORR_PHOENIX_FORK_DIR`, `SOLANA_RPC`). The Dec 15
rehearsal used ports 8750–8755 for the desk, the pad and the validator's RPC, faucet and gossip. Agave needs a dynamic
range of at least 26 ports, so the validator ran on 8770–8796. EMSDK is not installed, so the desktop mirror's WASM
build was not rebuilt and predates the CALL page.
