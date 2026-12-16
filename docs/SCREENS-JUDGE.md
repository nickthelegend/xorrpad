# xorrpad screens: judged (rounds 1–4, from 2026-12-03)

> SURFACE audit (Dec 16): rounds 1–4 judge the Dec 3–4 captures. The Dec 15–16 firmware screens (Take this trade?
> with badge, Why row and countdown; the Autopilot notice; the Autopilot page; USB-only boot) are not judged here yet.

Judged by Claude against the approved look: LVGL, XORR black/lavender/white, Inter, ghost mascot, and the Orak-bar
budget (one hero, at most 3 one-line rows or one chart, one pill row, lots of empty space). The reference screens are
`grokbot/shots/orak-v3/base/{d07-stock,d09-review,k06-bought,d18-ambient}.png`. The captures are `docs/screens/keys/01..33`
(2×), taken from the real desk on the funded local fork (round 1; the folder has since grown to 01–95). The new feature screens (Autopilot, grant, alert hit, perps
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

**Average: 6.3** (17 rows; 5.9 across the 34 frames). Eight screens are below 6: the knob sheet, the refusal toast, the MIC sent and detail screens, PORTFOLIO, the detail page, SCAN and KILL hold. *(Corrected Dec 16 by the SURFACE audit; it said 6.6 and seven screens.)*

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

## Round 3

I compared the fresh native renders with the five reference images after the Round 2 changes. The ledger, pool snapshots, spoken and silent answers, pairing session and venue rehearsals are new. The comparison exposed a historical price labelled like spot, a clipped error and a spoken verdict shortened at an article.

For the unsigned public simulations I checked that the selected BTC position and take-profit request were still open. The owner and slot for each simulated operation are recorded in the venue proof. [Jupiter position accounts](https://developers.jup.ag/docs/perps/position-account.md)

| Screen | Score | Problems | Fix |
|---|---:|---|---|
| [market pulse](screens/judging/round-3/market-pulse.png) | 9 | The live SOL price, hourly candles and zero-spend meter read separately. | Keep. |
| [knob click market](screens/judging/round-3/knob-click-market.png) | 9.5 | The selected Market tab matches the symbol. SPYx clears the SOL price while loading. | Keep. |
| [knob market next](screens/judging/round-3/knob-market-next.png) | 9.5 | The selected Market tab matches the symbol. SPYx clears the SOL price while loading. | Keep. |
| [knob market previous](screens/judging/round-3/knob-market-previous.png) | 9.5 | The selected Market tab matches the symbol. SPYx clears the SOL price while loading. | Keep. |
| [knob click leverage](screens/judging/round-3/knob-click-leverage.png) | 9.5 | The highlighted parameter matches its unit and value. The sheet covers the chart cleanly. | Keep. |
| [knob click slippage](screens/judging/round-3/knob-click-slippage.png) | 9.5 | The highlighted parameter matches its unit and value. The sheet covers the chart cleanly. | Keep. |
| [knob click size](screens/judging/round-3/knob-click-size.png) | 9.5 | The highlighted parameter matches its unit and value. The sheet covers the chart cleanly. | Keep. |
| [knob size](screens/judging/round-3/knob-size.png) | 9.5 | The highlighted parameter matches its unit and value. The sheet covers the chart cleanly. | Keep. |
| [buy](screens/judging/round-3/buy.png) | 9.5 | The quote, fee, venue and comparison code fit. The active bot badge clears the code. | Keep. |
| [yes](screens/judging/round-3/yes.png) | 9.5 | The filled side, abbreviated receipt and Done pill are clear. | Keep. |
| [portfolio](screens/judging/round-3/portfolio.png) | 9.5 | The USDC hero has a separate valuation note and three distinct asset balances. | Keep. |
| [positions](screens/judging/round-3/positions.png) | 9.5 | Hero and position badge both show a neutral $0.00. The venue note sits under the row. | Keep. |
| [momentum](screens/judging/round-3/momentum.png) | 9.5 | The quote, fee, venue and comparison code fit. The active bot badge clears the code. | Keep. |
| [momentum refuse](screens/judging/round-3/momentum-refuse.png) | 9.5 | The declined side and market are explicit, with one action to dismiss. | Keep. |
| [grid](screens/judging/round-3/grid.png) | 9 | Each agent’s portrait and answer stand apart, with the detail gesture below. | Keep. |
| [dca](screens/judging/round-3/dca.png) | 9.5 | The quote, fee, venue and comparison code fit. The active bot badge clears the code. | Keep. |
| [dca refuse](screens/judging/round-3/dca-refuse.png) | 9.5 | The declined side and market are explicit, with one action to dismiss. | Keep. |
| [risk](screens/judging/round-3/risk.png) | 9 | Each agent’s portrait and answer stand apart, with the detail gesture below. | Keep. |
| [risk detail](screens/judging/round-3/risk-detail.png) | 9.5 | RISK appears once. The full answer wraps at the actual 8% stop. | Keep. |
| [yield](screens/judging/round-3/yield.png) | 9 | Each agent’s portrait and answer stand apart, with the detail gesture below. | Keep. |
| [rebalance](screens/judging/round-3/rebalance.png) | 9 | Each agent’s portrait and answer stand apart, with the detail gesture below. | Keep. |
| [momentum hold on](screens/judging/round-3/momentum-hold-on.png) | 9.5 | The quote, fee, venue and comparison code fit. The active bot badge clears the code. | Keep. |
| [momentum bot refuse](screens/judging/round-3/momentum-bot-refuse.png) | 9.5 | The declined side and market are explicit, with one action to dismiss. | Keep. |
| [sell](screens/judging/round-3/sell.png) | 9.5 | The quote, fee, venue and comparison code fit. The active bot badge clears the code. | Keep. |
| [sell yes](screens/judging/round-3/sell-yes.png) | 9.5 | The filled side, abbreviated receipt and Done pill are clear. | Keep. |
| [scan](screens/judging/round-3/scan.png) | 9.5 | BUY MSTRx fits in full. The desk reports 16 checked, one setup and two unavailable. | Keep. |
| [mic open](screens/judging/round-3/mic-open.png) | 9.5 | The listening ghost and release instruction stand alone. | Keep. |
| [mic close](screens/judging/round-3/mic-close.png) | 9.5 | The spoken answer names SOL and reports the actual closed position on one line. | Keep. |
| [mic detail](screens/judging/round-3/mic-detail.png) | 9.5 | The unabridged reply fits four body lines and preserves both prices. | Keep. |
| [kill hold](screens/judging/round-3/kill-hold.png) | 9.5 | The hold ring surrounds the shield and leaves the countdown clear. | Keep. |
| [kill](screens/judging/round-3/kill.png) | 9.5 | The stop acknowledgement and settled plan each show the actual stopped counts and latch. | Keep. |
| [kill plan](screens/judging/round-3/kill-plan.png) | 9.5 | The stop acknowledgement and settled plan each show the actual stopped counts and latch. | Keep. |
| [kill detail](screens/judging/round-3/kill-detail.png) | 9 | The Phoenix requirement wraps at the available boundaries above one close hint. | Keep. |
| [boot](screens/judging/round-3/boot.png) | 9 | One rotation hint and a quiet calibration strip leave the arrow dominant. | Keep. |
| [pairing](screens/judging/round-3/pairing.png) | 9.5 | The neutral Offline badge, six-digit passkey and QR fit without competing. | Keep. |
| [portfolio setup](screens/judging/round-3/portfolio-setup.png) | 9 | One ghost and a distinct, short headline identify each empty state. | Keep. |
| [journal empty](screens/judging/round-3/journal-empty.png) | 9 | One ghost and a distinct, short headline identify each empty state. | Keep. |
| [positions empty](screens/judging/round-3/positions-empty.png) | 9 | One ghost and a distinct, short headline identify each empty state. | Keep. |
| [fund](screens/judging/round-3/fund.png) | 9.5 | The local-fork QR has a clear quiet zone beside the abbreviated public address. | Keep. |
| [journal buy](screens/judging/round-3/journal-buy.png) | 9.5 | Whole and fractional order sizes fit with the venue, fee and comparison code. | Keep. |
| [journal decline](screens/judging/round-3/journal-decline.png) | 9.5 | The declined side and asset remain visible above OK. | Keep. |
| [journal](screens/judging/round-3/journal.png) | 9.5 | Size, venue and outcome fit and the UTC timestamp clears the rows. | Keep. |
| [ambient](screens/judging/round-3/ambient.png) | 8.5 | The clock and UTC header fit. SOL $64.18 looks like spot, but it is the last completed hourly close. | Label the existing hourly close explicitly. |
| [budget buy](screens/judging/round-3/budget-buy.png) | 9.5 | Whole and fractional order sizes fit with the venue, fee and comparison code. | Keep. |
| [budget fill](screens/judging/round-3/budget-fill.png) | 9.5 | The receipt shows the actual $4.25 fill, a short signature and Done. | Keep. |
| [home spent](screens/judging/round-3/home-spent.png) | 9.5 | The $4.25 ledger spend is readable beside the small proportional fill. | Keep. |
| [journal filled](screens/judging/round-3/journal-filled.png) | 9.5 | Size, venue and outcome fit and the UTC timestamp clears the rows. | Keep. |
| [desk error](screens/judging/round-3/desk-error.png) | 9.5 | No grant to revoke appears in full, with separate Back and Detail actions. | Keep. |
| [offline](screens/judging/round-3/offline.png) | 9.5 | One portrait and a short message explain the disconnected desk. | Keep. |
| [momentum bot on](screens/judging/round-3/momentum-bot-on.png) | 9.5 | Each agent has one on-state label and an explicit gesture to turn it off. | Keep. |
| [momentum bot off](screens/judging/round-3/momentum-bot-off.png) | 9.5 | The sleeping ghost, off state and available switch action stand on their own. | Keep. |
| [grid bot on](screens/judging/round-3/grid-bot-on.png) | 9.5 | Each agent has one on-state label and an explicit gesture to turn it off. | Keep. |
| [grid bot off](screens/judging/round-3/grid-bot-off.png) | 9.5 | The sleeping ghost, off state and available switch action stand on their own. | Keep. |
| [dca bot on](screens/judging/round-3/dca-bot-on.png) | 9.5 | Each agent has one on-state label and an explicit gesture to turn it off. | Keep. |
| [dca bot off](screens/judging/round-3/dca-bot-off.png) | 9.5 | The sleeping ghost, off state and available switch action stand on their own. | Keep. |
| [risk bot on](screens/judging/round-3/risk-bot-on.png) | 9.5 | Each agent has one on-state label and an explicit gesture to turn it off. | Keep. |
| [risk bot off](screens/judging/round-3/risk-bot-off.png) | 9.5 | The sleeping ghost, off state and available switch action stand on their own. | Keep. |
| [yield bot on](screens/judging/round-3/yield-bot-on.png) | 9.5 | Each agent has one on-state label and an explicit gesture to turn it off. | Keep. |
| [yield bot off](screens/judging/round-3/yield-bot-off.png) | 9.5 | The sleeping ghost, off state and available switch action stand on their own. | Keep. |
| [rebalance bot on](screens/judging/round-3/rebalance-bot-on.png) | 9.5 | Each agent has one on-state label and an explicit gesture to turn it off. | Keep. |
| [rebalance bot off](screens/judging/round-3/rebalance-bot-off.png) | 9.5 | The sleeping ghost, off state and available switch action stand on their own. | Keep. |
| [momentum alternate answer](screens/judging/round-3/momentum-alternate-answer.png) | 9 | The selected agent, distinct portrait and live answer fit the hero. | Keep. |
| [grid alternate answer](screens/judging/round-3/grid-alternate-answer.png) | 9 | The selected agent, distinct portrait and live answer fit the hero. | Keep. |
| [dca alternate answer](screens/judging/round-3/dca-alternate-answer.png) | 9 | The selected agent, distinct portrait and live answer fit the hero. | Keep. |
| [risk alternate answer](screens/judging/round-3/risk-alternate-answer.png) | 9 | The selected agent, distinct portrait and live answer fit the hero. | Keep. |
| [yield alternate answer](screens/judging/round-3/yield-alternate-answer.png) | 9 | The selected agent, distinct portrait and live answer fit the hero. | Keep. |
| [rebalance alternate answer](screens/judging/round-3/rebalance-alternate-answer.png) | 9 | The selected agent, distinct portrait and live answer fit the hero. | Keep. |
| [momentum answer](screens/judging/round-3/momentum-answer.png) | 9 | The selected agent, distinct portrait and live answer fit the hero. | Keep. |
| [momentum manual buy](screens/judging/round-3/momentum-manual-buy.png) | 9.5 | The review shows the actual quote and code for the operator or DCA proposal. | Keep. |
| [momentum manual decline](screens/judging/round-3/momentum-manual-decline.png) | 9.5 | The declined venue action has a concise explanation and one dismissal. | Keep. |
| [grid answer](screens/judging/round-3/grid-answer.png) | 9 | The selected agent, distinct portrait and live answer fit the hero. | Keep. |
| [grid manual buy](screens/judging/round-3/grid-manual-buy.png) | 9.5 | The review shows the actual quote and code for the operator or DCA proposal. | Keep. |
| [grid manual decline](screens/judging/round-3/grid-manual-decline.png) | 9.5 | The declined venue action has a concise explanation and one dismissal. | Keep. |
| [dca answer](screens/judging/round-3/dca-answer.png) | 9.5 | The review shows the actual quote and code for the operator or DCA proposal. | Keep. |
| [dca answer decline](screens/judging/round-3/dca-answer-decline.png) | 9.5 | The declined venue action has a concise explanation and one dismissal. | Keep. |
| [risk answer](screens/judging/round-3/risk-answer.png) | 9 | The selected agent, distinct portrait and live answer fit the hero. | Keep. |
| [risk manual buy](screens/judging/round-3/risk-manual-buy.png) | 9.5 | The review shows the actual quote and code for the operator or DCA proposal. | Keep. |
| [risk manual decline](screens/judging/round-3/risk-manual-decline.png) | 9.5 | The declined venue action has a concise explanation and one dismissal. | Keep. |
| [yield answer](screens/judging/round-3/yield-answer.png) | 9 | The selected agent, distinct portrait and live answer fit the hero. | Keep. |
| [yield manual buy](screens/judging/round-3/yield-manual-buy.png) | 9.5 | The review shows the actual quote and code for the operator or DCA proposal. | Keep. |
| [yield manual decline](screens/judging/round-3/yield-manual-decline.png) | 9.5 | The declined venue action has a concise explanation and one dismissal. | Keep. |
| [rebalance answer](screens/judging/round-3/rebalance-answer.png) | 9 | The selected agent, distinct portrait and live answer fit the hero. | Keep. |
| [rebalance manual buy](screens/judging/round-3/rebalance-manual-buy.png) | 9.5 | The review shows the actual quote and code for the operator or DCA proposal. | Keep. |
| [rebalance manual decline](screens/judging/round-3/rebalance-manual-decline.png) | 9.5 | The declined venue action has a concise explanation and one dismissal. | Keep. |
| [scan cold](screens/judging/round-3/scan-cold.png) | 9.5 | Three completed reads and fifteen loading are clear without implying a provider failure. | Keep. |
| [mic close voice off](screens/judging/round-3/mic-close-voice-off.png) | 8 | The reply is available, but the headline trails off at “no open positions on the…”. | Extract the complete first verdict before its explanatory clause. |
| [mic detail voice off](screens/judging/round-3/mic-detail-voice-off.png) | 9 | The paged answer preserves the actual SOL statement and speech status. | Keep. |
| [mic detail page 2 voice off](screens/judging/round-3/mic-detail-page-2-voice-off.png) | 9 | The paged answer preserves the actual SOL statement and speech status. | Keep. |
| [alert](screens/judging/round-3/hw/alert.png) | 9.5 | The SOL threshold is readable above Buy and Dismiss. | Keep. |
| [autopilot asleep](screens/judging/round-3/hw/autopilot_asleep.png) | 9 | The state, zero spend and enabled controls agree with the grant and scheduler. | Keep. |
| [limits new](screens/judging/round-3/hw/limits_new.png) | 9.5 | The three limits and their applicable set, update or revoke controls fit. | Keep. |
| [autopilot paused](screens/judging/round-3/hw/autopilot_paused.png) | 9 | The state, zero spend and enabled controls agree with the grant and scheduler. | Keep. |
| [autopilot](screens/judging/round-3/hw/autopilot.png) | 9.5 | Bought NO $1 is the confirmed latest fill. The YES fill appears once below the budget. | Keep. |
| [limits](screens/judging/round-3/hw/limits.png) | 9.5 | The three limits and their applicable set, update or revoke controls fit. | Keep. |
| [grant set](screens/judging/round-3/hw/grant_set.png) | 9.5 | The decoded row and comparison code fit, including the complete sweep destination. | Keep. |
| [grant set hold](screens/judging/round-3/hw/grant_set_hold.png) | 9.5 | The code matches its review, and the final page clearly offers Hold to sign. | Keep. |
| [grant update](screens/judging/round-3/hw/grant_update.png) | 9.5 | The decoded row and comparison code fit, including the complete sweep destination. | Keep. |
| [grant update hold](screens/judging/round-3/hw/grant_update_hold.png) | 9.5 | The code matches its review, and the final page clearly offers Hold to sign. | Keep. |
| [grant revoke](screens/judging/round-3/hw/grant_revoke.png) | 9.5 | The decoded row and comparison code fit, including the complete sweep destination. | Keep. |
| [grant revoke hold](screens/judging/round-3/hw/grant_revoke_hold.png) | 9.5 | The code matches its review, and the final page clearly offers Hold to sign. | Keep. |
| [perp short](screens/judging/round-3/hw/perp_short.png) | 9 | The operation, collateral or size, and liquidation outcome fit the three rows. | Keep. |
| [perp](screens/judging/round-3/hw/perp.png) | 9 | The operation, collateral or size, and liquidation outcome fit the three rows. | Keep. |
| [perp fill](screens/judging/round-3/hw/perp_fill.png) | 9.5 | The confirmed fill has one status and two clear actions. | Keep. |
| [perp review](screens/judging/round-3/hw/perp_review.png) | 9.5 | The venue, remaining time, quote and comparison code are legible. | Keep. |
| [prediction](screens/judging/round-3/hw/prediction.png) | 9.5 | Quoted cents, the UTC close and the selected side remain readable. | Keep. |
| [prediction no](screens/judging/round-3/hw/prediction_no.png) | 9.5 | Quoted cents, the UTC close and the selected side remain readable. | Keep. |
| [desk error](screens/judging/round-3/hw/desk_error.png) | 8 | The hero clips the expired-ticket recovery to “Refresh prediction…”. | Use “Refresh ticket” and retain the full reason in Detail. |
| [perp position](screens/judging/round-3/hw/perp_position.png) | 9.5 | Entry and mark clear the label, and the PnL sign comes first. | Keep. |
| [perp deposit ticket](screens/judging/round-3/hw/perp_deposit_ticket.png) | 9 | The operation, collateral or size, and liquidation outcome fit the three rows. | Keep. |
| [perp withdraw ticket](screens/judging/round-3/hw/perp_withdraw_ticket.png) | 9 | The operation, collateral or size, and liquidation outcome fit the three rows. | Keep. |
| [perp half ticket](screens/judging/round-3/hw/perp_half_ticket.png) | 9 | The operation, collateral or size, and liquidation outcome fit the three rows. | Keep. |
| [perp full ticket](screens/judging/round-3/hw/perp_full_ticket.png) | 9 | The operation, collateral or size, and liquidation outcome fit the three rows. | Keep. |
| [perp position empty](screens/judging/round-3/hw/perp_position_empty.png) | 9 | The closed position has distinct Market, Trade and Detail choices. | Keep. |
| [perp short ticket](screens/judging/round-3/hw/perp_short_ticket.png) | 9 | The operation, collateral or size, and liquidation outcome fit the three rows. | Keep. |
| [perp deposit review](screens/judging/round-3/hw/perp_deposit_review.png) | 9.5 | The venue, remaining time, quote and comparison code are legible. | Keep. |
| [perp withdraw review](screens/judging/round-3/hw/perp_withdraw_review.png) | 9.5 | The venue, remaining time, quote and comparison code are legible. | Keep. |
| [perp half review](screens/judging/round-3/hw/perp_half_review.png) | 9.5 | The venue, remaining time, quote and comparison code are legible. | Keep. |
| [perp full review](screens/judging/round-3/hw/perp_full_review.png) | 9.5 | The venue, remaining time, quote and comparison code are legible. | Keep. |
| [perp short review](screens/judging/round-3/hw/perp_short_review.png) | 9.5 | The venue, remaining time, quote and comparison code are legible. | Keep. |
| [jupiter position](screens/judging/round-3/hw/jupiter_position.png) | 9.5 | Both five-digit BTC prices fit beside Entry / mark, and the four-digit loss retains its sign. | Keep. |
| [perp markets](screens/judging/round-3/hw/perp_markets.png) | 9 | The live trigger and all three market choices fit their controls. | Keep. |
| [jupiter long](screens/judging/round-3/hw/jupiter_long.png) | 9 | Each ticket distinguishes the amount or trigger from its liquidation estimate. | Keep. |
| [jupiter long sim](screens/judging/round-3/hw/jupiter_long_sim.png) | 9.5 | Each receipt identifies its simulated result, slot, compute units and transport in three rows. | Keep. |
| [jupiter short](screens/judging/round-3/hw/jupiter_short.png) | 9 | Each ticket distinguishes the amount or trigger from its liquidation estimate. | Keep. |
| [jupiter short sim](screens/judging/round-3/hw/jupiter_short_sim.png) | 9.5 | Each receipt identifies its simulated result, slot, compute units and transport in three rows. | Keep. |
| [jupiter deposit](screens/judging/round-3/hw/jupiter_deposit.png) | 9 | Each ticket distinguishes the amount or trigger from its liquidation estimate. | Keep. |
| [jupiter deposit sim](screens/judging/round-3/hw/jupiter_deposit_sim.png) | 9.5 | Each receipt identifies its simulated result, slot, compute units and transport in three rows. | Keep. |
| [jupiter withdraw](screens/judging/round-3/hw/jupiter_withdraw.png) | 9 | Each ticket distinguishes the amount or trigger from its liquidation estimate. | Keep. |
| [jupiter withdraw sim](screens/judging/round-3/hw/jupiter_withdraw_sim.png) | 9.5 | Each receipt identifies its simulated result, slot, compute units and transport in three rows. | Keep. |
| [jupiter tp](screens/judging/round-3/hw/jupiter_tp.png) | 9 | Each ticket distinguishes the amount or trigger from its liquidation estimate. | Keep. |
| [jupiter tp sim](screens/judging/round-3/hw/jupiter_tp_sim.png) | 9.5 | Each receipt identifies its simulated result, slot, compute units and transport in three rows. | Keep. |
| [jupiter sl](screens/judging/round-3/hw/jupiter_sl.png) | 9 | Each ticket distinguishes the amount or trigger from its liquidation estimate. | Keep. |
| [jupiter sl sim](screens/judging/round-3/hw/jupiter_sl_sim.png) | 9.5 | Each receipt identifies its simulated result, slot, compute units and transport in three rows. | Keep. |
| [jupiter half](screens/judging/round-3/hw/jupiter_half.png) | 9 | Each ticket distinguishes the amount or trigger from its liquidation estimate. | Keep. |
| [jupiter half sim](screens/judging/round-3/hw/jupiter_half_sim.png) | 9.5 | Each receipt identifies its simulated result, slot, compute units and transport in three rows. | Keep. |
| [jupiter full](screens/judging/round-3/hw/jupiter_full.png) | 9 | Each ticket distinguishes the amount or trigger from its liquidation estimate. | Keep. |
| [jupiter full sim](screens/judging/round-3/hw/jupiter_full_sim.png) | 9.5 | Each receipt identifies its simulated result, slot, compute units and transport in three rows. | Keep. |
| [jupiter triggers](screens/judging/round-3/hw/jupiter_triggers.png) | 9 | The live trigger and all three market choices fit their controls. | Keep. |
| [jupiter update tp](screens/judging/round-3/hw/jupiter_update_tp.png) | 9 | Each ticket distinguishes the amount or trigger from its liquidation estimate. | Keep. |
| [jupiter update tp sim](screens/judging/round-3/hw/jupiter_update_tp_sim.png) | 9.5 | Each receipt identifies its simulated result, slot, compute units and transport in three rows. | Keep. |
| [jupiter long review](screens/judging/round-3/hw/jupiter_long_review.png) | 9.5 | The decoded action wraps beneath the comparison code and mainnet simulation timer. | Keep. |
| [jupiter short review](screens/judging/round-3/hw/jupiter_short_review.png) | 9.5 | The decoded action wraps beneath the comparison code and mainnet simulation timer. | Keep. |
| [jupiter deposit review](screens/judging/round-3/hw/jupiter_deposit_review.png) | 9.5 | The decoded action wraps beneath the comparison code and mainnet simulation timer. | Keep. |
| [jupiter withdraw review](screens/judging/round-3/hw/jupiter_withdraw_review.png) | 9.5 | The decoded action wraps beneath the comparison code and mainnet simulation timer. | Keep. |
| [jupiter tp review](screens/judging/round-3/hw/jupiter_tp_review.png) | 9.5 | The decoded action wraps beneath the comparison code and mainnet simulation timer. | Keep. |
| [jupiter sl review](screens/judging/round-3/hw/jupiter_sl_review.png) | 9.5 | The decoded action wraps beneath the comparison code and mainnet simulation timer. | Keep. |
| [jupiter half review](screens/judging/round-3/hw/jupiter_half_review.png) | 9.5 | The decoded action wraps beneath the comparison code and mainnet simulation timer. | Keep. |
| [jupiter full review](screens/judging/round-3/hw/jupiter_full_review.png) | 9.5 | The decoded action wraps beneath the comparison code and mainnet simulation timer. | Keep. |
| [jupiter update tp review](screens/judging/round-3/hw/jupiter_update_tp_review.png) | 9.5 | The decoded action wraps beneath the comparison code and mainnet simulation timer. | Keep. |
| [prediction no market](screens/judging/round-3/hw/prediction_no_market.png) | 9 | The empty market source is explicit and the other routes are visible. | Keep. |
| [prediction positions empty](screens/judging/round-3/hw/prediction_positions_empty.png) | 9.5 | The empty book offers Markets and Detail as its two available actions. | Keep. |
| [prediction browse](screens/judging/round-3/hw/prediction_browse.png) | 9.5 | Quoted cents, the UTC close and the selected side remain readable. | Keep. |
| [prediction position yes](screens/judging/round-3/hw/prediction_position_yes.png) | 9.5 | The shares, average, mark and signed PnL fit with four-place precision. | Keep. |
| [prediction position no](screens/judging/round-3/hw/prediction_position_no.png) | 9.5 | The shares, average, mark and signed PnL fit with four-place precision. | Keep. |
| [prediction yes review](screens/judging/round-3/hw/prediction_yes_review.png) | 9.5 | The fork, countdown, code and full quote fit above the disabled signing action. | Keep. |
| [prediction no review](screens/judging/round-3/hw/prediction_no_review.png) | 9.5 | The fork, countdown, code and full quote fit above the disabled signing action. | Keep. |
| [jupiter prediction](screens/judging/round-3/hw/jupiter_prediction.png) | 9.5 | The asset, price and closing time distinguish the two live rounds. | Keep. |
| [jupiter prediction browse](screens/judging/round-3/hw/jupiter_prediction_browse.png) | 9.5 | The asset, price and closing time distinguish the two live rounds. | Keep. |
| [jupiter prediction next](screens/judging/round-3/hw/jupiter_prediction_next.png) | 9.5 | The asset, price and closing time distinguish the two live rounds. | Keep. |
| [jupiter outcome quote](screens/judging/round-3/hw/jupiter_outcome_quote.png) | 9.5 | The selected Up outcome, review action and unsigned simulation status remain clear. | Keep. |
| [jupiter prediction sim](screens/judging/round-3/hw/jupiter_prediction_sim.png) | 9.5 | The selected Up outcome, review action and unsigned simulation status remain clear. | Keep. |
| [jupiter prediction review](screens/judging/round-3/hw/jupiter_prediction_review.png) | 9.5 | The selected Up outcome, review action and unsigned simulation status remain clear. | Keep. |
| XORR winning position after settlement | Unscored | The keeper could not obtain signed strike and expiry prices without PYTH_API_KEY, so neither funded position became claimable. | Capture a keeper-resolved position. |
| XORR winnings claim review | Unscored | The funded wallet has no claimable shares to review. | Capture the decoded claim after settlement. |
| XORR winnings claim receipt | Unscored | No winning-share claim could be confirmed on this ledger. | Capture the confirmed receipt after the real claim. |

### Further MIC check during verification

| Screen | Score | Problems | Fix |
|---|---:|---|---|
| [MIC gate refusal](screens/judging/round-3/mic-gate-refusal.png) | 6 | The desk refused a sell, but the main screen said only “SELL SOL”. The full reply recorded the refusal. | Show the existing gate verdict beside the spoken side and symbol. |

## Round 4

I compared the final native renders with the five reference images again. The main tour and venue records are fresh for this round. The supplementary MIC busy frames came from a genuine Chatterbox timeout while verifying the final microphone change. The timeout occurred at the normal two-minute limit. The spoken CPU capture allowed up to five minutes for local synthesis. The separate voice-off take records the service being unavailable. The raw replies, page state and fork quotes are in the key capture manifest.

| Screen | Score | Problems | Fix |
|---|---:|---|---|
| [market pulse](screens/judging/round-4/market-pulse.png) | 9.5 | The $63.87 spot price, candle close and zero-spend meter have distinct positions. | Keep. |
| [knob click market](screens/judging/round-4/knob-click-market.png) | 9.5 | Market stays selected. SPYx shows a loading dash and SOL recovers its own price. | Keep. |
| [knob market next](screens/judging/round-4/knob-market-next.png) | 9.5 | Market stays selected. SPYx shows a loading dash and SOL recovers its own price. | Keep. |
| [knob market previous](screens/judging/round-4/knob-market-previous.png) | 9.5 | Market stays selected. SPYx shows a loading dash and SOL recovers its own price. | Keep. |
| [knob click leverage](screens/judging/round-4/knob-click-leverage.png) | 9.5 | The selected tab, displayed unit and real setting agree on all four frames. | Keep. |
| [knob click slippage](screens/judging/round-4/knob-click-slippage.png) | 9.5 | The selected tab, displayed unit and real setting agree on all four frames. | Keep. |
| [knob click size](screens/judging/round-4/knob-click-size.png) | 9.5 | The selected tab, displayed unit and real setting agree on all four frames. | Keep. |
| [knob size](screens/judging/round-4/knob-size.png) | 9.5 | The selected tab, displayed unit and real setting agree on all four frames. | Keep. |
| [buy](screens/judging/round-4/buy.png) | 9.5 | Each review has three quote rows and a fully visible six-character code. | Keep. |
| [yes](screens/judging/round-4/yes.png) | 9.5 | Each fork fill shows its side, amount, short receipt and quiet Done action. | Keep. |
| [portfolio](screens/judging/round-4/portfolio.png) | 9.5 | The USDC balance is prominent. All three token amounts and the fork valuation note fit. | Keep. |
| [positions](screens/judging/round-4/positions.png) | 9.5 | Zero PnL is neutral in both places. The setup chip stays aligned with the SOL row. | Keep. |
| [momentum](screens/judging/round-4/momentum.png) | 9.5 | Each review has three quote rows and a fully visible six-character code. | Keep. |
| [momentum refuse](screens/judging/round-4/momentum-refuse.png) | 9.5 | Each refusal names the side and asset, and one OK pill closes it. | Keep. |
| [grid](screens/judging/round-4/grid.png) | 9 | The portrait, short answer and detail hint fit without crowding the two actions. | Keep. |
| [dca](screens/judging/round-4/dca.png) | 9.5 | Each review has three quote rows and a fully visible six-character code. | Keep. |
| [dca refuse](screens/judging/round-4/dca-refuse.png) | 9.5 | Each refusal names the side and asset, and one OK pill closes it. | Keep. |
| [risk](screens/judging/round-4/risk.png) | 9 | The portrait, short answer and detail hint fit without crowding the two actions. | Keep. |
| [risk detail](screens/judging/round-4/risk-detail.png) | 9.5 | The title identifies RISK once and the stop explanation fits two lines. | Keep. |
| [yield](screens/judging/round-4/yield.png) | 9 | The portrait, short answer and detail hint fit without crowding the two actions. | Keep. |
| [rebalance](screens/judging/round-4/rebalance.png) | 9 | The portrait, short answer and detail hint fit without crowding the two actions. | Keep. |
| [momentum hold on](screens/judging/round-4/momentum-hold-on.png) | 9.5 | Each review has three quote rows and a fully visible six-character code. | Keep. |
| [momentum bot refuse](screens/judging/round-4/momentum-bot-refuse.png) | 9.5 | Each refusal names the side and asset, and one OK pill closes it. | Keep. |
| [sell](screens/judging/round-4/sell.png) | 9.5 | Each review has three quote rows and a fully visible six-character code. | Keep. |
| [sell yes](screens/judging/round-4/sell-yes.png) | 9.5 | Each fork fill shows its side, amount, short receipt and quiet Done action. | Keep. |
| [scan](screens/judging/round-4/scan.png) | 9.5 | The entire BUY COINx lead fits. Sixteen markets returned, with two genuinely unavailable. | Keep. |
| [mic open](screens/judging/round-4/mic-open.png) | 9.5 | The listening ghost and Release to send are distinct and centered. | Keep. |
| [mic close](screens/judging/round-4/mic-close.png) | 9.5 | The spoken result says “you're flat on SOL” in one line. | Keep. |
| [mic detail](screens/judging/round-4/mic-detail.png) | 9 | The reply keeps the closed position, fork qualifier and distinct live quote on two pages. | Keep. |
| [mic detail page 2](screens/judging/round-4/mic-detail-page-2.png) | 9 | The reply keeps the closed position, fork qualifier and distinct live quote on two pages. | Keep. |
| [kill hold](screens/judging/round-4/kill-hold.png) | 9.5 | The red ring encloses the shield and clears the remaining time. | Keep. |
| [kill](screens/judging/round-4/kill.png) | 9.5 | Both stages show one stopped bot and one stopped rule above the latch. | Keep. |
| [kill plan](screens/judging/round-4/kill-plan.png) | 9.5 | Both stages show one stopped bot and one stopped rule above the latch. | Keep. |
| [kill detail](screens/judging/round-4/kill-detail.png) | 9 | PHOENIX_AUTHORITY stays together above the footer. | Keep. |
| [boot](screens/judging/round-4/boot.png) | 9 | The calibration strip and rotation guidance leave the orientation arrow dominant. | Keep. |
| [pairing](screens/judging/round-4/pairing.png) | 9.5 | The neutral Offline chip, six digits and QR each have clear space. | Keep. |
| [portfolio setup](screens/judging/round-4/portfolio-setup.png) | 9 | Each ghost and headline identify the actual empty state. The wallet screen supplies its next step. | Keep. |
| [journal empty](screens/judging/round-4/journal-empty.png) | 9 | Each ghost and headline identify the actual empty state. The wallet screen supplies its next step. | Keep. |
| [positions empty](screens/judging/round-4/positions-empty.png) | 9 | Each ghost and headline identify the actual empty state. The wallet screen supplies its next step. | Keep. |
| [fund](screens/judging/round-4/fund.png) | 9.5 | The QR quiet zone is intact. The chain label and abbreviated address fit beside it. | Keep. |
| [journal buy](screens/judging/round-4/journal-buy.png) | 9.5 | Both $5 and $4.25 fit with the actual fee and comparison code. | Keep. |
| [journal decline](screens/judging/round-4/journal-decline.png) | 9.5 | The declined side and asset fit above a single OK pill. | Keep. |
| [journal](screens/judging/round-4/journal.png) | 9.5 | Three short rows distinguish the refused and filled entries, with their UTC timestamp below. | Keep. |
| [ambient](screens/judging/round-4/ambient.png) | 9.5 | The clock reads 13:49 UTC. The secondary line identifies $63.15 as the SOL one-hour close. | Keep. |
| [budget buy](screens/judging/round-4/budget-buy.png) | 9.5 | Both $5 and $4.25 fit with the actual fee and comparison code. | Keep. |
| [budget fill](screens/judging/round-4/budget-fill.png) | 9.5 | The receipt and home meter show the same $4.25, and the meter represents its share of $300. | Keep. |
| [home spent](screens/judging/round-4/home-spent.png) | 9.5 | The receipt and home meter show the same $4.25, and the meter represents its share of $300. | Keep. |
| [journal filled](screens/judging/round-4/journal-filled.png) | 9.5 | Three short rows distinguish the refused and filled entries, with their UTC timestamp below. | Keep. |
| [desk error](screens/judging/round-4/desk-error.png) | 9.5 | The complete grant error fits between the header and its two recovery actions. | Keep. |
| [offline](screens/judging/round-4/offline.png) | 9.5 | The disconnected state and its execution consequence fit without crowding the ghost. | Keep. |
| [momentum bot on](screens/judging/round-4/momentum-bot-on.png) | 9.5 | Each named bot has one state, a detail chip and a clear switch-off gesture. | Keep. |
| [momentum bot off](screens/judging/round-4/momentum-bot-off.png) | 9.5 | The sleeping portrait and switch-on gesture agree with the state. | Keep. |
| [grid bot on](screens/judging/round-4/grid-bot-on.png) | 9.5 | Each named bot has one state, a detail chip and a clear switch-off gesture. | Keep. |
| [grid bot off](screens/judging/round-4/grid-bot-off.png) | 9.5 | The sleeping portrait and switch-on gesture agree with the state. | Keep. |
| [dca bot on](screens/judging/round-4/dca-bot-on.png) | 9.5 | Each named bot has one state, a detail chip and a clear switch-off gesture. | Keep. |
| [dca bot off](screens/judging/round-4/dca-bot-off.png) | 9.5 | The sleeping portrait and switch-on gesture agree with the state. | Keep. |
| [risk bot on](screens/judging/round-4/risk-bot-on.png) | 9.5 | Each named bot has one state, a detail chip and a clear switch-off gesture. | Keep. |
| [risk bot off](screens/judging/round-4/risk-bot-off.png) | 9.5 | The sleeping portrait and switch-on gesture agree with the state. | Keep. |
| [yield bot on](screens/judging/round-4/yield-bot-on.png) | 9.5 | Each named bot has one state, a detail chip and a clear switch-off gesture. | Keep. |
| [yield bot off](screens/judging/round-4/yield-bot-off.png) | 9.5 | The sleeping portrait and switch-on gesture agree with the state. | Keep. |
| [rebalance bot on](screens/judging/round-4/rebalance-bot-on.png) | 9.5 | Each named bot has one state, a detail chip and a clear switch-off gesture. | Keep. |
| [rebalance bot off](screens/judging/round-4/rebalance-bot-off.png) | 9.5 | The sleeping portrait and switch-on gesture agree with the state. | Keep. |
| [momentum alternate answer](screens/judging/round-4/momentum-alternate-answer.png) | 9 | The individual portrait and fully visible verdict identify the agent and its response. | Keep. |
| [grid alternate answer](screens/judging/round-4/grid-alternate-answer.png) | 9 | The individual portrait and fully visible verdict identify the agent and its response. | Keep. |
| [dca alternate answer](screens/judging/round-4/dca-alternate-answer.png) | 9 | The individual portrait and fully visible verdict identify the agent and its response. | Keep. |
| [risk alternate answer](screens/judging/round-4/risk-alternate-answer.png) | 9 | The individual portrait and fully visible verdict identify the agent and its response. | Keep. |
| [yield alternate answer](screens/judging/round-4/yield-alternate-answer.png) | 9 | The individual portrait and fully visible verdict identify the agent and its response. | Keep. |
| [rebalance alternate answer](screens/judging/round-4/rebalance-alternate-answer.png) | 9 | The individual portrait and fully visible verdict identify the agent and its response. | Keep. |
| [momentum answer](screens/judging/round-4/momentum-answer.png) | 9 | The individual portrait and fully visible verdict identify the agent and its response. | Keep. |
| [momentum manual buy](screens/judging/round-4/momentum-manual-buy.png) | 9.5 | The selected order shows its real venue, quote and comparison code. | Keep. |
| [momentum manual decline](screens/judging/round-4/momentum-manual-decline.png) | 9.5 | The refusal names the operator's action and closes with OK. | Keep. |
| [grid answer](screens/judging/round-4/grid-answer.png) | 9 | The individual portrait and fully visible verdict identify the agent and its response. | Keep. |
| [grid manual buy](screens/judging/round-4/grid-manual-buy.png) | 9.5 | The selected order shows its real venue, quote and comparison code. | Keep. |
| [grid manual decline](screens/judging/round-4/grid-manual-decline.png) | 9.5 | The refusal names the operator's action and closes with OK. | Keep. |
| [dca answer](screens/judging/round-4/dca-answer.png) | 9.5 | The selected order shows its real venue, quote and comparison code. | Keep. |
| [dca answer decline](screens/judging/round-4/dca-answer-decline.png) | 9.5 | The refusal names the operator's action and closes with OK. | Keep. |
| [risk answer](screens/judging/round-4/risk-answer.png) | 9 | The individual portrait and fully visible verdict identify the agent and its response. | Keep. |
| [risk manual buy](screens/judging/round-4/risk-manual-buy.png) | 9.5 | The selected order shows its real venue, quote and comparison code. | Keep. |
| [risk manual decline](screens/judging/round-4/risk-manual-decline.png) | 9.5 | The refusal names the operator's action and closes with OK. | Keep. |
| [yield answer](screens/judging/round-4/yield-answer.png) | 9 | The individual portrait and fully visible verdict identify the agent and its response. | Keep. |
| [yield manual buy](screens/judging/round-4/yield-manual-buy.png) | 9.5 | The selected order shows its real venue, quote and comparison code. | Keep. |
| [yield manual decline](screens/judging/round-4/yield-manual-decline.png) | 9.5 | The refusal names the operator's action and closes with OK. | Keep. |
| [rebalance answer](screens/judging/round-4/rebalance-answer.png) | 9 | The individual portrait and fully visible verdict identify the agent and its response. | Keep. |
| [rebalance manual buy](screens/judging/round-4/rebalance-manual-buy.png) | 9.5 | The selected order shows its real venue, quote and comparison code. | Keep. |
| [rebalance manual decline](screens/judging/round-4/rebalance-manual-decline.png) | 9.5 | The refusal names the operator's action and closes with OK. | Keep. |
| [scan cold](screens/judging/round-4/scan-cold.png) | 9.5 | Two completed reads and sixteen loading are independently labeled. | Keep. |
| [mic close voice off](screens/judging/round-4/mic-close-voice-off.png) | 9 | The entire “you're flat” verdict sits above the Voice off chip. | Keep. |
| [mic detail voice off](screens/judging/round-4/mic-detail-voice-off.png) | 9.5 | The actual SOL reply fills the first page. The second gives the speech failure in one line. | Keep. |
| [mic detail page 2 voice off](screens/judging/round-4/mic-detail-page-2-voice-off.png) | 9.5 | The actual SOL reply fills the first page. The second gives the speech failure in one line. | Keep. |
| [mic close voice busy](screens/judging/round-4/mic-close-voice-busy.png) | 9.5 | The timeout leaves the complete position verdict and a separate Voice off chip visible. | Keep. |
| [mic detail voice busy](screens/judging/round-4/mic-detail-voice-busy.png) | 9 | The actual reply wraps across six lines. The next page identifies Chatterbox busy and keeps the close hint. | Keep. |
| [mic detail page 2 voice busy](screens/judging/round-4/mic-detail-page-2-voice-busy.png) | 9 | The actual reply wraps across six lines. The next page identifies Chatterbox busy and keeps the close hint. | Keep. |
| [mic close gate refusal](screens/judging/round-4/mic-close-gate-refusal.png) | 9.5 | “Sell SOL refused” communicates the gate verdict in full with the separate voice status below. | Keep. |
| [mic detail gate refusal](screens/judging/round-4/mic-detail-gate-refusal.png) | 9 | The two pages retain the rejected side, empty position, execution status and speech diagnosis. | Keep. |
| [mic detail page 2 gate refusal](screens/judging/round-4/mic-detail-page-2-gate-refusal.png) | 9 | The two pages retain the rejected side, empty position, execution status and speech diagnosis. | Keep. |
| [alert](screens/judging/round-4/hw/alert.png) | 9.5 | SOL above $64 is fully visible above Buy $5 and Dismiss. | Keep. |
| [autopilot asleep](screens/judging/round-4/hw/autopilot_asleep.png) | 9 | The ghost, state, zero-spend meter and available controls agree. | Keep. |
| [limits new](screens/judging/round-4/hw/limits_new.png) | 9.5 | All three limits fit. New and active grants have distinct controls. | Keep. |
| [autopilot paused](screens/judging/round-4/hw/autopilot_paused.png) | 9 | The ghost, state, zero-spend meter and available controls agree. | Keep. |
| [autopilot](screens/judging/round-4/hw/autopilot.png) | 9.5 | Bought NO $1 heads the card. The $2 spend and earlier YES fill each appear once. | Keep. |
| [limits](screens/judging/round-4/hw/limits.png) | 9.5 | All three limits fit. New and active grants have distinct controls. | Keep. |
| [grant set](screens/judging/round-4/hw/grant_set.png) | 9.5 | The decoded field has its own space. The complete sweep destination wraps within the revoke card. | Keep. |
| [grant set hold](screens/judging/round-4/hw/grant_set_hold.png) | 9.5 | Each final page retains its preceding comparison code and enables Hold to sign. | Keep. |
| [grant update](screens/judging/round-4/hw/grant_update.png) | 9.5 | The decoded field has its own space. The complete sweep destination wraps within the revoke card. | Keep. |
| [grant update hold](screens/judging/round-4/hw/grant_update_hold.png) | 9.5 | Each final page retains its preceding comparison code and enables Hold to sign. | Keep. |
| [grant revoke](screens/judging/round-4/hw/grant_revoke.png) | 9.5 | The decoded field has its own space. The complete sweep destination wraps within the revoke card. | Keep. |
| [grant revoke hold](screens/judging/round-4/hw/grant_revoke_hold.png) | 9.5 | Each final page retains its preceding comparison code and enables Hold to sign. | Keep. |
| [perp short](screens/judging/round-4/hw/perp_short.png) | 9 | Phoenix, the amount or percentage, and the resulting liquidation price fit on three lines. | Keep. |
| [perp](screens/judging/round-4/hw/perp.png) | 9 | Phoenix, the amount or percentage, and the resulting liquidation price fit on three lines. | Keep. |
| [perp fill](screens/judging/round-4/hw/perp_fill.png) | 9.5 | Order filled is the one status. Back and Detail both fit. | Keep. |
| [perp review](screens/judging/round-4/hw/perp_review.png) | 9.5 | The operation and venue wrap below the code, leaving a separate timer and page counter. | Keep. |
| [prediction](screens/judging/round-4/hw/prediction.png) | 9.5 | Quoted cents, the selected outcome and the UTC closing time remain distinct. | Keep. |
| [prediction no](screens/judging/round-4/hw/prediction_no.png) | 9.5 | Quoted cents, the selected outcome and the UTC closing time remain distinct. | Keep. |
| [desk error](screens/judging/round-4/hw/desk_error.png) | 9.5 | “Refresh ticket” fits in full with Back and Detail available. | Keep. |
| [perp position](screens/judging/round-4/hw/perp_position.png) | 9.5 | Both SOL prices fit beside Entry / mark and the small loss retains four-place precision. | Keep. |
| [perp deposit ticket](screens/judging/round-4/hw/perp_deposit_ticket.png) | 9 | Phoenix, the amount or percentage, and the resulting liquidation price fit on three lines. | Keep. |
| [perp withdraw ticket](screens/judging/round-4/hw/perp_withdraw_ticket.png) | 9 | Phoenix, the amount or percentage, and the resulting liquidation price fit on three lines. | Keep. |
| [perp half ticket](screens/judging/round-4/hw/perp_half_ticket.png) | 9 | Phoenix, the amount or percentage, and the resulting liquidation price fit on three lines. | Keep. |
| [perp full ticket](screens/judging/round-4/hw/perp_full_ticket.png) | 9 | Phoenix, the amount or percentage, and the resulting liquidation price fit on three lines. | Keep. |
| [perp position empty](screens/judging/round-4/hw/perp_position_empty.png) | 9 | The closed position has one headline and clearly spaced navigation. | Keep. |
| [perp short ticket](screens/judging/round-4/hw/perp_short_ticket.png) | 9 | Phoenix, the amount or percentage, and the resulting liquidation price fit on three lines. | Keep. |
| [perp deposit review](screens/judging/round-4/hw/perp_deposit_review.png) | 9.5 | The operation and venue wrap below the code, leaving a separate timer and page counter. | Keep. |
| [perp withdraw review](screens/judging/round-4/hw/perp_withdraw_review.png) | 9.5 | The operation and venue wrap below the code, leaving a separate timer and page counter. | Keep. |
| [perp half review](screens/judging/round-4/hw/perp_half_review.png) | 9.5 | The operation and venue wrap below the code, leaving a separate timer and page counter. | Keep. |
| [perp full review](screens/judging/round-4/hw/perp_full_review.png) | 9.5 | The operation and venue wrap below the code, leaving a separate timer and page counter. | Keep. |
| [perp short review](screens/judging/round-4/hw/perp_short_review.png) | 9.5 | The operation and venue wrap below the code, leaving a separate timer and page counter. | Keep. |
| [jupiter position](screens/judging/round-4/hw/jupiter_position.png) | 9.5 | The $74,742 entry, $52,675 mark and negative four-digit PnL each fit on one row. | Keep. |
| [perp markets](screens/judging/round-4/hw/perp_markets.png) | 9 | The $200 take-profit selection and all three market choices have fully visible controls. | Keep. |
| [jupiter long](screens/judging/round-4/hw/jupiter_long.png) | 9 | Each amount or trigger stays distinct from the liquidation estimate and simulation action. | Keep. |
| [jupiter long sim](screens/judging/round-4/hw/jupiter_long_sim.png) | 9.5 | The simulation result, slot, compute units and transport fit with two navigation actions. | Keep. |
| [jupiter short](screens/judging/round-4/hw/jupiter_short.png) | 9 | Each amount or trigger stays distinct from the liquidation estimate and simulation action. | Keep. |
| [jupiter short sim](screens/judging/round-4/hw/jupiter_short_sim.png) | 9.5 | The simulation result, slot, compute units and transport fit with two navigation actions. | Keep. |
| [jupiter deposit](screens/judging/round-4/hw/jupiter_deposit.png) | 9 | Each amount or trigger stays distinct from the liquidation estimate and simulation action. | Keep. |
| [jupiter deposit sim](screens/judging/round-4/hw/jupiter_deposit_sim.png) | 9.5 | The simulation result, slot, compute units and transport fit with two navigation actions. | Keep. |
| [jupiter withdraw](screens/judging/round-4/hw/jupiter_withdraw.png) | 9 | Each amount or trigger stays distinct from the liquidation estimate and simulation action. | Keep. |
| [jupiter withdraw sim](screens/judging/round-4/hw/jupiter_withdraw_sim.png) | 9.5 | The simulation result, slot, compute units and transport fit with two navigation actions. | Keep. |
| [jupiter tp](screens/judging/round-4/hw/jupiter_tp.png) | 9 | Each amount or trigger stays distinct from the liquidation estimate and simulation action. | Keep. |
| [jupiter tp sim](screens/judging/round-4/hw/jupiter_tp_sim.png) | 9.5 | The simulation result, slot, compute units and transport fit with two navigation actions. | Keep. |
| [jupiter sl](screens/judging/round-4/hw/jupiter_sl.png) | 9 | Each amount or trigger stays distinct from the liquidation estimate and simulation action. | Keep. |
| [jupiter sl sim](screens/judging/round-4/hw/jupiter_sl_sim.png) | 9.5 | The simulation result, slot, compute units and transport fit with two navigation actions. | Keep. |
| [jupiter half](screens/judging/round-4/hw/jupiter_half.png) | 9 | Each amount or trigger stays distinct from the liquidation estimate and simulation action. | Keep. |
| [jupiter half sim](screens/judging/round-4/hw/jupiter_half_sim.png) | 9.5 | The simulation result, slot, compute units and transport fit with two navigation actions. | Keep. |
| [jupiter full](screens/judging/round-4/hw/jupiter_full.png) | 9 | A 100% close has no remaining liquidation price. The two dashes are readable, though terse. | Keep. |
| [jupiter full sim](screens/judging/round-4/hw/jupiter_full_sim.png) | 9.5 | The simulation result, slot, compute units and transport fit with two navigation actions. | Keep. |
| [jupiter triggers](screens/judging/round-4/hw/jupiter_triggers.png) | 9 | The $200 take-profit selection and all three market choices have fully visible controls. | Keep. |
| [jupiter update tp](screens/judging/round-4/hw/jupiter_update_tp.png) | 9 | Each amount or trigger stays distinct from the liquidation estimate and simulation action. | Keep. |
| [jupiter update tp sim](screens/judging/round-4/hw/jupiter_update_tp_sim.png) | 9.5 | The simulation result, slot, compute units and transport fit with two navigation actions. | Keep. |
| [jupiter long review](screens/judging/round-4/hw/jupiter_long_review.png) | 9.5 | The decoded operation wraps beneath the comparison code. Network, simulation status and timer remain visible. | Keep. |
| [jupiter short review](screens/judging/round-4/hw/jupiter_short_review.png) | 9.5 | The decoded operation wraps beneath the comparison code. Network, simulation status and timer remain visible. | Keep. |
| [jupiter deposit review](screens/judging/round-4/hw/jupiter_deposit_review.png) | 9.5 | The decoded operation wraps beneath the comparison code. Network, simulation status and timer remain visible. | Keep. |
| [jupiter withdraw review](screens/judging/round-4/hw/jupiter_withdraw_review.png) | 9.5 | The decoded operation wraps beneath the comparison code. Network, simulation status and timer remain visible. | Keep. |
| [jupiter tp review](screens/judging/round-4/hw/jupiter_tp_review.png) | 9.5 | The decoded operation wraps beneath the comparison code. Network, simulation status and timer remain visible. | Keep. |
| [jupiter sl review](screens/judging/round-4/hw/jupiter_sl_review.png) | 9.5 | The decoded operation wraps beneath the comparison code. Network, simulation status and timer remain visible. | Keep. |
| [jupiter half review](screens/judging/round-4/hw/jupiter_half_review.png) | 9.5 | The decoded operation wraps beneath the comparison code. Network, simulation status and timer remain visible. | Keep. |
| [jupiter full review](screens/judging/round-4/hw/jupiter_full_review.png) | 9.5 | The decoded operation wraps beneath the comparison code. Network, simulation status and timer remain visible. | Keep. |
| [jupiter update tp review](screens/judging/round-4/hw/jupiter_update_tp_review.png) | 9.5 | The decoded operation wraps beneath the comparison code. Network, simulation status and timer remain visible. | Keep. |
| [prediction no market](screens/judging/round-4/hw/prediction_no_market.png) | 9 | The unavailable market source and alternate routes are visible. | Keep. |
| [prediction positions empty](screens/judging/round-4/hw/prediction_positions_empty.png) | 9.5 | The empty book offers its two available actions. | Keep. |
| [prediction browse](screens/judging/round-4/hw/prediction_browse.png) | 9.5 | Quoted cents, the selected outcome and the UTC closing time remain distinct. | Keep. |
| [prediction position yes](screens/judging/round-4/hw/prediction_position_yes.png) | 9.5 | Share count, average, mark and PnL remain legible for both outcomes. | Keep. |
| [prediction position no](screens/judging/round-4/hw/prediction_position_no.png) | 9.5 | Share count, average, mark and PnL remain legible for both outcomes. | Keep. |
| [prediction yes review](screens/judging/round-4/hw/prediction_yes_review.png) | 9.5 | The two fork quotes each retain their own six-character code and review requirement. | Keep. |
| [prediction no review](screens/judging/round-4/hw/prediction_no_review.png) | 9.5 | The two fork quotes each retain their own six-character code and review requirement. | Keep. |
| [jupiter prediction](screens/judging/round-4/hw/jupiter_prediction.png) | 9.5 | ETH at 34 cents and BTC at 29 cents are distinct, with their 14:00 UTC close shown. | Keep. |
| [jupiter prediction browse](screens/judging/round-4/hw/jupiter_prediction_browse.png) | 9.5 | ETH at 34 cents and BTC at 29 cents are distinct, with their 14:00 UTC close shown. | Keep. |
| [jupiter prediction next](screens/judging/round-4/hw/jupiter_prediction_next.png) | 9.5 | ETH at 34 cents and BTC at 29 cents are distinct, with their 14:00 UTC close shown. | Keep. |
| [jupiter outcome quote](screens/judging/round-4/hw/jupiter_outcome_quote.png) | 9.5 | Buy Up, the five-USDC deposit, the review code and the simulation result are legible across the flow. | Keep. |
| [jupiter prediction sim](screens/judging/round-4/hw/jupiter_prediction_sim.png) | 9.5 | Buy Up, the five-USDC deposit, the review code and the simulation result are legible across the flow. | Keep. |
| [jupiter prediction review](screens/judging/round-4/hw/jupiter_prediction_review.png) | 9.5 | Buy Up, the five-USDC deposit, the review code and the simulation result are legible across the flow. | Keep. |
| XORR winning position after settlement | Unscored | The keeper could not obtain signed strike and expiry prices without PYTH_API_KEY, so neither funded position became claimable. | Capture a keeper-resolved position. |
| XORR winnings claim review | Unscored | The funded wallet has no claimable shares to review. | Capture the decoded claim after settlement. |
| XORR winnings claim receipt | Unscored | No winning-share claim could be confirmed on this ledger. | Capture the confirmed receipt after the real claim. |

## Validation and local commits

| Judging round | Scored frames | At least 9 | Under 9 |
|---|---:|---:|---:|
| [Round 2](#round-2) | 162 | 132 | 30 |
| [Round 3](#round-3) | 162 | 159 | 3 |
| [Round 4](#round-4) | 169 | 169 | 0 |

All 169 captured states scored at least 9 in Round 4. Three more states have no score. The keeper needs PYTH_API_KEY for signed observations before the winning position, claim review and confirmed claim receipt can be captured.

Round 3 verification also exposed a rejected microphone order whose headline omitted the gate verdict. Its original frame is recorded under that round.

[Before-and-after comparisons](screens/before-after/INDEX.md) · [Final contact sheet](screens/v5/contact-sheet.png)

Each entry passed the native firmware suite and the release ESP32-S3 compile for both variants before commit. Logic changes also ran their corresponding desk or native checks. The clear-sign fee test compares the underlying bytes and the Ed25519 signature. The funded simulations record both their network and whether anything was signed.

| Commit | Change | Pro flash | Core flash |
|---|---|---:|---:|
| `9c2718e` | Record the first screen judging round | 80% | 72% |
| `34eac05` | Keep the knob sheet in sync with the selected market and parameter | 80% | 72% |
| `abab4ad` | Show the declined proposal on a dedicated refusal screen | 80% | 72% |
| `2ccf27b` | Keep the microphone answer visible when local speech is unavailable | 80% | 73% |
| `ba37c8b` | Show real local-fork balances on the Portfolio screen | 80% | 73% |
| `b64f7b1` | Wrap and page full answers on the knob detail screen | 80% | 73% |
| `8f94eac` | Keep the emergency hold ring around the ghost | 80% | 73% |
| `ba153af` | Finish cold market history reads and show actual scan counts | 80% | 73% |
| `dcff8bd` | Trim displayed trade fees while preserving approved bytes | 80% | 73% |
| `a348193` | Dismiss a filled trade with a quiet Done pill | 80% | 73% |
| `c903f70` | Align the positions setup note with its last row | 80% | 73% |
| `345177b` | Show distinct agent portraits and a full-answer chip | 80% | 73% |
| `ab50757` | Refresh the private fork pool before capturing trade quotes | 80% | 73% |
| `955abdc` | Record the screen fixes and their local commits | 80% | 73% |
| `d4837fe` | Capture and judge the funded screens in round 2 | 80% | 73% |
| `36922b4` | Render and verify the funding QR on a local fork | 80% | 73% |
| `864bcd6` | Lead the microphone answer with the actual reply | 80% | 73% |
| `19b0d65` | Fit both venue prices on the perps position row | 80% | 73% |
| `8122dc1` | Show the complete scan leader and distinguish pending history | 80% | 73% |
| `1f7dda7` | Show cent-denominated spend on the home meter | 80% | 73% |
| `3e73f3c` | Show the alternate panel rotation on the boot card | 80% | 73% |
| `a0ef211` | Keep the agent name in the detail heading | 80% | 73% |
| `13b42fd` | Use the neutral offline badge during pairing | 80% | 73% |
| `7341991` | Place the idle clock beneath the standard ambient header | 80% | 73% |
| `67d7ec1` | Show the recovery reason on the desk error screen | 80% | 73% |
| `dd3b349` | Use neutral ink when position P&L rounds to zero | 80% | 73% |
| `6a99fdf` | Give bot toggles one status and meaningful detail | 80% | 73% |
| `b7a8af8` | Describe the latest Autopilot fill once | 80% | 73% |
| `cc57fb8` | Show the signed outcome P&L and only available navigation | 80% | 73% |
| `3cc79ed` | Capture and judge the funded screens in round 3 | 80% | 73% |
| `1c940fe` | Fit the expired-ticket recovery in the error hero | 80% | 73% |
| `4c20719` | Identify the hourly SOL close on the ambient screen | 80% | 73% |
| `d34c0c2` | Keep the complete position verdict in the microphone headline | 80% | 73% |
| `7147cba` | Show the gate verdict on refused microphone orders | 80% | 73% |
| `f7a580c` | Capture and judge the funded screens in round 4 | 80% | 73% |
