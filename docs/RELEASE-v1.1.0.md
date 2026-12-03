# xorrpad v1.1.0: xorrpad v1, open source

We didn't make it to Breakpoint 26, so we built something that sits on your desk, shouts at you and helps you trade.

xorrpad is a 14-key Solana trading pad with a 2.8" screen, a mic, a speaker and an agent. You hold the market
in your hand, the agent pitches trades out loud, and nothing fills until you press ✓ on the pad, or the agent
trades by itself inside a grant you signed on the pad and the chain enforces. Firmware, desk, grant program,
pad simulator, CAD and PCB drafts are all MIT.

## What's in it

- **Firmware** (`firmware/`): ESP32-S3 N16R8, LVGL v9 UI, and clear signing on the pad's own screen (venue,
  side, size × leverage, liquidation price, fee). It also has hold-to-sign, a KILL latch that survives
  power-off, and an I2S mic and speaker.
- **Desk** (`desk/`): a venue router, the acceptance gate, a Claude Haiku agent, voice (Deepgram, or local
  Chatterbox and whisper.cpp), alerts, dip/high rules, bots, and a pay-per-signal strategy market.
- **Agent grant** (`programs/xorr-grant`): per-trade and total caps, a market allow-list, expiry, and a
  revoke that only the owner can sign. Every way an agent could overreach is refused on chain; see the
  README table.
- **Pad simulator** (`tools/padsim`, `tools/uipreview`): the real firmware UI rendered on a desktop.
- **CAD** (`cad/`, `exports/`): the tray, plate, display pod, caps and knob, with STL and 3MF files.
- **Hardware drafts** (`hardware/`): KiCad Core and Pro boards. These are engineering drafts.

## Venues, and how far each is proven

| Venue | Proven |
|---|---|
| Meteora DLMM | Fork fills, inside the agent grant and by Autopilot |
| XORR Markets (pm-AMM) | Fork fills from the pad. Resolve/claim **BLOCKED** on `PYTH_API_KEY` |
| Phoenix order-book perps | Fork transactions: open, collateral, close half/all, short, Flight builder |
| Jupiter Perps | Pad-reviewed mainnet simulations. A live fill needs a funded owner |
| Jupiter Prediction | Pad-reviewed mainnet simulation. A purchase needs a funded owner in an eligible region |
| Jupiter spot | Mainnet simulation. Real swaps need a funded owner |
| Pacifica perps | Live book quotes. Orders need a Pacifica account |

"Fork" means real transactions on a local fork of Solana mainnet (`tools/localfork`). No mainnet funds were
spent for this release.

## New in this release

- Every pad screen is rebuilt on LVGL to one hero, three rows and a pill row. There are 170 screens,
  judged over four rounds against the shots in `docs/screens/before-after`.
- Perps and prediction markets run natively on the pad, clear-signed.
- The agent talks:
  - It raises gated trade calls with the real reason, e.g. "Take this trade: buy three dollars of SOL on
    Meteora. Momentum: SOL is up two point four percent today. Hold YES on the pad."
  - Every desk notification is spoken in plain words.
  - Strategies work by voice and chat: "What strategies are there?", "Hire Momo", "Which strategies am I
    running?"
- Claude Haiku is the default brain for chat, pad questions and Autopilot.

## Build one

The README's "Build one (hand-wired v1)" section has the parts list and flashing steps.
`docs/images/circuit.png` shows the wiring, generated from the firmware's `config.h`.

## Known limits

- **Manufacturing.** The PCB is an engineering draft and has not been fabricated or tested. Assembled
  units depend on waitlist demand.
- **Encoder.** The knob (EC11) has firmware pins reserved, but the pictured prototype doesn't have it
  wired.
- **Live voice.** Deepgram needs `DEEPGRAM_API_KEY`. Without it, the pad shows the answer with a
  "voice off" chip, or you can use the local Chatterbox and whisper fallbacks.
- **BLOCKED until credentials or funds exist:**
  - `PYTH_API_KEY`: XORR Markets resolve/claim;
  - a funded owner: live Jupiter Perps, Prediction and spot fills;
  - a Pacifica account: Pacifica orders;
  - production signing: OTA images.
- **Secret scan.** The full history was scanned before this release; the result is in
  `docs/SECURITY-SCAN-v1.1.0.md`.

## Solana badge build

Coming soon.

MIT · Copyright (c) 2026 Nivesh Gajengi
