# xorrpad screens: judged (round 1, 2026-12-03)

Judged by Claude against the approved look: LVGL, XORR black/lavender/white, Inter, ghost mascot, and the Orak-bar
budget (one hero, at most 3 one-line rows or one chart, one pill row, lots of empty space). The reference screens are
`grokbot/shots/orak-v3/base/{d07-stock,d09-review,k06-bought,d18-ambient}.png`. The captures are `docs/screens/keys/01..33`
(2×), taken from the real desk on the funded local fork. The new feature screens (Autopilot, grant, alert hit, perps
ticket, prediction ticket) are judged in round 2, once they land.

Rules for every fix: keep the palette, fonts, ghost, header and layout grid (no restyle), never change what a clear-sign
screen signs or compares, use real data only, and commit one fix per screen.

| # | Screen | Score | Problems | Fix |
|---|---|---:|---|---|
| 01 | Market (home) | 8.5 | Clean. The "Today $0 of $300" meter label is small and grey against a long empty track. | Keep it. Give the meter track the lavender fill at the real spent share, which is 0 here, so it stays empty. Nothing else. |
| 02–08 | Knob sheet (size / market / leverage / slippage) | 4 | **Bug:** the tab highlight stays on "Size" for every parameter, and the value stays "$100" on the Leverage and Slippage clicks. **Bug:** after "market next" the hero says SPYx but still shows SOL's $73.75 and +3.71%. The sheet also cuts the chart into a thin sliver with a floating "$73.71" tag. | Highlight follows the selected parameter, and the value shows that parameter (SPYx, 1×, 0.5 %). On a market change, the hero redraws with that market's own price and change, or a loading dash until it arrives; never another market's numbers. While the sheet is open, hide the chart and its tag (hero + sheet only). |
| 09, 17, 23 | BUY check | 8 | Fee shows `$0.001800` (trailing zeros). The quote is `$70.15` while home says `$73.75`, because the fork's pool snapshot is stale. | Draw the fee with trailing zeros trimmed (`$0.0018`): presentation only, the signed and compared value is unchanged, and add a test. Refresh the fork's Meteora SOL/USDC pool snapshot right before capture, so the quote matches the market (capture rig, not UI). |
| 25 | SELL check | 8 | Same fee format (`$0.001712`) and the same stale price. | Same fixes. |
| 10, 26 | Receipt (bought / sold) | 8.5 | Good. No way out is shown. | Add one quiet pill, "Done" (any key closes, as it does today). |
| 11 | PORTFOLIO | 5.5 | A toast card ("PORTFOLIO · Balances, no USD feed") sits on top of the positions screen, so it reads as two screens at once. | Make it its own screen. Hero = the wallet's main balance (USDC, from chain); up to 3 rows of real token balances (SOL, USDC, mUSDC) with amounts; one small muted chip, "fork · no USD feed", only when that is true. |
| 12 | Positions | 8 | The "1 venue needs setup" chip floats at the bottom middle, detached from everything. | Move the chip under the last row, left-aligned, the same width as the rows. |
| 14, 16, 18, 24 | Refusal toast (MOMENTUM / GRID / DCA / bot) | 3.5 | **Bug:** the red "NO / REFUSE" card has no body: no reason, nothing refused. It also covers the chart on the home screen, so the screen reads half-broken. | Use the answer layout instead of a toast: the worried ghost frame, a red "Refused" label, and the desk's six-word `headline` for the refusal (e.g. "Over the $3 cap", "Bot already on"), with one pill "OK". If the headline is missing, the firmware shows "Refused by desk" and logs it; never an empty card. |
| 13, 15 | Agent key raises a decision | 8 | Fine (it is the BUY/SELL check). | Fee/price fixes as above. |
| 19, 21, 22 | Agent key answer (RISK / YIELD / REBALANCE) | 8 | Every key shows the same megaphone ghost frame. "Knob: full answer" is grey text floating under the headline. | Give each key its own ghost frame from the 17 we have (RISK shield, YIELD coin, REBALANCE scales, GRID grid, DCA calendar, MOMENTUM rocket, or the closest frames). Move "Knob: full answer" into a small chip under the headline, the same style as the setup chip. |
| 20, 30, 33 | Detail page (knob) | 5 | Plain text at the top left, a big void, a full-width "knob: close" in the header, and a raw setup string with a broken word wrap ("PHOENIX_" / "AUTHORITY"). | Title at 14 px lavender caps; body at 16 px with 16 px margins, wrapping at word or underscore boundaries (never mid-token); at most 6 lines, then a page dot. Keep "Knob or any key closes" as the footer only, not in the header too. |
| 27 | SCAN | 5.5 | "No setup found", then "Unavailable 15" in a row: 15 of 18 markets failed to load, which reads as a broken scan. | Fix the cause first: find out why 15 markets were unavailable on the capture desk (candle source rate limit or fork RPC) and capture with them loading. Rows: "Checked 18", "Setups 0". If some really are unavailable, show "3 unavailable" as a small chip, never as a main row. |
| 28 | MIC listening | 7 | Shows the ghost "Listening…" and also a "MIC OPEN" toast at the bottom: the same thing twice. | Drop the toast. Ghost + "Listening…" + caption "Release to send". |
| 29 | MIC sent | 3 | "SENT TO AGENT · Needs setup": the text answer is blocked because the voice service (Chatterbox) was down. | Product fix: the MIC answer's text must show even when speech fails. Show the Haiku headline on screen plus a small "voice off" chip; speech is optional. Then recapture with Chatterbox up, run alone under the heavy lock, so the answer is spoken too. |
| 30 | MIC detail | 2 | Shows the raw "Setup required: CHATTERBOX_URL (Chatterbox at http://127.0.0.1:8004 …)" string. | With the fix above it shows the full Haiku answer. A voice failure goes to the detail page as one line, "Voice off: Chatterbox not running". |
| 31 | KILL hold | 5.5 | The hold ring is drawn over "Stopped" and the ghost, crossing the text, and the red frame plus the ring is noisy. | Draw the hold ring around the ghost only (or as fill progress on the "Latch on" pill), never over text. Keep the red screen frame. |
| 32 | KILL stopped | 8.5 | Good. | Nothing, apart from the detail-page fixes. |

