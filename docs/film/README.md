# XORR + xorrpad: the product film (cut 2)

`xorr-product-film.mp4` runs 2:37 (157.4 s) at 1920 × 1080, H.264 with AAC 48 kHz, −16 LUFS. It follows
[../FILM.md](../FILM.md) and the cut-1 judge notes.

Every shot is a live take from Nov 30, 2026 (UTC), recorded against the running desk, a local fork of Solana mainnet
and Claude Haiku. Nothing was replayed, staged or text-edited. The edit uses cuts only: no speed changes and no
redraws. Some cuts jump over Haiku's thinking time inside a take, and those jumps are listed in the shot list.

Ten stills from this cut are in [`stills/`](stills/):
- landing hero
- BONK fill
- venue strip with Pacifica and Jupiter Prediction
- the `PerTradeCapExceeded` log line
- Momo's USDC account at 0.1
- the pad's BUY check with its fee
- the pad's receipt
- the pad's position and P&L
- the KILL ring
- the desk stopped by KILL

## What changed since cut 1 (the judge's 6/10)

| Fix | What changed |
|---|---|
| 1. MIC | The pad's brain is Haiku over the Anthropic API (ba19b3f). The question is macOS `say` (Samantha) played into the pad's mic stream. The answer is the desk's own Chatterbox speech through the pad: "SOL's sitting at $71.26 right now, per Jupiter. That's a quote, not a fill, and I'm not seeing any open position or trade on it." Two fixes were needed to get there. First, Haiku's answer had no length bound and Chatterbox refused it with HTTP 413 (`eb582ad`). Second, raw feed prices were read out to 17 digits (the rounding commit). |
| 2. Pad on a funded fork desk | The fork now snapshots the three mainnet Meteora SOL/USDC pools the desk's SOL path quotes (`6229b30`). The rig's desk wallet signs the pad's ✓ in session mode and is funded on the fork. The pad sequence is the knob, then BUY → CHECK (VENUE meteora, FEE $0.0018) → ✓ → RECEIPT, then PORTFOLIO (SOL 0.0712722, Book PnL +$0.09), the six agent keys evaluating that position, MOMENTUM held on, SELL → ✓ → RECEIPT, and SCAN. Three product bugs surfaced along the way. SELL ignored native SOL (`e3993f9`). Fills were never remembered as positions, because `applyFill` had no caller (`ca618e1`). A re-quoted sell changed its base amount and was refused as `quote_changed` (`64b46d1`). |
| 3. The "Account does not exist" frame | The film now shows Momo's USDC token account itself ("Token balance 0.1", zoom 1.29x). |
| 4. Tighter cut | 2:37. The landing hero holds 5.2 s before it scrolls. The pad beat is 25.7 s and the hire beat 14.1 s. The product is on screen from 0:00 and the desk from 0:08. |
| 5. Pacifica and Jupiter Prediction | `/venues` lists them read-only from the readers `venue-route.mjs` already uses (`667e07c`). The existing venue strip shows "pacifica 80 markets" and "jupiter-prediction 4 markets", unchanged in style. |
| Also | A first-ever pm-AMM buy through the grant ran out of compute at 700k CU (`26f145a`, the limit is now 1M). The rig survives a watchdog-killed encoder (`pad-take-lib.mjs`). |

## The rig

