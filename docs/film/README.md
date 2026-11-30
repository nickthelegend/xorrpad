# XORR + xorrpad: the product film (cut 3)

`xorr-product-film.mp4` runs 2:42.6 at 1920 × 1080 (H.264, AAC 48 kHz, −16 LUFS). It follows
[../FILM.md](../FILM.md) and the round-5 notes in [../JUDGE.md](../JUDGE.md).

Every shot is a live take from Nov 30, 2026 (UTC), recorded against the running desk, a local fork of Solana mainnet
and Claude Haiku. Nothing was replayed, staged or text-edited. The edit is cuts only: no speed changes and no redraws.
The cuts that jump over a wait inside a take are listed in the shot list.

- **Narration** is local Chatterbox (`am_adam`), rendered offline to WAV and laid over the takes.
- **Live voice stays as recorded.** The pad's MIC answer and the desk's KILL notice are the desk's own Chatterbox
  speech, captured from the pad link.
- **Notification speech.** Every desk notification in this round was spoken ("Spoken" in the Notifications list). The
  desk ran with `CHATTERBOX_TIMEOUT_MS=600000`, so a slow line took longer instead of failing.

Stills from this cut are in [`stills/`](stills/): the landing hero, the BONK fill, the venue strip with Pacifica and
Jupiter Prediction, the `PerTradeCapExceeded` log line, Momo's USDC account at 0.1, and from the pad:
- BUY with its rounded price and fee
- the receipt
- the position with P&L
- RISK's answer scrolling
- FLATTEN ALL leading with what KILL stopped

The last still is the desk stopped by KILL.

## What changed for cut 3 (the round-5 list)

| Round-5 item | Fix (commit) | In the film |
|---|---|---|
| 1. `PRICE $70.1535792335079` | The decision screen rounds the price it draws: 2 decimals from $1, 4 significant figures below (`f885bd9`). Key answers round prices too (`9dc52f6`). | `PRICE $70.15`; GRID says "remembered entry 70.15" |
| 2. Agent answers cut with "…" | The status row scrolls a long answer in place, in the same row, font and colour. It stays up until every character has been shown (`e84cb29`). ✓, ✗ and ± now read YES, NO and +/- instead of "?" (`600ec96`). | MOMENTUM and RISK are held for their whole answers; GRID, YIELD and REBALANCE show their opening words. |
| 3. "PORTFOLIO – $0.00 (…" | The fork has no USD feed, and the PORTFOLIO line says so: "value: fork, no USD feed" (`0c16a0f`). | Next to POSITIONS with Book PnL +$0.10 |
| 4. KILL led with the Phoenix setup line | FLATTEN ALL leads with what KILL stopped on the desk, e.g. "STOPPED: SCHEDULER, AUTOPILOT, 1 BOT, 1 RULE, 0 HIRES" (`f23f096`, three lines in `1129981`). The Phoenix line follows, smaller and muted. | The KILL beat |
| 5. "Setup required: CHATTERBOX_URL" in Notifications | The coordinator chose not to wait for the GPU: Chatterbox ran on the CPU (`CHATTERBOX_DEVICE=cpu`) during the takes, and the desk ran with `CHATTERBOX_TIMEOUT_MS=600000` (0356f8d). All notifications were spoken before the pad beat. The pad link's spoken-answer deadline had been a flat 65 s; it now follows the Chatterbox deadline (`17a0ff3`). | Every Notifications row reads "Spoken". The MIC answer is live. |
| Markets "Setup required: press SCAN on the pad" | A SCAN was run on the desk before the Markets take. | "Last scan: no setup on 3 of 18 markets…" |
| Phoenix 1x proposal "Setup required: a Phoenix trader…" | The Autopilot beat now asks for the 5x long only. The grant refuses it before anything is signed. | The 5x refusal chip and Haiku's answer |

## The rig

- **Fork.** `tools/localfork/start.sh` under chain lock v2 (`xorrpad-film`), genesis
  `GVxXw387aBDtoEznnoYi9DdvC7Wm4QG1eN4HCWsSA5Jo`. It loads the grant program, Meteora DLMM, the mainnet BONK/USDC pool
  and the three SOL/USDC pools, pm-AMM, and USDC with a local mint authority.
