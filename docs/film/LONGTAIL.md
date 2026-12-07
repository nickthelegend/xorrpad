# Long Tail film: "XOR reads the long tail" (cut 2)

[`xorrpad-longtail.mp4`](xorrpad-longtail.mp4) runs 1:52 at 1920 × 1080 (H.264, AAC 48 kHz, −16 LUFS). It is the
≤ 3-minute film for the Long Tail hackathon (CoinGecko API on Solana), AI Agents track. Cut 1 (1:07, without XOR's own
voice) is in git history.

## One live take, with XOR's own voice

The take was recorded on 2026-12-07 at 13:41 UTC by [`tools/film/longtail-take.mjs`](../../tools/film/longtail-take.mjs) on
a freshly started film rig: XOR Desktop plus a paired pad simulator, on a local fork of Solana mainnet. The fork
carries the long-tail pools, Jupiter v6 and the AMMs.

1. **The data.** CoinGecko (Demo key, the official `api.coingecko.com/api/v3/onchain` endpoints) returned 40 pools.
   5 passed the screen and 1 survived every check (QBTC).
2. **XOR's pass.** Claude Haiku passed on QBTC. The desk spoke the pass aloud: *"Passing on QBTC. Only $26,207 of
   liquidity against $367,921 of volume looks like churn, and the 54% 24-hour run is too steep for my taste."*
3. **The pad.** It shows **"Tail: passed"**.
4. **The owner takes it anyway.** The owner clicked **Take it yourself**. The decision landed on the pad, and YES was held.
5. **The fill.** Jupiter v6 routed into the Pump.fun AMM on the fork, signature `29TV…2S5y`. The desk spoke *"Filled,
   you bought three dollars of QBTC"*, and Solana Explorer, pointed at the fork's RPC, shows the transaction.
6. **The live demo page.** https://xorrpad-longtail.vercel.app, recorded the same day.

Marks for the take are in [`longtail-take-marks.json`](longtail-take-marks.json). The shot list and cut are in
[`longtail-shots.json`](longtail-shots.json) and [`longtail-cut.json`](longtail-cut.json).

## What was cut, held and placed

- **Cuts only for the video.** There are no speed changes and no redraws.
  - Shot 1 → 2 jumps over the ~20 s while XOR read the pools.
  - The rule-count span is used twice, in shots 2 and 11.
- **One hold.** The pad showed its decision screen for a single rendered frame before the YES hold animation.
  That real frame (`pad/03-tail-decision.png` from the take) is held for 3.5 s, shot 6.
- **XOR's voice is the desk's own live speech, as spoken.**
  - It comes from local Chatterbox, captured from the pad link as WAVs.
  - Chatterbox renders each line in about 20–35 s, so the desk spoke later than the screen moved. Each of the three
    lines is placed on the shot it belongs to:
    - the pass, on shot 3;
    - the owner's call, on shots 6–8;
    - "Filled", on shot 9.
  - Their wall-clock times are in the shot list.
  - Whisper hears a few numbers in that live speech oddly ("26,207" as "25-207"). The speech was not edited.
- **Narration** is local Chatterbox (`am_adam`), rendered offline. The lines are in
  [`longtail-narration.json`](longtail-narration.json).

## Shots

| # | Source | What it shows |
|---|---|---|
| 1 | desk 0–11.5 s | Long tail tab on a fresh desk; TAIL pressed on the pad; "Reading the long tail…" |
| 2 | desk 31.5–44 s | 40 pools read, 5 pass the screen, 1 survives; the count for each rule |
| 3 | desk 44–57 s | XOR passes, in XOR's live voice; deep-read cards with CoinGecko sparklines |
| 4 | pad 0.8–4 s | the pad: "TAIL · Tail: passed" |
| 5 | desk 57–64 s | the owner clicks "Take it yourself · $3" |
| 6 | pad frame, held 3.5 s | Buy QBTC · $3 · venue jupiter · price $0.0001658 · fee Unknown · YES |
| 7 | pad 7.95–11 s | CONFIRMED → "Bought $3 QBTC · 29TV…2S5y · local fork" |
| 8 | desk 64–72 s | Calls: filled, with the fork signature |
| 9 | Explorer 1–19 s | the transaction on the fork's RPC; "Filled" in XOR's voice |
| 10 | live demo 0.5–14.5 s | https://xorrpad-longtail.vercel.app: the hosted, read-only scan and XOR's call |
| 11 | desk 32.5–43.3 s | the rule counts, while the narration gives the why ("almost all of them are traps") |
| 12 | end card | xorrpad · Data by CoinGecko · Jupiter v6 on Solana · repo · live demo; a disclosure that fills are on a local mainnet fork |

Rebuild with `python3 tools/film/longtail-cut.py <takeDir> <voDir> <outDir>`. The take directory holds `cut.json`.
