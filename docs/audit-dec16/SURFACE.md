# SURFACE audit: routes, keys, pages, screens, pairing, desktop app, site, hosted pad (Dec 16)

Auditor: SURFACE. Rules: `grokbot/specs/xorrpad-dec16-audit-rules.md`. Nothing committed; every change is in the
working tree. The pad stayed unplugged: compile only, never uploaded. No mainnet transaction. One local mainnet fork
(RPC 18899, genesis `DMJiV1kuGorA7qrnDedyr7cHSYzipKYfFmTnfuGiZJKS`, mainnet snapshot slot 475540315, pid 73068), stopped
after the proofs.

**Counts:** 47 claims. PASS 17 · FIXED 16 · DOC 11 · NEEDS NICK 1 · FALSE 2.

## Ledger

| # | Claim (short quote) | Where (file:line) | Code | How I ran it | Result | Evidence |
|---|---|---|---|---|---|---|
| 1 | "Electron starts the backend on port 8710 … Enter the pad token" | README.md:672 | `desk/main/electron.mjs:32`, `server.mjs:99` (`HOST` 0.0.0.0) | read; `node --test test/surface-auth.test.mjs` | FIXED | With no saved token the Electron desk used the well-known `xorrpad-dev` on a backend bound to 0.0.0.0, so anyone on the LAN had every authenticated route. Now `padToken()` (credentials.mjs) saves a random 32-hex token. Test: 2/2 pass; `electron.mjs` no longer contains `xorrpad-dev` |
| 2 | `/setup` "is only reachable from the machine running the app" | server.mjs:~893 | `/setup` GET/POST (open, returns the token in force) | raw HTTP with a rebound `Host` | FIXED | DNS rebinding passed the old check: `remoteAddress` 127.0.0.1, and Origin matched the attacker's own Host, so POST answered with the pad token. Now the Host must be loopback. `Host: evil.example:port` gives 403 for GET and POST and no token in the body; 127.0.0.1 and localhost give 200 (surface-auth 2/2; agent.http 1/1) |
| 3 | "use a private, unique pad token before making the backend remotely reachable" | README.md:651 | `server.mjs:99` `HOST = process.env.HOST \|\| "0.0.0.0"` | read | DOC | The backend is on the LAN from the start. Replacement: "The backend listens on the LAN (0.0.0.0) by default so Wi-Fi pads can reach it; XOR Desktop generates a random pad token on first start. Set `HOST=127.0.0.1` for a USB-only desk, and never reuse a token." |
| 4 | Every route is authenticated (pad token, local-only or signed) | server.mjs:437–444 (`open` list) | `ROUTE_METHODS` (exported for the sweep) + pattern routes | `test/surface-routes.fork.test.mjs` on 8712 with the v2 pad simulator paired from 8713, on the fork | PASS | 178 routes: every non-open route answered 401 without a token; 20 open paths never 401; the 5 `/guest/api/*` paths answer 401 from the guest-pass gate ("This demo link is not valid on this desk"); token-less v1 `/padlink` is 401 |
| 5 | A known path with the wrong verb is 405, not 404 | server.mjs:449–466 | `allowedMethods` | same sweep | PASS | Every one of the 178 answered 405 with an `Allow` header |
| 6 | No 500, no stack trace, honest Setup-required states | rules; server.mjs catch at ~1396 | all handlers | same sweep, hermetic (no keys) | FIXED | First pass: 2 requests hung (#7, #8), 0 × 500, 0 stack traces. After the fixes, 0 problems: 98 × 200, 58 × 400, 17 × 503 (all "Setup required: …" except #12), 11 × 404, 0 × 500 |
| 7 | Guest owner route `POST /guest/passes/revoke` | guest-routes.mjs:63 | `passes.revoke` threw before the server's try | sweep; `test/surface-hangs.test.mjs` | FIXED | Unknown id: the request never answered (45 s timeout) and the rejection went unhandled. Now 404 "no such guest pass" in < 3 s; a bad new pass gives 400 (surface-hangs 3/3) |
| 8 | `GET /pad/price-alerts` reads the pad's alerts | padlink.mjs:896 | `waitSession` 120 s | sweep; surface-hangs | FIXED | A pad that does not answer held the session slot, and so every signature, for 120 s, then said "pad signing timed out; debit may remain reserved". Now 15 s, "the pad did not answer the price-alerts request in 15 s", and the slot is freed (15.0 s measured) |
| 9 | No secret in any response | rules | all routes | sweep pass 2 with the real Anthropic, Deepgram, CoinGecko and Solana-RPC keys loaded (GET only) | PASS | 0 matches for the pad token, any `*KEY*`/`*TOKEN*` value, the keyed RPC URL and its parts, `sk-ant-`, PEM, 64-byte arrays and `secretKey`/`mnemonic` fields. `/padqr` returns the token by design, only to a caller that already sent it |
| 10 | `/events` WebSocket is authenticated | signals.mjs:119–131 | `attachEvents` | sweep | PASS | No token: refused (401). Subprotocols `xorrpad` + `pad-token.<token>`: open, snapshot sent |
| 11 | "Blinks: `GET/POST /api/actions/trade` … any wallet signs its own transaction (`/actions.json` included)" | README.md:475–476 | actions.mjs | sweep; `test/surface-actions.test.mjs` | FIXED | Routes answer as documented (`/actions.json` 200; a GET with no venue gives 400 "venue must be pmamm or meteora"). Added: the built transaction now passes `assertVenuePrograms` before it leaves the desk; a slipped-in Approve or Transfer is refused (1/1) |
| 12 | Agent wallet missing state | agent-wallet.mjs:7 (via server.mjs:740) | 503 "Create your agent wallet in XOR Desktop" | sweep | PASS | Honest and actionable, but without the "Setup required:" prefix. The app (`AgentWallet.jsx:6`), 4 tests and the pad's portfolio page match the exact string. See requests |
| 13 | `/backtest/history`, abilities scan and the MARKET key read the bots' pools | server.mjs:188, :819; pad-keys.mjs:82 (AGENTS request) | `MostTradedHistory` | `test/surface-history.live.test.mjs`; backtest.http on 8712 | FIXED | ETH → "WETH / SOL · Orca", BTC → "cbBTC / USDC · Orca", JUP → "JUP / SOL · Orca" (live, 1/1); backtest.http 2/2, pad-keys 4/4, pad-headline 8/8, pad-portfolio-summary 3/3, pad-agent-call 1/1 |
| 14 | "In-place re-pair (10–180 ms)" | README.md:29 (fix column) | padlink.mjs `pair`/`sessionLost`; firmware `secure.h` | `test/surface-pairing.test.mjs` (desk 8712, `PadSimulatorV2` 8713, `POST /pad/pair`) | DOC | True for a link reset and for a reboot that keeps its code (5–11 ms). Normal firmware draws a new code every boot, and the desk keeps codes in memory only. A new-code reboot stays unpaired until the code is entered, then pairs about 1.5 s later; a desk restart pairs 6–9 ms after the code. Replacement: "In-place re-pair (10–180 ms) after a link reset; after a pad reboot (new code each boot) or a desk restart, enter the pad's code on the Link page once, then it pairs in one round trip." |
| 15 | v2 pairing: right code pairs, wrong code never does, only public identity leaves the pad | firmware secure.h; padlink.mjs | `/pad/pair` | surface-pairing | PASS | 8/8: no/wrong token 401; malformed or foreign 400; a wrong 6-digit code never verifies (2.5 s); right code: encrypted keymap, `devicePublicKey` matches; `/desk/link` never contains the code |
| 16 | "(pad reboots) re-pairs … in under 2 s" | PADFLOWS.md:57 | — | surface-pairing | DOC | Applied in my file: only with the same code (bench `XORR_BENCH_PAIR_CODE`); the normal build needs the new code on the Link page |
| 17 | Every pad key on every page (PADFLOWS rows) | PADFLOWS.md:30–67 | tools/padsim, padlink, firmware drivers | fork env, desk 8712: padflows.fork, padflows-kill, padlink-repair, pad-hardware, pad-v2, padlink-voice-deadline, padlink, pad-signer, pad-v2.e2e | PASS | 16/16, 1/1, 8/8, 2/2, 23/23, 2/2, 9/11 (2 skipped: funded devnet wallet, Deepgram speaker), 5/5, 7/7. Fork fills, all `finalized`, `err null` (`getSignatureStatuses`): `5Xz9h57w…`, `5Lq7yqeZ…`, `3DuUdt3s…`, `27RLseio…`, `2yVVeLUu…`, `59ByS1rp…`, `2Gfpjd2H…` (full in `docs/hardware-dec16/padflows-fork.json`) |
| 18 | "any key · killed · 'Killed: re-arm first'" | PADFLOWS.md:60 | ui.h:671–693 `drawKilled` | read | DOC | Applied: the pad shows "Killed · Trading latched off · Rearm from the desk" and sends no trade key; "Killed: re-arm first" is the desk's answer to a key that still reaches it |
| 19 | "CALL page" | PADFLOWS.md:24, :51 | ui.h (Alert hit) | read | DOC | Applied: "Alert hit page (desk page `call`)" |
| 20 | "'Autopilot bought $5 SOL' notice" | PADFLOWS.md:64 | desk-answer.h `autoNotice`; xorrpad.ino:363–370 | firmware vectors; pad-mirror | DOC | Applied: AUTOPILOT, "Bought SOL · $5.00", "source · venue" (failed: "Not sent: Buy SOL · $5.00" and the reason); 6 s; never over a decision |
| 21 | "the pad shows 'Autopilot bought $2 SOL: …' for each fill" | README.md:458–459 | same | same | DOC | Replacement: "the pad shows an AUTOPILOT notice for each fill ("Bought SOL · $2.00", then who and where) for 6 s" |
| 22 | Autopilot page shows "the module's preflight lines word for word" | PADFLOWS.md:66 | ui.h:1030–1044 | read | DOC | Applied: headline plus two lines under the meter; no Detail button on that page, so longer text is cut |
| 23 | "Hold the knob and tap BUY for perps or SELL for prediction … knob + SCAN" | README.md:394–395 | knob.h; config.h:96 | read; padflows (simulated knob) | DOC | The pictured prototype has no encoder (README.md:365). Replacement: "With the knob fitted, hold it and tap BUY for perps or SELL for prediction (knob + SCAN where SELL is faulty). The pictured prototype has no encoder yet, so these combinations are proven in the simulator only." |
| 24 | "first boot/hold MIC at boot opens `xorr-pad-setup`" | README.md:701 | config.h:50–53 (`TALK_ROW 0`, `TALK_COL 2`, "mic key's RAW matrix position (K13, mirrored → row0/col2)") vs firmware/README.md:95 ("K1 mic" at row 0, col 0) | read | NEEDS NICK | The two docs name different keys and only the board can settle it. Nick: power the pad while holding MIC; if the portal does not open, hold the key at raw row 0 / col 2 and tell us which one opened `xorr-pad-setup` |
| 25 | "Use the desk Pad page to save/push the full 14-key map; MIC, KILL and confirm/refuse cells stay protected" | README.md:707 | padlink.mjs `setKeymap` | padlink.test, pad-keys | PASS | "keymap validation preserves all measured controls and every cell" ✔; pad-keys 4/4 |
| 26 | "The Link page shows transport, version and setup state" | README.md:708 | padlink `snapshot` | surface-pairing | PASS | `/desk/link` devices carry transport, `secure`, `devicePublicKey`; pending pads by public identity only |
| 27 | "The pad's real screens, rendered by the firmware's own UI code" | README.md:387–388 | ui.h → `firmware-screen.wasm` | rebuilt the wasm from source (EMSDK); pad-mirror | PASS | Rebuild byte-identical to `desk/app/public/firmware-screen.{wasm,js}`; native `ui.h` vs wasm parity 19/19 |
| 28 | The desk mirror draws what the pad draws | FIRMWARE.md:257–261 | screen.mjs `firmwareFields`; padlink `screenSent` | pad-mirror | FIXED | The mirror never drew the Autopilot notice: padlink did not keep `auto_trade` for it and `firmwareFields` had no notice fields. Now ported (`autoNotice`) with the firmware vectors; expires at 6 s. 2 new tests; 19/19 |
| 29 | Every screen the README promises exists in the firmware | README.md:387; FIRMWARE.md §3 | ui.h, xorrpad.ino | read of ui.h draw paths against the README/FIRMWARE lists | PASS | All present. Note: the Limits page status bar is hard-coded "Local fork" (ui.h:1017); true today, wrong once a mainnet grant ships |
| 30 | Firmware compiles (USB-only and Wi-Fi/BLE) | FIRMWARE.md:193–207 | firmware/xorrpad | arduino-cli, FQBN from FIRMWARE.md, compile only | PASS | Before the fix both `.bin` were byte-identical to the documented builds. After the fix: USB `$H/build-dec16-surface-usb` 2,394,912 B (sketch 2,394,762 B, 76 %, RAM 63,124 B, sha `9495e08f24421ee3`); Wi-Fi/BLE `$H/build-dec16-surface-wifi` 2,559,472 B (sketch 2,559,318 B, 81 %, RAM 71,196 B, sha `37d285dcaf34778d`); "USB link only" only in the USB image |
| 31 | `firmware/test/run.sh` | FIRMWARE.md:213 | native tests | `firmware/test/run.sh` | PASS | 365 cases, 7,068 assertions, 0 failed; mirror-view 48 checks passed |
| 32 | Clear signing shows the real destination of a Jupiter swap | README.md:336 ("clear signing on the pad's own screen") | logic/solana.h `decode` (SIGNING finding) | 3 new doctest cases; negative build on the committed decoder | FIXED | `route` (IDL slot 4) and `route_v2` (slot 7) `destination_token_account` overrides were shown as known with a false "to". Now unknown → blind consent. On the committed decoder the new cases fail 3/3; with the fix they pass 3/3. Both real captured routes keep slot 4 = program id and stay known |
| 33 | An SPL approval is shown as a one-off amount | logic/solana.h:174 | tag 4 | same | FIXED | Now unknown (blind) with "delegate can move these tokens later" |
| 34 | 17 desktop-app browser tests | brief | desk/app, padlink, padsim | one file at a time, Chromium installed | FIXED | 17/17 now. price-chart 1/1, portfolio-screen 2/2, model3d 6/6, pad-mirror 19/19, app-v3-routes 6/6, app-d4 3/3, pad-tilt 4/4, pad-scan 4/4, pad-predict 4/4, pad-perps 7/7, pad-journal 3/3, pad-flatten 5/5, pad-earcons 3/3, pad-ambient 3/3, app-agent-wallet 1/1, firmware-v4-release 1/1, desk-tilt 5/5 |
| 35 | `price-chart.test.mjs` must fail fast, not hang | brief | test | launch with a missing browser | FIXED | `chromium.launch` sat outside `try`, so a failed launch left the HTTP server open (still running after 50 s). Now it fails in < 1 s; 1/1 with Chromium |
| 36 | desk-tilt F10 "native expiry restores the existing gates" | desk/test/desk-tilt.test.mjs:134 | tools/padsim/tilt.mjs `reportTilt` | 3 reruns, then debug | FIXED | Flaky (failed 2 of 3). The test moved the native tilt clock forward (`now+3601`), but the simulator's next report used the host clock, so the native guard saw time go backwards and reported "Setup required: UTC time"; the desk then held the guard ("unknown"). The simulator now keeps the test's clock offset (`tiltClock`), as a real pad's RTC would. 3/3 then 5/5 |
| 37 | firmware-v4-release shows the Predict page | desk/test/firmware-v4-release.test.mjs:72 | padlink `predictPulse` (25 s bound) | rerun | FIXED | Public devnet answered `/pm/markets` in 22–28 s and the test waited 10 s. It now waits out the desk's own 25 s bound (30 s); 1/1 |
| 38 | "missing voice setup never installs fake capability" | desk/test/desktop-v2.http.test.mjs | voice setup | rerun | FIXED | Got 200 because the test read the real `~/.config/grokbot/deepgram.env`. Now hermetic (own Credentials dir, env cleared, port 0); the assertion is stricter (`^Setup required: DEEPGRAM_API_KEY$`); 6/6 |
| 39 | Venue list (aggregate) | desk/test/aggregate.http.test.mjs | aggregate.mjs | rerun | FIXED | Root cause: the test was stale. Commit 667e07c added the list-only venues `pacifica` and `jupiter-prediction`. The test now expects 7 venues and asserts which are list-only; hermetic; 1/1 |
| 40 | "14 keys + rotary knob" | site/index.html:252 | config.h:96 (optional encoder) | read | FALSE | Replaced: "14 keys · optional knob (not on this prototype)" |
| 41 | "Does the pad hold my wallet keys? The pad sends intent to the desk…" | site/index.html:380–386 | session-sign.h:30; venue-owner.h:14, :59 (on-pad Ed25519 keys) | read | FALSE | Replaced: "Yes, its own. The pad keeps a policy-limited session key and a venue key in its flash and signs on its own screen after you hold YES. Your main wallet stays in your phone wallet, which signs everything else. …" |
| 42 | "The caps live on Solana … See every refusal on chain" | site/index.html:221–227 (coordinator / AGENTS) | programs/xorr-grant; MAINNET.md | read | DOC | Applied: "Today the grant program runs on a local mainnet fork; it is not deployed on mainnet yet. The session Autopilot runs without a grant." Link: "See every refusal on a local mainnet fork" |
| 43 | Site copy: release note, companion and pre-order notes | site/index.html:44, :268, :334–337, :406–409; site/README.md:149, :159 | — | read; `npm run build`; `npm test` | DOC | Applied: "v1 is open source (MIT). Hand-wired prototype shown. Manufacturing comes next."; "XOR desktop (Electron) · phone app: integration contract only"; the visitor-facing "Nick must publish … PREORDER_TERMS_URL" notes became plain "not published yet" text; added the `desk-autopilot.webp` asset line; the dead `docs.solanapay.com` link now points to `solana.com/docs/tools/solana-pay`. Build ok; 14/14 |
| 44 | Site waitlist and reservations fail honestly until configured | site/server/preorder.js:53–67 | API | `npm test` | PASS | 14/14; "Setup required: published HTTPS PREORDER_TERMS_URL"; the button reads "Pre-orders open soon" |
| 45 | Hosted web pad: "It has no wallet and no signing key, so a trade ends at a real quote and a ticket" | https://xor-live.201-18-198-162.sslip.io/pad | apps (VPS, read-only) | Playwright, audio muted, every key pressed | PASS | YES with nothing waiting: "Nothing to sign…"; BUY: real Jupiter/Meteora quote, then YES: "This web pad can't sign: it has no wallet"; NO: "Ticket dropped. Nothing was signed."; 6 agent keys explain the real-pad behaviour; SCAN reads 40 pools; PORTFOLIO "has no wallet"; KILL "Nothing was trading"; MIC (no mic) "Microphone blocked…"; 0 console errors |
| 46 | xorr.finance/pad: "Live captures of the pad's firmware … Fills are fork transactions, not mainnet trades" | https://xorr.finance/pad | — | Playwright scroll; each link and asset fetched | PASS | 0 console errors, 0 broken images; 23 links and media answer 206/200 (launch.mp4, 12 screens, release v1.0.1, GitHub). It is a product page with no keys; the interactive pad is #45 |
| 47 | `/venues` health | aggregate.mjs / chains/meteora.mjs | venue health | sweep, aggregate.http | PASS | Answered (10.9 s in the sweep; aggregate.http 1/1 on the final run). Earlier today Meteora timed out at 25 s: it pages every USDC pool. See requests |

## Route table (178 routes, desk 127.0.0.1:8712, v2 pad simulator paired from 8713, local mainnet fork 18899)

Columns: no token = status without a token ("open" marks paths served without the pad token); wrong verb = a
verb the table does not list; with token = each listed verb, a GET with no query or a POST of `{}`, hermetic (no
keys); real keys = GET with the real Anthropic, Deepgram, CoinGecko and Solana-RPC keys loaded (pass 2). Times over
5 s are shown. Raw results: `/private/tmp/claude-501/s/958497572622/scratchpad/surface/routes-pass1.json` and `routes-pass2.json` (scratch; regenerate with `SURFACE_ROUTES_OUT=<file> node --test test/surface-routes.fork.test.mjs`).

| # | Path | Verbs | No token | Wrong verb | With token (hermetic, fork) | With real keys (GET) |
|---|---|---|---|---|---|---|
| 1 | `/classic` | GET | 200 (open) | PUT 405 | GET 200: <!doctype html><html lang="en"><meta charset="utf-8"><title> | GET 200: <!doctype html><html lang="en"><meta charset="utf-8"><title> |
| 2 | `/backtest` | GET POST | 401 | PUT 405 | GET 200: strategies,venues,resolutions,historySource,defaults,rules<br>POST 400: invalid symbol | GET 200: strategies,venues,resolutions,historySource,defaults,rules |
| 3 | `/backtest/history` | GET | 401 | PUT 405 | GET 400: invalid symbol | GET 400: invalid symbol |
| 4 | `/backtest/predict` | POST | 401 | PUT 405 | POST 400: invalid symbol | — |
| 5 | `/desk/connection` | GET | 401 | PUT 405 | GET 200: host,tailscale,firmware | GET 200: host,tailscale,firmware |
| 6 | `/desk/discover` | POST | 401 | PUT 405 | POST 200: tiltGate,crew,observedAt,options,pairing,devices | — |
| 7 | `/desk/profiles` | GET POST | 401 | PUT 405 | GET 200: active,profiles<br>POST 400: invalid profile | GET 200: active,profiles |
| 8 | `/desk/status` | GET | 401 | PUT 405 | GET 200: observedAt,pollAfterMs,devices,rpc,wallet,spentTodayUsd | GET 200: observedAt,pollAfterMs,devices,rpc,wallet,spentTodayUsd |
| 9 | `/desk/link` | GET | 401 | PUT 405 | GET 200: tiltGate,crew,observedAt,options,pairing,devices | GET 200: tiltGate,crew,observedAt,options,pairing,devices |
| 10 | `/pad/keymap` | GET POST | 401 | PUT 405 | GET 200: revision,keys<br>POST 400: invalid keymap | GET 200: revision,keys |
| 11 | `/signals` | GET POST | 401 | PUT 405 | GET 200: signals<br>POST 200: signal,verdict,routing,signalId,signalState | GET 200: signals |
| 12 | `/session-wallet` | GET POST | 401 | PUT 405 | GET 503: Setup required: create or import a session wallet<br>POST 200: publicKey | GET 503: Setup required: create or import a session wallet |
| 13 | `/agent-wallet` | GET POST | 401 | PUT 405 | GET 503: Create your agent wallet in XOR Desktop<br>POST 400: Use {action:"create"} or {action:"fund"} | GET 503: Create your agent wallet in XOR Desktop |
| 14 | `/wallet/mode` | GET POST | 401 | PUT 405 | GET 200: mode<br>POST 400: wallet mode must be phone, session or pad | GET 200: mode |
| 15 | `/permissions` | GET POST | 401 | PUT 405 | GET 200: autoAccept,maxTradeUsd,maxDayUsd,maxLeverage,maxOpenPositions,marke…<br>POST 200: autoAccept,maxTradeUsd,maxDayUsd,maxLeverage,maxOpenPositions,marke… | GET 200: autoAccept,maxTradeUsd,maxDayUsd,maxLeverage,maxOpenPositions,marke… |
| 16 | `/events` | GET | 401 | PUT 405 | GET 426: use WebSocket at /events | GET 426: use WebSocket at /events |
| 17 | `/pad/journal` | GET | 401 | PUT 405 | GET 200: Setup required: connect a verified v4 pad and wait for journal sync | GET 200: Setup required: connect a verified v4 pad and wait for journal sync |
| 18 | `/pad/perps` | GET | 401 | PUT 405 | GET 200: phoenix: Setup required: position feed unavailable or public author… | GET 200: phoenix: Setup required: position feed unavailable or public author… |
| 19 | `/pad/crew` | GET POST | 401 | PUT 405 | GET 200: policy,rounds<br>POST 200: enabled,aboveUsd,required,members | GET 200: policy,rounds |
| 20 | `/pad/price-alerts` | GET POST | 401 | PUT 405 | GET 400 (15.0 s): the pad did not answer the price-alerts request in 15 s<br>POST 400 (15.0 s): the pad did not answer the price-alerts request in 15 s | GET 400 (15.0 s): the pad did not answer the price-alerts request in 15 s |
| 21 | `/pad/abilities` | GET POST | 401 | PUT 405 | GET 400 (15.0 s): Ability response timeout; reconnect and check pad status<br>POST 400: Choose developer, install or remove | GET 400 (15.0 s): Ability response timeout; reconnect and check pad status |
| 22 | `/pad/session` | GET POST | 401 | PUT 405 | GET 400: pad busy reviewing a transaction<br>POST 400: pad busy reviewing a transaction | GET 400: pad busy reviewing a transaction |
| 23 | `/pad/venue-owner` | GET | 401 | PUT 405 | GET 400: pad busy reviewing a transaction | GET 400: pad busy reviewing a transaction |
| 24 | `/pad/venue-owner/return` | POST | 401 | PUT 405 | POST 400: Mainnet signing disabled: start the desk with XORR_ALLOW_MAINNET=I_… | — |
| 25 | `/pad/perp-ticket` | POST | 401 | PUT 405 | POST 409: Say long or short | — |
| 26 | `/pad/perp-triggers` | GET POST | 401 | PUT 405 | GET 200: armed<br>POST 400: Say long or short | GET 200: armed |
| 27 | `/pad/perp-positions` | GET | 401 | PUT 405 | GET 400: pad busy reviewing a transaction | GET 400: pad busy reviewing a transaction |
| 28 | `/pad/clear-sign` | POST | 401 | PUT 405 | POST 400: pad busy reviewing a transaction | — |
| 29 | `/pad/options` | GET POST | 401 | PUT 405 | GET 200: legacyV1,allowBlindSigning,holdThreshold,liqGuardPct,tiltGuard,sounds<br>POST 200: legacyV1,allowBlindSigning,holdThreshold,liqGuardPct,tiltGuard,sounds | GET 200: legacyV1,allowBlindSigning,holdThreshold,liqGuardPct,tiltGuard,sounds |
| 30 | `/pad/pair` | POST | 401 | PUT 405 | POST 400: scan device QR and enter its current code | — |
| 31 | `/pad/rearm` | POST | 401 | PUT 405 | POST 400: connect the paired pad | — |
| 32 | `/pad/profiles` | GET POST | 401 | PUT 405 | GET 200: [0 items]<br>POST 400: one to eight profiles required | GET 200: [0 items] |
| 33 | `/pad/profile` | POST | 401 | PUT 405 | POST 400: invalid profile selection | — |
| 34 | `/pad/ota-channel` | GET POST | 401 | PUT 405 | GET 400: Pad is busy<br>POST 400: Pad is busy | GET 400: Pad is busy |
| 35 | `/pad/manifest` | POST | 401 | PUT 405 | POST 400: invalid OTA manifest | — |
| 36 | `/pad/ota` | POST | 401 | PUT 405 | POST 400: Select an app.bin under 3 MB | — |
| 37 | `/spot/quotes` | GET | 401 | PUT 405 | GET 400: choose 1–12 spot symbols | GET 400: choose 1–12 spot symbols |
| 38 | `/propose` | POST | 401 | PUT 405 | POST 200: signal,verdict,routing,signalId,signalState | — |
| 39 | `/route` | GET | 401 | PUT 405 | GET 400: kind must be spot, perp or predict | GET 400: kind must be spot, perp or predict |
| 40 | `/venues` | GET | 401 | PUT 405 | GET 200 (10.9 s): venues | GET 200 (9.7 s): venues |
| 41 | `/hedge` | GET | 401 | PUT 405 | GET 503: Setup required: PHOENIX_AUTHORITY (registered, funded Phoenix trade… | GET 503: Setup required: PHOENIX_AUTHORITY (registered, funded Phoenix trade… |
| 42 | `/perps/markets` | GET | 401 | PUT 405 | GET 200: markets,cluster,mode,pollAfterMs | GET 200: markets,cluster,mode,pollAfterMs |
| 43 | `/perps/quote` | GET | 401 | PUT 405 | GET 400: side must be "long" or "short" | GET 400: side must be "long" or "short" |
| 44 | `/perps/positions` | GET | 401 | PUT 405 | GET 503: Setup required: PHOENIX_AUTHORITY (registered, funded Phoenix trade… | GET 503: Setup required: PHOENIX_AUTHORITY (registered, funded Phoenix trade… |
| 45 | `/perps/open` | POST | 401 | PUT 405 | POST 503: Setup required: PHOENIX_AUTHORITY (registered, funded Phoenix trade… | — |
| 46 | `/perps/close` | POST | 401 | PUT 405 | POST 503: Setup required: PHOENIX_AUTHORITY (registered, funded Phoenix trade… | — |
| 47 | `/pm/stats` | GET | 401 | PUT 405 | GET 200: creator,cluster,source,complete,markets,uniqueTraderWallets | GET 200: creator,cluster,source,complete,markets,uniqueTraderWallets |
| 48 | `/pm/resolutions` | GET | 401 | PUT 405 | GET 200: creator,cluster,source,resolutions | GET 200: creator,cluster,source,resolutions |
| 49 | `/pm/ours` | GET | 401 | PUT 405 | GET 200: creator,cluster,source,markets,pollAfterMs | GET 200: creator,cluster,source,markets,pollAfterMs |
| 50 | `/pm/markets` | GET | 401 | PUT 405 | GET 200: markets,cluster,pollAfterMs | GET 200: markets,cluster,pollAfterMs |
| 51 | `/pm/quote` | GET | 401 | PUT 405 | GET 400: side must be "yes" or "no" | GET 400: side must be "yes" or "no" |
| 52 | `/pm/positions` | GET | 401 | PUT 405 | GET 503: Setup required: SOLANA_ADDRESS | GET 503: Setup required: SOLANA_ADDRESS |
| 53 | `/pm/swap` | POST | 401 | PUT 405 | POST 503: Setup required: SOLANA_ADDRESS | — |
| 54 | `/pm/create` | POST | 401 | PUT 405 | POST 503: Setup required: SOLANA_ADDRESS | — |
| 55 | `/pm/claim` | POST | 401 | PUT 405 | POST 503: Setup required: SOLANA_ADDRESS | — |
| 56 | `/pad/chart` | GET | 401 | PUT 405 | GET 200: symbol,price,change24h,hi,lo,hours | GET 200: symbol,price,change24h,hi,lo,hours |
| 57 | `/calls` | GET | 401 | PUT 405 | GET 200: mode,source,profile,connected,error,open | GET 200: mode,source,profile,connected,error,open |
| 58 | `/health` | GET | 200 (open) | PUT 405 | GET 200: ok,mode,chain,chainLabel,agent,armed | GET 200: ok,mode,chain,chainLabel,agent,armed |
| 59 | `/pad` | GET | 401 | PUT 405 | GET 200: ok,mode,armed,agent,market,sizeUsd | GET 200: ok,mode,armed,agent,market,sizeUsd |
| 60 | `/speak` | GET | 401 | PUT 405 | GET 400: pass ?text= — there is nothing to say | GET 400: pass ?text= — there is nothing to say |
| 61 | `/portfolio` | GET | 401 | PUT 405 | GET 200: chain,route,balances,prices,totalUsd,wallet | GET 200: Create your agent wallet in XOR Desktop |
| 62 | `/markets` | GET | 401 | PUT 405 | GET 200: chain,chainLabel,kind,quoteAsset,active,hours | GET 200: chain,chainLabel,kind,quoteAsset,active,hours |
| 63 | `/memory` | GET | 401 | PUT 405 | GET 200: limits,positions,rules,watchlist,baton,spent_today | GET 200: limits,positions,rules,watchlist,baton,spent_today |
| 64 | `/memory/full` | GET | 401 | PUT 405 | GET 200: entities,references,state,journal,archived,stats | GET 200: entities,references,state,journal,archived,stats |
| 65 | `/log` | GET | 401 | PUT 405 | GET 200: log | GET 200: log |
| 66 | `/briefing` | GET | 401 | PUT 405 | GET 200: text | GET 200: text |
| 67 | `/reflect` | GET | 401 | PUT 405 | GET 200: proposals,sibylLearner,journalDepth | GET 200: proposals,sibylLearner,journalDepth |
| 68 | `/pending` | GET | 401 | PUT 405 | GET 200: pending | GET 200: pending |
| 69 | `/scan/last` | GET | 401 | PUT 405 | GET 200: markets,signals,summary | GET 200: markets,signals,summary |
| 70 | `/scan/history` | GET | 401 | PUT 405 | GET 200: scans | GET 200: scans |
| 71 | `/memory/contradictions` | GET | 401 | PUT 405 | GET 200: findings,rules | GET 200: findings,rules |
| 72 | `/memory/at` | GET | 401 | PUT 405 | GET 400: pass ?ts=<ISO timestamp> | GET 400: pass ?ts=<ISO timestamp> |
| 73 | `/memory/diff` | GET | 401 | PUT 405 | GET 200: had,note | GET 200: had,note |
| 74 | `/padqr` | GET | 401 | PUT 405 | GET 200: svg,url,token,payload | GET 200: svg,url,token,payload |
| 75 | `/scan` | GET | 401 | PUT 405 | GET 200 (40.4 s): at,gate,markets,signals,summary | GET 200 (18.8 s): at,gate,markets,signals,summary |
| 76 | `/chains` | GET | 401 | PUT 405 | GET 200 (10.0 s): active,neverSigns,venues | GET 200 (8.8 s): active,neverSigns,venues |
| 77 | `/quote` | GET | 401 | PUT 405 | GET 200: venue,chain,sell,buy,amountIn,amountOut | GET 200: venue,chain,sell,buy,amountIn,amountOut |
| 78 | `/voice` | POST | 401 | PUT 405 | POST 503: Setup required: DEEPGRAM_API_KEY | — |
| 79 | `/voice/text` | POST | 401 | PUT 405 | POST 400: body must be {text: what the owner said} | — |
| 80 | `/brain` | GET | 401 | PUT 405 | GET 200: on,url,host,state,rttMs,checkedAt | GET 200: on,url,host,state,rttMs,checkedAt |
| 81 | `/brain/voice` | POST | 401 | PUT 405 | POST 503: Setup required: XORR_BRAIN_URL and XORR_BRAIN_TOKEN | — |
| 82 | `/brain/text` | POST | 401 | PUT 405 | POST 400: body must be {text: what the owner said} | — |
| 83 | `/key` | POST | 401 | PUT 405 | POST 200: unknown key '' | — |
| 84 | `/arm` | POST | 401 | PUT 405 | POST 200: armed | — |
| 85 | `/panic` | POST | 401 | PUT 405 | POST 200: armed | — |
| 86 | `/tick` | POST | 401 | PUT 405 | POST 200: signals,signal,verdict,routing,fill,market | — |
| 87 | `/size` | POST | 401 | PUT 405 | POST 400: body must be {usd:<positive number>} | — |
| 88 | `/memory/wipe` | POST | 401 | PUT 405 | POST 200: removed,pendingVoided | — |
| 89 | `/memory/seed` | POST | 401 | PUT 405 | POST 200: limits | — |
| 90 | `/memory/decay` | POST | 401 | PUT 405 | POST 200: checked,archived,days | — |
| 91 | `/reflect/accept` | POST | 401 | PUT 405 | POST 400: body must be {proposal:{id,…}} | — |
| 92 | `/reflect/reject` | POST | 401 | PUT 405 | POST 400: body must be {proposal:{id,…}} | — |
| 93 | `/setup` | GET POST | 200 (open) | PUT 405 | GET 200: <!doctype html> <meta charset="utf-8"> <meta name="viewport"<br>POST 400: nothing to save | GET 200: <!doctype html> <meta charset="utf-8"> <meta name="viewport" |
| 94 | `/grant` | GET | 401 | PUT 405 | GET 200: grant,chain,error,venueIcons,autopilot,receipts | GET 200: grant,chain,error,venueIcons,autopilot,receipts |
| 95 | `/grant/catalog` | GET | 401 | PUT 405 | GET 200: memes,outcomes,fork,errors | GET 200: memes,outcomes,fork,errors |
| 96 | `/grant/agent` | GET | 401 | PUT 405 | GET 200: agent | GET 200: agent |
| 97 | `/grant/open` | POST | 401 | PUT 405 | POST 400: pick 1 to 8 markets | — |
| 98 | `/grant/revoke` | POST | 401 | PUT 405 | POST 400: no grant to revoke | — |
| 99 | `/grant/chat` | POST | 401 | PUT 405 | POST 400: invalid message | — |
| 100 | `/grant/autopilot` | POST | 401 | PUT 405 | POST 200: running,intervalSec,lastTick,busy | — |
| 101 | `/grant/tool` | POST | 401 | PUT 405 | POST 502: unknown tool | — |
| 102 | `/phoenix/markets` | GET | 401 | PUT 405 | GET 200: count,markets | GET 200: count,markets |
| 103 | `/phoenix/book` | GET | 401 | PUT 405 | GET 400: invalid symbol | GET 400: invalid symbol |
| 104 | `/xstocks` | GET | 401 | PUT 405 | GET 200: total,matched,rows | GET 200: total,matched,rows |
| 105 | `/phoenix/order` | POST | 401 | PUT 405 | POST 503: Setup required: PHOENIX_AUTHORITY (your registered, funded Phoenix … | — |
| 106 | `/venues/markets` | GET | 401 | PUT 405 | GET 200: observedAt,errors,phoenix,pacifica,jupiterPerps,rounds | GET 200: observedAt,errors,phoenix,pacifica,jupiterPerps,rounds |
| 107 | `/venues/route` | POST | 401 | PUT 405 | POST 200: route,errors | — |
| 108 | `/venues/build` | POST | 401 | PUT 405 | POST 200: route,build | — |
| 109 | `/autopilot/desk` | GET | 401 | PUT 405 | GET 200: scheduler,alerts,rules,bots,listings,hires | GET 200: scheduler,alerts,rules,bots,listings,hires |
| 110 | `/autopilot/tool` | POST | 401 | PUT 405 | POST 400: unknown tool | — |
| 111 | `/autopilot/scheduler` | POST | 401 | PUT 405 | POST 200: scheduler,alerts,rules,bots,listings,hires | — |
| 112 | `/autopilot/pass` | POST | 401 | PUT 405 | POST 200: scheduler,alerts,rules,bots,listings,hires | — |
| 113 | `/autopilot/market/list` | POST | 401 | PUT 405 | POST 400: invalid author | — |
| 114 | `/autopilot/settings` | POST | 401 | PUT 405 | POST 400: daily max must be $0 to $1000 | — |
| 115 | `/autopilot/proposal/sign` | POST | 401 | PUT 405 | POST 400: no proposal  | — |
| 116 | `/autopilot/strategies` | GET | 401 | PUT 405 | GET 200: text,speech,listings | GET 200: text,speech,listings |
| 117 | `/autopilot/strategies/mine` | GET | 401 | PUT 405 | GET 200: text,speech,hires,bots | GET 200: text,speech,hires,bots |
| 118 | `/autopilot/strategies/hire` | POST | 401 | PUT 405 | POST 400: ok,text,speech | — |
| 119 | `/autopilot/calls` | GET | 401 | PUT 405 | GET 200: minutes,lastAt,calls | GET 200: minutes,lastAt,calls |
| 120 | `/autopilot/call` | POST | 401 | PUT 405 | POST 200: raised,why,origin | — |
| 121 | `/autopilot/session` | GET | 401 | PUT 405 | GET 200: running,killed,model,policy,today,lastTradeAt | GET 200: running,killed,model,policy,today,lastTradeAt |
| 122 | `/autopilot/session/policy` | POST | 401 | PUT 405 | POST 200: running,killed,model,policy,today,lastTradeAt | — |
| 123 | `/autopilot/session/start` | POST | 401 | PUT 405 | POST 503: Setup required: wallet mode "session" (the desk's session wallet si… | — |
| 124 | `/autopilot/session/stop` | POST | 401 | PUT 405 | POST 200: running,killed,model,policy,today,lastTradeAt | — |
| 125 | `/autopilot/session/kill` | POST | 401 | PUT 405 | POST 200: running,killed,model,policy,today,lastTradeAt | — |
| 126 | `/autopilot/session/offer` | POST | 401 | PUT 405 | POST 400: source must be bot or rule | — |
| 127 | `/books/venues` | GET | 401 | PUT 405 | GET 200: venues,clmmPools | GET 200: venues,clmmPools |
| 128 | `/books/l2` | GET | 401 | PUT 405 | GET 200: venue,market,bids,asks,mid,spread | GET 200: venue,market,bids,asks,mid,spread |
| 129 | `/books/compare` | GET | 401 | PUT 405 | GET 200: market,at,rows | GET 200: market,at,rows |
| 130 | `/imperial/markets` | GET | 401 | PUT 405 | GET 200: count,markets | GET 200: count,markets |
| 131 | `/imperial/quote` | GET | 401 | PUT 405 | GET 503: Setup required: a wallet address for the Imperial quote | GET 503: Setup required: a wallet address for the Imperial quote |
| 132 | `/imperial/order` | POST | 401 | PUT 405 | POST 502: Imperial order: wallet and symbol are required | — |
| 133 | `/guest/passes` | GET POST | 401 | PUT 405 | GET 200: passes<br>POST 200: token,id,label,capUsd,totalUsd,spentUsd | GET 200: passes |
| 134 | `/guest/passes/revoke` | POST | 401 | PUT 405 | POST 404: no such guest pass | — |
| 135 | `/guest/api/state` | GET | 401 (open): This demo link is not valid on this desk | PUT 405 | GET 401: This demo link is not valid on this desk | GET 401: This demo link is not valid on this desk |
| 136 | `/guest/api/say` | POST | 401 (open): This demo link is not valid on this desk | PUT 405 | POST 401: This demo link is not valid on this desk | — |
| 137 | `/guest/api/voice` | POST | 401 (open): This demo link is not valid on this desk | PUT 405 | POST 401: This demo link is not valid on this desk | — |
| 138 | `/guest/api/confirm` | POST | 401 (open): This demo link is not valid on this desk | PUT 405 | POST 401: This demo link is not valid on this desk | — |
| 139 | `/guest/api/decline` | POST | 401 (open): This demo link is not valid on this desk | PUT 405 | POST 401: This demo link is not valid on this desk | — |
| 140 | `/strategies/library` | GET | 401 | PUT 405 | GET 200: builtins,files,sources,traderdev | GET 200: builtins,files,sources,traderdev |
| 141 | `/strategies/export` | POST | 401 | PUT 405 | POST 400: invalid strategy | — |
| 142 | `/strategies/import` | POST | 401 | PUT 405 | POST 400: not a xorrpad.strategy/v1 file | — |
| 143 | `/strategies/file` | GET | 401 | PUT 405 | GET 400: invalid strategy id | GET 400: invalid strategy id |
| 144 | `/strategies/run` | POST | 401 | PUT 405 | POST 400: invalid strategy id | — |
| 145 | `/strategies/mcp/tools` | GET | 401 | PUT 405 | GET 400: Invalid URL | GET 400: Invalid URL |
| 146 | `/strategies/mcp/import` | POST | 401 | PUT 405 | POST 400: unknown MCP strategy source | — |
| 147 | `/longtail` | GET | 401 | PUT 405 | GET 200: plan,attribution,usd,slippageBps,fork,busy | GET 200: plan,attribution,usd,slippageBps,fork,busy |
| 148 | `/longtail/look` | POST | 401 | PUT 405 | POST 200: Killed: re-arm on the pad to trade | — |
| 149 | `/longtail/take` | POST | 401 | PUT 405 | POST 200: Killed: re-arm on the pad to trade | — |
| 150 | `/longtail/enable` | POST | 401 | PUT 405 | POST 200: limits | — |
| 151 | `/longtail/xor` | POST | 401 | PUT 405 | POST 409: Setup required: XOR_LIVE_URL (the desk is not following XOR Live) | — |
| 152 | `/longtail/xor/live` | GET | 401 | PUT 405 | GET 409: Setup required: XOR_LIVE_URL (the desk is not following XOR Live) | GET 409: Setup required: XOR_LIVE_URL (the desk is not following XOR Live) |
| 153 | `/chats` | GET POST | 401 | PUT 405 | GET 200: [0 items]<br>POST 201: id,title,model,provider,createdAt,updatedAt | GET 200: [0 items] |
| 154 | `/agent/chat` | POST | 401 | PUT 405 | POST 400: invalid chat message | — |
| 155 | `/agent/settings` | GET POST | 401 | PUT 405 | GET 200: provider,baseUrl,model,persona,confirmOverUsd,callPreset<br>POST 200: provider,baseUrl,model,persona,confirmOverUsd,callPreset | GET 200: provider,baseUrl,model,persona,confirmOverUsd,callPreset |
| 156 | `/agent/models` | GET | 401 | PUT 405 | GET 503: Setup required: ANTHROPIC_API_KEY | GET 200: [14 items] |
| 157 | `/agent/voice-test` | POST | 401 | PUT 405 | POST 503: Setup required: DEEPGRAM_API_KEY | — |
| 158 | `/agent/keys` | POST | 401 | PUT 405 | POST 400: invalid provider | — |
| 159 | `/abilities/surface-missing` | POST | 401 | PUT 405 | POST 404: no such route | — |
| 160 | `/abilities/surface-missing/run` | POST | 401 | PUT 405 | POST 404: no such route | — |
| 161 | `/chats/surface-missing` | GET POST PATCH DELETE | 401 | PUT 405 | GET 404: chat not found<br>POST 404: chat not found<br>PATCH 400: invalid chat title<br>DELETE 404: chat not found | GET 404: chat not found |
| 162 | `/signals/surface-missing/accept` | POST | 401 | PUT 405 | POST 404: signal not found | — |
| 163 | `/signals/surface-missing/refuse` | POST | 401 | PUT 405 | POST 404: signal not found | — |
| 164 | `/signals/surface-missing/sign` | POST | 401 | PUT 405 | POST 404: signal not found | — |
| 165 | `/pm/request/abababababababababababababababababababababababab` | GET | 410 (open) | PUT 405 | GET 410: wallet request expired; build a fresh transaction | GET 410: wallet request expired; build a fresh transaction |
| 166 | `/perps/request/abababababababababababababababababababababababab` | GET | 410 (open) | PUT 405 | GET 410: wallet request expired; build a fresh transaction | GET 410: wallet request expired; build a fresh transaction |
| 167 | `/wallet/request/abababababababababababababababababababababababab` | GET | 410 (open) | PUT 405 | GET 410: wallet request expired; build a fresh transaction | GET 410: wallet request expired; build a fresh transaction |
| 168 | `/` | GET | 200 (open) | — | GET 200: <!doctype html><html lang="en"><head><meta charset="UTF-8"/> | GET 200: <!doctype html><html lang="en"><head><meta charset="UTF-8"/> |
| 169 | `/index.html` | GET | 200 (open) | — | GET 200: <!doctype html><html lang="en"><head><meta charset="UTF-8"/> | GET 200: <!doctype html><html lang="en"><head><meta charset="UTF-8"/> |
| 170 | `/desktop/index.html` | GET | 200 (open) | — | GET 200: <!doctype html><html lang="en"><head><meta charset="UTF-8"/> | GET 200: <!doctype html><html lang="en"><head><meta charset="UTF-8"/> |
| 171 | `/ui/app.mjs` | GET | 200 (open) | — | GET 200: import { mountStatus } from "./status.mjs"; import { mountSi | GET 200: import { mountStatus } from "./status.mjs"; import { mountSi |
| 172 | `/v1` | GET | 200 (open) | — | GET 200: <!doctype html> <html lang="en" data-theme="floor"> <head> | GET 200: <!doctype html> <html lang="en" data-theme="floor"> <head> |
| 173 | `/favicon.ico` | GET | 404 (open) | — | GET 404: no icon | GET 404: no icon |
| 174 | `/fonts/missing.woff2` | GET | 404 (open) | — | GET 404: no such font | GET 404: no such font |
| 175 | `/actions.json` | GET | 200 (open) | — | GET 200: rules | GET 200: rules |
| 176 | `/api/actions/trade` | GET | 400 (open) | — | GET 400: venue must be pmamm or meteora | GET 400: venue must be pmamm or meteora |
| 177 | `/padlink` | POST | 401 | — | — | — |
| 178 | `/events (WebSocket)` | GET upgrade | refused | — | upgrade open | upgrade open |

## Fixes, file by file

- `desk/main/server.mjs`:
  - `/setup` requires a loopback Host (DNS-rebinding token leak).
  - `ROUTE_METHODS` is exported for the sweep.
  - Guest routes are wrapped in try/catch, so no request hangs.
  - `/backtest/history` and the abilities scan use `MostTradedHistory` (AGENTS request).
- `desk/main/electron.mjs` and `desk/main/credentials.mjs`: no shared default pad token. New `padToken()` returns the saved token, else `PAD_TOKEN`, else a new random one saved in safeStorage.
- `desk/main/guest-routes.mjs`: owner routes answer 404/400 instead of throwing.
- `desk/main/padlink.mjs`:
  - `auto_trade` is kept for the mirror.
  - `waitSession` takes a timeout message; price alerts give up after 15 s.
- `desk/main/pad-keys.mjs`: the MARKET key's 24 h change reads `MostTradedHistory` (dynamic import).
- `desk/main/actions.mjs`: `checkedTransaction()` runs `assertVenuePrograms` on every Blink transaction (SIGNING request).
- `desk/app/src/three/screen.mjs`: `autoNotice()` (a port of `desk-answer.h`); `firmwareFields` draws the Autopilot notice.
- `tools/padsim/tilt.mjs`: `tiltClock` keeps a test-moved pad clock in later reports.
- `firmware/xorrpad/logic/solana.h` (SIGNING finding):
  - Jupiter `route` slot 4 and `route_v2` slot 7 destination overrides are now unknown.
  - SPL Approve is unknown, with "delegate can move these tokens later".
  - Images were recompiled (#30); not flashed.
- `site/index.html`, `site/README.md`: copy only (#40–#43); no styling change.
- Docs:
  - `docs/hardware-dec16/PADFLOWS.md`: #16, #18–#20, #22; fork run and signatures updated.
  - `docs/hardware-dec16/FIRMWARE.md`: re-build table, test re-run, the mirror notice now done, a pairing-code note.
  - `docs/SCREENS-JUDGE.md`:
    - title is now "rounds 1–4", with a note that the Dec 15–16 screens are not judged yet;
    - the keys folder is noted as now 01–95;
    - the average is corrected to 6.3 (5.9 per frame), with eight screens below 6, not seven.
- Tests changed, none weakened:
  - Hermetic, or fixed because they were stale: `desktop-v2.http`, `aggregate.http`, `pad-mirror` (expects the source/Why fields added in f7126c5).
  - Fail-fast or timing: `price-chart`, `desk-tilt` (sets `pad.tiltClock`), `firmware-v4-release` (30 s wait).
  - Ports configurable, defaults unchanged:
    - `padlink`, `pad-signer` and `pad-v2.e2e` read `XORR_TEST_DESK_PORT` / `XORR_TEST_PAD_PORT`;
    - `pad-keys` moved its pad from 8716 (AGENTS) to 8713.
- New tests:
  - `desk/test/surface-pairing.test.mjs`, `surface-auth.test.mjs`, `surface-hangs.test.mjs`, `surface-actions.test.mjs`;
  - `surface-history.live.test.mjs`, `surface-routes.fork.test.mjs`;
  - three cases in `firmware/test/solana.cpp`.

## Tests run (counts)

- Firmware:
  - `firmware/test/run.sh`: 365 cases, 7,068 assertions, 0 failed; mirror-view 48 passed.
  - The 3 new decoder cases fail on the committed `solana.h` (3/3) and pass with the fix (3/3).
  - Both images compile (#30).
- Browser (17): all pass (#34).
- Desk:

  | Group | Results |
  |---|---|
  | New SURFACE tests | surface-routes.fork 1/1 (178 routes × 2 passes, 0 problems), surface-pairing 8/8, surface-auth 2/2, surface-hangs 3/3, surface-actions 1/1, surface-history.live 1/1 |
  | HTTP | desktop-v2.http 6/6, aggregate.http 1/1, agent.http 1/1, backtest.http 2/2 |
  | Pad flows | padflows.fork 16/16, padflows-kill 1/1, padlink-repair 8/8, pad-hardware 2/2, pad-v2 23/23, padlink-voice-deadline 2/2, padlink 9/11 (2 skipped: Setup required), pad-signer 5/5, pad-v2.e2e 7/7 |
  | Keys and headlines | pad-keys 4/4, pad-headline 8/8, pad-portfolio-summary 3/3, pad-agent-call 1/1 |

- Not run: `pad-v2-robust` needs 3 pad ports (8726–8728), and only 8712/8713 are mine.
- Site: `npm run build` ok; `npm test` 14/14.
- Mirror wasm: rebuilt from source, byte-identical to the committed copy.

Notes:
- Two runs of `padlink`/`pad-v2.e2e` with the fork env failed, because their historical devnet receipt was read from the fork. Rerun without the fork env, they passed (above).
- My first price-chart runner restored all of `docs/screens`. That put `docs/screens/v4/perps-device-{1440,375}.png` back to their committed bytes, and they had been modified by another run before mine. Every later run restored only the files that run itself rewrote.
- Not mine, left alone: `docs/screens/v4/tilt-*.png` were rewritten at 11:44 local by `pad-tilt.test.mjs`, which another auditor is editing.

## Requests for files I don't own

1. `README.md` (orchestrator): lines 29, 394–395, 458–459 and 651, with the exact replacements in #14, #23, #21 and #3. Line 701 waits on Nick (#24).
2. `desk/renderer/setup.html:62`: the setup form pre-fills `value="xorrpad-dev"`. Saving it puts the shared token back (#1).
   - Change: `value=""` with `placeholder="paste the pad token from the Link page"`.
3. `docs/KEYS.md:55`: "Knob click … Cycle size → market → leverage → slippage." On home with no sheet open, a knob click opens the Journal (`xorrpad.ino:1124–1126`).
   - Change: add "On home, a click opens the Journal; with the knob sheet open it cycles size → market → leverage → slippage."
4. `firmware/README.md:18, :95`: after Nick's check (#24), name the provisioning key the same way `config.h:50–53` does.
5. `desk/main/grant-desk.mjs` (`/grant/tool`) and `desk/main/venue-routes.mjs` (`/imperial/order`): a missing or unknown argument answers 502 ("unknown tool"; "Imperial order: wallet and symbol are required").
   - Change: throw with `status: 400`, so the caller sees a request error, not an upstream failure.
6. `desk/main/longtail/*` (`/longtail/xor`, `/longtail/xor/live`): "Setup required: XOR_LIVE_URL" is sent as 409.
   - Change: send 503 like every other Setup-required state (server.mjs maps that prefix to 503 elsewhere).
7. `desk/main/agent-wallet.mjs:7` `NO_AGENT_WALLET`: optionally prefix it with "Setup required: ".
   - The app (`AgentWallet.jsx:6`), the pad portfolio page and 4 tests match the exact string, so change them together.
8. `desk/main/chains/meteora.mjs` (venue health): `/venues` pages every USDC pool, 1,000 per page with a 15 s page timeout, and hit the 25 s venue timeout earlier today.
   - Change: cache the pool list (for example 10 minutes), or check health with one known pool.
9. `desk/test/pad-v2-robust.test.mjs`: hard-coded ports 8725–8728.
   - Change: read a base port from `XORR_TEST_PAD_PORT` like the three tests above.