- **Desk.** One instance of `tools/film/rig.mjs` for every desk, pad, MIC and KILL take. It funds the owner and the
  desk wallet on the fork only. The pad's ✓ fills through the desk wallet in session mode.
- **Phoenix.** A separate Agave fork, filmed by `tools/film/phoenix-take.sh`.
- **Takes.** `tools/film/takes.mjs` records with Playwright and headless Chromium at 1440 × 900.
- **Pad.** `tools/film/pad-take-lib.mjs` films the firmware's own renderer with its earcons.
- **Assembly.** `tools/film/assemble.mjs` cuts by each take's named marks. Each zoom is a measured 1.286x.
- **Bed.** `tools/film/bed.mjs` synthesizes the music bed. It lifts at 0:18.25, when the first fill lands.
- **Operator's voice.** The question is macOS `say` (Samantha) played into the pad's mic stream.

## Shot list

| Film | Beat | Live source |
|---|---|---|
| 0:00–0:07.5 | Landing, with the pad hero held 5 s | `landing-1` |
| 0:07.5–0:23.9 | Sign the grant on the pad. Then "Buy $2 of BONK, and tell me when SOL goes above 72.21" fills on Meteora and sets the alert, with the explorer page | `chat-1` (a jump cut over Haiku's 2 s) |
| 0:23.9–0:31.1 | Markets: the venue strip (zoom) with **pacifica 80** and **jupiter-prediction 4**, then the Phoenix order book | `venues-1` |
| 0:31.1–0:37.8 | "Long SOL $2 at 5x." → over the grant's per-trade cap: $10.00 notional, cap $3 | `venues-1` |
| 0:37.8–0:44.3 | The Phoenix Flight open on the explorer, then its program logs (zoom) | `phoenix-1` |
| 0:44.3–0:58.7 | Buy the dip and sell the high. The $2 rule fills by itself; the $4 rule is refused on chain | `rules-1` (jump cuts over Haiku) |
| 0:58.7–1:03.2 | The explorer log line: `AnchorError … PerTradeCapExceeded` (zoom) | `rules-1` |
| 1:03.2–1:16.5 | Hire Momo's strategy. Two $0.05 USDC payments are made, then Momo's USDC account shows Token balance 0.1 (zoom) | `hire-1`, `momo-1` |
| 1:16.5–1:52.9 | Pad, on the funded fork desk, in key order (list below) | `pad-keys-1`, cut at each key |
| 1:52.9–2:09.6 | MIC: the question, release, then the pad answers live in Chatterbox | `pad-mic-1` |
| 2:09.6–2:13.5 | KILL: the 2 s hold and latch | `pad-kill-1` |
| 2:13.5–2:17.2 | FLATTEN ALL: "STOPPED: SCHEDULER, AUTOPILOT, 1 BOT, 1 RULE, 0 HIRES" | `pad-kill-1` (a cut over the 3.6 s live-inventory wait) |
| 2:17.2–2:22.7 | Desk after KILL: Alerts & rules Stopped · KILL, and the rule Stopped · KILL. The desk's spoken KILL notice plays here. | `killed-1` |
| 2:22.7–2:30.8 | "Buy $2 of YES on SOL above 80 in 1h." fills, with its explorer page | `pmamm-1` |
| 2:30.8–2:42.6 | The Device screen with the 3D pad, then the close card with the honesty line | `device-1`, rendered card |

The pad beat, in the order the keys were pressed:
1. Knob: market, then leverage, slippage and size.
2. BUY → CHECK (VENUE meteora, PRICE $70.15, FEE $0.0018) → ✓ → RECEIPT.
3. PORTFOLIO: SOL 0.0712722, Book PnL +$0.10, "value: fork, no USD feed".
4. MOMENTUM: SOL +2.41 % raised a BUY decision, refused with ✗.
5. GRID.
6. DCA: its decision, refused with ✗.
7. RISK: the whole answer scrolls.
8. YIELD.
9. REBALANCE.
10. Hold MOMENTUM: the bot is on, and its decision is refused with ✗.
11. SELL → ✓ → RECEIPT.
12. SCAN.

The MIC answer, as spoken by the pad: "Quick read, ser: SOL's at $71.47 on Jupiter, and we hold 0.0114 SOL at a
70.14 average entry. That's roughly up a touch from entry, and the price is from a quote, not a fill." While it plays,
the pad screen shows the decision the momentum bot (held on in the pad beat) had just raised.

Fork signatures (the fork was reset after filming):

| What | Signature |
|---|---|
| BONK buy | `xhD1CFQiEzt5pasAyS7CibDoqv6HwspVXT9ma2y1zVn5f2uEvQyKdJb1z9uXdZH5vorXk3xL6S3MqSCDtnDYU4T` |
| $4 dip, refused | `5rRAggsjSD6FyNYH796BAj1KCZVPT97L7oSc8uodBdbqqNbt5eJGDcmKgDZ1bqACetSeCsAW9zPtwnCb1J3Sq6fb` |
| Payment to Momo | `4TbUf6gcJ7ufjpuMdjLV6h1pz67qBRGz6YXk3uMj944S5mx9jiM5WEsPDi9Aq6j8fKT2XZiXWSn2hoR1vKMAbmGC` |
| Momo's USDC account | `6AnRfUzCXXXuM6ZR2zH193tMfUTzuwPdov4MtEtYEepe` |
| pm-AMM YES | `2qY6DiRtP2fKyfWoVYdrxG3TJoQbrRmaR3jEMbqDQenfMUXL22kwCdUGuFzKDepopGDUA1NTyX4n1h6Zd4zUNex6` |
| Phoenix Flight open (Phoenix fork) | `3BLK9poGjgmKytCtwkR3rKCVuAfuJVbVZczvwhAkMCzmtzVNSvB2FZ5VaeQcEibDtT4WDyBwk5PyW3HUJXj9kJAd` |

## Take log

The used takes come from one desk instance (round 6), plus `phoenix-1` and `landing-1`, which don't use the desk.
Earlier rounds were dropped. Their takes were never used:

| Round | Why it was dropped |
|---|---|
| 1 | A browser page crashed when memory fell to 12 %, and the desk had already shown the 1x Phoenix setup proposal. |
| 2 | Chatterbox on the GPU stalled at 89 s per step while another job rendered, and one notification failed. |
| 3 | The pad's 65 s spoken-answer deadline aborted the MIC answer. Fixed in `17a0ff3`. |
| 4 | Haiku put the raw strategy on the follower bot, so it bought on every pass. The hire prompt was made explicit. |
| 5 | A notification finished speaking during the pad take, and its AGENT REPLY screen covered DCA, RISK and YIELD. Round 6 drained every notification first. |

## Still on screen, and why

- **The KILL screen's second line: "Phoenix: Setup required: PHOENIX_AUTHORITY (registered, funded Phoenix trader
  public key)" and "setup / latch remains on".** The fork has no Phoenix trader. Phoenix needs its own onboarder, so
  FLATTEN ALL cannot read Phoenix positions here. It now sits under the KILL summary, smaller and muted. Removing it
  would hide a venue that FLATTEN ALL did not check. Fixing it needs a registered, funded Phoenix trader on mainnet.
