# CoinGecko audit, Dec 16 2026

Auditor: COINGECKO. Scope: every CoinGecko / GeckoTerminal call in xorrpad, the numbers the product shows, rate and
credit use, attribution, the hosted services (read-only) and every CoinGecko claim in the README sections "Long Tail
entry" and "How XOR started", the scout, XOR Live and the pad's price pages.

Key used: the Analyst key from `~/.config/grokbot/coingecko.env` (sha256 prefix `49c4edb9`, never printed).
`GET /key` at 07:05:36 UTC: plan "Other", 500 requests/min, 500,000 credits/month, **325,119 used, 174,881 left**.
All live reads below are from Dec 16, 06:40–07:15 UTC. No mainnet transactions; nothing on the VPS was changed.

**Totals: 37 rows. PASS 21 · FIXED 9 · DOC 5 · NEEDS NICK 1 · FALSE 1.**

After the audit, row 33 (attribution) became true: the badge's chart screen says "Data by GeckoTerminal" (app 1.2.1),
and the pad's hourly chart draws "HOURLY · DATA · GECKOTERMINAL" from the desk's new `/pad/chart` `source`, `credit` and `at`
(`desk/test/chart-credit.test.mjs`, 2 / 2 live).

## 1. Claims ledger

| # | Claim (short quote) | Where (file:line) | Code | How I ran it | Result | Evidence |
|---|---|---|---|---|---|---|
| 1 | "Data by CoinGecko" on the live demo | README.md:38 | apps/xor-live/public/index.html:85, :126 | `curl https://xor-live.201-18-198-162.sslip.io/` | PASS | page: "Data by CoinGecko: on-chain trending and new pools, pool OHLCV (hour and minute), token info, top holders and the OnchainTrade WebSocket" |
| 2 | "Scan (every 5 min) with CoinGecko's REST API (Analyst plan)" | README.md:64 | apps/xor-live/server.mjs:27 (`SCAN_EVERY_S` 300) | `curl …/api/health`, `…/api/live` | PASS | health: plan `pro`, stream ready, coingeckoCalls 2142, errors 0; decisions at 06:09, 06:14, 06:19 … 06:44 UTC (5 min apart) |
| 3 | "deep reads of the few that pass (hourly OHLCV, token info, top holders)" | README.md:65; docs/hackathon/LONG-TAIL-SUBMISSION.md:93 | desk/main/longtail/scout.mjs:137-148 | read the scan; counted tools in `/api/live` | DOC | the scan reads hourly OHLCV and token info only; top holders are read by Claude's `top_holders` tool (4 of the last 8 decisions). README:65 → "deep reads of the few that pass (hourly OHLCV, token info) plus the mint's authorities from Solana; Claude reads the top holders with its `top_holders` tool". SUBMISSION:93 → "Discovery, the screen, the deep reads (OHLCV, token info), the top holders Claude asks for, the live trade stream that …" |
| 4 | "CoinGecko's WebSocket (`OnchainTrade`): side, USD size, price and trader wallet" | README.md:67-68 | apps/xor-live/server.mjs:86-100 | live G2 probe; `apps/xor-live/test/coingecko-stream.live.test.mjs` | PASS | G2 rows carry `ty` b/s, `vo` USD, `pu` USD price, `txf` wallet, `tx`, `pa`, `t` in ms; live test 1/1 |
| 5 | "(and the hottest rejected pools)": the stream's pool list | README.md:67 | apps/xor-live/server.mjs `Stream.setPools`; agent.mjs `runScan` | `/api/health` trade counter over 63 s; VPS logs, 48 h | FIXED | counter 791,505 → 792,290 in 63 s (about 750 messages/min, about 75 credits/min) while the 8 watched pools showed about 310 trades/min; 188 log lines "Pool address subscription already exist" (every scan re-sent the whole list, and dropped pools were never unsubscribed). Now `unset_pools` for dropped pools, `set_pools` for new ones only, rejected pools capped by `XOR_TAPE_POOLS` (default 8). Live test: a dropped pool gets 0 trades after `unset_pools`; the kept pool keeps streaming |
| 6 | Stream needs "COINGECKO_PLAN=pro" | apps/xor-live/server.mjs:5 | server.mjs `Stream.connect` | read code; `.env` plan name | FIXED | the stream required the literal `pro`, so the plan name `analyst-hackathon-until-2026-12-31` (local env) was refused while REST accepted it. Now read with `cgPlan()`; same fix in pad-web, pad-cloud and history.mjs |
| 7 | "at least 8 trades from 4+ wallets, buyers outnumbering sellers, $300+ bought and 1.5× the selling" | README.md:69-70 | apps/xor-live/agent.mjs:119 | read code; `node --test test/agent.test.mjs` | PASS | `f.trades >= 8 && f.buyers >= 4 && f.buyers > f.sellers && f.buyUsd >= 300 && f.buyUsd >= 1.5 * f.sellUsd`; agent + badge-api tests 7 pass, 2 live skipped |
| 8 | Tool loop "`minute_candles`" | README.md:71 | apps/xor-live/agent.mjs:144 | `/api/live`; `apps/xor-live/test/coingecko-stream.test.mjs` | FIXED | it priced the pool's default (base) side, so a token quoted against SOL on the base side would read SOL's candles, and "30 minutes" was the last 30 bars (a quiet pool's 30 bars reached back an hour), cached 5 min. Now `token=<mint>`, only bars opened in the last 30 min, cached 60 s. `/api/live` tools: survivors 8, live_tape 8, minute_candles 8, top_holders 4, pass 8 |
| 9 | "graded a win (+4.32% over 30 min)" | README.md:83 | apps/xor-live/agent.mjs:276-289 | re-read Pro `pools/HdngvF…/ohlcv/minute?token=<mint>&before_timestamp=end+60` | PASS | entry 0.004748618463775592, exit 0.004953752678008623, +4.32%: identical to docs/proof/xor-loop-2026-12-15.json `grade.callGrade` |
| 10 | XOR's record (each call graded from CoinGecko minute candles) | `/api/badge`, `/api/live` | agent.mjs `gradeCalls` | recomputed 4 graded TWO calls (8e1e15, 524be9, 7049aa, da30e1) | PASS | −7.24, −2.37, +4.5, +4.53: exact; record n 30, wins 12, losses 14, pnl −0.08% |
| 11 | "trending … cached 60 s. 502 with the error when CoinGecko fails" | docs/xor-live/CONTRACT.md:63-64 | apps/xor-live/server.mjs:142, :194 | `/api/trending` vs Pro `trending_pools?duration=1h` at 06:53:51Z | PASS | same 10 mints, same order; volume and liquidity within 0–7%; 6/10 prices within 0.7%; Popcat (+728% in 24 h) and SONNY off 35% and 16%, explained by the 38 s cache age |
| 12 | "The Dec 7 scout's read-only demo: https://xorrpad-longtail.vercel.app (cached scans…)" | README.md:187 | apps/longtail-demo/server.mjs:24, :59 | `curl` the page and its API (`window.LT_API` = `xorrpad-longtail-api.201-18-198-162.sslip.io`) | PASS | page 200; `/api/scan` 200, cachedAt 2026-12-15T10:31:50Z (shown as "Scanned … ago"); a visit started a rescan, new cachedAt 2026-12-16T07:04:20Z; ttlSeconds 3600, dailyScans 16, plan demo. `xorrpad-longtail.vercel.app/api/scan` is 404 by design |
| 13 | "It pulls CoinGecko's trending pools and new pools for Solana" | README.md:194 | scout.mjs:126-129 | demo `/api/scan` | PASS | discovered 40 (20 trending + 20 new), coingeckoCalls 12 |
| 14 | Screen "on CoinGecko's own numbers"; "Each failed rule is counted on screen" | README.md:195-204 | scout.mjs:22 `DEFAULT_RULES` | `/api/live` `rejectedBy`; `desk/test/coingecko-feeds.live.test.mjs` | PASS | rejectedBy {pool age 21, liquidity 20, 24 h volume 20, buys in the last hour 9, …}; live test: every field the screen reads exists, USD and percent |
| 15 | "Deep read of the five best survivors" | README.md:205 | scout.mjs:22 `deepRead: 8`, :137 | read code | DOC | → "Deep read of the eight best survivors:" |
| 16 | "CoinGecko hourly OHLCV gives the 6 h trend, the distance from the 24 h high and a sparkline" | README.md:206 | scout.mjs:142 | `desk/test/coingecko-feeds.test.mjs`; live test | FIXED | no `token` was sent, so a long-tail token on the quote side of a "SOL / X" pool got SOL's candles. None of the 20 trending/new pools on Dec 16 was quote-side, so no sampled scan was wrong. Live: `token=USDC` on SOL/USDC gives closes of $1.00 against $55 by default |
| 17 | "CoinGecko token info gives holder count and top-10 share" | README.md:207 | coingecko.mjs:120, :159 | live test | PASS | `holders` integer > 0, `top10Pct` in (0, 100] |
| 18 | Endpoint table: trending_pools, new_pools, ohlcv/hour, tokens/{mint}/info | README.md:223-226 | coingecko.mjs:103-120 | each called live with the Analyst key | PASS | all 200; every field `normalizePool` / `normalizeInfo` reads is present; OHLCV rows `[t s, o, h, l, c, v USD]`, newest first (the code sorts), network id `solana` |
| 19 | "`top_holders` … used when `COINGECKO_PLAN=pro`" | README.md:227 | coingecko.mjs:124; apps/xor-live/agent.mjs:156 | live test; keyless run | DOC | it is XOR Live's tool, not the desk scan, and any plan name `cgPlan()` reads as Analyst works (e.g. `analyst-…`). → "\| `GET /onchain/networks/solana/tokens/{mint}/top_holders` \| top holders (Analyst plan only) \| Claude's `top_holders` tool in XOR Live; other plans answer "gated" \|" |
| 20 | "Analyst \| `pro-api.coingecko.com` \| 500 calls/min" | README.md:233 | coingecko.mjs:26 | `GET /key` | PASS | `rate_limit_request_per_minute` 500 (the monthly 500,000 credits are the real limit: row 37) |
| 21 | "Demo \| `api.coingecko.com` \| 30 calls/min" | README.md:234 | coingecko.mjs (gap 2100 ms) | read code; demo container logs, 48 h | PASS | client pacing is ≤ 28.6 calls/min; longtail-demo and radar logs: no 429 in 48 h |
| 22 | "No key \| `api.coingecko.com` \| shared per IP \| refuses OHLCV and token info" | README.md:235 | coingecko.mjs keyless path | keyless `curl` of trending, new pools, OHLCV, info | DOC | keyless answers 401 to every `/onchain` endpoint, trending and new pools included. → "\| No key \| `api.coingecko.com` \| shared per IP \| refuses every on-chain endpoint (401) \|" |
| 23 | "those refused reads come from … GeckoTerminal's public API, and the source label says so" | README.md:237 | coingecko.mjs:84 | `node` with no key | PASS | trending 20 pools, OHLCV 24 bars, provider "CoinGecko on-chain data via GeckoTerminal's public API (keyless)", top holders `gated` |
| 24 | "Calls are paced and cached, and a 429 is retried" | README.md:238 | coingecko.mjs `get()`; history.mjs:270; strategy-calls.mjs `MinuteFeed` | read code; `coingecko-feeds.test.mjs` | FIXED | the scout's client and history.mjs were right. The recording profile's `MinuteFeed` polled straight through 429 and 5xx. It now pauses all pulls (Retry-After, else 40 s doubling to 5 min), and the points it holds keep their own times, so the scanner's 3-minute staleness check stops calls instead of treating old prices as live |
| 25 | "The key is read by name and never logged or committed" | README.md:238 | — | `git grep -q` for the key value; grep 48 h of xor-live, xorrpad-brain, xor-pad and longtail-demo logs for the key header and query names | PASS | not in tracked files; 0 matches in each log |
| 26 | "brain watches BTC, ETH and SOL on CoinGecko's live price stream (WebSocket, seeded with 24 h over REST)" | docs/hackathon/LONG-TAIL-SUBMISSION.md:39 | strategy-calls.mjs:180, :190; apps/pad-cloud/server.mjs | brain `/v1/calls/latest` vs CoinGecko `market_chart/range`; live `LivePrices` test | PASS | 8 calls, price off 0.000–0.137% (tolerance 0.3%); seed ≥ 280 five-minute points per coin; WebSocket ticks within 0.5% of REST |
| 27 | The brain's call feed without a key | apps/pad-cloud/server.mjs:263-266 | — | brain on :8742, no key, then stopped by PID | FIXED | was 503 "Setup required: call scanner not deployed"; now 503 `{"error":"Setup required: COINGECKO_API_KEY (CoinGecko Analyst key) for live prices"}` |
| 28 | "1-minute candles of each asset's deepest Solana pool" | docs/hardware-dec16/SIGNALS.md:25 | strategy-calls.mjs `MINUTE_POOLS` | Pro pool lists per asset (liquidity, 24 h trades) | DOC | SOL/USDC Orca is the deepest real SOL pool ($13.7M); cbBTC/USDC Orca ($2.74M) is second to cbBTC/SOL ($3.33M); JUP/SOL Orca ($388k) is shallower than JUP/SOL Meteora ($1.27M). All four are the most-traded (73.7k / 30.4k / 12.3k trades in 24 h). → "each asset's most-traded Solana pool". Code comment fixed |
| 29 | "Recording profile: a real call every 1–3 minutes on liquid markets" | SIGNALS.md:26 | strategy-calls.mjs `PROFILES.recording`, `CallScanner` | the real scanner on live CoinGecko candles for 8 min | PASS | 07:04:46–07:12:46 UTC: 8 calls in 8.03 min, one a minute (SOL, BTC, ETH, JUP in turn, all Momentum "down" while the market fell), 96 pulls = 12 REST calls/min, errors {}; three calls re-checked against settled CoinGecko candles in section 4 |
| 30 | Recording-profile prices = CoinGecko prices ("cbBTC/WETH … track the coin within basis points") | strategy-calls.mjs `MinuteFeed`, MINUTE_POOLS comment | — | desk-compare.mjs at 07:02:20Z vs `simple/price` | PASS | last 1-minute close vs CoinGecko: SOL 0.083%, BTC (cbBTC) 0.002%, ETH (WETH/SOL) 0.057%, JUP 0.135% (tolerance 0.5%) |
| 31 | Pad live chart: "SOL / BTC / ETH move on live CoinGecko prices" · "Data · CoinGecko" | desk/app/src/three/PadModel.jsx:113, :184 | call-subscriber.mjs `LiveChart` | same run | PASS | price off 0.053% / 0.111% / 0.083%; 24 h change off 0.35 / 0.48 / 0.38 pp (LiveChart takes it from the 5-minute point 24 h back, not CoinGecko's own figure); tolerance 0.3% and 0.5 pp |
| 32 | Pad hourly chart (`/pad/chart?hours=`, the ambient screen) | desk/main/server.mjs:971-981 | candles.mjs `marketCandles` | same run | PASS | last close (the 07:00 bar) vs CoinGecko at 07:02: SOL 0.06%, BTC (WBTC/USDC) 0.247%, ETH (WETH/USDC, a $119k pool) 0.169%, JUP (JUP/USDC Meteora, $161k) 0.395%; 24 h change within 0.44 pp. It has no source or time field: request R2 |
| 33 | "Data by CoinGecko, attributed wherever it shows" | desk/app/src/screens/LongTail.jsx:4; README.md:221 | — | read every page and screen that shows CoinGecko data | FALSE | shown on the XOR Live page, web pad, brain page, demo page, desk Long tail tab, pad live chart, badge XOR and Trending tabs (main.lua:624, :659). Missing on the badge's chart screen (keyless GeckoTerminal, where attribution is required) and the desk's hourly `/pad/chart`. True text until R1 and R2 land: "Data by CoinGecko, attributed wherever it shows except the badge's chart screen and the pad's hourly chart" |
| 34 | Badge chart from GeckoTerminal | badge/server/src/chart.ts | — | `bun test test/unit/chart.test.ts` | FIXED | on any error it served the last good chart forever, with no time on it. Now only if under 15 min old, and the JSON carries `at` and `src: "GeckoTerminal"` |
| 35 | Web pad footer "Data by CoinGecko (through XOR Live)" | apps/pad-web/public/index.html:168 | apps/pad-web/server.mjs:43 | xor-pad log "history via CoinGecko's on-chain API (Analyst key)" | FIXED | the web pad reads candles from CoinGecko directly; only XOR's calls and trending come through XOR Live. Now "Data by CoinGecko (on-chain candles; XOR's calls and trending through XOR Live)" |
| 36 | History candles are cached on disk forever | desk/main/history.mjs:512-523; candles.mjs | — | `coingecko-feeds.test.mjs` | FIXED | a page read within 3 min of its last bar's close was stored forever, possibly with that bar unfinished. Now it is served but not stored, and `CandleCache` re-reads its newest bar while it can still settle |
| 37 | Credits for the rest of the hackathon (the Analyst key, shared) | VPS containers zerem-zerem-1, clashy-cg-social-1, meari-meari-1, xorrpad-brain, xor-live, xor-pad; local desk | — | `GET /key` at 06:44:58, 06:54:47, 07:05:36 UTC | NEEDS NICK | 322,422 → 323,797 → 325,119 used: 122–140 credits/min across everything on this key. 174,881 left, so it is empty in about 21–24 h (around **Dec 17, 04:00–07:00 UTC**). XOR Live's stream was about 75/min of that (row 5). Commands below |

## 2. Inventory of every CoinGecko / GeckoTerminal call

Hosts: **Pro** = `https://pro-api.coingecko.com/api/v3` with header `x-cg-pro-api-key`; **Demo** =
`https://api.coingecko.com/api/v3` with `x-cg-demo-api-key`; **GT** = `https://api.geckoterminal.com/api/v2`, no key;
**WS** = `wss://stream.coingecko.com/v1?x_cg_pro_api_key=…` (key in the query; never logged, row 25).
Plan comes from `cgPlan(env)` (desk/main/longtail/coingecko.mjs): key + `pro`/`analyst*`/`lite`/`enterprise`/`paid` → Pro;
key alone or `demo` → Demo; no key → keyless (Demo host, falls back to GT on 401/429); an unknown plan name throws
`Setup required`.

| file:line | Host + endpoint | Key / plan | Header | Feature | Cache + TTL | Pacing | Error path |
|---|---|---|---|---|---|---|---|
| desk/main/longtail/coingecko.mjs:103 | `/onchain/networks/solana/trending_pools?duration=1h` | Pro / Demo / keyless→GT | pro / demo / none | scout discovery; XOR Live `/api/trending`, badge Trending | 60 s | queue: 150 ms Pro, 2100 ms Demo, 7000 ms keyless (GT 2100 ms) | 429 → retry after 20/40/60 s; 401/403 → "Setup required: COINGECKO_API_KEY …"; keyless 401/429 → GT, labelled; else throws |
| coingecko.mjs:106 | `/onchain/networks/solana/new_pools` | same | same | scout discovery | 60 s | same | same; scout logs and goes on with trending only |
| coingecko.mjs:109 | `/onchain/networks/solana/pools/{pool}` | same | same | pool refresh | 60 s | same | same |
| coingecko.mjs:114 | `/onchain/networks/solana/pools/{pool}/ohlcv/{hour\|minute}?aggregate&limit&currency=usd&token=` | same | same | scout deep read (hour, 24); XOR Live `minute_candles` (minute, 30) | hour 300 s, minute 60 s (FIXED) | same | same |
| coingecko.mjs:120 | `/onchain/networks/solana/tokens/{mint}/info` | same | same | holders, top-10 share, authorities, GT score | 600 s | same | same |
| coingecko.mjs:125 | `/onchain/networks/solana/tokens/{mint}/top_holders` | Pro only | pro | XOR Live `top_holders` tool | 600 s | same | other plans: `{holders:null, gated:…}`, no call |
| apps/xor-live/agent.mjs:281 | `…/pools/{pool}/ohlcv/minute?limit=40&before_timestamp&token=<mint>` | Pro | pro | 30-minute grade of each call | 1 h | through the same client, ≤ 3 calls a minute | logged; retried on the next minute's run |
| apps/xor-live/server.mjs:86 | WS `OnchainTrade` (G2), `set_pools` / `unset_pools` | Pro only (`cgPlan`, FIXED) | query | live tape, trigger, position grading | — | 0.1 credit per message; pools of the latest scan only (FIXED) | reconnect 2 s doubling to 60 s; status in `/api/health` |
| apps/xor-live/server.mjs:142, :194 | trending via `cg.trendingPools()` | Pro | pro | `/api/trending` (badge, web pad) | 60 s in the server | client queue | 502 `CoinGecko trending pools: <error>` |
| desk/main/longtail/calls.mjs:79; apps/longtail-demo/server.mjs:34; tools/localfork/dump-longtail.mjs:43 | `scout.scan()` (rows above) | desk: env; demo container: Demo key (`01f67e5e`), plan unset | | desk Long tail tab and TAIL key; Dec 7 demo; fork snapshot | demo: one scan per hour at most, ≤ `DAILY_SCANS` (16 on the VPS) | | demo serves the last scan with its age |
| desk/main/strategy-calls.mjs:180 | Pro `/coins/{id}/market_chart?vs_currency=usd&days=1` | Pro (`coingeckoKey`) | pro | `LivePrices` seed: 24 h of 5-minute prices | none (once at start) | 3 calls | `seedError` set; the scanner refuses to start without a seed |
| strategy-calls.mjs:190 | WS `CGSimplePrice` (C1) for bitcoin, ethereum, solana | Pro | query | standard profile prices; pad live chart | — | about 18 messages/min (1.8 credits) | reconnect 2 s doubling to 60 s; REST poll meanwhile |
| strategy-calls.mjs:220 | Pro `/simple/price?ids=…&include_last_updated_at=true` | Pro | pro | fallback while the socket is silent | — | every 20 s, only while silent | logged; points keep CoinGecko's own times |
| strategy-calls.mjs:258 | `/onchain/networks/solana/pools/{pool}/ohlcv/minute?aggregate=1&limit=180&currency=usd&token=<mint>` | Pro (Demo host if plan says demo) | pro / demo | `MinuteFeed`, recording profile | none | 4 pools every 20 s = 12 calls/min | 429/5xx → pause (Retry-After, else 40 s doubling to 5 min) (FIXED) |
| desk/main/history.mjs:488 | GT `tokens/{mint}/pools?include=base_token,quote_token,dex` (→ Pro `/onchain/…` via `geckoRoute`, :262, FIXED) | Pro only if `cgPlan()` says pro | pro | backtests, candles, pad hourly chart, web pad | disk, 24 h | 250 ms Pro, 2100 ms GT | 429 → Retry-After, 3 tries; 5xx → `HistoryUnavailable` → Pyth |
| history.mjs:512 | `pools/{pool}/ohlcv/{minute\|hour\|day}?limit=1000&before_timestamp&token=base` | same | same | same | disk, forever; a page that may still settle is not stored (FIXED) | same | same |
| desk/main/candles.mjs (`CandleCache`, `marketCandles`) | history.mjs (above) | | | pad charts, Autopilot, backtests | memory + disk per series; newest bar re-read while it can settle (FIXED) | | the error reaches the caller |
| apps/pad-web/server.mjs:43; apps/pad-cloud/server.mjs:158 | wraps history.mjs reads from GT → Pro `/onchain` | Pro only if `cgPlan()` says pro (FIXED) | pro | web pad and brain history | as history.mjs | as history.mjs | as history.mjs |
| badge/server/src/chart.ts:41, :58 | GT `tokens/{mint}/pools?page=1`; GT `pools/{pool}/ohlcv/minute?aggregate=15&limit=96&currency=usd&token=<side>` | none (public GT) | none | badge chart screen | pools 1 day, candles 5 min | GT public (30/min) | old chart only if under 15 min old (FIXED), else the error |
| tools/train/coingecko-hourly.mjs:19 (AGENTS, new, untracked) | Pro `/coins/{id}/ohlc/range?interval=hourly` | Pro | pro | training data | fixtures on disk | sequential | throws |
| desk/main/call-subscriber.mjs:171-178 | builds `CallScanner` / `LivePrices` (rows above); no direct call | | | `/calls`, pad CALL page, live chart | | | |

## 3. Live endpoint checks (Analyst key, once each)

- trending_pools, new_pools, pools/{addr}, ohlcv/hour, ohlcv/minute, tokens/{mint}/info, tokens/{mint}/top_holders,
  tokens/{mint}/pools, market_chart, simple/price, `/key`: all 200. Response headers carry `s-maxage` 10–60 s.
- Fields: every field the code reads exists. `price_change_percentage` values are percent strings; OHLCV `t` and
  `last_updated_at` are seconds; `market_chart` and G2 `t` are milliseconds; C1 `t` is seconds.
- Candles: newest first, including the forming bar; the code sorts ascending. Minute candles skip minutes with no trade
  (gaps of 120 s seen on quiet pools: this is what broke `minute_candles`, row 8).
- `token` defaults to the base token; `token=<mint>` or `token=quote` prices the other side (row 16).
- Keyless `api.coingecko.com/api/v3/onchain/*` answers 401 everywhere (row 22); keyless `simple/price` answered 429. GT public answers 200.
- Top holders' top-10 sum includes an "LP" holder (21.6% for one pool). Note only.
- Pools: `MINUTE_POOLS` are the most-traded pools (row 28). `history.selectPool` (largest USDC/USDT pool) picks thin
  pools for ETH (WETH/USDC $119k; WETH/SOL has $2.79M), JUP (JUP/USDC Meteora $161k) and BTC (WBTC/USDC $152k). The
  code says what it does; the numbers still match within 0.4% (row 32). Note for AGENTS/backtests.

## 4. Same-moment comparisons

| What | When (UTC) | Against | Tolerance | Worst difference |
|---|---|---|---|---|
| XOR Live `/api/trending` | 06:53:13 (cache 38 s) | Pro trending_pools 1h | same rows and order; numbers within the cache age | rows/order exact; volume/liquidity ≤ 7%; price 35% on a +728% token |
| Brain `/v1/calls/latest`, 8 calls | 06:53:51 | Pro `market_chart/range`, nearest 5-minute point | 0.3% | 0.137% |
| XOR Live graded calls, 4 + the README's +4.32% | 06:53, 07:08 | Pro minute OHLCV, same rule | exact | exact |
| `MinuteFeed` (recording profile) | 07:02:20 | `simple/price` | 0.5% | JUP 0.135% |
| `LiveChart` (pad live chart) | 07:02:20 | `simple/price` | 0.3%, 0.5 pp | BTC 0.111%, 0.48 pp |
| `marketCandles` (pad hourly chart) | 07:02:20 | `simple/price` | 0.5%, 0.5 pp | JUP 0.395%, BTC 0.44 pp |
| Recording calls (SOL 07:08:46, BTC 07:09:46, JUP 07:07:46) | 07:12 | Pro minute OHLCV, settled bars | 0.1% and 0.1 pp (the call reads the forming bar; CoinGecko later settles it) | 10-min low 0.079% (SOL 55.0404 vs settled 54.9970); 3-min change 0.08 pp (−0.28% vs −0.36%) |

CoinGecko at 07:02:20: SOL $55.28 (+0.62%), BTC $44,322 (+1.09%), ETH $1,390.17 (+2.28%), JUP $0.182554 (+1.33%).

## 5. Rate and credits

| Profile | REST calls/min | WebSocket messages/min | Credits/min |
|---|---|---|---|
| Desk, recording (`MinuteFeed` + `LivePrices` for the chart) | 12 (measured: 96 pulls in 8.03 min) + 3 once | about 18 (C1, 3 coins) | about 14 |
| Desk, standard (`LivePrices`) | 0 (3 only while the socket is silent; 3 once at start) | about 18 | about 2 |
| Brain (standard profile) | about 0 | about 18 | about 2 |
| XOR Live, before the fix | about 2 (2142 in about 19 h) | about 750 | about 77 |
| XOR Live, fixed, `XOR_TAPE_POOLS=8` | about 2 | about 310 (survivors + 8 hot pools, about 39 each) | about 33 |
| XOR Live, fixed, `XOR_TAPE_POOLS=2` | about 2 | about 80–100 | about 10 |

All of this is far below 500 calls/min; the **monthly credits** are the binding limit (row 37). 429 and 5xx: the
scout client retries 429 after 20/40/60 s and never caches errors; history.mjs honours Retry-After; `MinuteFeed` now
pauses (row 24); XOR Live's stream reconnects with backoff. No path holds an old value and calls it live: `LiveChart`
and `MinuteFeed` keep each point's own time, and the call scanner refuses points older than 2 min (standard) / 3 min
(recording). No key: XOR Live and the brain answer `Setup required: COINGECKO_API_KEY …` (row 27); the scout falls back
to GT and labels it (row 23).

## 6. Attribution

CoinGecko asks for "Data provided by CoinGecko" (or "Powered by CoinGecko API", "Source: CoinGecko") near the data,
and "On-chain data provided by GeckoTerminal" for GeckoTerminal; required on the Demo plan and for keyless use. Present:
XOR Live page, web pad footer (wording fixed, row 35), brain page, Dec 7 demo page, desk Long tail tab, pad live chart,
Autopilot feed, badge XOR and Trending tabs, and `attribution` / `source` in the JSON of `/api/*`, `/v1/*` and `/calls`.
Missing: badge chart screen (R1) and the desk's hourly `/pad/chart` (R2). The landing site shows no CoinGecko data.

## 7. Hosted services (read-only)

- XOR Live: `/`, `/pad`, `/pad/api/health`, `/api/health`, `/api/live`, `/api/trending`, `/api/badge`, `/api/ledger`
  (357 decisions: 36 calls, 258 passes, 63 skipped), `/api/strategies`: all 200.
- Brain: `/`, `/health`, `/v1/stats`, `/v1/calls/latest`: all 200.
- Dec 7 demo: page 200, API 200 (row 12).
- Logs, 48 h: no 429 and no CoinGecko errors in xor-live, xorrpad-brain, xor-pad, longtail-demo, radar. xor-live: 188
  "already exist" lines (row 5). No key in any log (row 25).
- Containers built Dec 15 (xor-live 11:23, xorrpad-brain 16:38, xor-pad 11:18 UTC); longtail-demo Dec 7.

**Redeploy needed (orchestrator):** `xor-live` (stream diff, plan reading, `minute_candles`, `XOR_TAPE_POOLS`; set
`XOR_TAPE_POOLS=2`), `xor-pad` (pad-web plan reading and footer), `xorrpad-brain` (pad-cloud setup message), and the
badge server (chart.ts). The desk changes ship with the desk app.

## 8. Fixes, file by file (working tree, uncommitted)

- `desk/main/longtail/coingecko.mjs`: `ohlcv()` takes `token`; minute candles cached 60 s (hour stays 300 s); GT fallback cache bounded at 500 entries.
- `desk/main/longtail/scout.mjs`: the deep read asks for the hourly candles of the long-tail token (`token=<mint>`).
- `apps/xor-live/agent.mjs`: `minute_candles` prices the watched token and keeps bars from the last 30 minutes only ("no trades in the last 30 minutes" when empty); `tapePools` option caps the rejected pools watched; new `poolMessages()` diff (unset dropped, set new).
- `apps/xor-live/server.mjs`: the stream sends only the diff and tracks `subscribed` (reset on reconnect, shown in status); plan read with `cgPlan()`; `XOR_TAPE_POOLS` env (default 8), documented.
- `desk/main/strategy-calls.mjs` (MinuteFeed and comments only): 429/5xx pause with Retry-After or 40 s doubling to 5 min, `pausedUntil` in status; "deepest" → "most-traded" with the measured numbers. Strategy logic untouched.
- `desk/main/history.mjs`: `geckoRoute()` exported and reads the plan with `cgPlan()` (Pro only on a paid plan, like the scout); `SETTLE_S` / `barMaySettle()`; a page that may still settle is served but not stored.
- `desk/main/candles.mjs`: `CandleCache` re-reads its newest bar while it can still settle.
- `badge/server/src/chart.ts`: old chart served only if under 15 min old; `at` and `src: "GeckoTerminal"` in the output.
- `apps/pad-web/server.mjs`, `apps/pad-cloud/server.mjs`: Pro wrapping decided by `cgPlan()`.
- `apps/pad-cloud/server.mjs`: `/v1/calls/latest` and `/v1/calls/stream` give the scanner's own setup error.
- `apps/pad-web/public/index.html`: footer names what comes from CoinGecko directly and what through XOR Live.

## 9. Tests run (only the files covering mine)

| Command | Result |
|---|---|
| `desk$ node --test test/coingecko-feeds.test.mjs` (new) | 6/6 |
| `desk$ node --test test/coingecko-feeds.live.test.mjs` (new, with the key) | 4/4 |
| `desk$ node --test test/longtail.test.mjs` | 5/5 |
| `desk$ node --test test/longtail-vertical.test.mjs` | 3/3 |
| `desk$ node --test test/strategy-calls.test.mjs` | 10/10 |
| `desk$ node --test test/candle-cache.test.mjs` | 1/1 |
| `desk$ node --test test/backtest.test.mjs` | 4/4 |
| `desk$ node --test test/call-subscriber.test.mjs` | 13/13 |
| `apps/xor-live$ node --test test/coingecko-stream.test.mjs` (new) | 3/3 |
| `apps/xor-live$ node --test test/coingecko-stream.live.test.mjs` (new, with the key) | 1/1 |
| `apps/xor-live$ node --test test/agent.test.mjs test/badge-api.test.mjs` | 7 pass, 2 skipped (live, need `XOR_LIVE_URL`) |
| `apps/pad-web$ node --test test/pad-web.test.mjs` (1 new test, 1 new assertion) | 07:00 UTC: 10 pass, 1 skipped (live). 07:12 UTC: 9 pass, **1 fail**, 1 skipped; the failure is "the web pad refuses to sign", caused by another auditor's 07:04 edit to `desk/main/agent-tools.mjs` (R3), not by these changes |
| `apps/pad-cloud$ node --test test/public.test.mjs test/intents.test.mjs` (port 8741) | 8/8 |
| `badge/server$ bun test test/unit/chart.test.ts` (new) | 2/2 |

New tests: 16 (6 + 4 desk, 3 + 1 XOR Live, 2 badge) plus new assertions in pad-web (plan names, footer) and pad-cloud
(setup message). No test was deleted or weakened.

## 10. Requests for files I don't own

- **R1 `badge/app/main.lua`, chart screen:** draw the chart's source next to it, as the XOR and Trending tabs do
  (main.lua:624): `label(160, 37, "Data: " .. (chart.src or "GeckoTerminal"), 12, C.dim, 144, "right")`, and show its
  age from `chart.at` when it is more than 2 minutes old. Why: keyless GeckoTerminal requires attribution, and the
  server now says how old a fallback chart is.
- **R2 `desk/main/server.mjs` `/pad/chart` (:977-981), hourly fallback:** add
  `source: "Data · CoinGecko (on-chain, hourly)", at: new Date(c.at(-1).tClose).toISOString()` to the 200 body. Why:
  attribution, and the "price" there is the last hourly close (up to an hour old), not a live price.
- **R3 `desk/main/agent-tools.mjs` `spotHoldings()` (new, AGENTS):** pass a stub's note through:
  `...(p.note ? { note: p.note } : {})`. Why: since 07:04 UTC it drops the hosted pad's "This web pad has no wallet"
  note, and `apps/pad-web/test/pad-web.test.mjs` "the web pad refuses to sign" fails at `positions venue=spot`
  (`.note` is undefined). It passed at 07:00 before that edit.
- **R4 README.md** (orchestrator): rows 3, 15, 19, 22 above, exact text given.
- **R5 docs/hackathon/LONG-TAIL-SUBMISSION.md:93**: row 3. **docs/hardware-dec16/SIGNALS.md:25**: row 28.
- **R6 AGENTS:** history pools for ETH, JUP and BTC are thin (section 3); if backtests should use the deep pools, choose
  by liquidity across USDC and SOL quotes (WETH/SOL $2.79M) in `selectPool`.
- Minor, not changed: `apps/pad-cloud/server.mjs` `/health` says `calls: "live"` even when the seed failed; the scout's
  step log "coingecko.new_pools" carries the trending count.

## 11. Needs Nick

**Credits (row 37).** At today's rate the Analyst key runs out around Dec 17, 04:00–07:00 UTC, and then every product
on it (XOR Live, the brain, the web pad, Zerem, Clashy social, MEARI, the local desk) gets errors. In order:

1. Orchestrator redeploys `xor-live` with this fix and `XOR_TAPE_POOLS=2` (about −65 credits/min).
2. Nick decides whether to stop products that are already judged, for example
   `ssh -i ~/.ssh/hackathon_vps root@201.18.198.162 'docker stop clashy-cg-social-1 meari-meari-1 zerem-zerem-1'`,
   or to ask CoinGecko for more hackathon credits.
3. Watch the balance: `set -a; . ~/.config/grokbot/coingecko.env; set +a; curl -s -H "x-cg-pro-api-key: $COINGECKO_API_KEY" https://pro-api.coingecko.com/api/v3/key`

## 12. Follow-up: the long-tail path under the swap inspector (commit 5440747)

The long-tail fill path still passes the inspector. I ran it the way the executor does, without signing or sending:
`longtailRoute` → `jupiter.build` (unsigned, mainnet RPC, owner a fresh unfunded key) → `approvedFill` + `lookupTables` +
`inspectTrade(venue "jupiter")`. I did this for live trending pools on Dec 16, about 07:35 UTC.

| DEX (Jupiter label) | Token program | BUY | SELL |
|---|---|---|---|
| Pump.fun Amm | Token-2022 | accepted, `route` | accepted, `route` |
| Raydium | Token | accepted, `route` | accepted, `route` |
| Meteora DLMM (USDC quote) | Token | accepted, `route` | accepted, `route` |
| Whirlpool (USDC quote) | Token | accepted, `route` | accepted, `route` |
| Raydium CLMM | Token | accepted, `route` | accepted, `route` |
| Pump.fun (bonding curve) | Token-2022 | accepted, `route` | Jupiter: no route (not an inspector case) |
| Meteora DAMM v2 | Token-2022 | accepted, `route` | accepted, `route` |
| Meteora DBC | Token-2022 | Jupiter: no route | — |

Instructions the inspector saw:
- Buys with SOL: create token account, wrap SOL, sync wrapped SOL, create token account, Jupiter swap, close token account.
- Sells and USDC pairs: create token account, Jupiter swap, plus a close only when SOL is unwrapped.

Priority fees were 0 to 280,000 lamports, under the 0.01 SOL cap. No pool in this sample had the long-tail token on the
quote side. The inspector was right in every case; nothing to report against `clear-sign.mjs`.

**Hardening, in `desk/main/longtail/jupiter.mjs`:**
- The quote asks for `swapMode=ExactIn`.
- The swap-instructions request pins `dynamicSlippage: false` and `useTokenLedger: false` (next to the existing
  `useSharedAccounts: false`), so Jupiter keeps returning the plain `route`, signed at the approved quote's slippage.
- The new `exactInRoute()` refuses any swap instruction other than route, shared_accounts_route, route_v2 or
  shared_accounts_route_v2 before a transaction is built. `build()` returns which route it got.

**Tests:**
- `desk/test/longtail-jupiter.test.mjs` (new): 2/2.
- `desk/test/longtail-jupiter.live.test.mjs` (new): 1/1. It runs the inspector on a live buy and sell and skips without the key.
- `longtail.test.mjs` 5/5, `longtail-vertical.test.mjs` 3/3, `coingecko-feeds.test.mjs` 6/6.

**Run after the audit (2026-12-16 09:54 UTC):** `tools/localfork/longtail-proof.mjs` on a fresh fork (today's
`dump-longtail.mjs` snapshot, slot 482154729: AgenC, TWO and Pnut pools, Jupiter v6, Pump.fun AMM and Raydium AMM v4)
with the film rig on :8710 and the Analyst key. XOR read 40 pools from CoinGecko's trending and new Solana pools; 5
passed the screen and every one failed a deep check (top-10 holders 57.5% and 70.2%; 6 h trend −6% to −24%; two pools
not in the snapshot), so XOR raised no call and nothing was bought:
[docs/proof/longtail-fork-dec16-pass.json](../proof/longtail-fork-dec16-pass.json). The fill path stays proven by the
Dec 7 run, [docs/proof/longtail-fork.json](../proof/longtail-fork.json) (QBTC, accepted with the shown fingerprint,
filled through Jupiter v6 on the fork, signature `4CzuJuQv…`). Two tool fixes came out of the run: `dump-longtail.mjs`
dumps programs through the temp dir (the Solana CLI can't write to a path with a space), and `longtail-proof.mjs`
writes its output with `fileURLToPath` (`.pathname` kept the `%20`).
