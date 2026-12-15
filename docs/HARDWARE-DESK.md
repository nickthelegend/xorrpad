# Hardware desk

Pair the pad with the desk. Hold the knob and tap PORTFOLIO, BUY, SELL or
SCAN before push-to-talk starts. A
single key press keeps its usual action. KILL remains available during review.

| Page | What the operator can do | Local fork proof | Test |
| --- | --- | --- | --- |
| Autopilot | Read duty state, spend and two recent trades. Pause, resume or run one scheduler pass. | [Captured Autopilot record](proof/pad-grant-fork.json) | [Grant gate](../desk/test/pad-hardware.test.mjs) · [Pause, resume and pass](../desk/test/pad-hardware-fork.test.mjs) |
| Limits | Edit per-trade and UTC-day caps and expiry. Read the decoded transaction, then hold YES for 3.8 seconds to set, update or revoke. | [Signatures and on-chain readback](proof/pad-grant-fork.json) | [Encrypted pad signer](../desk/test/pad-hardware-fork.test.mjs) |
| Alert hit | Hear the alert, read its actual threshold and propose a $5 BUY. Compare the code and press YES to place it. | [Threshold, compare code and fill](proof/pad-alert-fork.json) | [Alert through confirmation](../desk/test/pad-alert-fork.test.mjs) |
| Phoenix SOL | Open long or short, change collateral, close half or all. The position screen reads the registered trader. | [Six fills and decoded reviews](proof/pad-perps.json) | [Phoenix fork](../desk/test/pad-perp-fork.test.mjs) |
| Jupiter Perps | Select SOL, BTC or ETH. Manage margin, close size and TP/SL from the position. The pad distinguishes simulation from owner signing. | [Mainnet RPC simulations](proof/pad-perps.json) | [Paired rehearsal](../desk/test/pad-jupiter-sim.test.mjs) |
| Strategy call | A live CoinGecko call (Momentum or Fade on BTC / ETH / SOL) arrives with the preset and a countdown. BUY ↑ agrees, SELL ↓ fades, ✗ skips. Agree and fade open the perp ticket through `decide()`, and YES held after the review fills it. | [Calls, tickets and fills](proof/xorrpad-calls-2026-12-15.json) | [Rules on recorded CoinGecko tapes](../desk/test/strategy-calls.test.mjs) · [Desk subscriber and chart](../desk/test/call-subscriber.test.mjs) · [CALL keys (native)](../firmware/test/call.cpp) |
| Prediction | Browse Jupiter Up/Down or the XORR keeper’s funded markets. Review YES/NO purchases, positions and eligible claims on the pad. | [Outcome buys and oracle status](proof/pad-predict.json) | [Prediction ticket](../desk/test/pad-prediction-fork.test.mjs) |

The funded grant begins with one pm-AMM market. Its initial deposit and
lifetime ceiling equal the proposed daily limit. Updates retain that lifetime
ceiling and spending history. The Phoenix ticket uses the separate Phoenix
fork, with a registered USDC trader and SOL order book. Its review uses the
simulated post-fill collateral and position from that validator. Set
`XORR_PHOENIX_FORK_DIR` to the prepared Phoenix snapshot and pin the desk’s
loopback RPC and genesis to its running validator. For grants, alerts and
Markets, use the shared fork on port 8930. Fund the pad signer with fork SOL
and mUSDC for Limits. Authorize the selected outcomes in desk risk limits. Markets reads the keeper’s public metadata under
`XORR_LOCALFORK_DIR/xorr-keeper`.

The home chart for SOL, BTC and ETH is a rolling 30-minute window of live CoinGecko prices (120 points of 15 s). The
desk sends a `tick` record about once a second and a `roll` each time a bucket closes. The pad labels the line
"30 MIN · LIVE · DATA · COINGECKO" and its change "24h". Fills still happen at the venue's price. Strategy calls come from
the hosted brain's `/v1/calls/stream` (`XORR_BRAIN_URL`), or from `XORR_CALLS=local` in development. See
[Strategy calls](KEYS.md#strategy-calls-the-call-page).

[Pad screens and contact sheet](screens/v5/contact-sheet.png) · [Key guide](KEYS.md#hardware-desk) · [Validation and blockers](../TESTING.md#hardware-desk)

**BLOCKED** Physical TFT, speaker and key validation need a connected ESP32-S3
pad. The prototype SELL switch needs repair for that chord. Knob + SCAN
provides another route into Markets. Oracle strike, settlement and claim need
the keeper's signed Pyth observations and `PYTH_API_KEY`. The fork's trade-path
market identifies itself as having no oracle. Fork fills come from isolated validators. Jupiter rehearsals use mainnet RPC simulation.