| Piece | What ran |
|---|---|
| Fork | `tools/localfork/start.sh`: `solana-test-validator` on :8930 under chain lock v2 (`xorrpad-film`), genesis `LPzFntHxC2NpRNBiJpUYHRLwDXaFtE9XC2ASatBNbfS`. It loads the grant program, Meteora DLMM, the mainnet BONK/USDC pool and the three SOL/USDC pools (snapshot slot 475,540,315), pm-AMM cloned from devnet, and mainnet USDC with a throwaway local mint authority. |
| Desk | `tools/film/rig.mjs` runs `desk/main/server.mjs` with a paired pad simulator: the native firmware signer, which signs the grant with a 3.8 s YES hold. Fork-only funding: the pad owner gets 2 SOL, 50 USDC and 50 mUSDC; the desk wallet gets 2 SOL and 25 USDC. The desk wallet signs the pad's ✓ (session mode) and pays hired strategies. "Momo", a second agent, publishes `SOL accumulate` at $0.05 a signal through `POST /autopilot/market/list`. |
| Agent | Claude Haiku (`claude-haiku-5-5`) answers both in the Autopilot and on the pad's MIC. The key loads by name from `~/.config/grokbot/anthropic.env`. |
| Takes | `tools/film/takes.mjs`: Playwright, headless Chromium, 1440 × 900 video, every message typed on screen. Explorer shots are Solana Explorer with `?cluster=custom` on `http://127.0.0.1:8930`. |
| Phoenix | `tools/film/phoenix-take.sh` runs the `tools/phoenix-fork` steps on an Agave 4.5 fork on :8970 (10/10 OK). It films the Flight open while that validator is still up, and `docs/proof/phoenix-fork.json` was restored afterwards. |
| Pad | `tools/film/pad-take-lib.mjs` draws every record the desk sends through the firmware's own renderer (`tools/uipreview/keyframes`). Earcons come from the firmware table, plus `fill` on each receipt. |
| Voice | Narration is local Chatterbox (`am_adam`), pre-rendered line by line. The desk speaks through the pad in Chatterbox's default voice: the MIC answer, and the KILL notification "KILL: scheduler stopped · 1 bots stopped · 1 rules stopped · 1 hires cancelled". |
| Bed | `tools/film/bed.mjs`: synthesized chords. The bed lifts at 0:19.1, when the first fill lands, and is side-chain ducked under the voice. |
| Cut | `tools/film/assemble.mjs`, with cut points named by each take's own marks. Desk shots are pillarboxed 1728 × 1080 on black, and pad shots are nearest-neighbour 1440 × 1080. Every zoom is 1.286x (a 1120 × 700 crop of the 1440 × 900 frame), each box measured from a still. |

## Shot list

