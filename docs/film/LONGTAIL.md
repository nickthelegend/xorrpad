# Long Tail film: "XOR reads the long tail"

[`xorrpad-longtail.mp4`](xorrpad-longtail.mp4) runs 1:07 at 1920 × 1080 (H.264, AAC 48 kHz, −16 LUFS). It is the
≤ 3-minute film for the Long Tail hackathon (CoinGecko API on Solana), AI Agents track.

## It is one live take

The take was recorded on 2026-12-07 at 11:59 UTC by
[`tools/film/longtail-take.mjs`](../../tools/film/longtail-take.mjs) on the film rig: XOR Desktop plus a paired pad
simulator, on a local fork of Solana mainnet. The fork's snapshot includes the long-tail pools, Jupiter v6, the
Pump.fun AMM and the other AMMs.

- **CoinGecko** (Demo key, official `api.coingecko.com/api/v3/onchain` endpoints): trending and new Solana pools,
  hourly OHLCV, token info.
- **Claude Haiku** picked **MIHAO** from 2 survivors of 40 pools. Its reason passed the number check: *"Deep pool,
  103 buyers versus 43 sellers last hour, mint revoked, 8.1% below recent high in uptrend."*
- **The pad:** TAIL was pressed, the decision showed, and YES was held. The pad simulator runs the firmware's own signing
  logic, and its screen is rendered by the firmware UI code.
- **The fill:** Jupiter v6 → Pump.fun AMM on the fork, signature `5sFLVbo3…VJhD`, finalized. It is shown on Solana
  Explorer, pointed at the fork's RPC.

Marks for the take are in [`longtail-take-marks.json`](longtail-take-marks.json).

**Cuts only.** There are no speed changes, no redraws and no text edits.
- Shots 1 → 2 jump over the ~26 s while XOR read the pools.
- The shot list is in [`longtail-shots.json`](longtail-shots.json).

## Voice

Narration is local Chatterbox (voice `am_adam`), rendered offline. The lines are in
[`longtail-narration.json`](longtail-narration.json). Whisper read them back as written; "read" came back as its
homophone "red", which is an audio-alike, not a wording change.

The desk's own spoken call was not captured in this take, because the speech server was stopped at the time. The call's
text is on screen instead.

## Shots

| # | Source | What it shows |
|---|---|---|
| 1 | desk 0–11.5 s | the Long tail tab; TAIL pressed on the pad; "Reading the long tail…" |
| 2 | desk 37.5–49 s | 40 pools read, 8 pass the screen, 2 survive; the count for each rule; the decision sheet |
| 3 | desk 49–62.5 s | XOR calls MIHAO; deep-read cards with CoinGecko sparklines and every check's value |
| 4 | pad 0–7.3 s | Buy MIHAO · $3 · venue jupiter · price · fee Unknown → YES → "Bought $3 MIHAO · 5sFL…VJhD · local fork" |
| 5 | desk 61–66.5 s | Calls: filled, with the fork signature |
| 6 | Explorer 2–12.5 s | the transaction, Finalized; accounts and balance changes |
| 7 | end card | xorrpad · Data by CoinGecko · Jupiter v6 on Solana · repo; a disclosure line that the fills are on a local mainnet fork |

Rebuild with `python3 tools/film/longtail-cut.py <takeDir> <voDir> <outDir>`.
