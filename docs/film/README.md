# XORR + xorrpad: the product film

`xorr-product-film.mp4`: 2:58 (177.9 s), 1920 × 1080, H.264 + AAC 48 kHz, −16 LUFS. It follows
[../FILM.md](../FILM.md). Every shot is a live take recorded on Nov 29–30, 2026 (UTC) against the running desk, a local
fork of Solana mainnet and Claude Haiku. Nothing was replayed, staged or text-edited. The edit uses cuts only:
no speed changes, no redraws, no caption boxes.

Stills from the final cut are in [`stills/`](stills/): landing, grant live, BONK fill, Phoenix book, 5x refused,
the `PerTradeCapExceeded` log line, the paid signals, the pad's BUY check, the KILL ring and the pad on the desk.

## The rig

| Piece | What ran |
|---|---|
| Fork | `tools/localfork/start.sh`: `solana-test-validator` on :8930 (chain lock v2, owner `xorrpad-film`). It loads the grant program, Meteora DLMM, a mainnet snapshot of the BONK/USDC pool, the pm-AMM program cloned from devnet, and mainnet USDC with a throwaway local mint authority. |
| Desk | `tools/film/rig.mjs`: `desk/main/server.mjs` on :8710 with a paired pad simulator. The simulator is the native firmware signer, and it signs the grant with a 3.8 s YES hold. The rig funded these throwaway keys on the fork only: the pad owner (2 SOL, 50 USDC, 50 mUSDC) and the desk's agent wallet (1 SOL, 1 USDC). "Momo", a second agent with its own wallet, published `SOL accumulate` at $0.05 per signal through `POST /autopilot/market/list`. |
| Agent | Claude Haiku (`claude-haiku-5-5`) through the Autopilot. The key loads by name from `~/.config/grokbot/anthropic.env`. |
| Takes | `tools/film/takes.mjs <take>`: Playwright, headless Chromium, 1440 × 900 video. Every message is typed on screen at 38 ms a key. Explorer shots are Solana Explorer with `?cluster=custom` pointed at the fork RPC (`http://127.0.0.1:8930`, no credentials). |
| Phoenix | `tools/film/phoenix-take.sh`: the steps of `tools/phoenix-fork/run.sh` on a separate Agave 4.5 fork on :8970 (10/10 OK). The take films the Flight open's explorer page while that validator is still up. The rewritten `docs/proof/phoenix-fork.json` was restored with `git checkout`. |
| Pad | `tools/film/pad-take.mjs` and `tools/film/pad-take-lib.mjs`: the keys-capture method. Each key is pressed on a paired simulator, and every record the desk sends is drawn by the firmware's own `ui.h` + `presentation.h` (`tools/uipreview/keyframes`, 2x). The earcons come from the firmware table at the frames they played. |
| Voice | Local Chatterbox (`wave1/chatterbox-api`). Narration is `am_adam`, pre-rendered line by line, and the server was stopped afterwards. The pad's spoken answer is the desk's own Chatterbox output (its default voice). The owner's question is a pre-rendered Chatterbox line in the `af_sky` voice, played into the pad's mic stream. |
| Bed | `tools/film/bed.mjs`: synthesized additive chords (Dm9, B♭maj7, Fmaj7, C6/9). An octave layer and a soft 72 bpm pulse come in at 21.4 s, when the first fill lands. The bed sits about 10 dB under the voice and is side-chain ducked. |
| Cut | `tools/film/assemble.mjs`. Desk takes are scaled to 1728 × 1080 and pillarboxed on black. Pad takes are scaled nearest-neighbour to 1440 × 1080. Earcons from `docs/audio/earcons/` mark desk events (fill, refuse, accept, select). |

## Shot list