| Film | Beat | Live source (take, in → out s) |
|---|---|---|
| 0:00–0:08.4 | Landing: the pad hero held 5.2 s, then scroll | `landing-1` 0.6 → 9.0 |
| 0:08.4–0:14.8 | Grant: Bonk and "SOL above 80 in 1h", $3 a trade, $12 total typed, Sign on pad, "Grant signed on your pad", Live on chain | `chat-1` 2.0 → 8.4 |
| 0:14.8–0:21.1 | Typed: "Buy $2 of BONK, and tell me when SOL goes above 71.94." (Pyth SOL + 1 %). Chips: Buy Bonk · $2 · Filled · 3D4fZRmi; Alert · SOL above $71.94 · Set (jump cut over Haiku's 2 s) | `chat-1` 9.0 → 12.6, 14.6 → 17.3 |
| 0:21.1–0:24.7 | Explorer: the BONK fill (Success) | `chat-1` 21.9 → 25.5 |
| 0:24.7–0:31.9 | Markets: venue strip (zoom): jupiter 7,549 · meteora 7,299 · phoenix 110 · jupperps "Jupiter Perps requires …" · pmamm 2 · **pacifica 80** · **jupiter-prediction 4**. Then the Phoenix SOL-PERP book | `venues-1` 10.5 → 14.3, 18.0 → 21.4 |
| 0:31.9–0:45.2 | "Long SOL $2 at 1x." → Pad-signed · phoenix-perp, with a toast that a Phoenix trader is required. "Same, but 5x." → over the grant's per-trade cap: $10.00 notional, cap $3 | `venues-1` 22.5 → 31.2, 33.3 → 37.8 |
| 0:45.2–0:51.7 | Explorer: the Phoenix Flight open (Success, :8970), then its logs `Phoenix Flight: Proxy` → `Phoenix Eternal: Place Market Order` (zoom) | `phoenix-1` 3.2 → 9.8 |
| 0:51.7–1:07.9 | "Buy the dip on BONK: at or below $0.0000025, buy $2, once. Sell the high above $0.000004." "Add a second dip rule at the same level that buys $4 worth, once." The board then fills by itself: $2 Filled; $4 PerTradeCapExceeded · QDhUMQ19 (jump cuts over Haiku's answers) | `rules-1` 1.6 → 5.9, 9.4 → 10.8, 11.7 → 15.1, 20.9 → 28.1 |
| 1:07.9–1:12.4 | Explorer, refused tx: `AnchorError thrown in programs/xorr-grant/src/lib.rs:246. Error Code: PerTradeCapExceeded` (zoom) | `rules-1` 37.1 → 41.6 |
| 1:12.4–1:26.5 | "Hire Momo's SOL accumulate strategy, max $0.10, no cooldown, and put it on a bot called follower…" → Hired · h11, the bot runs, two payments of $0.05 USDC to Momo (Local fork). Then Momo's USDC token account, Token balance 0.1 (zoom) | `hire-1` 5.5 → 8.4, 16.7 → 18.3, 21.0 → 23.6, 32.9 → 36.5, 45.4 → 48.8 |
| 1:26.5–1:52.2 | Pad, funded fork desk: knob (market SPYx → SOL; leverage, slippage, size 5); BUY → CHECK / buy: SOL, VENUE meteora, SIZE $5, PRICE, FEE $0.0018 → ✓ → RECEIPT 57ucYteE… + fill; PORTFOLIO: POSITIONS Book PnL +$0.09, SOL Qty 0.0712722; MOMENTUM, GRID ("SOL is within 3 % of the remembered entry"), DCA → its BUY decision → ✗, RISK, YIELD, REBALANCE; hold MOMENTUM (bot on); SELL → ✓ → RECEIPT; SCAN | `pad-keys-1` 0.5 → 26.2 |
| 1:52.2–2:04.7 | MIC: LISTENING with the spoken question, release, then the pad answers in Chatterbox | `pad-mic-1` 0.0 → 12.5 |
| 2:04.7–2:09.3 | KILL: 2 s hold, the ring fills, latch | `pad-kill-1` 0.0 → 4.6 |
| 2:09.3–2:16.7 | Desk after that KILL: Alerts & rules Stopped · KILL, the rule Stopped · KILL, bot follower stopped (Start), hire Cancelled · KILL. Notification "KILL: … 1 hires cancelled", marked Spoken; its speech plays here | `killed-1` 5.5 → 12.9 |
| 2:16.7–2:25.6 | "Buy $2 of YES on SOL above 80 in 1h." → Filled · 2hRKP9V5, then its explorer page | `pmamm-1` 1.6 → 3.9, 7.5 → 10.7, 14.2 → 17.6 |
| 2:25.6–2:30.4 | Device: the 3D pad, live price, USB · xorrpad-film · FW 4.0.0 | `device-1` 4.4 → 9.2 |
| 2:30.4–2:37.4 | Close card: XORR · xorrpad · MIT · github.com/nickthelegend/xorrpad, and the honesty line (spoken too) | rendered card |

Fork signatures (the fork was reset after filming):

| What | Signature |
|---|---|
| BONK buy | `3D4fZRmizMcMdG6j8ZKLEMG8YMJWT3qmof8Zf8ihicxAcPYUJamxW6ddZsLaksNbWHM4akgrzpDDFyeCBhm8jhDr` |
| $4 dip, refused | `QDhUMQ19s8adCQgbuasraXsqrL9GRjDpkW3n5xJqdy3FFFu6D1ZDj273VzgdD4nzya1dXr9xqJ6f9uvpyRBcyW6` |
| Payment to Momo | `4csu5UdcWLKB4un1k8z8m1YqJdHMMKWQtX8Ps4o7NmGz4nngkErP6zrHVvqV1F41QqHKxHt6Dh3vb8TLvnpjYqaw` |
| Momo's USDC account | `DP2T5Ya4EgNZdsqMTK5pPj7o6jpL9rCWpC9SPMxCCeck` |
| pm-AMM YES | `2hRKP9V5yJdVP3LuRSGACi1H9p1gvmEcfM7fY8Xi1MDyWh6A5hhBfQsnHn3KAFiCb3K96Xe6Wt2R2Xj4zrF3wdbm` |
| Pad BUY SOL | `57ucYteES4KDoixmuthYM99A1ZDkNftUZFJpiVKT495fAdE55yDsqzbr78nrKenT4dugDrGdJQPHXfbC9FusivEW` |
| Phoenix Flight open (:8970) | `T8wFLuMYpmKnLmsFtpfGYURG7C63tTfGWJxwYgZAL2JRYVr5yPtFbBgATnSXKgR3u9fnhBDdhGT86CxfUnYyPZT` |

## Take log

The final takes come from two desk instances on the same fork.

- **Rig r4** recorded the desk takes (`chat-1`, `venues-1`, `rules-1`, `hire-1`, `pmamm-1`, `device-1`) and `pad-keys-1`.
- Its MIC take then died. The memory watchdog stopped the take's ffmpeg encoder (10 % free, beside another agent's GPU render), and the resulting EPIPE took the desk process down. That crash is now handled.
- **Rig r5**, a new desk on the same fork, recorded `pad-mic-1`, `pad-kill-1` and `killed-1`. Before KILL, its grant, an alert, a sell-the-high rule and a hire running the follower bot (10-minute cooldown, so it was still active) were set up through the desk's own HTTP tools, off camera. So the KILL shown stops that desk's state, not r4's.
- `phoenix-1` and `landing-1` were recorded after the fork was stopped.

Earlier rounds were discarded, not used:
- Round 1 was dropped because SELL found "no SOL".
- Round 2 was dropped because the pm-AMM buy hit `ProgramFailedToComplete` at 700k CU.
- Round 3 was dropped because the MIC answer got Chatterbox 413.
- Each fix was committed and tested, then everything was re-recorded.

The final cut uses 12 takes. 31 takes were recorded across all rounds.

## What still shows an error on screen, and why

- **Pad agent answers are cut short with "…"**, for example "RISK – no remembere…", "GRID – SOL is withi…" and "REBALANCE – BUY SPY…". The firmware's one-line status row truncates the desk's answer, and the full text is in the take manifest. RISK's full answer is "no remembered position is past its 8 % stop", a real evaluation of the open SOL position. This is a pad layout issue and was not restyled here.
- **The PORTFOLIO status reads "PORTFOLIO – $0.00 (…".** The desk wallet's balances on the fork carry no USD value by design (`agent-wallet.mjs`: "Local fork balances have no USD market value"). The positions view above it shows the real position and P&L.
- **The pad's POSITIONS footer during MIC reads "phoenix: Setup required: position feed unavail…".** No Phoenix trader exists on the fork, because Phoenix needs its onboarder. The r5 desk also had no open spot position.
- **"jupperps: Jupiter Perps requires mainnet-beta RPC"** appears in the venue strip. The fork desk's `SOLANA_RPC` is the fork.
- **Desk notifications from the hire and rule takes read "Setup required: CHATTERBOX_URL".** Chatterbox could not run during those takes. Beside another agent's GPU render, each line took 60–110 s and the desk's speech budget is 120 s; with Chromium also running, memory fell to 10–15 % free. Chatterbox ran for the MIC and KILL, so the KILL notification shows "Spoken" and its speech is in the film.
- **The REBALANCE line "BUY SPYx $0 REJECT"** is its real target-weight evaluation, refused at $0.
- Haiku's pm-AMM answer notes the program and mUSDC come from devnet. They are cloned onto the fork.
- No mainnet transaction, no real money, no account, no upload.

## Verdict (self-judged)

7.5/10.

What works:
- Every pad key now does its happy path on a funded desk: BUY with its fee, ✓, a real fill, position with P&L, SELL fill.
- MIC answers live in Chatterbox.
- Pacifica and Jupiter Prediction are listed.
- The chain's own refusal is on screen.
- The cut is 2:37.

What holds it back, and what would raise it:
1. The pad's truncated status lines (a firmware layout fix).
2. The $0.00 wallet line on the fork.
3. Chatterbox-less notification rows in two desk shots. Record with the GPU free.
4. MIC and KILL ran on a second desk instance.
