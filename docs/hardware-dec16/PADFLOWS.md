# PADFLOWS — every pad key, on every screen, on a local mainnet fork (Dec 16)

Each key was pressed through `tools/padsim` the way a person presses it, against a real desk (`createServer`, 127.0.0.1:8712) in
**session-wallet mode** with a **throwaway fork wallet** (a fresh `XORR_USER_DATA` every run; never the real session key).
The link is encrypted v2 over a **real serial PTY with CRC frames** (`tools/padsim/pty_bridge.py`), which is how the pad talks over USB CDC.
The pad is `FlattenPadSimulator` with the native firmware signer, tilt and flatten drivers from `firmware/build`.
Nothing external is mocked. The one seam is the MIC row: it checks the PCM where padlink hands it to the voice path.

- Fork: `tools/localfork/start.sh` with RPC on 18899, genesis `DMJiV1kuGorA7qrnDedyr7cHSYzipKYfFmTnfuGiZJKS`, mainnet snapshot slot 475540315. The fork was stopped after the run.
- Run: `node --test desk/test/padflows.fork.test.mjs` with the fork env set → **16/16 pass** (102.7 s; SURFACE audit re-run, Dec 16 07:59 UTC).
  The first run (genesis `698qMo7p…`, 76.9 s) also passed 16/16; the signatures below and `padflows-fork.json` are the re-run's.
  The Result column's timings are from run 2 and vary a little per run.
- Proof: [`padflows-fork.json`](padflows-fork.json) holds every row below plus the signatures.
- Fork fills prove the code path. They are **not** mainnet trades.

## Fork signatures (all `finalized`, `err: null`, checked again with `getSignatureStatuses`)

| Step | Venue | Signature |
|---|---|---|
| BUY SOL $2, pad YES held 850 ms | Meteora DLMM | `5Xz9h57wNbaa6xPvX7CS2TtDLhYdrNrV5FFAgGYb6MyHjQ2r2M5qyXqzVTW7nfRrsTRCxHmavurVPB7xSkcKoybA` |
| SELL SOL (capped to holdings), pad YES | Meteora DLMM | `5Lq7yqeZdVrQEJpSi9USX1pBYSxcLdpVA5CiqeZsnpCW93AMtnmdq6gkzE7PgDjm59KFmEkyU9V9kh5GUqfCVWtH` |
| BUY Bonk $2 (meme key) | Meteora DLMM | `3DuUdt3s6dx1mQQeUTeWbZ3J35CaAbAULnZyDVmABAoNbYyEjBVrwFoTw63zskNkCcGNRxZseoJ9Be9Ykz4QcDu7` |
| SELL Bonk (all held) | Meteora DLMM | `27RLseioZ6VeTrhFLxo4WxtRwYE3Tg3oPt2NMUDYToofm9HDD15Fu7q9NYLsa3GAnDmHH2525xWU7ToP1kohw5EK` |
| pm-AMM YES outcome $3 (outcome key) | pm-AMM | `2yVVeLUuVaZoyQjuxHtERHwUG8cfw9fDKsvAJVe36HPuxafjcFEYXdQGWJzwpuoRGz3KW3ypu5Td5ifMUQ5cNGHK` |
| Voice-held BUY SOL $30, then bare YES, then held YES | Meteora DLMM | `59ByS1rpsEqagrwUc42XgEoqbeKJ6Hek4uuH3Az2xAt9f6erPyJaK1CWtib7Tchu5boWhwSxRyv7RtwvXUjewQmQ` |
| Alert hit (on the Alert hit page), knob Buy $5, then YES | Meteora DLMM | `2Gfpjd2HVtxaC2t1Z87v4sUWyZFFmj2N9NS4z3XyYcfVNxaaumGKEbBbUtkbTy5KpZa9waLiVWzDpfXjPEf44xxo` |

## Key / screen → expected → result → test

Tests: `fork` = `desk/test/padflows.fork.test.mjs`; `repair` = `desk/test/padlink-repair.test.mjs` (real PTYs, no fork).

