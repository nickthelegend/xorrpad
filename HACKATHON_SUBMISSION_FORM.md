# xorrpad · Solana Perps & Prediction Markets submission (paste-ready)

Updated 2026-12-08 (UTC). **Deadline: Tue 8 Dec 2026, 4:00 pm ET = 21:00 UTC** (Dec 9, 01:00 Dubai). "Late submissions
aren't accepted"; edits are allowed until then. Read from the
[event page](https://hackathons.solana.com/hackathons/perps-and-prediction-markets) on 2026-12-08.

Rules that matter here, quoted from the event page:
- "Individuals and teams, **one submission per team**." Clashy is entered from Nick's team, so xorrpad needs its
  own team (its own lead account). Nick decides who leads it.
- "If you're extending an existing project, judges score what you built during the hackathon, so make it clear
  what's new." The description below leads with the December work and lists the earlier work separately.
- At least one link (GitHub, live demo or video). Short description at most 280 characters; full description at
  most 5,000.

Form order: Project Info → Links → Team → Bounty Tracks → Review & Submit.

## Project Info

**Project Name:** xorrpad

**Short Description** (245 characters):

```
Press BOOK: a 14-key Solana trading pad reads the live top of book on Imperial and Phoenix perps for the market in hand. Trade Phoenix, Jupiter Perps and prediction markets from it; the pad shows every order and nothing signs until you hold YES.
```

**Full Description** (Markdown, 4577 characters; paste everything inside the fence):

````markdown
### Press BOOK: Solana's perps order books on a pad on your desk

xorrpad is a 14-key hardware trading pad for Solana perps and prediction markets: an ESP32-S3 with a 2.8" screen, a
knob, a mic and a speaker, plus XOR Desktop. **The demo is one key.** Press **BOOK** and the pad reads the live top
of book for the market in hand on two Solana perps venues and prints it:

`BOOK SOL · Imperial 59.481 / 59.482 (0.17 bps) · Phoenix 59.530 / 59.540 (1.7 bps)` (read live, Dec 8, 08:09 UTC)

The desk's Markets → Order book shows the same thing in full:
- **Imperial**: perps engine on Solana, 342 markets live today, its L2 book with mark, index and 1 h funding, refreshed every 1.5 s.
- **Phoenix**: Solana's on-chain perps order book.
- **Orca, Raydium CLMM and Meteora DLMM**: their on-chain liquidity drawn as order-book ladders, so you can see where SOL is actually deepest.

You trade from the pad: hold the knob, tap BUY for perps or SELL for predictions. The pad decodes the order on its own
screen (instrument, side, size, price, fee, liquidation) and nothing signs until you hold YES.

### What we built during the hackathon (Dec 1–8)

88 commits Dec 1–7 (`d86cdb6` → `edffb84`) plus Dec 8 (`1cfb0ac` → `5f1b51e`), all in the public repo:
- **Dec 1:** the pad's screens rebuilt on LVGL 9.2 in XORR's look. The desk's pad mirror runs the same `ui.h` compiled to WASM.
- **Dec 3:** perps and predictions from the pad.
  - Phoenix and Jupiter Perps: open, manage and close; review Phoenix margin and co-sign an order.
  - Jupiter Prediction and XORR markets on the PREDICT pm-AMM: trade and track.
  - Daily grant limits set, updated and revoked with the pad's signer.
  - Four rounds of screen judging on a funded local fork.
- **Dec 3–4:** Claude Haiku for pad chat. Deepgram voice. The agent speaks its trade calls, and the pad gates each one: ✓ fills, ✗ declines.
- **Dec 7:**
  - Imperial: markets, live L2 book and quotes, plus the order body built to its OpenAPI spec.
  - The CLMM ladders and the **BOOK** key.
  - A shareable guest demo link, and strategy files with an MCP importer.
- **Dec 8:** ask the pad "what is the SOL book?" and it answers aloud from the live Imperial and Phoenix book. Trade by voice on the pad's own key: "go long SOL on Jupiter Perps, fifteen dollars at two x" puts the order on the pad; "if SOL drops below 59, short fifteen dollars at two x" arms a strategy that watches Jupiter's mark and chimes the pad when it fires. Nothing signs until you hold YES. New Jupiter Perps mainnet simulations; the desk shows the pad's mainnet key and balances, and the pad returns funds in one held transfer. Deepgram voice fixed end to end. The pitch video.

### Proof, labelled honestly

- **Live, read-only:** Imperial and Phoenix books (BOOK, desk order book). Tests: `desk/test/books.test.mjs`, 2/2.
- **Mainnet simulation** (`simulateTransaction`, nothing signed):
  - Jupiter Perps: 9 pad-reviewed steps (SOL long and short, BTC collateral, TP, SL, half and full close), and a fresh long and short on Dec 8 (slots 478924978, 478924987).
  - Jupiter Prediction: one $5 BTC Up/Down.
- **Tests on a local fork, not live trades.** The real Phoenix and pm-AMM programs run on `solana-test-validator`:
  - Phoenix: 6 pad-approved transactions, plus a 10/10 register → deposit → open → reduce-only close → withdraw run.
  - pm-AMM: a $5 YES and a $5 NO purchase.
  - An agent call filled on ✓ and declined on ✗.

  These prove the code paths, not usage.

### Not done, stated plainly

- No real-money perp fill and no mainnet prediction purchase: both need a funded owner.
- No Imperial order placed. Placing needs the owner's Imperial session and USDC, and the desk refuses it without an explicit mainnet flag.
- pm-AMM resolve and claim are blocked until a Pyth API key is set.
- **No traction yet.** The PCB is an engineering draft and the board is hand-wired. The pad in the video is the simulator running the firmware's own screens.

### Built before the hackathon (Sep 21 – Nov 30), so judges can separate it

- **Pad, desk and venues:** pad v1, XOR Desktop and the venue aggregator (Jupiter, Meteora, Phoenix, Jupiter Perps, pm-AMM), from Nov 12. Firmware 4 adds the liquidation guard, tilt guard, FLATTEN ALL and KILL.
- **Autopilot (Nov 28):** an Anchor grant program with on-chain caps, markets and expiry, and a vault the agent can't withdraw from. On a local fork, 14 adversarial chain steps showed it refusing out-of-limit trades.
- **Phoenix path (Nov 29):** register, deposit, orders and withdraw, with 8/8 mainnet simulations.

MIT, open source: firmware, desk, grant program, CAD and simulator. xorrpad is the hardware edition of XORR (xorr.finance).
Film, stills and proof files: https://drive.google.com/drive/folders/1c58rpyxruZaNMjbhzg1eEn5ukKZZaIk8
````

## Links

| Form field | Value |
|---|---|
| GitHub Repository | `https://github.com/nickthelegend/xorrpad` |
| Demo URL | `https://xorr.finance/pad` |
| Pitch Video URL | `https://drive.google.com/file/d/11yu1-iU9lCIyYMCSTIH1giNF9AvxggIo/view?usp=drivesdk` (2:10: a 22 s story intro made with AI video (Kling) and a CAD turntable, then the live demo recorded Dec 8: BOOK, the live desk order book, MIC answered aloud from the live book, perps and predictions from the pad, mainnet-ready card; every shot labelled live, mainnet simulation or local fork) |
| Technical Video URL | optional (at most 5 minutes) |
| Media folder (put in the description; the form has no field for it) | `https://drive.google.com/drive/folders/1c58rpyxruZaNMjbhzg1eEn5ukKZZaIk8` (pitch film, stills, CAD/pad photos, proof JSON, this form) |

Enter only the URL in each field.

## Team

Clashy is the team's entry from Nick's account, and the event allows one submission per team. Submit xorrpad from a
different lead account, and list only people who worked on it.

## Bounty tracks

- Main track (judged across every submission).
- Optional: **Best use of the pm-AMM by PREDICT** ($1,000 investment). xorrpad trades XORR markets on the pm-AMM from
  the pad, but those purchases are fork tests, and the bounty weighs traction, which is zero.

## Proof index

| Claim | File | Key fields |
|---|---|---|
| BOOK reads Imperial + Phoenix live | `desk/main/pad-keys.mjs` (`padBook`), `desk/main/books/routes.mjs`, `docs/venues/IMPERIAL.md` | read again 2026-12-08 08:09 UTC: Imperial SOL 59.481 / 59.482 (0.17 bps), Phoenix 59.53 / 59.54 (1.7 bps); `desk/test/books.test.mjs` 2/2 |
| Phoenix: 6 pad-approved **fork-test** transactions | [docs/proof/pad-perps.json](docs/proof/pad-perps.json) | `network: local fork`, `steps[]` (6), each with its `messageHash` |
| Phoenix: 10/10 register → withdraw (**fork test**) | [docs/proof/phoenix-fork.json](docs/proof/phoenix-fork.json) | `summary: {passed: 10, total: 10}` |
| Jupiter Perps: Dec 8 mainnet simulations (long + short SOL) | [docs/proof/pad-perps-mainnet-2026-12-08.json](docs/proof/pad-perps-mainnet-2026-12-08.json) | slots 478924978 (231,910 CU) and 478924987 (138,860 CU); `signed: false`, `sent: false` |
| Pad venue owner: return funds in one reviewed transfer | `firmware/xorrpad/logic/venue-owner.h` (`returnFunds`), `desk/main/pad-venue-funds.mjs`, `desk/test/pad-venue-return.live.test.mjs` | firmware 342/342; mainnet simulation of USDC and SOL returns; the pad simulator signs one transfer after the 3.8 s hold and refuses two |
| MIC: a spoken book question answered from the live book | `desk/main/voice.mjs` (`bookQuestion`, `bookLine`), `desk/test/voice-book.test.mjs` 2/2 | Dec 8 12:37 UTC take: "Imperial is tightest: bid $60.30, ask $60.30, spread 0.17 bps. Phoenix is about $60.34 bid and $60.35 ask, 1.7 bps wide. These are live quotes on mainnet, not fills" (Deepgram Nova-3 → Claude Haiku 5.5 → Deepgram Aura, 22 s spoken; fix `6e87126`). The 08:37 take used local Whisper and Chatterbox before the Deepgram key was set |
| Voice and strategy trading on the pad's key (Dec 8) | `desk/main/pad-voice-perps.mjs`, `desk/test/pad-voice-perps.live.test.mjs` | spoken "Go long SOL on Jupiter Perps, fifteen dollars at two x" → Nova-3 → Haiku `pad_perp` → pad ticket size 15, 2x; a $5 order refused; a price trigger fires and puts the ticket on the pad; hold YES → "Request simulated" (no funded owner, nothing sent) |
| Jupiter Perps: 9 mainnet simulations | [docs/proof/pad-perps.json](docs/proof/pad-perps.json) | `mainnet.steps[]` (9), slot and `unitsConsumed` each, unsigned |
| pm-AMM: $5 YES + $5 NO (**fork test**) | [docs/proof/pad-predict.json](docs/proof/pad-predict.json) | `steps[0..1]`, resolution `BLOCKED (PYTH_API_KEY)` |
| Jupiter Prediction: mainnet simulation | [docs/proof/pad-predict.json](docs/proof/pad-predict.json) | `mainnet.steps[0]`, `sent: false` |
| Agent call ✓ fills, ✗ declines (**fork test**) | [docs/proof/agent-calls.json](docs/proof/agent-calls.json) | `steps[]` |
| Autopilot grant: 14 chain steps (**prior work, fork test**) | [docs/proof/grant-fork.json](docs/proof/grant-fork.json) | Nov 28 |

## Prior work and what is new (disclosure)

| When | Commits | What |
|---|---|---|
| 2026-09-21 | `dae6a97` + 2 | First prototype: a desk terminal for tokenized stocks |
| 2026-11-12 | v1.0.0 `78be390`, v1.0.1 `2b73488`, firmware 2.0/3.0 | v1 pad, desk and aggregator (Jupiter, Meteora, Phoenix, Jupiter Perps, pm-AMM); signals, permissions, voice, backtest, PCB |
| 2026-11-13 | `201940d` … `af3b016` | Firmware 4.0.0: Predict on the pad, perps cockpit and liquidation guard, tilt guard, FLATTEN ALL, earcons, desktop mirror |
| 2026-11-21 | `5c44e39` … `74bc88e` | XORR look for the desktop and the 3D model |
| 2026-11-27/28 | `e818e15` … `3f845c5` | Local-fork rehearsal with the real pm-AMM and Meteora DLMM programs |
| 2026-11-28 | `53e74e7` … | **Autopilot**: the grant program, the pad signing grants and revokes, a Claude Haiku agent trading inside the grant, a 14-step adversarial fork proof |
| 2026-11-29 | `6ee0abe` … `f8d2806` | Phoenix path with 8/8 mainnet simulations; Jupiter Perps through Jupiter's execute relay; the grant deploy command |
| **2026-12-01 → 12-07 (the hackathon)** | **`d86cdb6` → `edffb84`, 88 commits** | Dec 1 LVGL pad screens (15); Dec 3 perps + predictions from the pad, grant limits, four screen-judging rounds (46); Dec 4 Haiku chat, Deepgram voice, spoken gated calls (6); Dec 7 Imperial + CLMM ladders + **BOOK**, guest demo, strategy files, long-tail scout (21) |

`git log --since=2026-12-01 --reverse` lists every hackathon commit. The long-tail scout (Dec 7) is also xorrpad's
CoinGecko Long Tail entry; it is not part of this pitch.

## Before you press Submit

1. Sign in at the [submission form](https://hackathons.solana.com/hackathons/perps-and-prediction-markets/submit) with
   xorrpad's lead account (not the account that submitted Clashy).
2. Paste the fields above. Check the Drive film opens in a private window.
3. Submit before 21:00 UTC.
