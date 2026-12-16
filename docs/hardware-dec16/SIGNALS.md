# Signals, bots, agents and the Autopilot: what runs, and the proof (Dec 16, 2026)

Every claim the README and [STRATEGIES.md](../STRATEGIES.md) make about strategies, bots, agents, rules, alerts and the
Autopilot, checked against the code and run on live data. Fills are on a **local mainnet fork** (mainnet program bytes and
a mainnet pool snapshot on a local validator), labelled `localfork`. No mainnet transaction was sent.

Run record: [`signals-proof.json`](signals-proof.json), written by
[`tools/localfork/signals-proof.mjs`](../../tools/localfork/signals-proof.mjs).

## What was broken (Dec 15, before this work)

| Problem | Evidence |
|---|---|
| Live calls came about 2.6 times an hour: too slow to film a notification every few minutes | Momentum + Fade replayed on CoinGecko's 24 h to Dec 15 21:00 UTC: SOL 23, BTC 22, ETH 17 calls |
| Bots and rules could not be created without a grant, and no grant is deployed on mainnet | `attach_strategy` / `add_rule` failed with `… sign a grant that includes it first` (`#grantMarket` in `agent-desk.mjs`) |
| Every Autopilot needed the grant program, which runs only on a local fork | `GrantAgent.start()` stops with `no open grant`; agent calls tick only inside it (`grants().autopilot.onTick`) |
| Only CoinGecko's SOL/BTC/ETH strategy calls reached the pad's CALL page; JUP and bot/rule signals had no "take this trade?" page | `CallDesk.onCall` dropped any call whose `source` was not `coingecko` or whose asset was not SOL/BTC/ETH |
| Passes and expiries were journaled, but there was no per-call log of what happened to each signal | — |

## What runs now