| Key | Screen | Expected | Result (run 2) | Test |
|---|---|---|---|---|
| (idle) | home | desk sends ping and status at least every 5 s on USB | 2 pings and 4 status in 11.5 s; longest silence 4.48 s (the pad drops the link at 15 s) | fork: link |
| knob turn, market mode | home | next/previous market; status follows | 36 detents across all 18 markets (17 xStocks + SOL), both ways, ending on SOL; delta 0 → "invalid market scroll" | fork: knob |
| knob turn, size mode | home | ticket size follows the knob | $3, then $2 on the next ticket | fork: buy/no, buy/yes |
| BUY | home | decision screen: BUY at the knob's size | `signal` BUY SOL $3 via meteora; headline "Buy SOL $3 · check" | fork |
| NO | decision | refuse it and go back home | `signal_state refused`; "You declined buy SOL" | fork |
| YES | home, nothing pending | "Nothing waiting" | `result ok:false "nothing pending"`, headline "Nothing waiting" **(was: no answer at all)** | repair + fork |
| YES held 850 ms | decision | fills on the fork; receipt on the pad | receipt `5Xz9h5…`, cluster `localfork` | fork |
| PORTFOLIO | home | portfolio card from the signing wallet | "Balances, no USD feed"; card has the session wallet's real fork rows (`valuation`: fork balances have no USD value) | fork |
| (positions page) | positions | the SOL just bought | pulse `positions 1`, SOL qty 0.02850888 | fork |
| SELL, then YES | home → decision | sells no more than is held; fills | SELL $2 → `5Lq7yq…` | fork |
| Bonk key → BUY → YES → SELL → YES | home | meme in hand; both legs fill | `3DuUdt…` / `27RLse…`; one knob detent back is SOL | fork |
| outcome key `pmamm:<market>:yes` → YES | home | pm-AMM YES shares fill | `2yVVeL…` | fork |
| knob + SELL (desk:prediction) | home | XORR Markets page | "Markets unavailable" + Setup detail (no fork keeper published) **(detail was "Publish the fork keeper identity"; now `Setup required: XORR_FORK_KEEPER_PUBLIC_KEY …`)** | fork |
| knob + BUY (desk:perp) | home | perp ticket, or exactly what it needs | "Quote unavailable · Jupiter Perps requires mainnet-beta RPC" (refused on the fork, as designed) | fork |
| MOMENTUM / GRID / DCA / RISK / YIELD / REBALANCE tap | home | evaluates the market in hand | "SOL -1.1% · no trigger" / "No entry to ladder from" / "Buy SOL $2 · check" (DCA raised it; NO refused it) / "No position past its stop" / "Idle USDC under buffer" / "No positions to rebalance" | fork: agents |
| MOMENTUM hold 0.7 s | home | bot on | "Momentum bot on" | fork: kill |
| SCAN (white key) | home | SCAN card; the top setup waits on ✓ | 40.3 s; "No setup in 3 markets" (15 of 18 have no fork quote); card names BTC under its 200-day mean | fork: scan |
| NO | voice-confirm page | drops the held trade; nothing sent | "Confirm buy $30 SOL?" → "Cancelled" | fork + repair |
| YES, then YES held | voice-confirm page → decision | runs the held call, and its ticket fills | "Confirmed" → signal $30 → `59ByS1…` **(was: YES only closed the page; see firmware 2)** | fork + repair |
| (alert arrives) | Alert hit page (desk page `call`) | Alert hit page with the real threshold | "SOL above $1", canBuy | fork |
| knob click Buy $5 → YES | Alert hit | proposes $5 of the alerted asset; fills | `2Gfpjd…` | fork |
| (desk BUY arrives) | portfolio card | the decision reaches the pad over the card | signal BUY SOL $2 | fork |
| MIC hold, speak, release | home | Opus frames → 16 kHz PCM at the voice path | 61 Opus packets → 39,040 PCM bytes (1.22 s, a `say` take rendered to a file, never played aloud); `finish()` called | fork: mic |
| MIC, then keys and pings while the agent answers (10 s stub turn) | home | the pad stays live during a long answer | the ping status and key answers arrive in < 1.5 s throughout the turn; a second MIC gets "Desk busy, try again"; the answer lands after 10 s; a late answer after a re-pair is dropped **(was: the turn ran inside the pad's frame chain and blocked its keys and its Wi-Fi poll; VOICE's 95 s backtest turn dropped the session)** | repair |
| MIC, no Deepgram key on the desk | home | fails loudly and says why | "Microphone unavailable" · voiceOff "Deepgram key missing" | fork: mic |
| (pad reboots) | decision | re-pairs on the same USB link in under 2 s; the decision comes back | re-paired in 10 ms (repair: 109–180 ms over PTY); the same signal re-sent. **Only with the same pairing code:** the bench build's fixed `XORR_BENCH_PAIR_CODE`. The normal build draws a new code every boot (`secure.h`), so the pad stays unpaired until that code is entered on the Link page; then it pairs in one round trip (`surface-pairing.test.mjs`). A desk restart also forgets pairings (codes are kept in memory only) | repair + fork + surface-pairing |
| YES held | decision, tilt cooldown | refused on the pad **and** by the desk, with the reason | pad refuses locally; desk `ok:false "Tilt guard: Trades per hour — 59:57 left on the pad"`, headline "Tilt guard: cooling down"; signal_state refused **(was: desk said ok:true)** | fork + repair |
| KILL hold 2 s | any | disarm, stop bots, latch; FLATTEN ALL plan | armed false, bots 0, status killed; "STOPPED: SCHEDULER, AUTOPILOT, 1 BOT, 0 RULES, 0 HIRES"; flatten plan building | fork: kill |
| any key | killed | the pad shows "Killed · Trading latched off · Rearm from the desk" (`ui.h drawKilled`) and sends no trade key; a key that still reaches the desk (simulator, older firmware) gets "Killed: re-arm first" | `result` now carries the key's id and headline over v2 **(was: no id and no headline)** | repair |
| YES held after desk re-arm | killed | latch off, armed | armed true | fork: kill |
| KILL with a voice-held trade waiting | voice confirm page | KILL drops it; YES after re-arm finds nothing | `pending()` null after KILL; the held call never ran **(was: it lived on for up to 60 s)** | `padflows-kill.test.mjs` |
| (decision arrives) | "Take this trade?" | source badge + Why row | `signal` carries `source` ("Momentum", "Autopilot", "You" for BUY/SELL pressed on the pad, or SIGNALS' display name such as "Bot dca-sol") and `reason` (the strategy's line); `why` (the gate) is kept for older firmware | repair + `pad-headline.test.mjs` |
| (automatic trade fills) | any | AUTOPILOT notice for 6 s, never over a decision: "Bought SOL · $5.00" with "source · venue" under it (not sent: "Not sent: Buy SOL · $5.00" and the reason); the desktop mirror draws the same notice since Dec 16 (`pad-mirror.test.mjs`) | `padlink.autoTrade(info)` sends `{type:"auto_trade", signalId, state, side, symbol, sizeUsd, venue, source, reason}` to every verified pad. It accepts a signals entry or the plain fields, and a record missing side, symbol or size is refused | repair |
| (agent call raised) | "Take this trade?" | the agent named, its reason on one line | `agentCall()` signal carries `source` "Momentum call" (badge-sized, ≤ 15 chars) and `reason` "+3.1% over 24h"; the old internal `agent-call` id never showed | pad-agent-call |
| PORTFOLIO (Autopilot page), no grant open | autopilot | the session Autopilot's real state | `mode:"session"`: On duty / Off / Setup required, last fill ("Bought SOL $5"), today's spend against its daily cap ($5 of $25), its limits; the preflight as the headline plus two lines under the meter (`ui.h` Autopilot page; it has no Detail button, so longer preflight text is cut to fit) **(was: "Asleep: no grant")** | pad-hardware |
| AUTOPILOT key / page resume and pause, no grant open | autopilot | toggles the session Autopilot through its own `start()`/`stop()` | refused start answers `ok:false` with `start()`'s message unchanged ("Setup required: wallet mode \"session\" …; Setup required: ANTHROPIC_API_KEY …"); set up: "Autopilot on" / "Autopilot off"; KILL stops it | pad-hardware |

