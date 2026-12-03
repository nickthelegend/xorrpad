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

## Round 2

Each link opens the frame used for this score. I compared the native 320×240 render against the stock, review, bought, ambient and contact-sheet references. The funded fork supplied balances, prices, receipts, grant signatures and positions. The Jupiter reads use a paired desk and unsigned mainnet simulations. A manual BUY is identified separately whenever the selected agent had no proposal to decline.

| Screen | Score | Problems | Fix |
|---|---:|---|---|
| [market pulse](screens/judging/round-2/market-pulse.png) | 9 | Zero spend leaves the track empty. The latest candle and spot price have distinct places. | Keep. |
| [knob click market](screens/judging/round-2/knob-click-market.png) | 9.5 | The active market and tab agree. SPYx displays a dash while its price loads. | Keep. |
| [knob market next](screens/judging/round-2/knob-market-next.png) | 9.5 | The active market and tab agree. SPYx displays a dash while its price loads. | Keep. |
| [knob market previous](screens/judging/round-2/knob-market-previous.png) | 9.5 | The active market and tab agree. SPYx displays a dash while its price loads. | Keep. |
| [knob click leverage](screens/judging/round-2/knob-click-leverage.png) | 9.5 | Each tab shows the selected parameter, unit and value. | Keep. |
| [knob click slippage](screens/judging/round-2/knob-click-slippage.png) | 9.5 | Each tab shows the selected parameter, unit and value. | Keep. |
| [knob click size](screens/judging/round-2/knob-click-size.png) | 9.5 | Each tab shows the selected parameter, unit and value. | Keep. |
| [knob size](screens/judging/round-2/knob-size.png) | 9.5 | Each tab shows the selected parameter, unit and value. | Keep. |
| [buy](screens/judging/round-2/buy.png) | 9.5 | Side, fee and venue fit above a prominent comparison code. | Keep. |
| [yes](screens/judging/round-2/yes.png) | 9.5 | One fill, a shortened signature and a clear Done action. | Keep. |
| [portfolio](screens/judging/round-2/portfolio.png) | 9.5 | USDC and mUSDC remain distinguishable. The fork valuation chip fits beside the hero. | Keep. |
| [positions](screens/judging/round-2/positions.png) | 8 | A gain smaller than one cent appears as bright green +$0.00 in both places. | Use neutral $0.00 for a flat displayed amount. |
| [momentum](screens/judging/round-2/momentum.png) | 9.5 | Side, fee and venue fit above a prominent comparison code. | Keep. |
| [momentum refuse](screens/judging/round-2/momentum-refuse.png) | 9.5 | The side and symbol identify the declined proposal. OK closes the screen. | Keep. |
| [grid](screens/judging/round-2/grid.png) | 9 | Each portrait and headline fits. The detail gesture sits beneath the answer. | Keep. |
| [dca](screens/judging/round-2/dca.png) | 9.5 | Side, fee and venue fit above a prominent comparison code. | Keep. |
| [dca refuse](screens/judging/round-2/dca-refuse.png) | 9.5 | The side and symbol identify the declined proposal. OK closes the screen. | Keep. |
| [risk](screens/judging/round-2/risk.png) | 9 | Each portrait and headline fits. The detail gesture sits beneath the answer. | Keep. |
| [risk detail](screens/judging/round-2/risk-detail.png) | 8.5 | RISK appears as both the title and the first body word. | Keep the agent name in the title and start the body at its answer. |
| [yield](screens/judging/round-2/yield.png) | 9 | Each portrait and headline fits. The detail gesture sits beneath the answer. | Keep. |
| [rebalance](screens/judging/round-2/rebalance.png) | 9 | Each portrait and headline fits. The detail gesture sits beneath the answer. | Keep. |
| [momentum hold on](screens/judging/round-2/momentum-hold-on.png) | 9 | The bot badge stays visible while the live trade takes review priority. | Keep. |
| [momentum bot refuse](screens/judging/round-2/momentum-bot-refuse.png) | 9.5 | The side and symbol identify the declined proposal. OK closes the screen. | Keep. |
| [sell](screens/judging/round-2/sell.png) | 9.5 | Side, fee and venue fit above a prominent comparison code. | Keep. |
| [sell yes](screens/judging/round-2/sell-yes.png) | 9.5 | One fill, a shortened signature and a clear Done action. | Keep. |
| [scan](screens/judging/round-2/scan.png) | 7 | The clock crossed an hourly close while warming. Only four markets made this take. Another live take cut off the leading strategy after a slash. | Finish the new candle window and show the complete lead trade. |
| [mic open](screens/judging/round-2/mic-open.png) | 9.5 | The listening ghost and release instruction read immediately. | Keep. |
| [mic close](screens/judging/round-2/mic-close.png) | 4.5 | This answer says only “Ser”. The preceding live take showed only “Short answer”. | Remove spoken lead-ins and preserve the subject of the actual reply. |
| [mic detail](screens/judging/round-2/mic-detail.png) | 9 | The two pages retain the actual closed position, prices and final conclusion. | Keep. |
| [mic detail page 2](screens/judging/round-2/mic-detail-page-2.png) | 9 | The two pages retain the actual closed position, prices and final conclusion. | Keep. |
| [kill hold](screens/judging/round-2/kill-hold.png) | 9.5 | The hold ring clears the text. The latched frame reports one stopped bot and one rule. | Keep. |
| [kill](screens/judging/round-2/kill.png) | 9.5 | The hold ring clears the text. The latched frame reports one stopped bot and one rule. | Keep. |
| [kill plan](screens/judging/round-2/kill-plan.png) | 9.5 | The hold ring clears the text. The latched frame reports one stopped bot and one rule. | Keep. |
| [kill detail](screens/judging/round-2/kill-detail.png) | 9 | The venue requirement and its identifier wrap cleanly and the close hint stays in the footer. | Keep. |
| [boot](screens/judging/round-2/boot.png) | 7.5 | The rotation hint exceeds six words and lists both directions. Trading colors occupy the startup strip. | Show the opposite rotation and reserve calibration colors for the diagnostic test card. |
| [pairing](screens/judging/round-2/pairing.png) | 8.5 | The code and QR have room, but the red Offline badge looks like an error during normal pairing. | Use the existing neutral chip for pre-connection status. |
| [portfolio setup](screens/judging/round-2/portfolio-setup.png) | 9.5 | The missing wallet has its own portrait and a five-word recovery instruction. | Keep. |
| [journal empty](screens/judging/round-2/journal-empty.png) | 9 | One ghost and one state explain the empty book. | Keep. |
| [positions empty](screens/judging/round-2/positions-empty.png) | 9 | One ghost and one state explain the empty book. | Keep. |
| [fund](screens/judging/round-2/fund.png) | 3 | The pad says Scan to fund over No positions. The desk sent a URI but no QR appears. | Accept the supported local-fork network and verify the actual QR payload. |
| [journal buy](screens/judging/round-2/journal-buy.png) | 9 | Venue, live fee and comparison code fit with both whole and fractional sizes. | Keep. |
| [journal decline](screens/judging/round-2/journal-decline.png) | 9.5 | The refusal identifies the operator’s action, side and symbol. | Keep. |
| [journal](screens/judging/round-2/journal.png) | 9 | Fill and refusal have separate result rows, prices retain cents, and UTC is readable. | Keep. |
| [ambient](screens/judging/round-2/ambient.png) | 8.5 | The quiet clock and wake hint work, but the standard thin header is missing. | Add the existing header above the idle mascot and move UTC there. |
| [budget buy](screens/judging/round-2/budget-buy.png) | 9 | Venue, live fee and comparison code fit with both whole and fractional sizes. | Keep. |
| [budget fill](screens/judging/round-2/budget-fill.png) | 9.5 | The fill repeats the actual cent-denominated order and abbreviates its signature. | Keep. |
| [home spent](screens/judging/round-2/home-spent.png) | 5 | The desk recorded $4.25. Home shows $0 and the meter is empty. | Keep the fractional amount through intake and meter rendering. |
| [journal filled](screens/judging/round-2/journal-filled.png) | 9 | Fill and refusal have separate result rows, prices retain cents, and UTC is readable. | Keep. |
| [desk error](screens/judging/round-2/desk-error.png) | 7.5 | Action unavailable hides the specific problem when revoking without a grant. | Show the desk’s short recovery reason on the main error page. |
| [offline](screens/judging/round-2/offline.png) | 9.5 | Desk offline and Nothing will execute remain legible with one quiet ghost. | Keep. |
| [momentum bot on](screens/judging/round-2/momentum-bot-on.png) | 8 | The eyebrow repeats the headline. Bot off also offers full answer when there is nothing more to read. | Use the agent name above one switch state and show the detail chip only for additional information. |
| [momentum bot off](screens/judging/round-2/momentum-bot-off.png) | 8 | The eyebrow repeats the headline. Bot off also offers full answer when there is nothing more to read. | Use the agent name above one switch state and show the detail chip only for additional information. |
| [grid bot on](screens/judging/round-2/grid-bot-on.png) | 8 | The eyebrow repeats the headline. Bot off also offers full answer when there is nothing more to read. | Use the agent name above one switch state and show the detail chip only for additional information. |
| [grid bot off](screens/judging/round-2/grid-bot-off.png) | 8 | The eyebrow repeats the headline. Bot off also offers full answer when there is nothing more to read. | Use the agent name above one switch state and show the detail chip only for additional information. |
| [dca bot on](screens/judging/round-2/dca-bot-on.png) | 8 | The eyebrow repeats the headline. Bot off also offers full answer when there is nothing more to read. | Use the agent name above one switch state and show the detail chip only for additional information. |
| [dca bot off](screens/judging/round-2/dca-bot-off.png) | 8 | The eyebrow repeats the headline. Bot off also offers full answer when there is nothing more to read. | Use the agent name above one switch state and show the detail chip only for additional information. |
| [risk bot on](screens/judging/round-2/risk-bot-on.png) | 8 | The eyebrow repeats the headline. Bot off also offers full answer when there is nothing more to read. | Use the agent name above one switch state and show the detail chip only for additional information. |
| [risk bot off](screens/judging/round-2/risk-bot-off.png) | 8 | The eyebrow repeats the headline. Bot off also offers full answer when there is nothing more to read. | Use the agent name above one switch state and show the detail chip only for additional information. |
| [yield bot on](screens/judging/round-2/yield-bot-on.png) | 8 | The eyebrow repeats the headline. Bot off also offers full answer when there is nothing more to read. | Use the agent name above one switch state and show the detail chip only for additional information. |
| [yield bot off](screens/judging/round-2/yield-bot-off.png) | 8 | The eyebrow repeats the headline. Bot off also offers full answer when there is nothing more to read. | Use the agent name above one switch state and show the detail chip only for additional information. |
| [rebalance bot on](screens/judging/round-2/rebalance-bot-on.png) | 8 | The eyebrow repeats the headline. Bot off also offers full answer when there is nothing more to read. | Use the agent name above one switch state and show the detail chip only for additional information. |
| [rebalance bot off](screens/judging/round-2/rebalance-bot-off.png) | 8 | The eyebrow repeats the headline. Bot off also offers full answer when there is nothing more to read. | Use the agent name above one switch state and show the detail chip only for additional information. |
| [momentum alternate answer](screens/judging/round-2/momentum-alternate-answer.png) | 9 | The distinct agent portrait and actual verdict or no-trade reason fit above the two actions. | Keep. |
| [grid alternate answer](screens/judging/round-2/grid-alternate-answer.png) | 9 | The distinct agent portrait and actual verdict or no-trade reason fit above the two actions. | Keep. |
| [dca alternate answer](screens/judging/round-2/dca-alternate-answer.png) | 9 | The distinct agent portrait and actual verdict or no-trade reason fit above the two actions. | Keep. |
| [risk alternate answer](screens/judging/round-2/risk-alternate-answer.png) | 9 | The distinct agent portrait and actual verdict or no-trade reason fit above the two actions. | Keep. |
| [yield alternate answer](screens/judging/round-2/yield-alternate-answer.png) | 9 | The distinct agent portrait and actual verdict or no-trade reason fit above the two actions. | Keep. |
| [rebalance alternate answer](screens/judging/round-2/rebalance-alternate-answer.png) | 9 | The distinct agent portrait and actual verdict or no-trade reason fit above the two actions. | Keep. |
| [momentum answer](screens/judging/round-2/momentum-answer.png) | 9 | The distinct agent portrait and actual verdict or no-trade reason fit above the two actions. | Keep. |
| [momentum manual buy](screens/judging/round-2/momentum-manual-buy.png) | 9 | The quote and code fit. The manifest identifies operator BUY versus DCA’s own proposal. | Keep. |
| [momentum manual decline](screens/judging/round-2/momentum-manual-decline.png) | 9.5 | A single message names the declined side and asset. | Keep. |
| [grid answer](screens/judging/round-2/grid-answer.png) | 9 | The distinct agent portrait and actual verdict or no-trade reason fit above the two actions. | Keep. |
| [grid manual buy](screens/judging/round-2/grid-manual-buy.png) | 9 | The quote and code fit. The manifest identifies operator BUY versus DCA’s own proposal. | Keep. |
| [grid manual decline](screens/judging/round-2/grid-manual-decline.png) | 9.5 | A single message names the declined side and asset. | Keep. |
| [dca answer](screens/judging/round-2/dca-answer.png) | 9 | The quote and code fit. The manifest identifies operator BUY versus DCA’s own proposal. | Keep. |
| [dca answer decline](screens/judging/round-2/dca-answer-decline.png) | 9.5 | A single message names the declined side and asset. | Keep. |
| [risk answer](screens/judging/round-2/risk-answer.png) | 9 | The distinct agent portrait and actual verdict or no-trade reason fit above the two actions. | Keep. |
| [risk manual buy](screens/judging/round-2/risk-manual-buy.png) | 9 | The quote and code fit. The manifest identifies operator BUY versus DCA’s own proposal. | Keep. |
| [risk manual decline](screens/judging/round-2/risk-manual-decline.png) | 9.5 | A single message names the declined side and asset. | Keep. |
| [yield answer](screens/judging/round-2/yield-answer.png) | 9 | The distinct agent portrait and actual verdict or no-trade reason fit above the two actions. | Keep. |
| [yield manual buy](screens/judging/round-2/yield-manual-buy.png) | 9 | The quote and code fit. The manifest identifies operator BUY versus DCA’s own proposal. | Keep. |
| [yield manual decline](screens/judging/round-2/yield-manual-decline.png) | 9.5 | A single message names the declined side and asset. | Keep. |
| [rebalance answer](screens/judging/round-2/rebalance-answer.png) | 9 | The distinct agent portrait and actual verdict or no-trade reason fit above the two actions. | Keep. |
| [rebalance manual buy](screens/judging/round-2/rebalance-manual-buy.png) | 9 | The quote and code fit. The manifest identifies operator BUY versus DCA’s own proposal. | Keep. |
| [rebalance manual decline](screens/judging/round-2/rebalance-manual-decline.png) | 9.5 | A single message names the declined side and asset. | Keep. |
| [scan cold](screens/judging/round-2/scan-cold.png) | 6.5 | The 40-second scan reached three markets and then called the other 15 unavailable. | Distinguish queued or unfinished reads from genuine provider failures. |
| [mic close voice off](screens/judging/round-2/mic-close-voice-off.png) | 4.5 | Voice off is correct, but the headline is only “Ser”. | Remove the greeting so the text answer survives independently. |
| [mic detail voice off](screens/judging/round-2/mic-detail-voice-off.png) | 9.5 | The actual Haiku answer is followed by one speech-status line on the same page. | Keep. |
| [alert](screens/judging/round-2/hw/alert.png) | 9.5 | The trigger includes the asset and threshold. Buy and Dismiss have separate actions. | Keep. |
| [autopilot asleep](screens/judging/round-2/hw/autopilot_asleep.png) | 9 | State, budget and available actions agree when asleep or paused. | Keep. |
| [limits new](screens/judging/round-2/hw/limits_new.png) | 9.5 | All three limits fit. The expiry and the revoke affordance match the grant state. | Keep. |
| [autopilot paused](screens/judging/round-2/hw/autopilot_paused.png) | 9 | State, budget and available actions agree when asleep or paused. | Keep. |
| [autopilot](screens/judging/round-2/hw/autopilot.png) | 8 | “buy NO” reads like an instruction and is repeated in the first history row. | Put the confirmed fill and size in the hero. List earlier fills below it. |
| [limits](screens/judging/round-2/hw/limits.png) | 9.5 | All three limits fit. The expiry and the revoke affordance match the grant state. | Keep. |
| [grant set](screens/judging/round-2/hw/grant_set.png) | 9.5 | The full decoded value and comparison code remain visible as the operator reviews each page. | Keep. |
| [grant set hold](screens/judging/round-2/hw/grant_set_hold.png) | 9.5 | The final page retains the same code and enables the hold action beneath the value. | Keep. |
| [grant update](screens/judging/round-2/hw/grant_update.png) | 9.5 | The full decoded value and comparison code remain visible as the operator reviews each page. | Keep. |
| [grant update hold](screens/judging/round-2/hw/grant_update_hold.png) | 9.5 | The final page retains the same code and enables the hold action beneath the value. | Keep. |
| [grant revoke](screens/judging/round-2/hw/grant_revoke.png) | 9.5 | The full decoded value and comparison code remain visible as the operator reviews each page. | Keep. |
| [grant revoke hold](screens/judging/round-2/hw/grant_revoke_hold.png) | 9.5 | The final page retains the same code and enables the hold action beneath the value. | Keep. |
| [perp short](screens/judging/round-2/hw/perp_short.png) | 9 | The Phoenix operation, edit field and liquidation outcome fit in three rows. | Keep. |
| [perp](screens/judging/round-2/hw/perp.png) | 9 | The Phoenix operation, edit field and liquidation outcome fit in three rows. | Keep. |
| [perp fill](screens/judging/round-2/hw/perp_fill.png) | 9.5 | The confirmed fill has one clear outcome and a route to Detail. | Keep. |
| [perp review](screens/judging/round-2/hw/perp_review.png) | 9.5 | The local venue, countdown, full review row and comparison code are legible. | Keep. |
| [prediction](screens/judging/round-2/hw/prediction.png) | 9.5 | The live side, quoted cents or UTC close stay visible with the appropriate choices. | Keep. |
| [prediction no](screens/judging/round-2/hw/prediction_no.png) | 9.5 | The live side, quoted cents or UTC close stay visible with the appropriate choices. | Keep. |
| [desk error](screens/judging/round-2/hw/desk_error.png) | 7.5 | Action unavailable hides the desk’s actual instruction to refresh the expired ticket. | Put the known recovery in the hero. |
| [perp position](screens/judging/round-2/hw/perp_position.png) | 8.5 | The minus sign follows the currency symbol and fractional precision varies across the price row. | Format the read-only venue amounts to fit consistently. |
| [perp deposit ticket](screens/judging/round-2/hw/perp_deposit_ticket.png) | 9 | The Phoenix operation, edit field and liquidation outcome fit in three rows. | Keep. |
| [perp withdraw ticket](screens/judging/round-2/hw/perp_withdraw_ticket.png) | 9 | The Phoenix operation, edit field and liquidation outcome fit in three rows. | Keep. |
| [perp half ticket](screens/judging/round-2/hw/perp_half_ticket.png) | 9 | The Phoenix operation, edit field and liquidation outcome fit in three rows. | Keep. |
| [perp full ticket](screens/judging/round-2/hw/perp_full_ticket.png) | 9 | The Phoenix operation, edit field and liquidation outcome fit in three rows. | Keep. |
| [perp position empty](screens/judging/round-2/hw/perp_position_empty.png) | 9 | The closed position leaves an empty state with Market, Trade and Detail available. | Keep. |
| [perp short ticket](screens/judging/round-2/hw/perp_short_ticket.png) | 9 | The Phoenix operation, edit field and liquidation outcome fit in three rows. | Keep. |
| [perp deposit review](screens/judging/round-2/hw/perp_deposit_review.png) | 9.5 | The local venue, countdown, full review row and comparison code are legible. | Keep. |
| [perp withdraw review](screens/judging/round-2/hw/perp_withdraw_review.png) | 9.5 | The local venue, countdown, full review row and comparison code are legible. | Keep. |
| [perp half review](screens/judging/round-2/hw/perp_half_review.png) | 9.5 | The local venue, countdown, full review row and comparison code are legible. | Keep. |
| [perp full review](screens/judging/round-2/hw/perp_full_review.png) | 9.5 | The local venue, countdown, full review row and comparison code are legible. | Keep. |
| [perp short review](screens/judging/round-2/hw/perp_short_review.png) | 9.5 | The local venue, countdown, full review row and comparison code are legible. | Keep. |
| [jupiter position](screens/judging/round-2/hw/jupiter_position.png) | 7 | The live BTC entry and mark prices cover the last half of their label. | Fit the two display prices to the row. |
| [perp markets](screens/judging/round-2/hw/perp_markets.png) | 9 | The current trigger and the market choices fit their selection pills. | Keep. |
| [jupiter long](screens/judging/round-2/hw/jupiter_long.png) | 9 | The ticket identifies the operation, editable amount and available action. | Keep. |
| [jupiter long sim](screens/judging/round-2/hw/jupiter_long_sim.png) | 9.5 | The unsigned result fits the slot, compute units and transport into three rows. | Keep. |
| [jupiter short](screens/judging/round-2/hw/jupiter_short.png) | 9 | The ticket identifies the operation, editable amount and available action. | Keep. |
| [jupiter short sim](screens/judging/round-2/hw/jupiter_short_sim.png) | 9.5 | The unsigned result fits the slot, compute units and transport into three rows. | Keep. |
| [jupiter deposit](screens/judging/round-2/hw/jupiter_deposit.png) | 9 | The ticket identifies the operation, editable amount and available action. | Keep. |
| [jupiter deposit sim](screens/judging/round-2/hw/jupiter_deposit_sim.png) | 9.5 | The unsigned result fits the slot, compute units and transport into three rows. | Keep. |
| [jupiter withdraw](screens/judging/round-2/hw/jupiter_withdraw.png) | 9 | The ticket identifies the operation, editable amount and available action. | Keep. |
| [jupiter withdraw sim](screens/judging/round-2/hw/jupiter_withdraw_sim.png) | 9.5 | The unsigned result fits the slot, compute units and transport into three rows. | Keep. |
| [jupiter tp](screens/judging/round-2/hw/jupiter_tp.png) | 9 | The ticket identifies the operation, editable amount and available action. | Keep. |
| [jupiter tp sim](screens/judging/round-2/hw/jupiter_tp_sim.png) | 9.5 | The unsigned result fits the slot, compute units and transport into three rows. | Keep. |
| [jupiter sl](screens/judging/round-2/hw/jupiter_sl.png) | 9 | The ticket identifies the operation, editable amount and available action. | Keep. |
| [jupiter sl sim](screens/judging/round-2/hw/jupiter_sl_sim.png) | 9.5 | The unsigned result fits the slot, compute units and transport into three rows. | Keep. |
| [jupiter half](screens/judging/round-2/hw/jupiter_half.png) | 9 | The ticket identifies the operation, editable amount and available action. | Keep. |
| [jupiter half sim](screens/judging/round-2/hw/jupiter_half_sim.png) | 9.5 | The unsigned result fits the slot, compute units and transport into three rows. | Keep. |
| [jupiter full](screens/judging/round-2/hw/jupiter_full.png) | 9 | The ticket identifies the operation, editable amount and available action. | Keep. |
| [jupiter full sim](screens/judging/round-2/hw/jupiter_full_sim.png) | 9.5 | The unsigned result fits the slot, compute units and transport into three rows. | Keep. |
| [jupiter triggers](screens/judging/round-2/hw/jupiter_triggers.png) | 9 | The current trigger and the market choices fit their selection pills. | Keep. |
| [jupiter update tp](screens/judging/round-2/hw/jupiter_update_tp.png) | 9 | The ticket identifies the operation, editable amount and available action. | Keep. |
| [jupiter update tp sim](screens/judging/round-2/hw/jupiter_update_tp_sim.png) | 9.5 | The unsigned result fits the slot, compute units and transport into three rows. | Keep. |
| [jupiter long review](screens/judging/round-2/hw/jupiter_long_review.png) | 9.5 | The venue quote wraps inside its panel and leaves the fingerprint and page count legible. | Keep. |
| [jupiter short review](screens/judging/round-2/hw/jupiter_short_review.png) | 9.5 | The venue quote wraps inside its panel and leaves the fingerprint and page count legible. | Keep. |
| [jupiter deposit review](screens/judging/round-2/hw/jupiter_deposit_review.png) | 9.5 | The venue quote wraps inside its panel and leaves the fingerprint and page count legible. | Keep. |
| [jupiter withdraw review](screens/judging/round-2/hw/jupiter_withdraw_review.png) | 9.5 | The venue quote wraps inside its panel and leaves the fingerprint and page count legible. | Keep. |
| [jupiter tp review](screens/judging/round-2/hw/jupiter_tp_review.png) | 9.5 | The venue quote wraps inside its panel and leaves the fingerprint and page count legible. | Keep. |
| [jupiter sl review](screens/judging/round-2/hw/jupiter_sl_review.png) | 9.5 | The venue quote wraps inside its panel and leaves the fingerprint and page count legible. | Keep. |
| [jupiter half review](screens/judging/round-2/hw/jupiter_half_review.png) | 9.5 | The venue quote wraps inside its panel and leaves the fingerprint and page count legible. | Keep. |
| [jupiter full review](screens/judging/round-2/hw/jupiter_full_review.png) | 9.5 | The venue quote wraps inside its panel and leaves the fingerprint and page count legible. | Keep. |
| [jupiter update tp review](screens/judging/round-2/hw/jupiter_update_tp_review.png) | 9.5 | The venue quote wraps inside its panel and leaves the fingerprint and page count legible. | Keep. |
| [prediction no market](screens/judging/round-2/hw/prediction_no_market.png) | 9 | Markets unavailable appears on the genuine fresh keeper desk and offers the other market choices. | Keep. |
| [prediction positions empty](screens/judging/round-2/hw/prediction_positions_empty.png) | 8 | Next is an active action even though there are no positions to cycle through. | Offer Markets and Detail until another position exists. |
| [prediction browse](screens/judging/round-2/hw/prediction_browse.png) | 9.5 | The live side, quoted cents or UTC close stay visible with the appropriate choices. | Keep. |
| [prediction position yes](screens/judging/round-2/hw/prediction_position_yes.png) | 8.5 | The negative PnL appears as $-0.2626. | Put the sign ahead of the currency symbol while retaining four-place precision. |
| [prediction position no](screens/judging/round-2/hw/prediction_position_no.png) | 9 | Share count and the three valuation rows fit. | Keep. |
| [prediction yes review](screens/judging/round-2/hw/prediction_yes_review.png) | 9.5 | The full review row sits beneath its code and network countdown. | Keep. |
| [prediction no review](screens/judging/round-2/hw/prediction_no_review.png) | 9.5 | The full review row sits beneath its code and network countdown. | Keep. |
| [jupiter prediction](screens/judging/round-2/hw/jupiter_prediction.png) | 9 | Asset, window and close are legible, and the three available choices fit. | Keep. |
| [jupiter prediction browse](screens/judging/round-2/hw/jupiter_prediction_browse.png) | 9 | Asset, window and close are legible, and the three available choices fit. | Keep. |
| [jupiter prediction next](screens/judging/round-2/hw/jupiter_prediction_next.png) | 9 | Asset, window and close are legible, and the three available choices fit. | Keep. |
| [jupiter outcome quote](screens/judging/round-2/hw/jupiter_outcome_quote.png) | 9.5 | The real quote and simulation slot each fit in two rows. | Keep. |
| [jupiter prediction sim](screens/judging/round-2/hw/jupiter_prediction_sim.png) | 9.5 | The real quote and simulation slot each fit in two rows. | Keep. |
| [jupiter prediction review](screens/judging/round-2/hw/jupiter_prediction_review.png) | 9.5 | The outcome is readable beneath the network, timer and fingerprint. | Keep. |
| XORR oracle settlement and winnings claim | Unscored | This ledger has no signed strike or expiry observation. The keeper reports PYTH_API_KEY absent. | Capture after the keeper can obtain the signed prices. |
