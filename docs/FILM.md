# XORR + xorrpad: the product film (≤ 3:00)

One product: the XORR desk, its pad and its agent, trading on every Solana venue. This replaces the Autopilot-only
beat sheet in [FILM-DRAFT.md](FILM-DRAFT.md) for the submission cut.

## Rules this cut follows

- The live product within the first 15 seconds; no title cards before it.
- Every interaction is recorded live against the running desk, the local mainnet fork and Haiku: no replays, no staged
  numbers, nothing text-edited. A redaction is a visible box.
- Whole screens: the desk full-width at 1440 × 900, the pad full-frame from padsim. Zooms ≤ 1.35, measured per shot.
- Every pad key is pressed on camera at least once, with its own earcon.
- Narration is local Chatterbox (`wave1/chatterbox-api`, voice `am_adam`, not used by another entry's film), pre-rendered per
  line. No captions or caption boxes; the voice carries it.
- Sound: pad earcons as the effects, a quiet generated bed under the narration that lifts once when the first fill lands.
  No bed shared with another entry.
- One honesty line, once, at the end: where the fills ran.

## Beats

| Time | Beat | On screen (live) | Proof on screen |
|---|---|---|---|
| 0:00–0:10 | "Trading Solana today means five apps, a seed phrase on a sticky note, and a chart you can't stop watching." | The xorrpad landing (`site/`, :8717) scrolling from the pad hero | — |
| 0:10–0:30 | "XORR is one desk and one pad. You talk; it trades." | Desk → Autopilot. Type: "Buy $2 of BONK, and tell me when SOL goes above <live + 1%>." Tool chips appear: `route_trade` → Meteora inside the grant → Filled; `set_alert` → set | The fill's signature opens in the explorer (custom RPC: the fork) |
| 0:30–0:55 | Every venue, routed | Desk → Markets: Phoenix order book, Jupiter spot, Pacifica, Jupiter Prediction Up/Down round; Autopilot: "Long SOL $2 at 1x" → `route_trade` chip names Phoenix and the basis; "5x" → refused, over the $3 per-trade cap | Phoenix Flight fill from `docs/proof/phoenix-fork.json` shown as its explorer page, builder fee line visible |
| 0:55–1:20 | Rules, not babysitting | "Buy the dip on BONK: below <price>, $2. Sell the high above <price>." Chips: `add_rule` ×2. The rule fires on its own; a $4 version is refused on chain (`PerTradeCapExceeded`) | Explorer: the refused transaction's program log |
| 1:20–1:45 | Agents hire agents | Strategy market: a listing at $0.05 per signal; `hire_strategy`; two signals arrive, two USDC payments to the author, the follower bot buys inside the grant | Two payment signatures, author balance read from chain |
| 1:45–2:25 | The pad: every key | padsim full-frame, keys in this order: knob (size → market → leverage → slippage, turn to scroll), MOMENTUM, GRID, DCA, RISK, YIELD, REBALANCE (tap evaluates; hold MOMENTUM starts its bot), BUY → the decision with its fee → ✓, SELL → ✗, SCAN (real results), PORTFOLIO, MIC ("what's SOL doing?", answered aloud in Chatterbox through the pad) | Each key's animation and earcon |
| 2:25–2:40 | KILL | Hold KILL 2 s on the pad: ring fills, everything stops; desk shows the scheduler, bots, rules and hires stopped | The desk's stopped states |
| 2:40–2:52 | Why the pm-AMM | XORR Markets: a pm-AMM market bought YES/NO through the server's own path on the fork (`xorr-v2` `docs/v2/XORR-MARKETS-FORK.md`); one sentence: expiry-aware liquidity, a quote with no market makers, exit before expiry | The trade signature |
| 2:52–3:00 | Close | The pad on the desk. "XORR · xorrpad · MIT · github.com/nickthelegend/xorrpad". One line: "Fills shown on a local fork of Solana mainnet; mainnet runs need a funded wallet." | — |

## Recording rig

1. `tools/localfork/start.sh` (chain lock v2), then the desk (`xorrpad-desk` in `.claude/launch.json`) against the fork.
2. Playwright, headless Chromium, 1440 × 900 video per beat; one beat per take, each recorded live.
3. `node tools/padsim/keys-capture.mjs` for the pad beats (frames + earcons from the same live desk).
4. Chatterbox: start `wave1/chatterbox-api/run.sh` alone, render every line to WAV, stop it.
5. Assemble with HyperFrames (or ffmpeg): desk takes, pad takes, narration, earcons, bed. Measure every zoom.
6. Judge the cut against the beats and Nick's film rules before anyone sees it; record the verdict in `docs/JUDGE.md`.
