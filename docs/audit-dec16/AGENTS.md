# AGENTS audit, Dec 16 2026: agents, strategies, bots, rules, alerts, Autopilot, MCP, memory

Auditor: AGENTS. Repo `main` at `6b71fa2` (COINGECKO's `ef1c5a8` landed during the audit) plus the working tree. Every
fill below is on a **local mainnet fork** (`tools/localfork/start.sh` in `../xorrpad-localfork-agents`, RPC
`127.0.0.1:28899`, genesis `ssM79CUt5ZPBcvuzrYWqqRFa2ksDDe3n8oXB8QoBQsu`, mainnet snapshot slot 475540315), desk in-process
on `127.0.0.1:8715`, the encrypted v2 pad simulator on 8716, live CoinGecko and Pyth data, Claude `claude-haiku-5-5`. No
mainnet transaction was sent. The fork was stopped at the end. Evidence is in [`agents-evidence/`](agents-evidence/):
`signals-proof-fork.json` + `.log` (run 2, every phase, 07:12–07:30 UTC), `signals-proof-fork-run1.*` (run 1),
`grant-fork.json`, `autopilot-fork.json`, `agent-market-fork.json` and the three e2e logs.

| # | Claim (short quote) | Where (file:line) | Code | How I ran it | Result | Evidence |
|---|---|---|---|---|---|---|
| 1 | "The agent has 39 tools" | README.md:91 | desk/main/agent-tools.mjs `TOOLS` | imported `TOOLS`, counted; `agent.test.mjs` | PASS | `39`; agent.test 18 pass, 2 skipped (Ollama not running, `XOR_LIVE_URL` unset) |
| 2 | "Buy the dip on JUP 5%", "Alert me when BTC is above 100k" → `add_rule`, `set_alert` | README.md:100 | agent-desk.mjs, agent-rules.mjs `evalRule`/`evalAlert` | scratch run on live prices, no grant | PASS | JUP dip rule created in signal mode at $0.1818; BTC alert above 100000 `active` at $43,999.97; `NOTATOKEN` refused "not an unambiguous allowlisted Solana token"; pmamm SOL refused "SOL is not a pmamm market in the grant" |
| 3 | "Run the momentum bot on SOL", "Hire Momo" | README.md:101 | agent-desk.mjs `attach_strategy`/`start_bot`, strategy-market.mjs `payAuthor` | momentum bot live (no grant); `agent-market.fork.e2e.test.mjs` on the fork | PASS | bot in signal mode; hire: "signal 1 delivered (buy SOL at $55.23, Pyth): paid $0.05 USDC to the author" `2YGpmKU4B3fG…`, signal 2 `ctxr4xVCBL6t…`; after KILL "a further pass paid and traded nothing (author balance still $0.10)" |
| 4 | `autopilot_session` "start and raised limits wait for your yes" | README.md:102 | agent-tools.mjs `autopilot_session` | `voice-autopilot.test.mjs` | PASS | 5/5 |
| 5 | "Turn it on" starts that book strategy as a bot | README.md:106, :118 | agent-rules.mjs:115 `exitPlan` and the book branch of `evalStrategy`; agent-desk.mjs fire/settle | `agent-desk.test.mjs` "book strategy exits stop/target/maxHold" | FIXED | before: a book bot only ever bought (the backtest it came from exits on stop, target and max hold); now each entry carries its plan and the bot sells at the stop, the target or the max hold, with or without a grant |
| 6 | "with no grant … each fire is a CALL on the pad that YES takes, or the session Autopilot trades it inside its limits. KILL stops all of them" | README.md:108-110 | agent-desk.mjs:72 `needsCandles`, :424 `#settleSignals`; agent-rules.mjs `chainFires` | `agent-desk.test.mjs` 16/16; fork run 2 | FIXED | four bugs: a one-shot rule raised a call every cooldown (signal fires did not count toward `maxFires`); a DCA bot raised its buy every 60 min, not once per 24 h; a filled call never became the bot's entry (grid/risk blind); trained bots got no candles (`Setup required: hourly candles`). Run 2: dip rule → one CALL → YES → `2c56P9Lnex58…` (slot 680), rule `done`, fires 1; DCA bot → YES → `2Cg8jK1jAAUg…` (707) |
| 7 | "Autopilot is Claude Haiku with four tools (`grant_status`, `markets`, `open_trade`, `close_trade`) … every tick it reads the grant … the pad prints each fill and each refusal" | README.md:424-428 | grant-agent.mjs:11-15, grant-desk.mjs | `GRANT_PAD_PORT=8716 node --test test/grant.desk.e2e.test.mjs` | PASS | 1/1; chat buys BONK `4Pg7sJCj…`, YES `4L37NL8w…`, $4 refused `PerTradeCapExceeded`; tick trades nobody asked `5zypBgoH…`, `ubYMGZ7E…` |
| 8 | refusal table: `PerTradeCapExceeded`, `TotalCapExceeded`, `MarketNotAllowed`, `GrantExpired`, `ForeignTokenAccount`, `FeeAccountNotAllowed`, `VenueNotAllowed` / `InstructionNotAllowed`, no withdraw | README.md:433-442 | programs/xorr-grant/src/lib.rs:166-174; desk/test/grant.fork.e2e.test.mjs:148-151 (new) | `node --test test/grant.fork.e2e.test.mjs` | PASS | 1/1, every code refused on chain with its own signature. The last row had never been sent: "forward to another program (SPL Token)" → `VenueNotAllowed` `4fjZbuN7gPhp…`; "another pm-AMM instruction" → `InstructionNotAllowed` `2oTM3ryP1zsR…` (steps added) |
| 9 | "[XORR grant program] (Anchor, about 460 lines)" | README.md:421 | programs/xorr-grant/src/lib.rs | `wc -l` | DOC | 517 lines. Replace with "(Anchor, about 520 lines)" |
| 10 | "Closing a position is never capped" | README.md:444 | lib.rs (only stable outflow counts) | grant.fork.e2e; agent-market.fork.e2e | PASS | "agent closes YES again (closing is never capped)" `2n8h9uuD…` after 8 of 8 spent; rule "sell the high" closed BONK while disarmed `3j3RnbVP…` |
| 11 | "Claude Haiku (`claude-haiku-5-5`) trades the desk's live signals by itself with the desk's session wallet" | README.md:454 | autopilot-session.mjs:23 `MODEL`, :213 refusal | fork run 2; `autopilot-session.test.mjs` 10/10 | PASS | live CoinGecko Momentum buy $2 `DUXfrk5p…` (slot 1502) and Fade sell $2 `iF3ECUrB…` (1715), `"model":"claude-haiku-5-5"`; the Autopilot passes only `messages`, `system`, `tools` to the model call (no sampling keys); a `refusal` stop becomes a pass by the model (test) |
| 12 | "inside limits you set (per trade, per day, markets, venues, max leverage, cooldown)" | README.md:455 | autopilot-session.mjs:48 `policyCheck` | fork run 2, one limit at a time | DOC | per trade/day: $2, then $1 "fits the day's remaining room", then "has placed $3 today, its limit of $3 a day"; markets: "JUP is not in the Autopilot's markets (SOL)"; venues: "venue meteora is not in the Autopilot's venues (jupiter)"; cooldown 90 s: fills 103 s apart. Max leverage never binds: it trades spot only. Replace the parenthesis with "(per trade, per day, markets, venues, cooldown; it trades spot only, so every trade is 1x)" |
| 13 | "the way the first XORR's agents did" | README.md:455-456 | autopilot-session.mjs vs ../xorr-solana/server/src/agents/policy.ts:60, bot/autonomous.ts:33-39, :880, :896 | read both | DOC | Same: the `policySize` clamp and its refusal text, a market allowlist, a cooldown, trading by itself through the execution gate, every decision journaled. Different: there fixed rules scored setups and the LLM (`speak`) only worded them, here Claude picks which signals to trade or pass; there buys only, of xStocks, with an off-hours flag, here buys and sells of crypto; there `armExits` set a stop and a target after each fill, here none; there an owner-signed on-chain permission (`readSolanaPolicy`) per agent wallet, here the desk's session wallet and Permissions; venues and max leverage are new. Text below the table |
| 14 | "Every trade still passes the desk's gate and your Permissions" | README.md:456 | autopilot-session.mjs → `propose()` | fork run 2 | PASS | auto-accept off for Meteora → refused "Permissions do not auto-accept spot on meteora; the Autopilot never asks the pad" |
| 15 | "the pad shows 'Autopilot bought $2 SOL: …' for each fill" | README.md:456-457 | padlink `autoTrade()` | fork run 2 | PASS | 6 `auto_trade` notices, e.g. "Autopilot (Momentum): SOL momentum buy: +0.42% in 3 min, at 10-min high; no conflicting signal" |
| 16 | "every decision (passes too) is logged" | README.md:457 | `autopilot-session.jsonl` | fork run 2 | PASS | 17 passes logged in the live phase; the model's own passes `by:"model"`, e.g. "Conflicts with the open SOL sell signal; holding off until the direction is clear."; run 1 logged 8 "misconfigured level, not a real entry signal" |
| 17 | "KILL stops it at once" | README.md:457 | autopilot-session.mjs:152 `kill` | fork run 2 (pad KILL, 2 s hold) | PASS | KILL at 07:27:59; 0 trades in the next 2 min (1 call seen); start while killed → 503 "Killed: re-arm on the pad first" |
| 18 | the session Autopilot across a desk restart | SIGNALS.md "The session Autopilot" | autopilot-session.mjs:82-86 `#resume` | restart test; run 2 restarted `node desk/main/server.mjs` on the same data dir | FIXED | before: a restart lost the recent decisions and the log's last row still said `start`. Now: running false, policy kept, today $11 in 6 trades, last trade time and 30 decisions kept, a `stop` row "the desk restarted…"; start again → 200 |
| 19 | "Proof on a local mainnet fork (3 trades by itself, then KILL and 0 trades in the next 2 minutes)" | README.md:458-459 | tools/localfork/signals-proof.mjs | re-ran Dec 16 | PASS | 6 Autopilot fills (4 in the limits phase, 2 on live calls), KILL, 0 trades after; SIGNALS.md has both runs |
| 20 | MCP server, five tools; "it trades inside the same pad-signed grant, and the chain refuses the same things" | README.md:463-466 | desk/main/mcp.mjs | grant.desk.e2e steps 12-14; run 2: SDK `Client` + `StdioClientTransport`, no grant | DOC | with a grant: buy $1 `2eZcbT5f…`, $4 refused `PerTradeCapExceeded`, sell `dxN74tE4…`. No grant: 5 tools listed; `grant_status`, `markets`, `open_trade`, `close_trade` refused "no open grant: it was revoked or never signed; sign one on your pad"; `activity_log` `[]`; after `/panic` still refused. Add: "With no grant open (mainnet today) its trade tools refuse; MCP does not reach the session Autopilot." |
| 21 | on-chain activity log: memo `xorr-autopilot v1 grant=… reason=<sha256>` re-hashes | README.md:467-469 | grant-desk.mjs | grant.desk.e2e step 11 | PASS | readBack `"xorr-autopilot v1 grant=2zytSvQN buy_Bonk_$1 reason=9f354c79…"`, ok |
| 22 | "Priority fees: every agent trade sets a compute limit and a price" | README.md:470-471 | grant-desk.mjs | grant.desk.e2e step 11 | PASS | "compute price + limit set", ok |
| 23 | "Blinks … any wallet that opens it signs its own transaction" | README.md:472-473 | actions routes | grant.desk.e2e step 15 | PASS | another wallet GET → POST → signed `vF4T1t3W…` |
| 24 | "the agent sees each prediction market's subject price read from Pyth's on-chain accounts" | README.md:474 | grant-desk.mjs:287-290 `pythPrice` | run 2 alerts read the same `pythPrice` | PASS | "Pyth on-chain SOL/USD (mainnet read)" $54.983 |
| 25 | grant proof table (14 rows) | README.md:486-506 | grant.fork.e2e.test.mjs | re-ran on this fork | PASS | all 14 results reproduce (owner USDC 39 → 48.991816; the README shows …815) plus the 2 new rows; new signatures (the fork resets); `agents-evidence/grant-fork.json` |
| 26 | product path proof table (16 rows) | README.md:513-538 | grant.desk.e2e.test.mjs | re-ran with the pad simulator on 8716 | PASS | all 16 results reproduce, incl. "800 ms hold refused by the firmware" and "disarmed on the pad (KILL)"; `agents-evidence/autopilot-fork.json` |
| 27 | "The model … has no tool to accept, sign, or change policy. The session Autopilot's model calls `trade`, which executes only where your Permissions auto-accept" | README.md:629-632 | autopilot-session.mjs tools `trade`/`pass` | test; run 2 | PASS | tools exactly `trade` and `pass`; Permissions refusal in row 14 |
| 28 | "Pad questions, desk chat and Autopilot default to `claude-haiku-5-5`. Set `XORR_AGENT_MODEL` … to override" | README.md:729-730 | llm.mjs:15,33; autopilot-session.mjs:23 | read; tests | DOC | no sampling parameters anywhere in desk/main. The session Autopilot ignores `XORR_AGENT_MODEL` (fixed `claude-haiku-5-5`). Add: "The session Autopilot always uses `claude-haiku-5-5`." |
| 29 | "Autopilot trades through its pad-signed grant" | README.md:732-733 | grant-desk.mjs vs autopilot-session.mjs | read | DOC | true only of the grant Autopilot. Replace with "The grant Autopilot trades through its pad-signed grant (local fork until the program is deployed); the session Autopilot trades with the desk's session wallet inside its limits and your Permissions." |
| 30 | Agent calls: ONE decision, spoken, ✓ fills, ✗ declines, at most one per `XORR_AGENT_CALL_MINUTES` | README.md:742-749 | agent-calls.mjs | `agent-calls.test.mjs` 7/7; run 2 `POST /autopilot/call` | PASS | risk agent "Take this trade: sell four dollars of SOL on Meteora…" → YES → `3cQW6g6v…` (694); a second call at once: "next call in 299 s". Its "21.6% below your entry" used an entry filled on the fork's snapshot pool (about $70) against a live $55: a fork artifact |
| 31 | "each delivered signal is a real USDC payment. Without a reachable Solana RPC, the hire fails with `Setup required`" | README.md:751-756 | strategy-market.mjs:25-29 | agent-market.fork.e2e | DOC | pays on the fork (row 3); on mainnet it refuses. Add: "On mainnet the payment is refused (`Setup required: mainnet strategy payments spend real USDC; this build pays on the local fork or devnet only`)." |
| 32 | "Backtest replays actual GeckoTerminal Solana pool candles, labelled with the pool and DEX" | README.md:768-769, :98 | backtest.mjs:192-245 `pinnedPool`, `MostTradedHistory`, `strategyHistory` | `backtest.test.mjs` 5/5, `backtest.http` 2/2; live 30-day comparison | FIXED | history.mjs picks the largest USDC pool, a thin one for ETH (WETH/USDC Orca, about $80k a day, beside WETH/SOL Orca at $5.6M a day), JUP and BTC. Backtests, bots, hires and strategy files now read SOL/BTC/ETH/JUP from the `MINUTE_POOLS` pools, priced in USD. 30-day book backtest to Dec 16: ETH 10 trades (WETH/SOL) vs 16 (WETH/USDC); BTC 16 (cbBTC/USDC) vs 12 (WBTC/USDC); SOL unchanged at 15 |
| 33 | the session Autopilot on mainnet ("Where no grant is deployed (mainnet today)") | README.md:452-459 | autopilot-session.mjs | fork only (no mainnet transactions in this audit) | NEEDS NICK | `XORR_ALLOW_MAINNET=I_ACKNOWLEDGE_REAL_FUNDS` with a funded session wallet, `POST /permissions` auto-accept spot on the venue, `POST /autopilot/session/policy {"perTradeUsd":5,"dailyUsd":25,"markets":["SOL"],"venues":["jupiter","meteora"]}`, then `POST /autopilot/session/start` |
| 34 | "The desk seeds its Strategy library … `POST /strategies/run` on a runnable file" | STRATEGIES.md:8 | strategy-routes.mjs, strategy-files.mjs | run 2 | PASS | 19 seeded, 7 runnable, 12 reference; the DCA file filled; `strategy-files.test.mjs` 2/2 |
| 35 | the first XORR's walk-forward survivors (10 of 313) and their table | STRATEGIES.md:14-40 | tools/train/import-xorr-book.mjs | `import-xorr-book.mjs ../xorr-solana/server/src/strategies/library.json` | PASS | all 16 `strategies/xorr` files regenerate byte-identical; 313 total, 10 survivors, 4000 bars |
| 36 | agent roster (six kinds as bots) | STRATEGIES.md:48-58 | agent-rules.mjs:97, agent-desk.mjs:168,227, strategy-files.mjs | `agent-desk.test.mjs` | FIXED | rebalance and yield read the whole book and did nothing on a one-market bot; now refused on bots, listings and files with the reason; text rewritten |
| 37 | Run 1, single asset: 0 of 9 survive | STRATEGIES.md:77-92 | tools/train/train.mjs | re-ran with `XORR_TRAIN_END` fixed | PASS | `report-single.json` identical except `at` (e.g. SOL donchian:168:12 OOS +19.69% S1.358 n15; BTC rsi:21:35:70 −36.31%) |
| 38 | Run 2, portfolio: `rsi:21:25:50` survives | STRATEGIES.md:94-128 | tools/train/train-portfolio.mjs | re-ran with a fixed end | PASS | IS +12.53% S0.399 n158; OOS +7.76% S0.69 n73 DD 8.01% 67.1% wins; 2x +6.13%; 7 of 9; the three files identical except `createdAt`/`sha256` |
| 39 | CoinGecko cross-check of the survivor | STRATEGIES.md (Reproduce) | tools/train/coingecko-hourly.mjs (new) | `XORR_TRAIN_SOURCE=coingecko` | PASS | OOS +9.66% S0.86 79 trades DD 7.75%; 2x +7.90%; 7 of 9 (added Dec 16) |
| 40 | the trained rule "On the desk" | STRATEGIES.md:118-130 | agent-desk.mjs:72 and the trained gating | `agent-desk.test.mjs` "trained rule enters flat, exits held"; live pool vs Binance | FIXED | it never ran as a bot before (no candles); now it holds one position. The text now names the desk's candle source and the measured gap: hourly closes vs Binance, median 11/15/12 bps (SOL/BTC/ETH), p90 28–36 bps |
| 41 | "they fire 62 times" (Dec 14 21:00 → Dec 15 21:00) | STRATEGIES.md:157-165 (old text) | strategy-calls.mjs `replay()` | replayed the fixture; live 24 h | DOC | edited in my doc. 5-minute data for that window cannot be fetched (`interval=5m` → 401, Enterprise only). Now: fixture Dec 14 15:10 → Dec 15 15:07: 66 (SOL 23, BTC 24, ETH 19), 2.75 an hour; the 24 h to Dec 16 07:01: 66 (23/22/21), 2.76 an hour |
| 42 | the recording profile, a call every 1–3 min | STRATEGIES.md:166-172; SIGNALS.md:25 | strategy-calls.mjs `PROFILES.recording`, `MinuteFeed` | `CallScanner` replay of the recorded candles | PASS | 511 calls, 31.7 an hour, median gap 1.0 min, 89% ≤ 3 min, longest 15 min; run 2: two live-call Autopilot fills (07:25:02, 07:27:58). "deepest" → "most-traded" in both docs (COINGECKO's request) |
| 43 | "148 Pine scripts" | STRATEGIES.md:176 | ../xorr/lab/pine | `ls *.pine \| wc -l` | PASS | 148 |
| 44 | price alerts fire once, on the right side | SIGNALS.md:30 | agent-rules.mjs `evalAlert` | run 2 | PASS | at $54.983, "below $55.53" fired once; above $1,000,000, above $55.53 and below $54.43 stayed active |
| 45 | "strategy files with an MCP importer" | HACKATHON_SUBMISSION_FORM.md:59 | strategy-files.mjs:89-91 | `GET /strategies/mcp/tools` live; import without a key | NEEDS NICK | trader.dev's live MCP lists 49 tools; import → "Setup required: TRADERDEV_API_KEY…". Run `TRADERDEV_API_KEY=pk_… node desk/main/server.mjs`, then `curl -s -X POST http://127.0.0.1:8710/strategies/mcp/import -H "authorization: Bearer $PAD_TOKEN" -H 'content-type: application/json' -d '{"url":"https://mcp.trader.dev/mcp","strategyId":"01M4ABBSKWE91JBVKZF4MZFZ35"}'` |
| 46 | "Sign one grant on the pad … Autopilot then opens and closes trades by itself" | site/index.html:211-223 | grant program | read | DOC | the grant program is not deployed on mainnet. After "with no confirmations." add "The grant runs on a local mainnet fork today; on mainnet, Autopilot trades the desk's signals inside limits you set." |
| 47 | tilt guard and crew | SIGNALS.md; README tool table | tilt-guard.mjs, crew.mjs | `XORR_TEST_PORT=8715` tests | PASS | crew 10/10, desk-tilt 5/5, pad-tilt 4/4 |

**Row 13: suggested README text for lines 454-456** (replaces "inside limits you set (…), the way the first XORR's agents did."):

> inside limits you set (per trade, per day, markets, venues, cooldown; it trades spot only, so every trade is 1x). The
> limits are the first XORR's agent policy (`policySize`: clamp to the per-trade cap, then to what is left today, else
> refuse). The decision is not: the first XORR's agents scored setups with fixed rules, bought xStocks only, set a stop and
> a target after each fill and checked an owner-signed on-chain permission; here Claude picks which signals to trade or
> pass, buys and sells, sets no exits, and your desk Permissions stand in for the on-chain permission.

Counts: PASS 30, FIXED 6, DOC 9, NEEDS NICK 2, FALSE 0.

## Fixes, file by file

- `desk/main/agent-desk.mjs`: trained rules and book strategies get candles as bots and hires (`needsCandles`); trained
  bots enter only when flat and exit only what they hold; signal-mode fires settle from the CALL or Autopilot outcome (a
  filled call is the bot's remembered entry, a sold one clears it); an offered fire counts as the fire (DCA once per
  24 h); `bot:rebalance`/`bot:yield` refused on attach and on listings; book entries carry their exit plan; candles come
  from `strategyHistory` (most-traded pools).
- `desk/main/agent-rules.mjs`: `chainFires` counts offered fires (one-shot rules); `BOOK_WIDE_KINDS`, `bookWideRefusal`;
  `exitPlan`; a held book position sells at its stop, target or max hold.
- `desk/main/strategy-files.mjs`: rebalance/yield files listed as not runnable, with the reason.
- `desk/main/autopilot-session.mjs`: `#resume` keeps the last 100 decisions and logs `stop` when the desk restarted while
  it ran.
- `desk/main/backtest.mjs`: `pinnedPool`, `MostTradedHistory`, `strategyHistory` (its own candle cache, built on first use
  so an `XORR_USER_DATA` set after import is honoured); `strategy-routes.mjs` and `prediction-backtest.mjs` read it.
- `tools/train/coingecko-hourly.mjs` (new), `train.mjs`, `train-portfolio.mjs`: `XORR_TRAIN_END`, `XORR_TRAIN_SOURCE`;
  the Binance output is unchanged.
- `tools/localfork/signals-proof.mjs`: phases (alerts, files, agentcall, pad, limits, autopilot, kill, restart, mcp),
  ports 8715/8716, bot levels 0.3% from the live price, a desk restart, MCP over the real SDK.
- Tests: `agent-desk.test.mjs` +6, `autopilot-session.test.mjs` +5, `backtest.test.mjs` +1 (recorded WETH/SOL fixture),
  `coingecko-hourly.test.mjs` (new, 3, recorded fixture); `grant.fork.e2e` +2 refusal steps; proof dir and ports made
  configurable (`XORR_PROOF_DIR`, `GRANT_PAD_PORT`, `XORR_TEST_PORT`) in the grant.desk, grant.fork and agent-market e2e,
  crew, desk-tilt, pad-tilt, agent.http and backtest.http. No test removed or weakened.
- Docs: `docs/STRATEGIES.md` (roster, on-desk, reproduction, CoinGecko cross-check, call counts, most-traded),
  `docs/hardware-dec16/SIGNALS.md` (rows, the Dec 16 run section, line 25 "most-traded").

## Tests run (from `desk/`, only covering files), all after the last edit

agent-calls 7/7, agent-desk 16/16, autopilot-session 10/10, backtest 5/5, books 2/2, call-subscriber 13/13,
coingecko-hourly 3/3, memory 1/1, pad-agent-call 1/1, pad-agent-frames 1/1, price-alerts 2/2, signals 6/6,
strategy-calls 10/10, strategy-files 2/2, strategy-voice 3/3, trained-rules 5/5, voice-autopilot 5/5, voice-book 2/2,
agent 18/20 (2 skipped), crew 10/10, desk-tilt 5/5, pad-tilt 4/4, agent.http 1/1, backtest.http 2/2 (the last five with
`XORR_TEST_PORT=8715`); on the fork: grant.fork.e2e 1/1, grant.desk.e2e 1/1, agent-market.fork.e2e 1/1.
Not run: `signals.http` (its port 8718 is VOICE's).

## Requests for files I don't own

1. `README.md`: the DOC rows 9, 12, 13 (text above), 20, 28, 29, 31. Optionally refresh the two PROOF tables from
   `agents-evidence/grant-fork.json` and `autopilot-fork.json` (same results, Dec 16 signatures, plus the two new
   refusal rows in the grant table).
2. `site/index.html:217`: row 46.
3. `desk/main/history.mjs` (COINGECKO), or its callers `desk/main/candles.mjs` `marketCandles` (used by `scan.mjs:61` and
   `server.mjs:974`), `server.mjs:188` and `:816` (`/backtest/history`) and `pad-keys.mjs:82`: they still read
   history.mjs's largest USDC pool, a thin one for ETH, JUP and BTC. Change: in `GeckoHistory.get`, when the mint is a
   `MINUTE_POOLS` token (or BTC's WBTC mint), skip the pool lookup and read that pool with `token=<mint>&currency=usd`;
   or replace those `new History().get(` calls with `strategyHistory.get(` from `backtest.mjs`. Why: `/backtest/history`,
   the scan and the pad's agent keys would otherwise show other prices than the backtests and the bots for ETH, JUP, BTC.
4. `README.md:639` Safety model ("Our transaction tests use devnet only"): the grant, Autopilot, strategy-market and signals
   proofs run on a local mainnet fork. Suggest "Our transaction tests use devnet or a local mainnet fork only."