- **"jupperps: Jupiter Perps requires mainnet-beta RPC" in the venue strip.** The desk's RPC is the fork.
- **Haiku's live answer in the hire take has a chip, "Bot follower · hire:s1 — no hire s1: hire_strategy first".**
  Haiku tried the listing id first, then the hire id h9 ("Done"). Haiku did not start the bot, so the follower stays
  stopped; the narration says only what happened: two paid signals.
- **REBALANCE answers "BUY SPYx $0 REJECT".** That is its real target-weight evaluation.
- **Words that were not visible at the end of the shot.** GRID, YIELD and REBALANCE are cut after about 1.8 s, so
  their answers show only their opening words. The firmware scrolls them in full; MOMENTUM and RISK are shown complete.
- The desk's spoken KILL notice was rendered as soon as KILL landed (Chatterbox had this exact line cached from a
  dropped round). It plays over the cut to the stopped desk.
- No mainnet transaction, no real money, no account, no upload.

## Verdict (self-judged)

8/10.

What works:
- Every round-5 item is fixed in the product.
- The pad beat reads as a working product: a rounded price, a fee, two real fills, P&L, agent answers that scroll in
  full, and a KILL that leads with what it stopped.
- MIC answers live, and every notification was spoken.

What holds it back:
- The Phoenix setup line under the KILL summary. Fixing it needs a funded, registered Phoenix trader.
- A dropped bot start in the hire beat.
- A fork instead of mainnet.