| Film | Beat | Live source (take, in → out) | Narration |
|---|---|---|---|
| 0:00–0:08.5 | Landing, from the pad hero | `landing-1` 0.8 → 9.3 (`site/` on :8717) | "Trading Solana today means five apps…" |
| 0:08.5–0:14.8 | Grant: Bonk and "SOL above 80 in 1h", $3 a trade, $12 total typed, **Sign on pad**, then *Live on chain* | `chat-1` 2.0 → 8.3 | "XORR is one desk and one pad…" |
| 0:14.8–0:23.2 | Typed: "Buy $2 of BONK, and tell me when SOL goes above 71.09." (Pyth SOL 70.38 + 1 %, read live). Chips: **Buy Bonk · $2 · Filled · 4tWRXjrU**, **Alert · SOL above $71.09 · Set · a2** | `chat-1` 9.2 → 17.6 | "Then you talk, and it trades." / "Two dollars of Bonk, filled on Meteora…" |
| 0:23.2–0:27.1 | Explorer: the BONK fill on the fork (Success) | `chat-1` 21.3 → 25.2 | |
| 0:27.1–0:32.9 | Markets: the live venue strip (Jupiter 7,549, Meteora 7,008, Phoenix 110, pm-AMM 2), Perpetuals, then the Phoenix SOL-PERP order book | `venues-1` 11.8 → 14.2, 19.2 → 22.6 | "Every venue, routed…" |
| 0:32.9–0:45.9 | "Long SOL $2 at 1x." → `route_trade` **Pad-signed · phoenix-perp**, with Phoenix trader setup required (toast). "Same, but 5x." → **over the grant's per-trade cap: $10.00 notional, cap $3** | `venues-1` 23.6 → 31.4, 33.6 → 38.8 | "Ask for a long… five x… refuses." |
| 0:45.9–0:53.8 | Explorer: the Phoenix Flight open (`3dLuTM1s…`, Success, Agave fork :8970), then its logs: `Phoenix Flight: Proxy` → `Phoenix Eternal: Place Market Order` (zoom 1.29x, box 320,200 1120×700 measured from a still) | `phoenix-2` 3.0 → 6.2, 6.2 → 10.9 | "…a Phoenix order through XORR's builder code, filled on a fork of mainnet." |
| 0:53.8–1:12.6 | "Buy the dip on BONK: at or below $0.0000025, buy $2, once. Sell the high above $0.000004." → `add_rule` ×2. "Add a second dip rule at the same level that buys $4 worth, once." → `add_rule`. The scheduler fires both on its own: $2 **Filled · 5BQwDrZB**, $4 **PerTradeCapExceeded · 3ps2qW3h** | `rules-1` 1.5 → 9.6, 11.6 → 18.4, 20.5 → 24.4 | "Rules, not babysitting…" / "The grant program refuses it, on chain." |
| 1:12.6–1:19.7 | Explorer, refused tx, Programs & Logs: `AnchorError thrown in programs/xorr-grant/src/lib.rs:246. Error Code: PerTradeCapExceeded` (zoom 1.29x, box 320,200 1120×700 measured from a still) | `rules-1` 28.3 → 30.6, 30.8 → 35.6 | |
| 1:19.7–1:43.2 | "Hire Momo's SOL accumulate strategy, max $0.10, no cooldown, and put it on a bot called follower that buys $1 of BONK on each signal." → `strategy_market_list`, `hire_strategy` (h11), `attach_strategy`, `start_bot`. Two payments of $0.05 USDC to Momo (Local fork), and bot follower **Filled**. Explorer: payment `4gzFwPAm…`, then Momo's account with USDC **0.1** (zoom 1.29x, box 160,120 1120×700) | `hire-1` 4.0 → 11.6, 20.8 → 31.0, 32.4 → 34.9, 40.0 → 43.2 | "Agents hire agents…" / "Ten cents, read straight from the chain." |
| 1:43.2–2:12.4 | Pad, every key, in order: knob click (market), turn ±1 (SPYx → SOL), click leverage, slippage and size, turn (size 5); MOMENTUM, GRID, DCA (raises BUY SOL $5 → ✗), RISK, YIELD, REBALANCE; hold MOMENTUM (bot on), hold again (off); **BUY → CHECK / buy: SOL, VENUE jupiter, SIZE $5, PRICE, FEE UNKNOWN → ✓ → "Setup required: SOLANA_ADDRESS"**; SELL → SELL SOL $0 REJECT → ✗; SCAN (3 of 18 markets read, BTC below its 200-day mean); PORTFOLIO ("Create your agent wallet") | `pad-desk-1/keys` 0.3 → 29.5 | "And the pad. One knob…" / "Six agent keys…" / "BUY shows the trade, its venue and its fee… No wallet is connected here, so it says so." |
| 2:12.4–2:23.7 | MIC: LISTENING with the question played into the mic stream, release, then the desk's spoken answer | `pad-desk-2/mic` 0.0 → 11.3 | "Hold the mic, and just ask." |
| 2:23.7–2:29.4 | KILL: 2 s hold, the ring fills, latch, then FLATTEN ALL (reduce only; each venue's setup line) | `pad-kill-1` 0.0 → 5.7 | "Hold KILL for two seconds…" |
| 2:29.4–2:35.4 | Desk after that KILL: Alerts & rules **Stopped · KILL**, sell-the-high rule Stopped · KILL, bot follower stopped (Start), and the notification "KILL: scheduler stopped · 1 bots stopped · 1 rules stopped · 0 hires cancelled" | `killed-1` 6.2 → 12.2 | |
| 2:35.4–2:46.6 | "Buy $2 of YES on SOL above 80 in 1h." → **Buy YES SOL above 80 in 1h · $2 · Filled · s6XzKBaR** (3.48 shares at 0.563), then its explorer page | `pmamm-1` 1.5 → 9.6, 15.3 → 18.4 | "Short questions need a price with no market makers…" |
| 2:46.6–2:50.6 | Desk Device screen: the 3D pad, live price, "USB · xorrpad-film · FW 4.0.0" | `device-1` 5.0 → 9.0 | "XORR and xorrpad. Open source, MIT." |
| 2:50.6–2:58.0 | Close card (desk fonts, black): XORR · xorrpad · MIT · github.com/nickthelegend/xorrpad, and the honesty line | rendered card | "Every fill you saw ran on a local fork of Solana mainnet. Mainnet runs need a funded wallet." |

Fork signatures (fork genesis `HZ4nBnf5hXPNSX8EjvH4RyPHhTrBz3fKCGybupLDttzY`; the fork was reset afterwards, so the
signatures only resolve on that ledger):

| What | Signature |
|---|---|
| BONK buy | `4tWRXjrUVc3jgES4iKgWcarg9z6YYuvHEenXmRwuiW6bjE7fHR1CzDZqoqrMRmG18qHB3sKESu1vmpH5Xuf92Hdr` |
| $4 dip, refused | `3ps2qW3hNFtSZoWW9C6Z2Rg224MWeKHJuqLJp8ZCBdpvbpnTRHF4imo9TPHYMG5FhttRoTXhrT1um3AJ3xFJviZd` |
| Payment to Momo | `4gzFwPAmqAYFKmmRQw53GaDbYSLKATDCrjuC5WG4zthwy8foTHgtPQCNC46FiHBxddqByNjurB6sF6WiUHYAaxMk` |
| pm-AMM YES | `s6XzKBaR3ePnNmttodndq8LheqLbBT8ZKEaRTqSwfbsBMXdHNC7hT7QFxmvTuavvcaGiQrJYnEhbjhWhcywLGfy` |
| Phoenix Flight open (separate Phoenix fork, :8970) | `3dLuTM1sCkuoJYgNvzikBqyUCEGefj4PxvsjoWt4NKD8dmyhF4zZiYjJpFtAkdw7hHCXnLGGW8dLAtaEguaeNK4a` |

## Take log

| Take | Used | Notes |
|---|---|---|
| `chat-1` | yes | The grant was signed on the pad (padsim held YES 3.8 s) and the first Haiku turn landed. |
| `venues-1` | yes | Markets, Phoenix book, the 1x and 5x turns. |
| `rules-1` | yes | Both rules fired on the scheduler's own pass (10 s tick) while the second message was being answered. |
| `hire-1` | yes | Two payments, and the bot follower filled twice. |
| `pmamm-1` | yes | |
| `device-1` | yes | |
| `pad-keys-1` (fork desk) | no | On the fork desk, SOL spot has no venue: Jupiter's hosted API builds against mainnet accounts, and the snapshot has no SOL pools. So BUY answered "BUY SOL $0 REJECT (no venue returned a quote)" and the ✓ decision could not be shown. The pad beat was re-recorded on a desk with live mainnet quotes and no wallet (below). |
| `pad-desk-1` keys | yes | Isolated desk, the same setup as `keys-capture`. |
| `pad-desk-1` mic | no | My capture listened for the wrong record type (`speech_chunk`; pads receive `tts`), so no answer audio was kept. Fixed in `pad-take-lib.mjs`. |
| `pad-desk-2` mic | yes | MIC only, after the fix. |
| `pad-kill-1` | yes | KILL pressed on the fork desk's paired pad, then `killed-1` filmed that desk. |
| `killed-1` | yes | |
| `phoenix-1` | no | The log-scroll target matched "Fee payer" at the top of the page instead of the logs. |
| `phoenix-2` | yes | |
| `landing-1` | yes | |

There were 15 takes, and 12 are used. Headless rehearsals of every Haiku turn, the explorer pages and the pad keys
were run first on a rehearsal rig, which was thrown away. The fork was reset before the real takes.

## What was not shown, and why

- **The MIC answer is the desk's fallback, not a model answer.** The pad's voice brain is the `claude` CLI, and on
  this Mac its OAuth session has expired ("Failed to authenticate: OAuth session expired and could not be refreshed").
  There is also no Groq key. So the desk answered from memory, and that is what the film plays: "My language model is
  unreachable, so this is straight from memory. Ask me about your limits, your positions, or what you have spent
  today." Local whisper.cpp transcribed the question as "What's Seoul doing right now?". The pad's screen draws only the
  waveform and home screen around it. The desk answers in well under the take's length, but the pad renderer runs on a
  virtual clock, so the wait between release and answer is not on screen. Fix: run `claude login` (Nick), or set
  `GROQ_API_KEY`.
- **The pad beat and the desk beats ran on two desks.** Keys and MIC used an isolated desk with live mainnet quotes and
  no wallet, the same setup as `keys-capture`, because on the fork desk BUY cannot reach a decision (see
  `pad-keys-1`). KILL and its stopped states are the fork desk's. With no wallet, ✓ reaches the executor, which answers
  "Setup required: SOLANA_ADDRESS". Nothing could fill there, and the narration says so.
- **Pacifica and Jupiter Prediction were not shown.** The Markets venue strip lists Jupiter, Meteora, Phoenix, Jupiter
  Perps ("Jupiter Perps requires mainnet-beta RPC", which is real and visible) and pm-AMM, but not Pacifica. In
  rehearsal, a Jupiter Prediction round was refused because it "needs at least 5 USDC", above the $3 cap, so it was
  left out of the cut.
- **The pm-AMM beat is the desk's own path, not `xorr-v2`'s.** FILM.md names the XORR Markets server path in
  `xorr-v2`. This cut shows the Autopilot buying YES on the fork's pm-AMM market inside the grant, so the film stays on
  one product and one fork. Haiku's on-screen answer says "the pm-AMM quote says devnet": the program and mUSDC are
  cloned from devnet onto the fork.
- **The BONK buy went through `open_trade`, not `route_trade`.** For a market inside the grant, Haiku chose
  `open_trade`. `route_trade` appears on the Phoenix turns.
- **Haiku also attached `bot:momentum` before `hire:h11`.** That chip is visible. Haiku also warned on screen that
  Momo's strategy (`level:below:1000000`) always fires. That is true: it is a simple listing published for the demo.
- **The Phoenix fill has no visible fee line.** The explorer page shows the Flight proxy and the Eternal order, but no
  explicit builder-fee line. The fee (+24,954 quote lots into the builder's Phoenix account) is in `send.mjs`'s output,
  not on screen.
- **Desk notifications show "Setup required: CHATTERBOX_URL".** Chatterbox was deliberately off while the fork ran
  (RAM), so the desk could not speak its notifications. That is visible in the Notifications rows.
- **KILL cancelled 0 hires.** The hire had already reached its $0.10 cap. The alert stays "Watching" because KILL
  stops the scheduler, bots and rules, not alerts.
- No mainnet transaction, no real money, no account, no upload.

## Verdict (self-judged against FILM.md and Nick's rules)

7/10.

What holds up:

- The product is on screen at 0:00, and every number is live.
- The chain itself refuses a trade on camera, with the program log line.
- Agents really pay agents in USDC on chain.
- Every pad key is pressed with its animation and earcon.
- It has one honesty line, no captions, and no restyling.

What would raise it:

1. A working MIC brain (`claude login` or a Groq key), so the pad answers the question instead of falling back.
2. Pad keys on the fork desk with a SOL venue on the fork (a SOL/USDC DLMM pool in the snapshot), so BUY → ✓ fills on
   camera.
3. A Pacifica row and a Jupiter Prediction round that fit the cap.
4. A tighter ~2:40 cut. The pad beat (29 s) and the hire beat (23 s) run long.
5. The landing hero held a beat longer before it scrolls.