**Average: 6.6.** Seven screens are below 6: the knob sheet, the refusal toast, the MIC sent and detail screens, PORTFOLIO, the detail page and SCAN.

## Fix order (one commit per screen, each with a recapture)
1. Knob sheet bugs (02–08)
2. Refusal toast → answer layout (14/16/18/24)
3. MIC text answer without voice (29/30) + listening (28)
4. PORTFOLIO screen (11)
5. Detail page (20/30/33)
6. KILL hold ring (31)
7. SCAN cause + rows (27)
8. Fee format + receipt Done + positions chip + per-key ghost frames (09/17/23/25, 10/26, 12, 19/21/22)
9. Fork pool snapshot refresh before capture (rig)

## Round 1 fixes

| Screen | Commit | What changed |
|---|---|---|
| Knob sheet | `34eac05` | The highlight and value follow each detent. Switching markets clears the old price. The chart closes while the sheet is open. |
| Refusal | `abab4ad` | The worried ghost, declined proposal and OK pill fill a dedicated screen. |
| MIC listening, answer and detail | `2ccf27b` | The live text survives a speech failure. Listening has one prompt. The spoken capture used local Chatterbox. |
| Portfolio | `ba37c8b` | The wallet hero and three on-chain asset rows include the local fork and its valuation status. |
| Knob detail | `b64f7b1` | Word and underscore boundaries control the six-line pages. The footer carries the close gesture. |
| KILL hold and stopped | `8f94eac` | The hold ring surrounds the ghost. The capture includes the gesture, latched state and stopped plan. |
| SCAN | `ba153af` | Cold reads finish after the interactive deadline. The desk sends the setup count and reports markets without candles in a chip. |
| BUY and SELL checks | `dcff8bd` | The renderer trims fee zeros. The original wire values, comparison fingerprint and Ed25519 signature are covered by tests. |
| Bought and sold receipts | `a348193` | A Done pill identifies the existing exit. The closing input is consumed. |
| Positions | `c903f70` | The venue setup chip sits under the last position and aligns with the rows. |
| Agent answers | `345177b` | Each of the six agent keys uses a different existing ghost portrait. Full answer sits in a chip. |
| Funded-fork capture | `ab50757` | The rig refreshed 3 SOL/USDC pools. At snapshot slot 476936579, Home showed $65.43, BUY $65.47 and SELL $65.41. |