## What was broken (evidence: `films/xorrpad-dec15/hw/desk-debug.log`, Dec 15)

1. **The CALL page read "invalid pad view" (88 times).** The firmware mirrors `deskPage "call"`, which the desk did not allow, and the error came back as a key result on screen. The desk now allows `call`. Telemetry refusals (`pad_view`, `tilt_state`, `earcon`) are logged and never sent to the pad.
2. **"Desk offline · Nothing will execute" while the desk was up.** There were 6 v2 hellos on verified sessions:
   - 2 were panic reboots (reset reason 4, with coredumps);
   - 4 were link resets with no reboot (uptime 83–138 s).

   The wrapper dropped the port and the pad waited for its next 5 s hello. Now `PadLink.sessionLost()` re-pairs in place on the same transport: same identity, fresh nonce, pinned keys. It also refuses any signing request in flight. A replayed or foreign hello cannot tear the session down. The heartbeat itself was fine: `maintain()` already pings and sends status every 5 s on every verified transport, USB included (measured above).
3. **YES with nothing on screen got no answer, and YES could not confirm a voice-held trade.** The desk now answers a bare YES/NO (no signalId) through `answerHeldKey` (from VOICE's `voice-confirm.mjs`). Otherwise the pad hears "Nothing waiting".
4. **A YES the desk refused read as success.** The tilt guard or the clock moved the decision, and the pad still got `ok:true` with no reason. It is now `ok:false` with the reason.
5. **KILL left a voice-held trade alive for up to 60 s,** so a fast re-arm plus YES could run a trade asked for before KILL. KILL now drops it.

## Test runs (Dec 16; only the files that cover these changes)

| File | Result |
|---|---|
| `padflows.fork.test.mjs` (local fork) | 16/16 |
| `padlink-repair.test.mjs` | 7/7 |
| `padflows-kill.test.mjs` | 1/1 |
| `pad-headline.test.mjs` | 8/8 |
| `padlink.test.mjs` | 8 pass, 3 skipped (fork/live) |
| `pad-v2.test.mjs` | 23/23 |
| `pad-v2-robust.test.mjs` | 6/6 |
| `pad-signer.test.mjs` | 5/5 |
| `padlink-voice-deadline.test.mjs` | 2/2 |
| `pad-v2.e2e.test.mjs` | 7/7 on the first pass. Later runs: EADDRINUSE, because another worker's process holds its hard-coded ports 8719/8729 |
| `pad-keys.test.mjs` | 4/4 on the first pass. Later runs: EADDRINUSE on its port 8716, held by another worker's process |
| `pad-mirror`, `pad-tilt` (1 test), `pad-flatten` F4 | not runnable: Playwright's `chromium_headless_shell-1254` is not installed (`npx playwright install chromium`). F4's key assertions run before the browser step, and they passed |

## Firmware bugs (FIRMWARE owns `firmware/**`; not edited here)

FIRMWARE reports that 1 and 2 are fixed: YES/NO are now sent from every confirm and notification page, and bare when nothing is shown. The desk's side of that is tested: a bare YES/NO gets "Nothing waiting" or answers the held voice trade, and never crashes. They have not been checked on hardware yet.

1. `xorrpad.ino:340` `sendLinkedKey`: `if(action=="yes" && !presentationConfirmationVisible(pad))return true;` drops YES when no decision is shown. It should send `{type:"key",id,action:"yes",edge:"down"}` with no signalId, and do the same for NO. The desk then answers "Nothing waiting" or confirms/cancels the voice-held trade.
2. `xorrpad.ino:506`: `if(pad.deskPage.length()) {pad.deskPage="";…return;}` makes YES/NO close the voice-confirm `market_tools` page ("Confirm buy $30 SOL?") instead of answering it. Treat it like the CALL page: on `market_tools` with a voice-confirm context, YES/NO should send the bare key from (1).
3. `link.h:222`: `(i == USB && !Serial)` resets the USB session on a momentary HWCDC disconnect. Four Dec 15 resets had no reboot. Debounce it, for example by requiring `!Serial` for ≥ 2 s.
4. `link.h` tick: after the desk restarts, the pad keeps an established session it cannot use until `_seen` reaches 15 s. It should re-hello on a plaintext desk `pair`/v1 frame, or after N frames it cannot open.
5. Panic reboots (reset reason 4): four coredumps are in `~/Library/Application Support/xorr-pad-desktop/crashes/esp32-408eb5d4db1c-*.coredump` (Dec 16 00:21–00:30). Decode them with `esp-coredump info_corefile -t raw -c <dump> firmware/build/xorrpad.ino.elf`.
6. `telnet.h:73` `logf`: `Serial.print(buf)` writes debug text onto the same USB CDC as the CRC frames in non-release builds. A line printed mid-frame breaks that frame's CRC.

## Not done on the fork (honest gaps)

- Perps and the XORR Markets prediction page only reach their Setup/refusal pages. Jupiter Perps needs mainnet-beta, and the fork has no published keeper.
- The MIC → Deepgram → answer path needs `DEEPGRAM_API_KEY`. The test proves PCM reaches the voice path and that the missing key fails loudly.
- No physical-pad run: the pad stayed unplugged, per the Dec 16 rules.