| Claim | Code | Test or run | Result |
|---|---|---|---|
| Strategy calls (Momentum, Fade) on live CoinGecko prices land on the pad's CALL page: asset, side, size, source, reason, expiry | [`strategy-calls.mjs`](../../desk/main/strategy-calls.mjs), [`call-subscriber.mjs`](../../desk/main/call-subscriber.mjs) | `strategy-calls.test.mjs` 10/10, `call-subscriber.test.mjs` 13/13 | works (standard profile unchanged: 5-minute rules, about 2.6 calls an hour) |
| **Recording profile**: a real call every 1–3 minutes on liquid markets (fewer when the market is flat) | `PROFILES.recording`, `MinuteFeed` (CoinGecko on-chain 1-minute candles of each asset's most-traded Solana pool) | the real `CallScanner` replayed over 16 h of recorded 1-minute candles (scanned Dec 15 04:58–21:04 UTC; re-measured Dec 16): 511 calls, 31.7 an hour, median gap 1.0 min, 89% of gaps ≤ 3 min, longest 15 min (`strategy-calls.test.mjs` asserts a median of 1–3 min, at least 75% ≤ 3 min and at least 20 an hour); live in the fork run: 17 live calls in the 26-minute run (22:04–22:30 UTC Dec 15, about 39 an hour; the first came 4.5 min after start, then a median gap of 1.0 min and a longest of 3.0 min; BTC 7, JUP 4, SOL 4, ETH 2). Run 1 that evening (21:22–21:50 UTC) had gaps of up to about 4.3 min | works, labelled `recording profile` on every call |
| A call becomes a "take this trade?" notification on the pad; YES routes it the way the keys do, NO or expiry is a pass | `CallDesk.offer/show/action/takeSpot/onSignal`, `spotRaiser` (the BUY/SELL keys' `propose()` path, PADFLOWS' `propose.mjs` called, not edited) | fork run: live SOL call → CALL page → BUY → decision with Meteora's quote → YES 820 ms → fill `mTH8DK1fRBFtXW9n1yFzJiWVWp38rgXRqVHEus67GRM7xw5VYu2ZU3dt32WCbYhimNEgEYRpYYngSenSnyfTDYZ`; JUP/BTC/ETH calls → NO → logged as passes | works |
| Every signal names its source and reason on the pad | `signalLabel()` in `call-subscriber.mjs` (spot and perp calls, bots, rules, the Autopilot), `strategy-routes.mjs` (the file's title), `longtail/calls.mjs` (`XOR Live` / `Long tail`): `source` is the badge ("Momentum", "Fade", "Bot dca-sol", "Rule r3", "Autopilot"), `reason` is one line of at most 160 characters | `call-subscriber.test.mjs` ("every spot signal carries a source badge and a one-line reason") | works: PADFLOWS' `signalSource()` (`pad-headline.mjs`) shows a display-ready `source` as the badge; padlink sends `source` and `reason` with each decision |
| Bots ("Run the momentum bot on SOL") | `agent-desk.mjs` signal mode: with no grant open a spot bot's fire is a CALL (or goes to the session Autopilot) | `agent-desk.test.mjs` 16/16 (Dec 16); fork run: DCA bot attached with no grant → `Buy SOL?` CALL → BUY → YES → fill `46udkSJ1BgrGVeMeGg8jqNKnf7Qn76gCeCH5hyDnPTTFuQxeNMTVBmau7TqQR68Wz5cmUL5N1QE1z4eug3YNaqZs` | works without a grant (with a grant: unchanged, trades inside it). Dec 16 fixes: a signal-mode DCA bot raised its buy every cooldown (60 min) instead of once per 24 h; a signal-mode bot never learned the fill, so grid and risk could not fire; both fixed (an offered call is the fire, a filled call is the remembered entry) |
| Rules ("Buy the dip on JUP 5%") | `add_rule` → same signal mode | `agent-desk.test.mjs` (signal-mode creation; Dec 16: "a rule with maxFires 1 raises ONE call"); fork run Dec 16: dip rule → one CALL → YES → fill, then `done` | works without a grant. Dec 16 fix: a signal-mode fire never counted toward `maxFires`, so a one-shot rule raised a call on every cooldown |
| Alerts ("Alert me when BTC is above 100k") | `set_alert` → the desk scheduler (`evalAlert` in `agent-rules.mjs`, live price) → `notify("alert")`: desk, pad screen, pad speaker | `agent-desk.test.mjs` ("price alerts fire once on their side of the level"); `price-alerts.test.mjs` 2/2 (the pad's own alert list) | works (never needed a grant) |
| Agents trade automatically (the XORR app's agents) | **session Autopilot** [`autopilot-session.mjs`](../../desk/main/autopilot-session.mjs): Claude `claude-haiku-5-5` tool loop (`trade` / `pass`), the session wallet, XORR `policy.ts` limits | `autopilot-session.test.mjs` 10/10 (Dec 16: refusal, the model's own pass, per day, cooldown, restart, leverage); fork runs: Dec 15 3 trades by itself, Dec 16 every limit one at a time (below) | works on the fork; mainnet needs Nick (below) |
| KILL stops it | `AgentDesk.kill` → `SessionAutopilot.kill` (pad KILL → `/key kill`, `/panic`) | `autopilot-session.test.mjs`, `agent-desk.test.mjs`; fork run: pad KILL (2.1 s hold) → stopped, 0 trades in the 2 min after | works |
| Every decision logged, passes included | `signal-log.jsonl` (each call: offered, shown, queued, decision, filled, passed, skipped, expired, refused) and `autopilot-session.jsonl` (start, trade, filled, pass, refused, failed, kill, idle) in the desk data dir | fork run: 46 lines in signal-log.jsonl; autopilot-session.jsonl: 1 policy, 1 start, 2 idle, 6 pass, 3 trade, 3 filled, 1 stop, 1 kill | works |
| Grant Autopilot (sign one grant on the pad) | `grant-desk.mjs`, `grant-agent.mjs`, `programs/xorr-grant` | `grant.fork.e2e.test.mjs` 1/1 and `grant.desk.e2e.test.mjs` 1/1, re-run on the fork Dec 16 (below) | local fork only: the grant program is not deployed on mainnet |
| Agent calls every `XORR_AGENT_CALL_MINUTES` | `agent-calls.mjs` | `agent-calls.test.mjs` 7/7 | true only while the **grant** Autopilot runs, or on `POST /autopilot/call`; with no grant the session Autopilot and the recording profile are the automatic paths |
| "Hire Momo" | `hire_strategy`, `strategy-market.mjs` `payAuthor` | `strategy-voice.test.mjs` 3/3; `agent-market.fork.e2e.test.mjs` 1/1 (re-run on the fork Dec 16: two $0.05 USDC payments to the author, then KILL paid nothing more) | fork or devnet only: on mainnet the payment is refused (`Setup required: mainnet strategy payments spend real USDC; this build pays on the local fork or devnet only`). The film rig's Momo listing is `level:below:1000000` on SOL, which fires on every look; it proves the payment path, not a strategy |
| XOR Live calls on the pad | `longtail/xorlive.mjs` (`XOR_LIVE_URL`) | `longtail.test.mjs` 5/5, `longtail-vertical.test.mjs` 3/3; the hosted `/api/live` answered 200 with an open call on Dec 15 | works when the desk has `XOR_LIVE_URL` |
| Strategy files: seeded, runnable ones raise one gated decision per run | `strategy-routes.mjs`, `strategy-files.mjs` | `strategy-files.test.mjs` 2/2, `agent-desk.test.mjs`; fork run Dec 16: 19 seeded, 7 runnable, each run once (the DCA file filled) | true; it is a one-shot look (`POST /strategies/run`). Dec 16: `bot:rebalance` and `bot:yield` files are listed as not runnable, with the reason (they read the whole book; agent calls run them) |
| Trained `rsi:21:25:50` | `trained-rules.mjs` | `trained-rules.test.mjs` 5/5, `agent-desk.test.mjs`; fork run Dec 16: `rsi-sol` bot read the latest closed hour with no error | one-shot runs worked; **as a bot it never ran before Dec 16** (the scheduler fetched no candles for trained rules: `Setup required: hourly candles`); fixed, and a bot now holds one position as the walk-forward test did. Numbers reproduced exactly (STRATEGIES.md) |
| Ten first-XORR survivors | `strategies/xorr/*` `kind:"reference"` | — | stored with their numbers, not run (as STRATEGIES.md already said) |

## The fork run

Local mainnet fork (genesis `Dkcuqhc5QwNpCRUDw3jj8up8PgAknAV3iSSuRegnJeUC`, RPC `http://127.0.0.1:28899`), desk in-process on 127.0.0.1:8715, the encrypted v2 pad simulator on 8716, session-wallet mode with a throwaway fork wallet (`FuH392R4zSmMrKBsnjwHqCyix97DvN5eFvGAgAjZKf6e`), recording (XORR_SIGNALS_PROFILE=recording, XORR_CALL_KIND=spot), live CoinGecko 1-minute candles. 2026-12-15T22:03:59.984Z to 2026-12-15T22:30:17.211Z. Command: `node tools/localfork/signals-proof.mjs` with the fork env from `tools/localfork/start.sh` and the CoinGecko and Anthropic keys loaded from `~/.config/grokbot`.

Two earlier runs that night (from 21:22 and 21:52 UTC) went through the same steps, with 2 pad fills and 3 Autopilot fills each. Their records were not kept. The first run looked the fills up only at the end, after the local validator had pruned those slots. The second hit a path bug (a space in the repo path) when writing the record. The harness now verifies each fill as it lands and writes to the right path.

**Pad path** (signal → CALL page → BUY → decision → YES → fill):

| Time (UTC) | CALL page | Call source | Answer | Decision page: badge · why | Fork signature (slot) |
|---|---|---|---|---|---|
| 22:08:30 | JUP moving down · -0.14% in 3 min, 10-min low | coingecko · recording | NO (pass: the fork has no JUP pool) | — | — |
| 22:11:30 | BTC moving up · 1.8 sd under 20-min mean | coingecko · recording | NO (pass: the fork has no BTC pool) | — | — |
| 22:14:10 | BTC moving up · +0.12% in 3 min, 10-min high | coingecko · recording | NO (pass: the fork has no BTC pool) | — | — |
| 22:15:30 | JUP moving up · +0.11% in 3 min, 10-min high | coingecko · recording | NO (pass: the fork has no JUP pool) | — | — |
| 22:17:10 | BTC moving up · +0.17% in 3 min, 10-min high | coingecko · recording | NO (pass: the fork has no BTC pool) | — | — |
| 22:18:45 | SOL moving up · +0.09% in 3 min, 10-min high | coingecko · recording | BUY (take it) | Momentum · Took the Momentum call (CoinGecko): +0.09% in 3 min, 10-min high | `mTH8DK1fRBFtXW9n1yFzJiWVWp38rgXRqVHEus67GRM7xw5VYu2ZU3dt32WCbYhimNEgEYRpYYngSenSnyfTDYZ` (6068) |
| 22:18:47 | Buy SOL? · bot dca-sol: recurring buy every 24h | bot | BUY (take it) | Bot dca-sol · Took the Bot dca-sol · dca call (Bot): bot dca-sol: recurring buy every 24h | `46udkSJ1BgrGVeMeGg8jqNKnf7Qn76gCeCH5hyDnPTTFuQxeNMTVBmau7TqQR68Wz5cmUL5N1QE1z4eug3YNaqZs` (6072) |

**Session Autopilot** (Claude `claude-haiku-5-5`, policy {"perTradeUsd":2,"dailyUsd":10,"markets":["SOL"],"venues":["meteora"],"maxLeverage":1,"cooldownSec":30,"tickSec":15}): 3 trades by itself, each confirmed on the fork.

| Time (UTC) | Signal | Autopilot's reason | Fork signature (slot) |
|---|---|---|---|
| 22:22:16 | Fade SOL 1.9 sd over 20-min mean → sell $2 on meteora | Fade SOL sell: price 1.9 sd above 20-min mean, no conflicting signal | `2i64wW47i2HXRq1hGjDxCsJkHwwJbDtYpsnCmuVLhPTBMPocGKG3qz1Vbd3AyXfB3RFnzqnckXgc2XSenFM7dHUf` (6452) |
| 22:25:16 | Momentum SOL +0.10% in 3 min, 10-min high → buy $2 on meteora | SOL momentum buy: +0.10% in 3 min, at 10-min high; within $2 per-trade limit. | `5h9fFJujeG3jc27fFZhmRZ9RChwdcPTUeBVCHHLDZgAX6z8pdFLgrwBP33G7iNcPm8q8qRutRh7zDm4XNPENkMmN` (6783) |
| 22:28:16 | Momentum SOL +0.20% in 3 min, 10-min high → buy $2 on meteora | SOL momentum buy: +0.20% in 3 min, at 10-min high; within limits. | `2R6qzmA5U1NZwHAneSuDsJbquxWqVCh6tbRYB6B3fEgLJbRU1XvJg5r9CxBm5VngSc6AAa59fyZf4x3C2aNA855C` (7115) |

Pad notices: auto_trade SELL $2 SOL (Autopilot); auto_trade BUY $2 SOL (Autopilot); auto_trade BUY $2 SOL (Autopilot).

Passes logged while it ran: 6, all calls outside its markets (BTC, ETH, JUP; the fork has no pools for them). Claude traded each of the 3 SOL calls it was given; its own passes would be logged the same way (`"by":"model"`).

**KILL**: the pad's KILL (2.1 s hold) at 22:28:17 UTC stopped it ({"at":"2026-12-15T22:28:16.963Z","reason":"KILL"}); trades in the 2 minutes after: 0; calls the scanner still saw in that time: 2.

## The Dec 16 audit run

Second local fork (genesis `ssM79CUt5ZPBcvuzrYWqqRFa2ksDDe3n8oXB8QoBQsu`, mainnet snapshot slot 475540315), same harness with
every phase (`SIGNALS_PHASES` unset), 2026-12-16T07:12:18Z to 07:30:05Z. Record:
[`docs/audit-dec16/agents-evidence/signals-proof-fork.json`](../audit-dec16/agents-evidence/signals-proof-fork.json) and `.log`.

| Step | What happened | Fork signature (slot) |
|---|---|---|
| Alerts | four alerts set around the live Pyth price ($54.983): above $1,000,000, below $55.53, above $55.53, below $54.43. Only "below $55.53" fired, once, at $54.983; the other three stayed active | — |
| Dip rule, no grant | one `Buy SOL?` CALL → BUY → YES → fill; rule `done`, fires 1 | `2c56P9Lnex58QDvEFSbo3AdggCSfBaaRxMEBhw7ybofFx8MtcAM5j7qvnF2smbq3Yjbo1JraF8z1i6JfZ3DFB9ww` (680) |
| Live call (CoinGecko 1m) | SOL moving up → BUY → YES | `2TBNKmx5w8X8U24P1N6Jn2EQfexD23JAmduk1N336TGcAfzWdWq6Y62AY4c7vTyUcjQ9n46xy5GqrW8p4zS2Z3Ku` (696) |
| DCA bot, no grant | `Buy SOL?` → YES | `2Cg8jK1jAAUg92h7DWTBeWC1vc9UP5JEZ6zdchoKs2n3zpM8LKQNtQy1YQdg48bVLMrkTmUfu3QvUiB42CKwC7Gu` (707) |
| Agent call (`POST /autopilot/call`) | risk agent: sell $4 SOL, "21.6% below remembered entry" (the entry is the fork snapshot's pool price, about $70, against a live $55) → YES; a second call at once answered "next call in 299 s" | `3cQW6g6vYHZWwn9bD96C7GvhRBzaHqhHi8YQXSh3YJ722QDkJx8NAkpQGxrQu1baUeSU3RPbwsPjdHUe8vY1CsF3` (694) |
| Autopilot: per trade $2, per day $3 (bot asks $5) | traded $2, then $1 ("fits the day's remaining room"), then passed by policy: "has placed $3 today, its limit of $3 a day" | fills at 07:13:13 and 07:13:27 |
| Autopilot: markets = SOL | a JUP bot signal passed by policy: "JUP is not in the Autopilot's markets (SOL)" | — |
| Autopilot: venues = jupiter | refused: "venue meteora is not in the Autopilot's venues (jupiter)" | — |
| Autopilot: Permissions off for Meteora | refused: "Permissions do not auto-accept spot on meteora; the Autopilot never asks the pad" | — |
| Autopilot: cooldown 90 s | fills at 07:15:02 and 07:16:45 (103 s apart); signals in between were held, then passed as expired | — |
| Autopilot: a buy and a sell on SOL at once | Claude passed both (`by:"model"`): "Conflicts with the open SOL sell signal; holding off until the direction is clear." | — |
| Autopilot: max leverage | not exercisable: the session Autopilot trades spot only, every trade 1x | — |
| Autopilot on live calls | Momentum buy $2 ("+0.42% in 3 min, at 10-min high") and Fade sell $2 ("2.2 sd above 20-min mean"), each confirmed | `DUXfrk5pTtWG4t7KJJrihQ512SqWTQY4GqCtCX1KqKxGS2fQqMctcD5Zt2PnZfKSdDr9TXqf7SW874PduwdCuXv` (1502), `iF3ECUrBiwjydjcnpqpMBVTiFJ72cTcdNyoY546yBi9qbPLGMUJVfMV5UD1iDv3PnHRBZegiJTAwxp8VdWmwqTE` (1715) |
| KILL | pad KILL at 07:27:59: stopped; 0 trades in the 2 minutes after (1 call seen); start while killed → 503 "Killed: re-arm on the pad first" | — |
| Desk restart | a fresh `node desk/main/server.mjs` on the same data dir: running false, policy kept, today $11 spent in 6 trades, last trade time and 30 recent decisions kept; start again → 200 running | — |
| MCP (`@modelcontextprotocol/sdk` client over stdio, no grant) | 5 tools listed; `grant_status`, `markets`, `open_trade`, `close_trade` refused ("no open grant: it was revoked or never signed; sign one on your pad"); `activity_log` answered `[]`; after `/panic` `open_trade` still refused | — |

A first run that morning (07:04 UTC) stopped at the limits step: its test bot used a level of $1,000,000 so it fired on every
look, and Claude passed each of those signals as "misconfigured level, not a real entry signal" (8 passes, kept in
`signals-proof-fork-run1-model-passes.jsonl`). The harness now arms bots 0.3% from the live price.

## Start the recording profile (for filming)

The desk reads two settings at start. Both are labelled on the pad and on `GET /calls`.

```sh
set -a; . ~/.config/grokbot/coingecko.env; set +a          # the Analyst key: 1-minute on-chain candles
XORR_SIGNALS_PROFILE=recording node desk/main/server.mjs     # or the desk's usual launcher with this variable set
```

- `XORR_SIGNALS_PROFILE=recording`: a local scanner on 1-minute candles for SOL, BTC, ETH and JUP (it replaces the hosted
  brain's call stream; `XORR_CALLS=off` still turns calls off). Calls last 60 s. Expect a call every 1–3 minutes; a quiet
  market gives fewer, never invented ones.
- `XORR_CALL_KIND=spot` (optional): SOL/BTC/ETH calls become spot buys/sells through the keys' router instead of the
  Jupiter Perps ticket. JUP calls are always spot (there is no JUP perp).
- Each call on the pad: headline (`SOL moving up`), Strategy (`Momentum · 1m`), Why (`+0.12% in 3 min, 10-min high`),
  Size or Preset, a countdown, and `CoinGecko 1m · recording`. BUY takes it, SELL takes the other side, NO passes.
- The session Autopilot: `POST /autopilot/session/policy` then `POST /autopilot/session/start` (below). While it runs,
  calls go to it instead of the pad, and each fill shows on the pad as `Autopilot bought $2 SOL: …`.

## The session Autopilot

| | |
|---|---|
| Brain | Claude `claude-haiku-5-5`, two tools: `trade(signal_id, usd, reason)` and `pass(signal_id, reason)`. One trade per turn. No sampling parameters; a `refusal` stop is logged as a pass. |
| Signals | every open call (strategy calls, bot and rule signals) the CallDesk hands it |
| Limits (`POST /autopilot/session/policy`) | `perTradeUsd`, `dailyUsd` (XORR `policySize()`: clamp to the per-trade cap, then to what is left today, else refuse "has placed $X today, its limit of $Y a day"), `markets`, `venues`, `maxLeverage`, `cooldownSec`, `tickSec`. They only narrow: `propose()` (memory limits), Permissions and the executor's gate still apply. |
| Setup it refuses to start without | wallet mode `session`; Permissions auto-accept for `spot` and one of its venues; `ANTHROPIC_API_KEY`; armed. All missing steps are listed in one `Setup required:` error. |
| How a trade executes | `propose()` → `SignalQueue.create` → the desk says "Auto-accepting …" on the pad → executor signs with the session wallet. If speech fails the decision would wait on the pad, so the Autopilot refuses it instead (it never asks the pad). |
| Pad notice | after the fill's `receipt`: padlink's `autoTrade()` (PADFLOWS), which sends the firmware's `auto_trade` notice ("Autopilot bought $2 SOL", source badge, reason); on a desk without it, `{type:"reply", headline:"Autopilot", text:"Autopilot bought $2 SOL: <reason>"}`. The grant Autopilot's buy fills send `auto_trade` too, next to their existing `AUTOPILOT …` reply. |
| KILL | pad KILL (2 s), `/key kill` or `/panic` → `AgentDesk.kill` → `SessionAutopilot.kill`: timer stopped, open signals logged as passes, the trade in flight refused; it stays off until started again on an armed desk |
| Routes | `GET /autopilot/session`, `POST /autopilot/session/{policy,start,stop,kill,offer}` |

## What still needs Nick

- **Mainnet session Autopilot** (real money): wallet mode `session` with `XORR_ALLOW_MAINNET=I_ACKNOWLEDGE_REAL_FUNDS`, a
  funded session wallet, Permissions auto-accept for spot on the chosen venue (`POST /permissions`), then
  `POST /autopilot/session/policy {"perTradeUsd":5,"dailyUsd":25,"markets":["SOL"],"venues":["jupiter","meteora"]}` and
  `POST /autopilot/session/start`.
- **Recording**: restart the live desk with `XORR_SIGNALS_PROFILE=recording` (and `XORR_CALL_KIND=spot` for spot calls).
- **Grant Autopilot on mainnet**: deploy `programs/xorr-grant` (see [MAINNET.md](../MAINNET.md)).

## README changes recommended on Dec 15 (all five are in the README as of Dec 16)

1. "Hold MIC" (line 91), replace
   `rules and bots trade inside the on-chain grant's caps, and KILL stops all of them.` with
   `rules and bots trade inside the on-chain grant's caps when a grant is open; with no grant (mainnet today) each fire is a CALL on the pad that YES takes, or the session Autopilot trades it inside its limits. KILL stops all of them ([signals](docs/hardware-dec16/SIGNALS.md)).`
2. "Trading brain and voice" (line 710), replace `**Agent calls.** While Autopilot runs,` with
   `**Agent calls.** While the grant Autopilot runs (or on \`POST /autopilot/call\`),`.
3. "Autopilot", before "### Any agent, same limits" (line 435), add:
   `### Without a grant: the session Autopilot` /
   `Where no grant is deployed (mainnet today), Claude Haiku trades the desk's live signals by itself with the desk's session wallet, inside limits you set (per trade, per day, markets, venues, max leverage, cooldown), the way the first XORR's agents did. Every trade still passes the desk's gate and your Permissions, the pad shows "Autopilot bought $2 SOL: …" for each fill, every decision (passes too) is logged, and KILL stops it at once. Proof on a local mainnet fork: [docs/hardware-dec16/SIGNALS.md](docs/hardware-dec16/SIGNALS.md).`
4. "Safety model" (lines 603–604), replace `it has no tool to accept, sign, execute or change policy.` with
   `it has no tool to accept, sign, or change policy. The session Autopilot's model calls \`trade\`, which executes only where your Permissions auto-accept that venue and kind, after the desk speaks it, through the same gate; it cannot change its limits or Permissions.`
5. "Setup", add: `XORR_SIGNALS_PROFILE=recording` runs the strategy calls on 1-minute candles (SOL, BTC, ETH, JUP; a call every 1–3 minutes, labelled "recording profile", no measured edge); see [SIGNALS.md](docs/hardware-dec16/SIGNALS.md).

## Changes requested in files SIGNALS does not own (status Dec 16)

The three requests made here on Dec 15 have landed (checked Dec 16): `pad-hardware.mjs` builds the pad's Autopilot page from the
session Autopilot when no grant is open (`sessionRecord`) and `desk:resume` starts it; `agent-tools.mjs` has
`autopilot_session` (status, start, stop, set_policy; start and any raised limit wait for the owner's yes); `pad-keys.mjs`
`agentCall()` gives each agent call its agent's name as `source`.
