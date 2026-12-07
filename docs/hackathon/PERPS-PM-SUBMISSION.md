# xorrpad · Solana Perps & Prediction Markets: paste-ready package

Prepared 2026-12-07 (UTC). **Deadline: 2026-12-08 21:00 UTC** (December 9, 02:30 IST),
from the [event timeline](https://hackathons.solana.com/hackathons/perps-and-prediction-markets) ([docs/HACKATHON.md](../HACKATHON.md)).

**Read this first.** The team's main entry in this hackathon is **Clashy**. This package is
ready in case Nick decides to submit xorrpad as well, from a **second team account**. Nick makes
that decision and does the submitting. Every claim below links to a proof file in this repository.
Nothing in this package was run on mainnet with money, and none of it claims traction.

Form fields follow the shipped form's schema, as recorded in [HACKATHON_SUBMISSION_FORM.md](../../HACKATHON_SUBMISSION_FORM.md):
Project Info → Links → Team → Bounty Tracks → Review & Submit. Short description: at most 280 characters.
Full description: at most 5,000 characters.

---

## Project Info

**Project Name:** xorrpad

**Short Description** (228 characters):

```
A 14-key trading pad for Solana perps and prediction markets. Phoenix perps, Jupiter Perps, pm-AMM YES/NO and Jupiter Prediction from one pad. You read every trade on its screen and hold YES to sign. Its agent only calls trades.
```

**Full Description** (Markdown, under 5,000 characters; paste the whole block):

```markdown
### Perps and prediction markets, on a pad that sits on your desk

xorrpad is a physical trading pad for Solana: an ESP32-S3 with 14 keys, a 2.8" screen, a microphone
and a speaker, plus XOR Desktop (Electron + Node). Hold the knob and tap BUY for perps, or SELL for
prediction markets. The pad decodes every trade on its own screen (instrument, side, size, price,
fee, liquidation), and nothing signs until you hold YES.

### What it trades, and how far each venue is proven

| Venue | On the pad | Proven |
|---|---|---|
| Phoenix perps (order book, Rise SDK) | open long/short, deposit, withdraw, close half, close all; Flight builder | 6 confirmed local-fork transactions approved on the pad; a separate 10/10 fork run covers register → deposit → open → reduce-only close → withdraw and a player trading through our Flight builder code |
| Jupiter Perps | long/short, collateral in/out, TP/SL, half/full close | 9 pad-reviewed mainnet simulations (SOL long + short, BTC collateral, TP, SL, half, full, TP update) through Jupiter's execute relay |
| XORR Markets on the PREDICT pm-AMM | buy YES/NO, shares, average cost, mark, P&L | $5 YES and $5 NO fork purchases: 9.510058 YES and 10.088368 NO shares |
| Jupiter Prediction | live BTC/ETH Up/Down rounds, $5 side | pad-reviewed mainnet simulation |

"Fork" means real programs on a local fork of mainnet: the Phoenix programs, the pm-AMM program and
Meteora DLMM, run with `solana-test-validator`. "Simulation" means `simulateTransaction` against live mainnet.

### The agent calls trades, and you hold YES

The desk's agent watches the market you have selected. When it has a reason, it says it out loud:
"Take this trade: buy five dollars of SOL on Meteora… Hold YES on the pad." ✓ fills the trade and ✗ declines it, which is journaled.
For hands-off trading, **Autopilot** trades inside a grant you sign once on the pad. The grant is
an Anchor program with a per-trade cap, a total cap, allowed markets and an expiry, held in a vault
the agent cannot withdraw from. On a fork, the program refused 6 attempts on chain, each with its own signature:
`PerTradeCapExceeded`, `TotalCapExceeded`, `MarketNotAllowed`, `GrantExpired`,
`ForeignTokenAccount` and `FeeAccountNotAllowed`.

### Safety on the pad

- A liquidation guard on perps.
- A tilt guard that the desk also enforces, so a desktop Accept can't bypass it.
- Panic FLATTEN ALL, and KILL.
- Clear signing on the pad's own screen (no blind signing by default).

### Not done, stated plainly

- No real-money perp fill and no mainnet prediction purchase: both need a funded owner.
- Resolve and claim on pm-AMM are **blocked** until a `PYTH_API_KEY` is set.
- There is no traction yet.
- The PCB is an engineering draft. The pad in the film is hand-wired.

MIT, open source: firmware, desk, grant program, CAD and simulator.
```



---

## Links

| Form field | Value |
|---|---|
| GitHub Repository | `https://github.com/nickthelegend/xorrpad` |
| Demo URL | `https://xorr.finance/pad` (returned HTTP 200 on 2026-12-07) |
| Pitch Video URL | Upload `grokbot/videos/xorrpad-launch/xorrpad-film-v5-share.mp4` (2:47.8, under the 3-minute pitch limit) to YouTube as unlisted, or to Loom, and paste that link. **Nick uploads it.** |
| Technical Video URL | Optional. If one is required, the same film or a code walkthrough of at most 5 minutes. |

Enter only the URL in each field.

## Team

Nick fills this in. Use the second team account's username, and list only people who actually worked on it.
Clashy stays the team's main entry.

## Bounty tracks

- Main track: Perps & Prediction Markets (evaluated automatically).
- Optional sponsor bounty: **Best use of the pm-AMM by PREDICT**. The full description's pm-AMM rows
  answer it, and the longer rationale is in [HACKATHON_SUBMISSION_FORM.md](../../HACKATHON_SUBMISSION_FORM.md).
  The bounty weighs traction most, and **traction is zero**. Say so if you select it.

## Proof index (every number above)

| Claim | File | Key fields |
|---|---|---|
| Phoenix: 6 pad-approved fork transactions | [docs/proof/pad-perps.json](../proof/pad-perps.json) | `steps[]`: open long (slot 18) `HoTxeavh…`, deposit `4D6sxqXh…`, withdraw `25WFh91J…`, half `2mcj2FDD…`, full `5cwHve1e…`, short `2rK6JrbvYL7q…`; each has its `messageHash` |
| Phoenix: 10/10 register → withdraw + Flight builder | [docs/proof/phoenix-fork.json](../proof/phoenix-fork.json) | `summary: {passed: 10, total: 10}`, forked from mainnet slot 475505834 |
| Phoenix: pad approval of one fork order | [docs/proof/pad-perp-fork.json](../proof/pad-perp-fork.json) | `signature` `3dKYzWgH…`, `approval.messageHash` |
| Jupiter Perps: 9 mainnet simulations | [docs/proof/pad-perps.json](../proof/pad-perps.json) | `mainnet.steps[]` (open SOL long/short, BTC deposit/withdraw/TP/SL/half/full, SOL TP update), each with its slot and `unitsConsumed` |
| pm-AMM: YES and NO purchases on the fork | [docs/proof/pad-predict.json](../proof/pad-predict.json) | `steps[0].afterRaw 9510052`, `steps[1].afterRaw 10088373`, signatures `5853f6BH…`, `4YVdwyNg…`; `resolution: BLOCKED (PYTH_API_KEY)` |
| Jupiter Prediction: mainnet simulation | [docs/proof/pad-predict.json](../proof/pad-predict.json) | `mainnet.steps[0]`: BTC Up/Down, $5, slot 476995222 |
| Grant program: 14 chain steps, 6 refused | [docs/proof/grant-fork.json](../proof/grant-fork.json) | README table `PROOF:grant` |
| Agent call → ✓ fill → ✗ decline | [docs/proof/agent-calls.json](../proof/agent-calls.json) | call 1 filled `57YX8FJv…`; call 2 declined |

The README's "Perps and Prediction on the pad" section shows the same rows.

## Prior work disclosure

The event page published no rule against earlier code (`rules: null` in the page data; see the
memory note and [HACKATHON_SUBMISSION_FORM.md](../../HACKATHON_SUBMISSION_FORM.md#prior-work-and-what-is-new-disclosure)).
Perps (Phoenix, Jupiter Perps) and pm-AMM work started in November. December's commits added the pad's perps and
prediction rehearsals, plus agent calls. Run `git log --since=2026-12-01` for the exact range.

## Nick's checklist (only Nick can do these)

1. Decide whether xorrpad goes in from a second team account. Clashy is the team's main entry.
2. Sign in at the [submission form](https://hackathons.solana.com/hackathons/perps-and-prediction-markets/submit).
3. Upload the v5 film as unlisted and paste its link.
4. Paste the fields above and submit before **2026-12-08 21:00 UTC**.
