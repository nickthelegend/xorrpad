# xorrpad · v1.1.0

**Every market. One desk. Fourteen keys. An agent that trades by itself, inside limits the chain enforces.**

xorrpad is a physical trading pad for Solana, backed by an Electron desk and
interfaces for the XOR phone app. Spot, perpetuals and YES/NO outcome markets
share programmable keys, an agent, remembered risk rules and an acceptance gate.
The ESP32-S3 prototype has 14 keys, a microphone, an amp and a 2.8-inch TFT.
The protocol supports a size/leverage knob; the current board has no wired encoder.

![The physical prototype](docs/pad.jpg)

The order of work is a working board demo, then waitlist and reservations, then
bulk manufacturing. v1 uses your own local model or provider account and keys;
a paid hosted LLM service is outside this release. Nothing is removed in v1:
the original desk remains at `/classic`, alongside the nine-page desk, legacy
HTTP/voice paths, tokenized-stock book and NYSE-hours warnings.

## Dec 16: everything on the real hardware

On Dec 15 we ran the real xorrpad against the desk for hours and wrote down everything that broke. Each fix below has
tests. Trades are proved on a **local mainnet fork** (mainnet program bytes and pool snapshots on a local validator);
we moved no mainnet money. The Dec 16 firmware is built and tested on the Mac but **not flashed yet**, so the pad flows
below ran on the pad simulator speaking the same encrypted protocol v2.

| Area | What broke on the hardware | Fix | Proof |
|---|---|---|---|
| **Pad firmware** | Rebooted every 4–7 min: lwIP `pbuf_free` asserts and Wi-Fi driver faults while USB carried the desk (every saved core dump). YES never reached the desk from confirm pages. "Desk offline" showed while the desk was up. | `XORR_LINK_USB` build never starts Wi-Fi or Bluetooth; one task makes every socket call; Wi-Fi turns itself off while USB is verified; whole-frame USB writes; YES/NO answer every confirm and notification page; offline only after 8 s with no authenticated frame; one-round-trip re-pair after a desk restart. New "Take this trade?" page (source badge, reason, countdown) and an "Autopilot bought …" notice. | `firmware/test/run.sh`: 362 cases, 0 failed; images 76–81 % of the 3 MB partition. [FIRMWARE.md](docs/hardware-dec16/FIRMWARE.md) |
| **Pad keys** (desk side) | 88 "invalid pad view" errors on screen; YES with nothing pending got no answer; a refused YES came back as success; KILL left a held voice trade alive; a rebooted pad had to be re-paired by hand; a long voice turn froze the pad's keys. | In-place re-pair (10–180 ms) after a link reset; after a pad reboot (new code each boot) or a desk restart, enter the pad's code on the Link page once, then it pairs in one round trip; CALL page accepted; "Nothing waiting"; refusals carry the reason; KILL drops held trades; voice turns run outside the pad's frame chain; backtests cached (warm 0.5 s) and read from CoinGecko's Pro on-chain API. | `padflows.fork` 16/16 and 7 fork fills (SOL, Bonk, pm-AMM, voice-held buy, price alert): [PADFLOWS.md](docs/hardware-dec16/PADFLOWS.md) |
| **Signals and Autopilot** | About 2.6 calls an hour; bots and rules needed a grant (not deployed on mainnet); JUP, bot and rule signals never reached the pad; every Autopilot needed the grant. | Recording profile on CoinGecko 1-minute candles (about 30 calls an hour, labelled); every signal becomes "Take this trade?" with its source and reason; bots and rules run in signal mode without a grant; the **session Autopilot** (Claude Haiku) trades by itself inside your limits, and KILL stops it. | 85 tests; fork run: live Momentum call → YES → fill, a DCA bot → fill, 3 Autopilot trades by itself, KILL → 0 trades in the next 2 min: [SIGNALS.md](docs/hardware-dec16/SIGNALS.md) |
| **Voice** | Defaulted to Opus; sent about 90k tokens a turn; 8–18 s to first audio; heard "long SOL" as "long sold"; said "Confirmed and sent" when nothing was sent. | `claude-haiku-5-5` everywhere with refusal handling; cached system prompt and tools; streaming Aura; Deepgram key terms; true confirms; no-grant trades become pad tickets. | 76 tests; first audio a median 3.1 s after you stop talking for one-tool asks (89 of 97 spoken turns under 5.5 s); quotes and order books take 5–23 s, XOR's look 18–62 s; spoken trades filled on the fork: [VOICE.md](docs/hardware-dec16/VOICE.md) |
| **Badge** | Every trade ended in a Solana Pay QR to scan with a phone wallet. | The XORR badge server's **built-in wallet** signs and sends the swap on SELECT. Only the owner's badge (Ed25519-signed badge headers) can trade; $25 a trade, $100 a day, 4 a minute; known programs only; bounded slippage and price impact. Solana Pay stays as an option. | 26 unit + 8 fork tests, 5 fork swaps (buy, sell, alert buy-on-hit, XOR call take and close). Live server: `https://xorr-badge.201-18-198-162.sslip.io`, wallet `sEDE39h47w5wV8rkYNgwgC5s9FzM7gAAL7ZAHTuDtXH` (empty until funded): [BADGE.md](docs/hardware-dec16/BADGE.md) |

### Every claim checked (Dec 16 claims audit)

xorrpad got real attention, so on Dec 16 five auditors took every claim we make (this README, `docs/`, the landing
page, the badge and on-screen text) and ran it: real CoinGecko and GeckoTerminal calls, every signed transaction on a
local mainnet fork, 126 spoken turns through Deepgram and Claude Haiku 5.5, and all 178 desk routes with a paired pad.
Each ledger row gives the claim, where it is made, the code, the run or test, the result and the evidence.

| Area | Claims | Pass | Fixed in code | Doc corrected | False when checked | Needs Nick | Ledger |
|---|---|---|---|---|---|---|---|
| CoinGecko APIs and data | 37 | 21 | 9 | 5 | 1 | 1 | [COINGECKO](docs/audit-dec16/COINGECKO.md) |
| Signing and contracts | 40 | 25 | 6 | 4 | 3 | 2 | [SIGNING](docs/audit-dec16/SIGNING.md) |
| Agents, bots and strategies | 47 | 30 | 6 | 9 | 0 | 2 | [AGENTS](docs/audit-dec16/AGENTS.md) |
| Voice | 79 | 46 | 14 | 9 | 6 | 4 | [VOICE](docs/audit-dec16/VOICE.md) |
| Routes, pad, desk app and site | 47 | 17 | 16 | 11 | 2 | 1 | [SURFACE](docs/audit-dec16/SURFACE.md) |
| **Total** | **250** | **139** | **51** | **38** | **12** | **10** | |

What the audit changed:
- **Signing.** Before anything signs, the desk decodes every Jupiter, Meteora and pm-AMM swap and the badge every
  Jupiter swap, and both check which programs it calls. The pad's own screen now shows a swap that pays an override account, or an SPL Approve, as unknown
  (blind consent only) instead of naming a destination it doesn't pay.
- **Pad link.** No shared default pad token (each desk makes its own); `/setup` answers only on this machine; no route
  hangs.
- **CoinGecko.** Feeds back off on 429 and 5xx; hosted XOR Live watches 4 pools to save credits; every chart credits
  its data, including the badge's chart screen and the pad's hourly chart ("HOURLY · DATA · GECKOTERMINAL").
- **Agents.** Bots, backtests, scans and charts all read each asset's most-traded pool.
- **Voice.** "Confirmed" only after a signed send; short refusals; a strategy's free-text title is never read aloud.

Each of the 12 false claims is rewritten in these docs or fixed in code. "Needs Nick" rows need his money, keys or the
pad itself: deploying the grant on mainnet (1.7 SOL + 15 USDC), the badge owner id, the CoinGecko credit budget, and
flashing the pad (the final image is `build-dec16-final-usb`, see [FIRMWARE](docs/hardware-dec16/FIRMWARE.md)).

## Long Tail entry (Dec 15): XOR Live, one agent on two pieces of hardware

> **Long Tail hackathon (CoinGecko API on Solana), AI Agents track.** New from Dec 15, 2026.
> **Live demo: https://xor-live.201-18-198-162.sslip.io** (the hosted agent, its live tape and every decision it made).
> Data by [CoinGecko](https://www.coingecko.com/en/api).

XOR is an agent that watches Solana's long tail **trade by trade** and says no to almost all of it. It runs as one hosted
service, **XOR Live** ([`apps/xor-live`](apps/xor-live)). Two pieces of hardware take its calls:

- **xorrpad** (this repo's trading pad): the call is spoken aloud and lands on the pad as a decision; hold YES and it
  fills through Jupiter v6 on the exact pool.
- **Breakpoint 2026 badge** ([`badge/`](badge)): the badge's first tab shows XOR's call, the live tape and the last
  minute's buyers vs sellers, with the LEDs pulsing; SELECT trades: the XORR server's built-in wallet signs and sends
  the swap (no phone wallet, no QR; Solana Pay stays as an option). See [Dec 16](#dec-16-everything-on-the-real-hardware).

**Try the pad in your browser: https://xor-live.201-18-198-162.sslip.io/pad** (no install, no pad needed). A drawn
xorrpad (its 320×240 screen, the knob and the 14-key map) runs the pad's own voice agent: hold MIC (or type), and
Deepgram Nova-3 hears you, Claude Haiku answers with the desk's tools (the same `agent-tools.mjs`, 39 of them) and Aura
speaks the answer while the tool calls show beside the pad. Set your trade size, ask for XOR's call and why, backtest
strategies on real history, arm alerts and "short SOL below $50" for the session, get live quotes, propose a trade, say
"yes" to a trade held for a spoken confirm, or "turn it on" after a backtest. It runs on the VPS with **no wallet and no
signing key** ([`desk/main/hosted-pad.mjs`](desk/main/hosted-pad.mjs), [`apps/pad-web`](apps/pad-web)): a trade ends at a
real Jupiter / Phoenix / Jupiter Perps quote and "On the real pad you'd hold YES; this web pad can't sign." It never
sends to the owner's badge, hires nothing, keeps sessions in memory, takes at most 15 s of audio and is rate-limited per
visitor and overall.

![The web pad](docs/xor-live/screens/pad-web-spoken-1440.png)

How XOR decides, end to end:

1. **Scan** (every 5 min) with CoinGecko's REST API (Analyst plan): trending and new Solana pools, a numbers-only
   screen, then deep reads of the few that pass (hourly OHLCV, token info) plus the mint's authorities from
   Solana. This is the long-tail scout in [`desk/main/longtail/`](desk/main/longtail).
2. **Listen** to every swap on the survivors (and the hottest rejected pools) through **CoinGecko's WebSocket**
   (`OnchainTrade`): side, USD size, price and trader wallet, as it happens.
3. **Trigger** when one survivor's last 60 s look like real buying: at least 8 trades from 4+ wallets, buyers
   outnumbering sellers, $300+ bought and 1.5× the selling, and the price not already vertical.
4. **Decide** with Claude (Haiku) in a tool loop: `survivors`, `live_tape`, `minute_candles`, `top_holders`, then
   `call_trade` or `pass`. Every number in its reason must be one it read; otherwise the reason is rebuilt from the
   numbers. Most of the time it passes, and says why.
5. **Speak** with Deepgram: the call is read out in Aura's voice, and "Ask XOR" on the page takes a spoken question
   (Nova-3) and answers from the same tools.
6. **Take** on the pad (YES) or the badge (SELECT; the badge server's own wallet signs). Each fill is reported back (`POST /api/fills`), and XOR then
   grades the position from the live trade stream.

| Piece | Where | Tests |
|---|---|---|
| XOR Live (agent, WebSocket, Deepgram, page) | [`apps/xor-live`](apps/xor-live), contract [`docs/xor-live/CONTRACT.md`](docs/xor-live/CONTRACT.md) | 9: agent 3 unit + 1 live, badge API 4 unit + 1 live against the hosted agent (`npm test`, `npm run test:live`) |
| Desk follows XOR Live → pad | [`desk/main/longtail/xorlive.mjs`](desk/main/longtail/xorlive.mjs), `LongTail.adopt` | `desk/test/longtail.test.mjs` 5/5 |
| Badge XOR tab, server-wallet trade for a call (Solana Pay optional), fill report | [`badge/app/main.lua`](badge/app/main.lua), [`badge/server/src/xor.ts`](badge/server/src/xor.ts) | 12 unit; 14 simulated-badge trades on a local copy of mainnet; 6 newer flows against the hosted XOR Live (`test/sim/features.live.test.ts`); the XOR sim suite (`test/sim/xor.fork.test.ts`, runs only while XOR has a call open): 4/4 on Dec 15, XOR's call on TWO taken on the simulated badge, filled on a local validator and reported to the hosted XOR Live as `sim`, graded a win (+4.32% over 30 min) in XOR's record ([proof](docs/proof/xor-loop-2026-12-15.json)) |
| Pad voice agent (hold MIC: 39 tools) | [`desk/main/agent-tools.mjs`](desk/main/agent-tools.mjs), film rig [`tools/film/voice-pad.sh`](tools/film/voice-pad.sh) | 39 desk agent tests (4 skip without keys); 7/7 spoken turns on the fork rig (Dec 15) |
| Web pad (the pad's agent in a browser, no wallet) | [`apps/pad-web`](apps/pad-web), [`desk/main/hosted-pad.mjs`](desk/main/hosted-pad.mjs), live at `/pad` | 10: 8 unit (rate limits, 15 s audio cap, Setup required, refusal to sign, spoken confirm, history via CoinGecko's on-chain API) + 2 live (a real quote that can't sign; one agent turn on the hosted pad) (`npm test`, `npm run test:live`) |
| Live badge simulator | [`badge/server/test/sim/live.ts`](badge/server/test/sim/live.ts): the badge's own Lua app in real time, in a browser | — |

### Hold MIC on the pad: one voice agent for everything

Hold MIC (or the knob) and speak. Deepgram Nova-3 hears it, Claude Haiku answers with the desk's tools, and Deepgram
Aura speaks the answer on the pad. The agent has 39 tools ([`desk/main/agent-tools.mjs`](desk/main/agent-tools.mjs)):

| Say | Tools it uses |
|---|---|
| "Set my trade size to ten dollars" | `set_size` (capped by the remembered per-trade limit) |
| "What is XOR watching?", "Have XOR look now", "Put XOR's call on the pad" | `xor_status`, `xor_look`, `take_xor_call` (CoinGecko long tail + XOR Live) |
| "Buy ten dollars of SOL", "Long ETH, ten dollars at five x" | `route` (real venue quotes), `propose_trade`, `route_trade`, `pad_perp` |
| "Backtest SOL momentum on Jupiter Perps" | `backtest` (GeckoTerminal history, current fee schedules; predictions as `kind=predict`) |
| "When SOL drops below 120, short ten dollars at 2x" | `pad_perp_when`, `pad_strategies`, `cancel_pad_strategies` |
| "Buy the dip on JUP 5%", "Alert me when BTC is above 100k" | `add_rule`, `set_alert` (+ `list_`/`cancel_`) |
| "Run the momentum bot on SOL", "Hire Momo" | `attach_strategy`, `start_bot`, `stop_bot`, `list_bots`, `hire_strategy`, `strategies` |
| "Turn on autopilot, five dollars a trade, twenty a day, SOL only", "What is autopilot doing?", "Stop autopilot" | `autopilot_session` (status / start / stop / set_policy; start and raised limits wait for your yes) |
| "Up or down on BTC in 15 minutes?" | `route_trade kind=prediction` (Jupiter Prediction rounds; needs an open grant), `pm_markets`, `positions` |
| "How has XOR been doing?", "What's trending?", "Buy ten dollars of TWO" | `xor_record`, `trending`, `buy_trending` (XOR Live: graded record, CoinGecko trending pools; buying needs an open grant) |
| "Confirm anything over ten dollars" | `set_confirm_over` (spoken confirm, below) |
| "Turn it on" (after a backtest) | `turn_on_backtest` |

No tool signs with the pad's key. With no grant open, a trade lands on the pad as a ticket and only a held YES signs it. With a grant open, `route_trade` trades inside the grant's on-chain caps without a new YES (signing the grant was the YES) unless it is over the spoken-confirm threshold, and rules and bots trade inside the same caps; with no grant (mainnet today) each fire is
a CALL on the pad that YES takes, or the session Autopilot trades it inside its limits. KILL stops all of them
([signals](docs/hardware-dec16/SIGNALS.md)).

**Spoken confirm, "turn it on", XOR's record (Dec 15).** A trade the voice agent would send (`propose_trade`,
`route_trade`, `pad_perp`, `send_to_badge`, `buy_trending`) whose exposure is over the owner's threshold (default $25,
"confirm anything over ten dollars", kept in the desk settings) is held, not sent: the agent says it back ("That's $50
of BONK at about $0.00000179. Say yes, or press Confirm on the pad.") and the pad shows a Confirm / Cancel page. A
spoken yes on the next MIC turn, the desk's YES key or the pad's Confirm runs the held call unchanged; no, NO, Cancel,
anything else, or 60 s of silence drops it. The pad's own YES signing and the grant limits are untouched behind it
([`desk/main/voice-confirm.mjs`](desk/main/voice-confirm.mjs)). After a backtest, "turn it on" starts that book
strategy on the same symbol's candles as a bot inside the grant, or says what it needs. `buy_trending` pins the trending
token's exact mint and routes a Jupiter spot buy through `route_trade`; it needs an open grant, and with none it is refused and says so. Tests:
`desk/test/voice-confirm.test.mjs`, `desk/test/voice-confirm.http.test.mjs`. With the Dec 16 firmware the pad's YES and NO keys answer a held trade from any screen, as well as a spoken yes or the
Confirm button ([firmware](docs/hardware-dec16/FIRMWARE.md), [pad keys](docs/hardware-dec16/PADFLOWS.md)).

**Simulated, and labelled so:** the film's pad fills are on a local mainnet fork, and the badge's are on a local
validator holding copies of the live Jupiter route's mainnet accounts, paid by a throwaway wallet. Both report their fill
to XOR Live as `fork` or `sim`, and the live page shows that label next to each position. No mainnet money moved.

Run XOR Live locally: `(cd desk && npm i)`, copy [`apps/xor-live/.env.example`](apps/xor-live/.env.example) to
`apps/xor-live/.env` and fill in the keys, then `cd apps/xor-live && node --env-file=.env server.mjs` and open
http://127.0.0.1:8790 (or `docker build -f apps/xor-live/Dockerfile .` from the repo root). Point the desk at it with `XOR_LIVE_URL`, and the badge server with the same variable.

![XOR Live](docs/xor-live/screens/xor-live-1440.png)

### Hosted brain, local keys

Hold MIC and the pad's audio goes to the desk, the desk sends it to the hosted brain at
`https://xorrpad.201-18-198-162.sslip.io`, and the brain answers with intents. The desk runs them with its own key on this
Mac. The brain never signs and holds no wallet key.

```
pad (MIC) ──PCM──▶ desk (this Mac) ──PCM, bearer token──▶ brain on the VPS: Deepgram Nova-3 → Claude Haiku (structured output)
pad (YES) ◀─ticket─ desk runs the intents locally ◀──{transcript, intents[], say, timings}──┘
```

- **Brain** ([`apps/pad-cloud`](apps/pad-cloud)): for desks, with one bearer token each (30 turns a minute, 600 a day):
  `POST /v1/voice` (16 kHz mono PCM, 12 s), `POST /v1/text` and `POST /v1/desk/heartbeat` (every 15 s). Public:
  the page at `/`, `POST /v1/try` (typed, 300 characters, or 8 s of PCM; 6 a minute and 60 a day per IP, 1,500 a day in
  all; same-origin; it shows the intents and runs nothing), `GET /v1/stats` (uptime, turns today, median ms per stage,
  the last 10 intent names with timings, connected desks; no visitor text is kept), `GET /v1/calls/latest` and
  `GET /v1/calls/stream` (strategy calls, SSE) and `GET /health`. Anything built on CoinGecko data carries
  `"attribution":"Data by CoinGecko"`. Docker behind Traefik on the hackathon VPS. Intents: open, close (half or all),
  close_all, predict, buy/sell (a symbol, a mint or CoinGecko trending #n), alert (optionally "then open"), strategy
  (arm, disarm, backtest, turn on), take_call/skip_call, preset, portfolio, pnl, price, send_to_badge, kill, ask (answered
  on the VPS, read-only).
- **Desk** ([`desk/main/brain.mjs`](desk/main/brain.mjs)): set `XORR_BRAIN_URL` and `XORR_BRAIN_TOKEN` and MIC goes to
  the brain; leave them unset and the local Deepgram → Haiku voice agent above runs as before (`/voice?fallback=legacy`
  forces it). Every trade intent still goes through `decide()` and lands on the pad as a ticket; nothing fills without
  YES on the pad. A spoken "kill" does what the KILL key does: latches the pad, stops everything, and offers
  FLATTEN ALL, which only YES executes.
- **Where each trade intent lands** (always as a pad ticket or gated signal; YES signs):
  `open` / `close` (half or all) / `close_all` go to Jupiter Perps (SOL, ETH, BTC) on mainnet, signed by the pad's own venue
  owner key. Without `XORR_ALLOW_MAINNET` the ticket is simulated on mainnet and nothing is sent. On the Phoenix fork
  (`XORR_PHOENIX_FORK_DIR`) they go to Phoenix SOL-PERP. `predict` on mainnet opens the pad's Jupiter Prediction Up/Down
  ticket; on the local fork it buys YES/NO on the pm-AMM market for that asset. `buy` / `sell` of a named token go
  through the desk's router (the better of Jupiter spot and Meteora DLMM), and on the fork through Meteora DLMM pools
  copied from mainnet. "Buy the top trending coin" pins CoinGecko's trending #n mint, then makes a Jupiter spot
  `route_trade`: it fills inside the on-chain grant if the token is in it, and otherwise it is a pad-signed proposal.
- **Desktop app**: Connect and Device show `Brain: xorrpad.201-18-198-162.sslip.io · connected · keys stay on this Mac`
  with the round trip in ms.

**Run the brain locally.** `(cd desk && npm i) && (cd apps/pad-cloud && npm i)`, then
`cp apps/pad-cloud/.env.example apps/pad-cloud/.env` and fill in the keys and a token (`openssl rand -hex 24`), and
`cd apps/pad-cloud && node --env-file=.env server.mjs`. Open http://127.0.0.1:8080 for the page. Point a desk at it
with `XORR_BRAIN_URL=http://127.0.0.1:8080 XORR_BRAIN_TOKEN=<that token>`. To build the image, run
`docker build -f apps/pad-cloud/Dockerfile .` from the repo root. `apps/pad-cloud/docker-compose.yml` is the VPS
deploy behind Traefik.

| Check | Result |
|---|---|
| 49 spoken commands (local Chatterbox voice) → deployed `/v1/voice` | 47 / 49 right intents; round trip median 2,793 ms, p90 3,580 ms (Nova-3 972 ms, Haiku 1,669 ms medians). The two misses are Deepgram mishearings ("850 into S perps", "It's all up"). [Proof](docs/proof/xorrpad-brain-intents-2026-12-15.json) |
| Desk → deployed brain (`desk/test/brain.live.test.mjs`) | 1 / 1: status line, typed preset + price, spoken preset through the pad's `/voice`, and a trade with no paired pad refused |
| Fork e2e: PCM → brain → intents → ticket on the paired pad simulator → YES → fill (`tools/localfork/brain-e2e.sh`) | 7 use cases: 5 do what they should, 2 are BLOCKED. **Phoenix fork** (mainnet slot 481857192): "Go long sol, $20, $5." → open SOL long $20 5x, fill `3xiXiy41…grgg`; "Close half." → `4nUCWsZS…1Jo`; "Close everything." → `4WP9XHKY…9HUn`, each signed by the pad's native signer after YES. **pm-AMM fork**: "BTC up fifteen minutes, $5." → pm-AMM YES on the fork's BTC market, fill `5tpm2ffb…3gFKh` (released by the pad's YES, signed by the desk's key on this Mac); "Make my preset $10 three x" → stored and read back. **BLOCKED**: the trending buy (CoinGecko #1 TWO) becomes a jupiter-spot proposal, which is refused because no grant is open and the fork has no Jupiter route; KILL latches the pad and FLATTEN ALL lists the outcome to sell, but stays in Setup because that fork has no Phoenix. Desk round trips 1.8–4.2 s. ([proof](docs/proof/xorrpad-brain-2026-12-15.json)) |

## How XOR started (Dec 7): the long-tail scout (CoinGecko × Solana)

> **Long Tail hackathon (CoinGecko API on Solana), AI Agents track.** This feature is new, built from Dec 7, 2026 and
> separate from the v1 pad below. **The Dec 7 scout's read-only demo: https://xorrpad-longtail.vercel.app** (cached scans; XOR Live above is the current agent).
> It lives in [`desk/main/longtail/`](desk/main/longtail) and the desk's **Long tail** tab,
> and the pad's **TAIL** key triggers it. Data by [CoinGecko](https://www.coingecko.com/en/api).

Every hour, hundreds of new Solana pools appear, and almost all of them are traps. XOR, the pad's agent, reads them
so you don't have to:

1. **Discover.** It pulls CoinGecko's trending pools and new pools for Solana.
2. **Screen.** Every pool goes through plain rules on CoinGecko's own numbers:
   - liquidity ≥ $20k and 24 h volume ≥ $25k;
   - FDV ≤ $50M, so it really is the long tail;
   - pool age ≥ 2 h;
   - buyers ≥ sellers in the last hour;
   - no vertical run (≤ +60% in 1 h, ≤ +300% in 24 h);
   - not dumping in the last 5 minutes;
   - a SOL or USDC pair on a DEX Jupiter routes.

   Each failed rule is counted on screen ("19 failed liquidity, 20 failed pool age …").
3. **Deep read** of the eight best survivors:
   - CoinGecko **hourly OHLCV** gives the 6 h trend, the distance from the 24 h high and a sparkline;
   - CoinGecko **token info** gives holder count and top-10 share;
   - **Solana mainnet RPC** confirms the mint and freeze authority are revoked;
   - a **Jupiter quote** through that pool gives the price impact at your stake.
4. **Decide.** Claude gets only the survivors, as cards of numbers it read, and either calls **one** small buy or passes.
   - Every number in its spoken reason must be one the scout read. If not, the reason is rebuilt from the card.
   - When XOR passes, you can still take a survivor yourself: the same gate and the same ✓ apply.
5. **Speak and gate.** The call is spoken aloud: "Long-tail call from CoinGecko data: buy three dollars of … on Pump.fun Amm,
   through Jupiter … Hold YES on the pad."
   - It goes through the desk's gate: LONGTAIL opt-in with its own cap, daily cap and cooldowns.
   - It shows on the pad as a decision.
6. **✓ fills it** through **Jupiter v6**, on the exact pool the call was made on. ✗ declines it and journals the decline.

### How the CoinGecko API is used

| Endpoint | What XOR does with it | Where it shows (attributed "Data by CoinGecko") |
|---|---|---|
| `GET /onchain/networks/solana/trending_pools` | discovery | Long tail tab: pools read, rule counts |
| `GET /onchain/networks/solana/new_pools` | discovery of pools minutes old | same |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour` | 24 hourly candles: 6 h trend, 24 h change, distance from the high, green hours | deep-read cards (sparkline + checks), Claude's card |
| `GET /onchain/networks/solana/tokens/{mint}/info` | holder count, top-10 holder share, GT score | deep-read checks, Claude's card |
| `GET /onchain/networks/solana/tokens/{mint}/top_holders` | top holders (Analyst plan only) | Claude's `top_holders` tool in XOR Live; other plans answer "gated" |

**Plans** ([`coingecko.mjs`](desk/main/longtail/coingecko.mjs)) are chosen by `COINGECKO_API_KEY` and `COINGECKO_PLAN`:

| Plan | Endpoint | Rate | Notes |
|---|---|---|---|
| Analyst | `pro-api.coingecko.com` | 500 calls/min | adds top holders |
| Demo | `api.coingecko.com` | 30 calls/min | |
| No key | `api.coingecko.com` | shared per IP | refuses every on-chain endpoint (401) |

Without a key, those refused reads come from the same CoinGecko on-chain dataset on GeckoTerminal's public API, and the
source label says so. Calls are paced and cached, and a 429 is retried. The key is read by name and never logged or committed.

### How Solana is used

- **Reads (mainnet):**
  - each candidate's mint account (authorities, decimals, token program);
  - holder concentration via `getTokenLargestAccounts`, used when CoinGecko has no distribution and `XORR_MAINNET_READ_RPC`
    supports it (Helius, Triton and QuickNode do; the public endpoint rate-limits it).
- **Trades: Jupiter v6, one hop on the called pool.**
  - [`longtail/jupiter.mjs`](desk/main/longtail/jupiter.mjs) builds an unsigned v0 transaction from Jupiter's swap-instructions API.
  - The desk's session wallet signs it only after ✓, with a single-use permit bound to that exact message.
- **Local mainnet fork with the real programs.**
  - [`tools/localfork/dump-longtail.mjs`](tools/localfork/dump-longtail.mjs) snapshots, in one mainnet slot, every account the
    called pools' swaps read: pools, vaults, mints, configs, fee accounts.
  - It also dumps the programs the fork lacks: **Jupiter v6**, Raydium AMM v4, Pump.fun AMM, Orca Whirlpools.
  - Fills there are real transactions with real signatures, run by those programs' own mainnet bytecode.
  - A pool that isn't in the snapshot is refused with that reason; nothing pretends to fill.
- **On mainnet** the same path signs only with `XORR_ALLOW_MAINNET=I_ACKNOWLEDGE_REAL_FUNDS`. This entry uses no mainnet money.

### Run it (from a clean clone)

**Live, no install:** https://xorrpad-longtail.vercel.app shows the latest scan, rescanned at most hourly, and XOR's call. Its server is [`apps/longtail-demo`](apps/longtail-demo): the same modules, no wallet, with the keys kept server-side.

**Quick run (no fork, nothing signs). About 2 minutes.**

You need Node ≥ 20, Python 3 and an Anthropic key. XOR reads live CoinGecko and Solana data and raises its call.
Without a fork or a wallet the call can't fill: ✓ hands it to your phone wallet, and signing on mainnet stays refused.

```bash
cp .env.example .env                       # optional: COINGECKO_API_KEY (+ COINGECKO_PLAN=pro for the Analyst key), XORR_MAINNET_READ_RPC
python3 -m venv .venv && .venv/bin/pip install -r desk/memory/requirements.txt   # the desk's memory
cd desk && npm ci && npm run build:app
PAD_TOKEN=demo npm run backend             # Claude: ANTHROPIC_API_KEY in the environment, or the desk's Agent tab → keys
open "http://127.0.0.1:8710/?token=demo#longtail"   # Turn them on · $5 cap → Read the long tail
```

**Full run: fills through Jupiter v6 on a local mainnet fork, with a paired pad simulator.**

Extra tools: the Solana CLI (3.x) and, for the pad simulator's native signer, `arduino-cli` with the Crypto and
ArduinoJson libraries (`bash firmware/test/run.sh` builds `firmware/build/session-driver`).

```bash
XORR_FORK_NO_GRANT=1 zsh tools/localfork/start.sh        # first run: keys + mainnet snapshot; then stop it:
kill $(cat ../xorrpad-localfork/validator.pid)
node --env-file=.env tools/localfork/dump-longtail.mjs 6 # snapshot today's long-tail pools + Jupiter v6 and their AMMs
eval "$(XORR_FORK_NO_GRANT=1 zsh tools/localfork/start.sh | head -1)"   # the fork, with those pools
PAD_TOKEN=xorr-film node --env-file=.env tools/film/rig.mjs              # desk on :8710 + a paired pad simulator, fork-funded wallets
open "http://127.0.0.1:8710/?token=xorr-film#longtail"                   # Read the long tail → Accept (✓)
PAD_TOKEN=xorr-film node tools/localfork/longtail-proof.mjs              # the same run, recorded to docs/proof/longtail-fork.json
```

Tests: `node --test desk/test/longtail.test.mjs` covers CoinGecko normalisation, the screen, candles and plan selection.

**Film:** [docs/film/xorrpad-longtail.mp4](docs/film/xorrpad-longtail.mp4) (1:52) is one live take on the official CoinGecko endpoints, in XOR's own voice. XOR passes on the one survivor, the owner takes it anyway on the pad, and it fills through Jupiter v6 on the fork. The film ends on the live demo ([shot notes](docs/film/LONGTAIL.md)).

**Proofs:**
- [docs/proof/longtail-call-fork.json](docs/proof/longtail-call-fork.json): XOR's own call. It read 40 pools, called QBTC,
  the call was accepted, and it filled on the fork (`nyYSNq86…`).
- [docs/proof/longtail-fork.json](docs/proof/longtail-fork.json): XOR passed, the owner took the survivor, and ✓ filled
  17,100 QBTC through `JUP6…` → `pAMM…` (`4CzuJuQv…`).

Each proof records what XOR read, every pool's checks, the pick, the decision and the fill.

### Also new since Dec 1 (not part of the Long Tail entry)

- **Order books:**
  - [Imperial](docs/venues/IMPERIAL.md) perps: 343 markets and a live L2 book.
  - Orca, Raydium CLMM and Meteora DLMM pools drawn as ladders beside Phoenix.
  - The pad's BOOK key.
- **XOR demo:** a shareable guest link to talk to the agent and take its calls ([proof](docs/proof/guest-demo-fork.json)).
- **Downloadable strategy files** and the [trader.dev MCP importer](docs/venues/TRADER-DEV-MCP.md) ([proof](docs/proof/strategy-files-fork.json)).

## Perps & Prediction Markets entry (Dec 8)

**Pitch video (2:10):** [Google Drive](https://drive.google.com/file/d/11yu1-iU9lCIyYMCSTIH1giNF9AvxggIo/view?usp=drivesdk). The first 22 s are a story intro (AI video and a CAD render); the rest is the live product.
Recorded Dec 8 with the film rig; every shot is labelled live, mainnet simulation or local fork.

- **BOOK** reads the live Imperial and Phoenix top of book for the market in hand (Solana mainnet, read-only).
- **MIC**: ask "what is the SOL book looking like?" and the desk answers aloud from that live book
  (`desk/main/voice.mjs`; Deepgram Nova-3 hears it, Claude Haiku answers, Deepgram Aura speaks; local Whisper and Chatterbox when you set `XORR_STT=whisper` / `XORR_TTS=chatterbox`; with no Deepgram key and neither set, MIC says Microphone unavailable and replies stay on screen).
- **Perps and predictions from the pad**: Jupiter Perps and Jupiter Prediction simulated on mainnet
  ([Dec 8 simulations](docs/proof/pad-perps-mainnet-2026-12-08.json)); Phoenix and XORR Markets fills are local-fork tests.
- **Trade by voice and strategy on the pad's own key**: "go long SOL on Jupiter Perps, fifteen dollars at two x" puts
  the order on the pad; "if SOL drops below 59, short fifteen dollars at two x" arms a trigger on Jupiter's mark price
  that chimes the pad when it fires. Nothing signs until you hold YES (`desk/main/pad-voice-perps.mjs`,
  `desk/test/pad-voice-perps.live.test.mjs`). The key is generated on the pad and never leaves it.
- Film, stills and proof files: [Drive folder](https://drive.google.com/drive/folders/1c58rpyxruZaNMjbhzg1eEn5ukKZZaIk8).
- Form: [HACKATHON_SUBMISSION_FORM.md](HACKATHON_SUBMISSION_FORM.md). Real-money mainnet run: [docs/NICK.md](docs/NICK.md) (waits on funding).

## xorrpad v1 is open source (MIT)

We didn't make it to Breakpoint 26, so we built something that sits on your desk, shouts at you and helps you trade.

Everything needed to build, flash and run a pad is in this repository, under the MIT license:

| Part | Where | What it is |
|---|---|---|
| Firmware | [`firmware/`](firmware) | ESP32-S3 (N16R8) Arduino firmware with an LVGL v9 UI (`firmware/xorrpad/ui.h`, `src/ui/`) and clear signing on the pad's own screen. Includes the 14-key matrix, knob, I2S mic and speaker, Wi-Fi/BLE link and the hold-to-sign session key |
| Desk | [`desk/`](desk) | The Electron + Node desk: venue router, acceptance gate, agent (Claude Haiku by default), voice, strategy market, local-fork rig |
| Grant program | [`programs/xorr-grant`](programs/xorr-grant) | The on-chain agent grant: per-trade and total caps, market allow-list, expiry, owner-only revoke |
| Pad simulator | [`tools/padsim`](tools/padsim), [`tools/uipreview`](tools/uipreview) | A paired pad in software, rendering the real firmware UI. Every screen in [`docs/screens/keys`](docs/screens/keys) came from it |
| CAD | [`cad/`](cad), [`exports/`](exports) | Parametric tray, plate, display pod, caps and knob, with STL/3MF print files |
| Hardware drafts | [`hardware/`](hardware) | KiCad PCB drafts (Core and Pro), routing, fab exports and a costed BOM. **Engineering drafts**, see below |

**Venues it trades.** Each row says exactly how far it is proven today. "Fork" means real transactions on a
local fork of Solana mainnet. "Simulation" means pad-reviewed `simulateTransaction` against live mainnet.

| Venue | What the pad and desk do | Proven |
|---|---|---|
| Meteora DLMM | Spot buys and sells inside the agent grant | Fork fills ([grant](docs/proof/grant-fork.json), [Autopilot](docs/proof/autopilot-fork.json)) |
| XORR Markets (pm-AMM) | Buy YES/NO, track shares and PnL, LP | Fork fills ([pad](docs/proof/pad-predict.json)). Resolve/claim **BLOCKED** on `PYTH_API_KEY` |
| Phoenix (order-book perps) | Open, collateral, close half/all, short; Flight builder | Fork transactions ([pad](docs/proof/pad-perps.json), [Phoenix fork](docs/proof/phoenix-fork.json)) |
| Jupiter Perps | Long/short, collateral, TP/SL, partial and full close | Mainnet simulation ([pad](docs/proof/pad-perps.json)). Live fill needs a funded owner |
| Jupiter Prediction | BTC/ETH Up/Down rounds | Mainnet simulation ([pad](docs/proof/pad-predict.json)). Purchase needs a funded owner in an eligible region |
| Jupiter spot | Mint-pinned spot and xStocks swaps | Mainnet simulation ([venue checks](docs/VENUES.md)). Real swaps need a funded owner |
| Pacifica perps | Gold/silver and shorts Phoenix can't take | Live book quotes; signature accepted on Pacifica testnet ([venue checks](docs/VENUES.md)). Orders need a Pacifica account |

### Build one (hand-wired v1)

The pad in the photos is hand-wired. Parts:

- ESP32-S3-DevKitC-1 with a **WROOM-1 N16R8** (16 MB flash, 8 MB PSRAM: the voice buffer needs PSRAM)
- 14 MX-style switches and keycaps, wired as a 4×4 row/column matrix (the hand-wired v1 scans one key at a time without diodes; the PCB draft adds a 1N4148W per key)
- ILI9341 2.8" 320×240 SPI TFT (LCDwiki MSP2807 or equivalent)
- INMP441 I2S microphone
- MAX98357A I2S amplifier and a small 4–8 Ω speaker
- EC11 rotary encoder for the knob (optional: firmware pins are reserved, but the pictured prototype has none yet)
- 3D-printed tray, plate, display pod and knob from [`exports/`](exports) (sources in [`cad/`](cad)), plus dupont leads and USB-C power

Wiring, generated from the firmware's own `config.h` (`python3 tools/wiring/diagram.py`):

![Hand-wired v1 wiring](docs/images/circuit.png)

Pin tables and troubleshooting: [`firmware/README.md`](firmware/README.md). To flash:

```bash
arduino-cli core install esp32:esp32
arduino-cli lib install WiFiManager "Adafruit ILI9341" "ArduinoJson@7.4.3" "NimBLE-Arduino@2.5.0"
arduino-cli compile --fqbn esp32:esp32:esp32s3:FlashSize=16M,PartitionScheme=app3M_fat9M_16MB,PSRAM=opi,CDCOnBoot=cdc firmware/xorrpad
arduino-cli upload  --fqbn esp32:esp32:esp32s3:FlashSize=16M,PartitionScheme=app3M_fat9M_16MB,PSRAM=opi,CDCOnBoot=cdc --port <the pad's port> firmware/xorrpad
```

On first boot, join the `xorr-pad-setup` Wi-Fi, give it the desk URL and pad token, then pair it from the desk
([Setup](#setup)). `firmware/build-unsigned.sh` builds the Pro and Core release images. Production OTA images need signing.

**Manufacturing status.** The PCB in `hardware/` is an engineering draft. It isn't fabricated or tested, and its BOM
still has open procurement gates. Assembled units depend on waitlist demand. Today a pad is the hand-wired build above.

**Screens.** The pad's real screens, rendered by the firmware's own UI code: [`docs/screens/keys`](docs/screens/keys)
and [`docs/screens/v5`](docs/screens/v5).

**Solana badge build: coming soon.**

## Perps and Prediction on the pad

With the knob fitted, hold it and tap BUY for perps or SELL for prediction (knob + SCAN where SELL is faulty). The pictured prototype has no encoder yet, so these combinations are proven in the simulator only.
Perps lets you size a long or short, review a venue quote, and manage
collateral, exits and triggers from the position screen. The screen shows
the instrument, entry, mark, liquidation price and PnL.

| Venue | Rehearsal | Evidence |
|---|---|---|
| Phoenix SOL | Six confirmed local-fork transactions. Open long, deposit, withdraw, close half, close all, open short. The pad approved each message hash and the registered fork trader signed the transaction. | [Fork transactions and position](docs/proof/pad-perps.json) |
| Jupiter Perps | Nine pad-reviewed mainnet simulations covered SOL long and short, BTC collateral changes, TP/SL, half and full closes, and replacement of an existing SOL take-profit. Live fill **BLOCKED** pending SOL and USDC at the pad venue owner. | [RPC slots, quotes and decoded reviews](docs/proof/pad-perps.json) |
| Jupiter Prediction | Browse live BTC and ETH Up/Down rounds, choose a side for $5, and review the provider transaction. Live purchase **BLOCKED** pending SOL for fees and at least 5 USDC at the paired venue owner. | [Pad-reviewed mainnet simulation](docs/proof/pad-predict.json) |
| XORR Markets | Two $5 fork purchases landed. The pad showed 9.510058 YES and 10.088368 NO shares, average cost, mark and PnL. Resolve and claim need the keeper's signed oracle observation. **BLOCKED** on `PYTH_API_KEY`. | [Fork evidence](docs/proof/pad-predict.json) |

See the [pad controls](docs/KEYS.md), [firmware captures](docs/screens/v5/manifest.json)
and [submission deadline](docs/HACKATHON.md).

## Autopilot: sign one grant on the pad, then the agent trades by itself

Every trading agent today asks you to choose between two bad options: approve every trade (so it
isn't autonomous), or hand it a hot key (so one bad prompt can empty your wallet). xorrpad's
Autopilot takes neither option.

1. **You sign one grant on the pad.** XOR Desktop builds it: the markets the agent may trade, a
   per-trade cap, a total cap and an expiry. The pad decodes it on its own screen (agent key, each
   market, "per trade $3.00", "total $8.00", the UTC expiry), and you read every row and hold YES for
   3.8 s. The pad's own key signs; a shorter hold is refused by the firmware.
2. **The budget moves into a vault the agent cannot withdraw from.** The vault is a PDA of the
   [XORR grant program](programs/xorr-grant/src/lib.rs) (Anchor, about 520 lines). The agent's key can only
   ask the program to forward one swap to an allowlisted venue: Meteora DLMM `swap2` or the PREDICT
   pm-AMM `swap`.
3. **The agent trades with no confirmation.** Autopilot is Claude Haiku with four tools
   (`grant_status`, `markets`, `open_trade`, `close_trade`). You steer it in chat ("buy $2 of BONK and
   $2 of YES on SOL above 80"), or set a standing rule and press **Run**: every tick it reads the grant
   and the markets and acts. Every tool call shows in the desk with its on-chain result and signature,
   and the pad prints each fill and each refusal.
4. **The chain says no, not the app.** The program checks the market, that every user token account
   in the swap belongs to the vault, that the fee accounts are the venue's own, and then measures how
   much of each budget actually left the vault. Anything outside the grant fails on chain:

| The agent tries to… | The grant program answers |
|---|---|
| spend more than the per-trade cap | `PerTradeCapExceeded` |
| go past the total cap | `TotalCapExceeded` |
| trade a market you didn't pick | `MarketNotAllowed` |
| trade after the expiry | `GrantExpired` |
| send the swap's output to its own account | `ForeignTokenAccount` |
| route pm-AMM's DAO fee to itself | `FeeAccountNotAllowed` |
| call any other program or instruction | `VenueNotAllowed` / `InstructionNotAllowed` |
| withdraw | there is no instruction for it; only the owner's **Revoke** (signed on the pad) sweeps the vault back |

Closing a position is never capped (only stable outflow counts), so the agent can always get you
flat inside the grant.

**Worst case, stated plainly:** the agent chooses its own slippage, so a bad or manipulated price
can lose money, but never more than the total cap, and only through the pools you picked. It cannot
move funds anywhere except those pools and back into the vault. The caps are in stable units; a
position's later losses are market risk, not a cap breach.

### Without a grant: the session Autopilot

Where no grant is deployed (mainnet today), Claude Haiku (`claude-haiku-5-5`) trades the desk's live signals by itself
with the desk's session wallet, inside limits you set (per trade, per day, markets, venues, cooldown; it trades spot only, so every trade is 1x). Like
the first XORR's agents it uses the same per-trade and per-day sizing clamp and refusal text, a market allowlist, a
cooldown and a journal of every decision; unlike them, Claude picks which signals to trade or pass, and it buys and sells
crypto instead of buying xStocks. Every trade still passes the desk's gate and your Permissions, the pad shows an AUTOPILOT notice for each fill ("Bought SOL · $2.00", then who and where) for 6 s, every decision (passes too) is logged, and KILL stops it at once
([`desk/main/autopilot-session.mjs`](desk/main/autopilot-session.mjs)). Proof on a local mainnet fork (3 trades by
itself, then KILL and 0 trades in the next 2 minutes): [docs/hardware-dec16/SIGNALS.md](docs/hardware-dec16/SIGNALS.md).

### Any agent, same limits: MCP, Blinks and an on-chain activity log

- **MCP server** (`desk/main/mcp.mjs`, official SDK, stdio): `grant_status`, `markets`,
  `open_trade`, `close_trade`, `activity_log`. Plug in Claude Code, Claude Desktop, Cursor or your own
  agent; it trades inside the same pad-signed grant, and the chain refuses the same things. With no grant open (mainnet
  today) its trade tools refuse; MCP does not reach the session Autopilot.
  `claude mcp add xorr -e XORR_DESK=http://127.0.0.1:8710 -e PAD_TOKEN=… -- node desk/main/mcp.mjs`
- **On-chain activity log:** every agent attempt, filled or refused, carries a memo the agent key
  signs (`xorr-autopilot v1 grant=… buy_Bonk_$2 reason=<sha256>`). The full reason (the instruction,
  the model's words, the tool call) is kept in the receipt and re-hashes to the on-chain value.
- **Priority fees:** every agent trade sets a compute limit and a price from recent fees on the
  accounts it writes.
- **Blinks:** `GET/POST /api/actions/trade?venue=pmamm&market=…&side=yes&usd=2` shares a trade; any
  wallet that opens it signs its own transaction (`/actions.json` included).
- **Pyth:** the agent sees each prediction market's subject price read from Pyth's on-chain accounts.

Everything used, where, and its proof: [docs/TECH-COVERAGE.md](docs/TECH-COVERAGE.md). The mainnet
budget for Nick: [docs/MAINNET.md](docs/MAINNET.md).

### Proof: the grant program on a local fork

`desk/test/grant.fork.e2e.test.mjs`. Real programs only: the grant program, pm-AMM (devnet bytes) and
Meteora DLMM with a mainnet snapshot of the BONK/USDC pool. Every refused attempt was sent with
preflight off, so the refusal is a transaction on chain with its own signature. This run and the
Autopilot run below used the program deployed on that fork by the mainnet deploy command itself
(`tools/mainnet/deploy-grant.sh`; record in [docs/proof/mainnet-dryrun.json](docs/proof/mainnet-dryrun.json)).

<!-- PROOF:grant -->
Run 2026-11-29T06:55:27.276Z · fork genesis `27F5k4duqvvNuAqcpXoDj8eaYMRBAuBt2jLHtmtDHKSv` · program `84A4WhY3FHciSoQ1k5cQEELEoD4j5RErr1itoofZvfDJ` · full signatures in [docs/proof/grant-fork.json](docs/proof/grant-fork.json)

| # | Step | Signature (local fork) | Result |
|---|---|---|---|
| 1 | owner signs the grant (2 markets, $3/trade, $8 total per budget, 10 min) and funds the vault | `5PwcPhWY4otz9FDGh5sp…` | filled / confirmed |
| 2 | agent buys BONK $2 (Meteora DLMM) · 944753.05947 BONK in the vault | `4PEcNgtSyKzdza6M7AFo…` | filled / confirmed |
| 3 | agent sells all BONK · 0 BONK; vault USDC 9.991815 | `3rcjyaYRQDbJUyhrm5iH…` | filled / confirmed |
| 4 | agent buys YES $2 (pm-AMM) · 3.895837 YES in the vault | `41ZaSimQQ8WFp9p5aWaS…` | filled / confirmed |
| 5 | agent closes YES (all shares) · 0 YES | `4kcegGtqZEyyJV1t7e1u…` | filled / confirmed |
| 6 | agent tries BONK $4: over the $3 per-trade cap | `54wAYr1UDoZ2jyLaJBBd…` | **refused on chain:** `PerTradeCapExceeded` |
| 7 | agent tries YES on a market outside the grant | `3jFphEV191MfqnbQfm7k…` | **refused on chain:** `MarketNotAllowed` |
| 8 | agent tries to send the swap output to its own account | `5aK4r46uVzhepkdgHDkv…` | **refused on chain:** `ForeignTokenAccount` |
| 9 | agent tries to route pm-AMM's DAO fee to its own account | `5MNfd9D2KitbL1NGCcaH…` | **refused on chain:** `FeeAccountNotAllowed` |
| 10 | agent buys YES $3 twice: the mUSDC budget is now spent to exactly $8 · spent 8 of 8 | `2K473gXcSn3YQjdgd6ha…` | filled / confirmed |
| 11 | agent tries YES $1: over the $8 total | `37G41hvwEZYsXLavUES3…` | **refused on chain:** `TotalCapExceeded` |
| 12 | agent closes YES again (closing is never capped) | `5qFTAHNCAbxnbLRKHViy…` | filled / confirmed |
| 13 | agent tries BONK $1 after its grant expired | `4qZqvBokXLiZUspAq1Af…` | **refused on chain:** `GrantExpired` |
| 14 | owner revokes: vault swept back to the owner, grant closed · owner USDC 39 -> 48.991815 | `XTpJDu4qMN8zhRnKbxLk…` | filled / confirmed |
<!-- /PROOF:grant -->

### Proof: the whole product path, pad → Autopilot → chain

`desk/test/grant.desk.e2e.test.mjs`. XOR Desktop's real backend, the encrypted pad link and the
native firmware signer (the same C++ the ESP32 runs, compiled for the host), Claude Haiku over the
Anthropic API. Nobody presses anything after the grant: the tick rows are trades the agent made on
its own.

<!-- PROOF:autopilot -->
Run 2026-11-29T06:57:08.254Z · fork genesis `27F5k4duqvvNuAqcpXoDj8eaYMRBAuBt2jLHtmtDHKSv` · grant `DrVjVanP4FiDTUAAsxiotKgdxPFdquQhweLxF3zTqBdX` · full signatures and the agent's transcript in [docs/proof/autopilot-fork.json](docs/proof/autopilot-fork.json)

| # | Step | Signature (local fork) | Result |
|---|---|---|---|
| 1 | pad: an 800 ms hold on the grant is refused by the firmware | — | **refused on the pad:** read every grant row and hold 3.8s |
| 2 | owner reads the grant on the pad and holds 3.8 s: pad key signs, grant opens on chain | `c2RdycLGnm4Ru3oQ4a33…` | filled / confirmed |
| 3 | Autopilot (chat): buy Bonk $2 | `4PiK7JLRFpU8dydEPsrH…` | filled / confirmed |
| 4 | Autopilot (chat): buy YES $2 | `4eTfKXGTGz6fVREHB4rM…` | filled / confirmed |
| 5 | Autopilot (chat): buy Bonk $4 | `5fj338MMxrtTNjfuqpVF…` | **refused on chain:** `PerTradeCapExceeded` |
| 6 | Autopilot (chat): sell Bonk | `611uSGQ3SZowE4AmNJqU…` | filled / confirmed |
| 7 | Autopilot (tick, nobody asked): buy Bonk $1 | `4h8BUUxfa6Zzx7E4k4Ep…` | filled / confirmed |
| 8 | Autopilot (tick, nobody asked): sell Bonk | `3z3JTtexW9FzS8nGyYDK…` | filled / confirmed |
| 9 | desk disarmed (panic/KILL): Autopilot stops; the agent's next open is refused before signing | — | **refused before signing:** disarmed on the pad (KILL): no new trades until it is re-armed |
| 10 | Autopilot (chat): close YES | `53YgHUJ5tqtdcqSdjHAv…` | filled / confirmed |
| 11 | on-chain activity log: the agent-signed memo in the MCP buy carries the reason hash; the receipt's reason re-hashes to it; compute price + limit set · "xorr-autopilot v1 grant=DrVjVanP buy_Bonk_$1 reason=9f354c79078050129add27dcb668afea" | `4stoWAVgTC8kwunF9bo4…` | filled / confirmed |
| 12 | MCP client (any agent): buy Bonk $1 | `4stoWAVgTC8kwunF9bo4…` | filled / confirmed |
| 13 | MCP client (any agent): buy Bonk $4 | `3qXcAPrvSptfpCpocbiT…` | **refused on chain:** `PerTradeCapExceeded` |
| 14 | MCP client (any agent): sell Bonk | `4iBPrVWtnRm2wmaaz5aS…` | filled / confirmed |
| 15 | Blink: a shared 'Buy YES · $1' action; another wallet fetched it (GET), got the unsigned transaction (POST) and signed it itself | `5GHcJ9Jc9aNZ4X8d9vhN…` | filled / confirmed |
| 16 | owner revokes on the pad: vault swept back, grant closed | `3amSsrwvU41FwTafJkWx…` | filled / confirmed |
<!-- /PROOF:autopilot -->

These are **local-fork** transactions: they prove the code, not traction, and the fork's ledger is
reset on every start (verify by re-running, explorer `?cluster=custom`).

### Run it yourself

```sh
python3 -m venv .venv && .venv/bin/pip install -r desk/memory/requirements.txt
npm ci --prefix desk && npm ci --prefix sdk/abilities/assemblyscript
bash firmware/test/run.sh                          # native firmware tests; builds the pad signer padsim uses
anchor build -p xorr_grant                         # Anchor 0.32.1, Solana CLI 3.x
tools/localfork/start.sh                           # prints the env line to export
export XORR_LOCALFORK=1 XORR_LOCALFORK_DIR=… PMAMM_RPC=http://127.0.0.1:8930 SOLANA_RPC=http://127.0.0.1:8930 XORR_LOCALFORK_GENESIS=…
cd desk && node --test test/grant.fork.e2e.test.mjs                 # the program, no LLM
SIBYL_PY=$PWD/../.venv/bin/python node --test test/grant.desk.e2e.test.mjs
cd .. && SIBYL_PY=$PWD/.venv/bin/python node tools/localfork/demo.mjs   # XOR Desktop → #autopilot
```

`demo.mjs` pairs a pad simulator backed by the native firmware signer; it holds YES for the owner
(printed as `padsim: held YES`). With a real pad, a person holds it.

## Architecture

```text
 ESP32-S3 pad                         XOR phone app (external Expo project)
 14 keys · mic · amp · TFT            BLE pairing/relay · signals · accept/deny
 link manager: USB > BLE > Wi-Fi <--> wallet signing · push integration target
       | USB-CDC NDJSON / Wi-Fi HTTPS             | HTTPS / wallet handoff
       v                                          v
 XOR desk (Electron on the Mac mini; responsive authenticated web view)
 ├─ serial / BLE central / HTTP / WebSocket link server and key programmer
 ├─ agent: Claude Haiku via the desk’s Anthropic API connection
 ├─ voice: Deepgram STT → gated proposal → Deepgram TTS to desk / pad amp
 ├─ aggregator: Jupiter spot · Meteora DLMM · Phoenix perps · Jupiter Perps
 │              pm-AMM outcome markets on devnet
 ├─ memory + permissions → manual / policy auto-accept → executor
 │                         phone wallet (default) | capped session wallet
 └─ pad mirror · trade · predict · chats · models/keys · permissions
    positions · backtest · link; confirmed signature / Explorer receipt

 Separate devnet keeper: recurring pm-AMM markets + exact-expiry Pyth resolution
 Standalone site: waitlist + terms-gated Solana Pay USDC reservation checkout
```

The phone app source is not in this repository. Its BLE relay, notifications and
acceptance UI are integration targets, not a verified shipped phone release.
Transport tests prove the host simulator path. Firmware is **compiled, not yet
flashed**; physical BLE, keys, display, mic and amp still need a board check.
See [TESTING.md](TESTING.md) for the current full run and exact blockers.

## Venues

| Route / adapter id | Network | Implemented capability | Execution limit |
| --- | --- | --- | --- |
| Jupiter spot / `solana` (`jupiter` in router) | Mainnet reads | Mint-pinned spot/xStocks quotes and unsigned swaps; Jupiter can route through Meteora, Orca, Raydium and Phoenix spot | Live liquidity/quote required; a catalog entry does not guarantee a route |
| Meteora DLMM / `meteora` | Mainnet reads | Direct USDC-pair discovery, quotes and unsigned swaps, compared with Jupiter | No direct pool is reported as unlisted |
| Phoenix perps / `phoenix`, `phoenix-trade` | Mainnet | Live markets and L2 books; register (no-referral route), deposit, market / limit / post-only orders, reduce-only close, withdraw, each built unsigned and simulated on mainnet; the desk ticket hands orders to `PHOENIX_AUTHORITY`'s wallet | 8/8 simulated on mainnet (`docs/proof/phoenix-sim.json`); real fills wait for Nick's funded `go.sh` |
| Jupiter Perps / `jupperps` | Mainnet reads | SOL/ETH/BTC marks, indicative quotes, on-chain fee reads, unsigned API open/close builders | Funded owner required; quote excludes ongoing borrow costs and is not a fill guarantee |
| Jupiter Prediction / `jupiter-venue` | Mainnet | Live BTC/ETH 5- and 15-minute Up/Down rounds, unsigned orders (Jupiter's execute relay), claims | Order simulated on mainnet; a real order needs a funded owner |
| Pacifica perps / `pacifica` | Mainnet (off-chain book, settled on Solana) | Markets, live book quotes, Ed25519-signed market orders; shorts Phoenix can't take, gold and silver | Not simulable; live orders need a Pacifica account (first deposit) |
| Venue router / `venue-route` | Mainnet | One intent → Phoenix, Jupiter Perps, Jupiter spot, Pacifica or Jupiter Prediction (or a refusal with the reason), built for the owner and simulated; `/venues/*`; Phoenix orders carry the Flight builder in `XORR_PHOENIX_BUILDER` | Route table and proof status: [docs/VENUES.md](docs/VENUES.md); Phoenix fork-proven 10/10 (`docs/proof/phoenix-fork.json`) |
| PREDICT pm-AMM / `pmamm` | Devnet only in this app | Live YES/NO quotes, unsigned create/swap/claim, positions, creator-filtered stats and resolution evidence | Needs devnet SOL and mUSDC for a trade; funded end-to-end cycle remains blocked |

Every venue adapter only reads or builds unsigned transactions. The shared
executor handles signing/submission after acceptance. Missing fees remain unknown,
never zero. Token identity is the exact mint (or catalog `symbol@mint`), not a
ticker match; historical xStock liquidity exclusions are retained. Perp `size`
is USD collateral and notional is size × leverage; spot sells use asset units,
spot buys use USDC, and prediction sizes use devnet mUSDC.
[Venue evidence and quote assumptions](docs/VENUES.md).

## Trade lifecycle

1. **Signal:** a pad key, strategy scan, chat or voice intent creates a proposal.
2. **Proposal:** the aggregator compares real quotes and fees across eligible venues.
3. **Gate:** memory rules run before permissions: trade/day caps, leverage,
   position limits, venue/market allowlists, deny rules, cooldown and quiet hours.
4. **Accept or refuse:** press ✓/✗ on the pad or use the desk/phone integration.
   Waiting signals expire (60 seconds by default). Auto-accept is off by default;
   both venue and product kind must be enabled and the action logged and spoken.
   Unavailable speech leaves it awaiting manual acceptance.
5. **Sign:** the phone wallet is the default. Optionally create/fund a local
   session wallet and select session mode. The executor refreshes the quote and
   gate, reserves budget and checks the exact message again before signing.
6. **Execute and receipt:** after chain confirmation, persist the signature and
   Explorer link and publish them to the desk, TFT and connected event clients.
   An accepted proposal or unsigned handoff is never shown as a confirmed fill.

[Permissions, state transitions and wallet callbacks](docs/v1/T2-SIGNALS.md).

## Safety model

- The pad holds two keys of its own and no model keys: its session key (pad signing mode) and a burner venue-owner key
  it generates on the device for its own tickets; it signs only after you hold YES on its screen. The model can propose
  through tools;
  it has no tool to accept, sign, or change policy. The session Autopilot's model calls `trade`, which executes only
  where your Permissions auto-accept that venue and kind, after the desk speaks it, through the same gate; it cannot
  change its limits or Permissions.
- Electron stores API credentials and session keys with OS-backed `safeStorage`
  (Keychain on macOS). Unavailable encryption fails closed. The optional Node
  session wallet uses an ignored owner-only 0600 file; it is not Keychain storage.
  Node refuses API-key persistence without Electron encryption.
- The local session signer checks RPC genesis and requires exactly
  `XORR_ALLOW_MAINNET=I_ACKNOWLEDGE_REAL_FUNDS` for mainnet. This switch does not
  configure or approve a phone wallet. Our transaction tests run on a local validator loaded with a mainnet snapshot (loopback only, gated on its genesis)
  and as mainnet simulateTransaction calls that are never signed or sent.
- Permissions restrict memory decisions; deleting memory lowers fallback limits
  and removes knowledge of holdings. Corrupt policy fails closed. Ambiguous sends
  retain durable budget reservations and are not automatically retried.
- Hold KILL to disarm; pending unsigned signals are voided. A transaction already
  submitted cannot be cancelled. Keep authentication on all pad/phone relays. The backend listens on the LAN (0.0.0.0) by default so Wi-Fi pads can reach it; XOR Desktop generates a random pad token on first start. Set `HOST=127.0.0.1` for a USB-only desk, and never reuse a token.
- pm-AMM resolution is creator-operated: the keeper records exact-expiry Pyth
  evidence but the program does not verify a Pyth proof. Confidence intervals
  touching a strike remain unresolved. Mainnet perps plus devnet predictions are
  research proposals, not an economic hedge.

## Setup

### Desk and memory

Use Node 20+ for desk/keeper (the site requires Node 22.12+ or 24+) and Python 3.
From the repository root:

```sh
python3 -m venv .venv
.venv/bin/pip install -r desk/memory/requirements.txt
npm ci --prefix desk
npm ci --prefix keeper
npm start --prefix desk
```

Electron starts the backend on port **8710** and opens setup. Enter the pad token
in the desk's setup. Restart after changing the pad token. Configure the Anthropic and Deepgram
files on the desk as described below.
The browser desk uses the same backend; `/classic` preserves the original view.
For a headless backend, use `PORT=8710 HOST=127.0.0.1 node desk/main/server.mjs`
and supply configuration through your process environment. It does not offer
Electron credential persistence. Do not load `.env` files for tests.

`XORR_SIGNALS_PROFILE=recording` runs the strategy calls on 1-minute candles (SOL, BTC, ETH, JUP; a call every 1–3
minutes, labelled "recording profile", no measured edge); `XORR_CALL_KIND=spot` makes them spot trades. See
[SIGNALS.md](docs/hardware-dec16/SIGNALS.md).

### Pad: USB, BLE and Wi-Fi

Install Arduino CLI, the ESP32 core and libraries from
[firmware/README.md](firmware/README.md), then compile from the root:

```sh
arduino-cli compile --fqbn esp32:esp32:esp32s3:FlashSize=16M,PartitionScheme=app3M_fat9M_16MB,PSRAM=opi,CDCOnBoot=cdc firmware/xorrpad
```

This is a compile command, not a flash. The documented FQBN enables native CDC,
16 MB flash, the 3 MB app partition and OPI PSRAM for audio buffers.

- **USB:** connect the board's native USB-C. The desk scans Espressif serial
  devices at 115200; set `XORR_PAD_SERIAL` to select an explicit device path.
- **BLE:** the pad exposes Nordic UART; the desk's optional
  `@abandonware/noble` central or an external phone relay carries the same records.
  Enable Bluetooth access for the host. Physical radio/phone behavior is unverified.
- **Wi-Fi:** first boot/hold MIC at boot opens `xorr-pad-setup`. Join it, open
  `http://192.168.4.1` if needed, and enter Wi-Fi, `http://<mac-lan-ip>:8710`
  and the matching pad token. A reachable pinned-TLS HTTPS relay is also supported.
  The manager prefers responsive USB, then BLE, then Wi-Fi; uncertain trade
  inputs are not replayed after a transport change.

Use the desk **Pad** page to save/push the full 14-key map; MIC, KILL and
confirm/refuse cells stay protected. The **Link** page shows transport, version
and setup state. [Protocol](docs/v1/PAD-PROTOCOL.md) ·
[No-board simulator and real serial/PTY test](tools/padsim/README.md).

### Phone and Tailscale

Run the XOR Expo app from its separate project once Nick supplies its location
and build. Configure it to the desk HTTPS origin and matching pad token, pair the
pad's Nordic UART service, relay v1 records to authenticated `/padlink`, subscribe
to `/events`, and wire signal accept/refuse and wallet signing callbacks from
[T2](docs/v1/T2-SIGNALS.md). This is the integration contract; this repo has no
phone installation/build command or verified push-notification path.

Join the Mac mini, phone and any remote Ollama host to the same Tailscale network.
Use Serve for private HTTPS, or Funnel for a deliberately public HTTPS wallet/pad
relay, forwarding to port 8710 with backend authentication retained. A bare ESP32
**does not join Tailscale** and cannot route directly to a `100.x` tailnet IP;
use USB, LAN, a LAN relay or the pinned-TLS Funnel URL.

For wallet request URLs configure the relevant public HTTPS origin:
`SOLANA_PAY_PUBLIC_URL`, `PMAMM_PUBLIC_URL` and/or `PHOENIX_PUBLIC_URL`.
Set `SOLANA_ADDRESS` to the watched/phone wallet public key and
`PHOENIX_AUTHORITY` plus trader/subaccount indexes for Phoenix. A URL alone does
not prove a phone wallet signed and returned the correct message.

### Trading brain and voice

The desk reads `ANTHROPIC_API_KEY` from `~/.config/grokbot/anthropic.env` when it calls Anthropic.
Pad questions, desk chat and Autopilot default to `claude-haiku-5-5`. Set `XORR_AGENT_MODEL` on the desk
to override the model, or `XORR_VOICE_MODEL` for voice; the session Autopilot always uses `claude-haiku-5-5`. Missing credentials return
`Setup required: ANTHROPIC_API_KEY`. With no grant open, chat trades wait for YES on the paired pad; with one open, `route_trade` trades inside its
caps without a new YES (signing the grant was the YES). The grant Autopilot trades
through its pad-signed grant (local fork until the program is deployed); the session Autopilot trades with the desk's
session wallet inside its limits and your Permissions. With a grant open, chat proposals also check its markets, live
budgets and expiry. Ollama is available by explicit selection in Models & keys.
[Haiku tool calls, pad proposal and fork receipts](docs/proof/haiku-brain.json).

Hold MIC and the pad sends 20 ms Opus frames (16 kHz mono) over the encrypted link; the desk decodes them to 16 kHz mono PCM and streams that to Deepgram Nova-3. The desk converts Aura speech
to the same PCM format for the pad speaker. To use local voice, set `XORR_STT=whisper` and/or
`XORR_TTS=chatterbox` on the desk. Whisper uses `WHISPER_CLI` and `WHISPER_MODEL`, and
Chatterbox uses `CHATTERBOX_URL`. The desk keeps completed text replies available if speech fails.

**Agent calls.** While the grant Autopilot runs (or on `POST /autopilot/call`), each tick the agents read the market in hand (live quote and
hourly pool history). When one has a real reason and the gate would execute it, the desk raises ONE
decision on the pad and says it out loud, for example "Take this trade: buy three dollars of SOL on
Meteora. Momentum: SOL is up two point four percent today. Hold YES on the pad." ✓ fills it, ✗
declines it and the decision is journaled. An idea over the limits is never raised, and there is at
most one call per `XORR_AGENT_CALL_MINUTES` (default 5). `POST /autopilot/call` looks now and
`GET /autopilot/calls` lists recent calls. Every spoken line goes through `desk/main/spoken.mjs`, which
uses plain words and rounded numbers and drops ids, signatures and URLs. The screen keeps the exact text.

**Strategies by voice and chat.** Ask "What strategies are there?", "Hire Momo" or "Which strategies am I
running?" on the MIC, by typing, or in desk chat. The desk answers from the real strategy market:
author, price per signal, and signals sold. A hire by author name is capped at the desk's daily strategy
cap, and each delivered signal is a real USDC payment. Without a reachable Solana RPC, the hire fails with
`Setup required`. On mainnet the payment is refused (`Setup required: mainnet strategy payments spend real USDC; this
build pays on the local fork or devnet only`). Routes: `GET /autopilot/strategies`, `GET /autopilot/strategies/mine` and
`POST /autopilot/strategies/hire`.

### Keeper, backtest and landing

The optional keeper runs separately on devnet. Follow
[keeper/README.md](keeper/README.md): create its dedicated key once, fund with
at least 0.5 devnet SOL and the configured mUSDC liquidity budget, supply
`PYTH_API_KEY` in the process environment, then run `node keeper/run.mjs --cycle`
for a real create/resolve check. Never open its private key for documentation.

Backtest replays actual GeckoTerminal Solana pool candles, labelled with the
pool and DEX, with disclosed current fee schedules, funding gaps and adverse
slippage. Perps use the underlying spot reference plus the venue's live mark.
Pyth remains a secondary provider; its current HTTP 404 is reported when tried.
Partial archive coverage is explicit. Prediction replay is a counterfactual
curve experiment, not historical pm-AMM liquidity or proof of profitability.
[Replay contract and limits](docs/v1/BACKTEST.md).

```sh
npm ci --prefix site
npm run dev --prefix site
# http://127.0.0.1:8717
```

Waitlist storage requires Upstash; reservations need an approved price, merchant
and published terms. Missing setup leaves pre-orders disabled. The site verifies
finalized Solana Pay transfers; neither its API nor frontend signs payments.
[Site configuration and Vercel handoff](site/README.md).

## Deployment table

| Component | Local entry / target | Release state / exact handoff |
| --- | --- | --- |
| Desk | `npm start --prefix desk`; Mac mini, port 8710 | Source-run app; packaged app and public TLS/phone cycle need verification |
| Firmware | ESP32-S3 FQBN above | v1.0.0 compiled, not yet flashed; flash and sweep actual hardware |
| Phone | External XOR Expo app | Nick must supply repo/build and integrate relay, wallet and notifications |
| Keeper | `node keeper/run.mjs`; no listener | Fund dedicated devnet wallet and supply Hermes key before a real cycle |
| Landing | `site/`, port 8717; Vercel static + Node functions | Local build verified; configure Upstash/terms/merchant and deploy Preview, then Production |
| Remote access | Tailscale Serve/Funnel → desk 8710 | Configure HTTPS, token and wallet public URL; verify from the phone/pad |
| Models and voice | Desk-managed Claude Haiku and Deepgram | Haiku verified on the funded fork. Live voice needs the Deepgram key. |
| Grant program | `programs/xorr-grant` (`84A4WhY3FHciSoQ1k5cQEELEoD4j5RErr1itoofZvfDJ`); mainnet: `tools/mainnet/deploy-grant.sh` | Deploy command rehearsed on the fork (`docs/proof/mainnet-dryrun.json`); mainnet waits for Nick's funded wallet (docs/NICK.md) |
| Local fork (predictions + memes) | `tools/localfork/start.sh` → one validator on 127.0.0.1:8930: real pm-AMM program + Metaplex cloned from devnet; real Meteora DLMM program and a mainnet snapshot of the BONK/USDC pool | Rehearsal only: real programs, real fills, receipts labelled `localfork`; not devnet/mainnet traction (see below) |

### Mainnet

`tools/mainnet/deploy-grant.sh` deploys the grant program and `tools/mainnet/prove.mjs` runs the
Phoenix, Jupiter Perps and Meteora round trips; both write `docs/proof/mainnet.json`, and this table
is generated from it (`node tools/mainnet/record.mjs table`).

<!-- MAINNET:table -->
| What | Address / read back | Detail | Transaction |
|---|---|---|---|
| Open: BUY (agree) on a "BTC moving down" call, one press → Jupiter Perps short $10 × 5x | JCi4eBgSNjyuDWPcViwrsisNiTa7xdVq731nTor43zkz, entry $43,778.12, liq $52,415; slot 482225594, 13:43:03 UTC | $49.82 | [5FnBuYTY…](https://solscan.io/tx/5FnBuYTYyTEYXrzD5o8Nuqtct4PhrvZ1oBJX4qxL6jBUfcpX4TRrtsYgF6KDW7umM1fm7JoqwWB91HLLep1U8cY7) |
| Close: KILL → FLATTEN ALL → hold YES → Jupiter Perps decrease-position (entire) | open perps 0; USDC 5.00 → 15.53 (collateral + ~$0.53 profit); slot 482248612, 15:06:40 UTC | $49.82 | [5XYGs9Ps…](https://solscan.io/tx/5XYGs9PsXc5ia4ABb5Ac44opjyVhZ5yXNodunmV6RN6D1CdQ1kdVJSH3JUhdujiHRj7M8bhbUrWme4fpvHWnGUo8) |
| Open #2: BUY (agree) on a "BTC moving down" call, one press → Jupiter Perps short $10 × 5x | slot 482264559, 16:04:40 UTC, InstantIncreasePosition; USDC 15.53 → 5.53 | $49.82 | [2EAf3mCy…](https://solscan.io/tx/2EAf3mCytCx9SgTYqbhMqHihevDBarDX33mf73h4FAGKmFyKNxFNc1RfxYXzmogNKntHAqtShWXDynCQqYV5YPtD) |
| Close #2 (recorded on camera): hold KILL → hold YES → decrease-position (entire), then re-arm | open perps 0; USDC 5.53 → 15.52; slot 482267496, 16:15:22 UTC | $49.82 | [NosGi1G8…](https://solscan.io/tx/NosGi1G86VzxgXBNz9wofVxJzJTH4mdXKUkPLyto2x6y7724ULu9G7NDmq9hep4G8JRtptEKvmJpD9e6BAYvWqx) |
<!-- /MAINNET:table -->

## Local fork: real trades without devnet or mainnet funds

The public devnet faucet is rate-limited and the web faucet needs a sign-in, and mainnet needs real
money, so the trade cycle is rehearsed on a **local fork**. `tools/localfork/start.sh` starts one
local validator that holds:

- **predictions:** the real pm-AMM program (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`) and Metaplex
  cloned from devnet, and the devnet mUSDC mint with a throwaway local mint authority;
- **memes:** the real Meteora DLMM program (`LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo`, dumped from
  mainnet) and a mainnet snapshot (`tools/localfork/dump-mainnet.mjs`) of the BONK/USDC DLMM pool
  `31p1hptjhFo6ZD8oBqkfutNXQKGGPyi7YcEAfsyKW777`: pair, reserves, oracle and the bin arrays a swap walks,
  plus mainnet USDC with a throwaway local mint authority.

Keys and ledger live outside the repo. The desk accepts the fork only behind an explicit opt-in
(`XORR_LOCALFORK=1`, the local genesis in `XORR_LOCALFORK_GENESIS`, a loopback RPC). A real cluster's
genesis can never be declared the fork, and a loopback proxy to real mainnet still needs
`XORR_ALLOW_MAINNET=I_ACKNOWLEDGE_REAL_FUNDS`. Receipts made there say `localfork` and link the
explorer to the custom RPC. On the fork the router refuses venues whose transactions are built by a
hosted API against live mainnet (Jupiter swap, Jupiter Perps, Phoenix) and says why, instead of
quoting a trade that could never land.

### Proof: open → read back → close, from the pad (re-run 2026-11-28, fork genesis `LVd1xDh7UaAvx8HvmNXBGcK5zq1tdtA4VaH7Hyde4qQ`)

`desk/test/localfork.trade.e2e.test.mjs`: every trade is a pad key press, shown on the encrypted pad,
held YES, signed by the desk's session wallet under the gate's one-shot permit, and confirmed on the
fork. Each position is then read back through the desk's own routes (`/pm/positions`, `/portfolio`)
before it is closed. Raw record: [docs/proof/localfork-trades.json](docs/proof/localfork-trades.json).

| Venue | Step (pad) | Signature (local fork) | Wallet change | Read back |
|---|---|---|---|---|
| pm-AMM | open: `pmamm:<market>:yes`, $2 | `3YTyZjbegauZ1WVxQBKKLv6RX8Azj6f9fy6Ev18JwdW2fJXPHhN7BaGevnKtEVH2Y68izgWcR1yxfu8cDhUkMxtA` | −2 mUSDC, +3.895841 YES | 3.895841 YES on `/pm/positions` |
| pm-AMM | close: `pmamm:<market>:yes:close` (all shares) | `bsb35g5BiJg2dwBbfWJNm8h9tHDUMxK6yHazRqFXm1geZXJJdshRRHeBebcSsiRnNNed4HuE9q6VxJ7EesbdfqA` | −3.895841 YES, +1.920797 mUSDC | 0 YES |
| Meteora DLMM | open: Bonk → BUY, $2 | `5ev8tnSW8Ghjix34H25VDvi24fnWA1fMDgUYsn2rVVXD7WZqJoSFuNEr1XYr2YMX4aaNXSxp4RP3vChoFzNyXct6` | −2 USDC, +944,753.54127 BONK | 944,753.54127 BONK on `/portfolio` |
| Meteora DLMM | close: SELL, sized to the on-chain balance | `3djF1KHK3xVVar3xnWWG88qA6AuYcgwoLmNkyAMg2aK6xXF1kpL4xXQ3FfHykijwLmGfqZwTXvppzHMW3TrEaP99` | −944,753.54127 BONK, +1.991816 USDC | 0 BONK |
| Perps | `/route?kind=perp&market=SOL` | none sent | — | Phoenix and Jupiter Perps refused with the reason (below) |

The fork's ledger is local and reset on every start, so these signatures can be verified only on a fork
started the same way (explorer `?cluster=custom`). Run it yourself:

```sh
tools/localfork/start.sh                    # prints the env line to export
export XORR_LOCALFORK=1 XORR_LOCALFORK_DIR=… PMAMM_RPC=http://127.0.0.1:8930 SOLANA_RPC=http://127.0.0.1:8930 XORR_LOCALFORK_GENESIS=…
node --test desk/test/localfork.trade.e2e.test.mjs   # open → read back → close
CHATTERBOX_URL=http://127.0.0.1:8004 node --test desk/test/localfork.e2e.test.mjs   # capped auto-accept speaks first
kill "$(cat "$XORR_LOCALFORK_DIR/validator.pid")"
```

**These fills prove the code; they are not devnet or mainnet traction** and are never shown as such.

**Perps on a fork are BLOCKED, not faked.** Phoenix perps need a trader onboarded on chain by Phoenix's
onboarder, risk and market authorities (`OnboardTrader`), and serve trader state from Phoenix's API.
Jupiter Perps positions are filled by Jupiter's keeper network from its hosted API, which also refuses
unfunded mainnet wallets. Neither can be reproduced on a local validator without forging protocol
state. Instead every Phoenix transaction and the Jupiter Perps open request are simulated against
live mainnet state (`docs/proof/phoenix-sim.json`, `docs/proof/mainnet-dryrun.json`), and real fills
wait for Nick's funded `tools/mainnet/go.sh` (real money: Nick's call).

## Prior work and what is new (disclosure)

The Long Tail listing allows an existing project only with a new feature built from Dec 1, 2026, described in the
README. That feature is **XOR Live** and everything it runs on, all built from Dec 7 (listed after the table). Everything
in the table existed **before Dec 1** and is listed so judges can separate it:

| When | Commits | What |
|---|---|---|
| 2026-09-21 | `dae6a97` + 2 | First prototype: a desk terminal for tokenized stocks (Solana + X Layer), later narrowed to Solana only |
| 2026-11-12 | v1.0.0 `78be390`, v1.0.1 `2b73488`, then firmware 2.0/3.0 | v1 pad + desk + aggregator (Jupiter, Meteora, Phoenix, Jupiter Perps, pm-AMM), signals and permissions, voice, backtest, waitlist; encrypted v2 link, clear signing, pad signer, attestation, abilities, alerts, crew, OTA, PCB |
| 2026-11-13 | `201940d` … `af3b016` | Firmware 4.0.0: Predict on the pad, perps cockpit + liquidation guard, tilt guard (+ desk-side enforcement), panic flatten, earcons, ambient clock, pad journal, SCAN answers, full desktop mirror |
| 2026-11-21 | `5c44e39` … `74bc88e` | XORR look for the desktop and the 3D model |
| 2026-11-27/28 | `e818e15` … `3f845c5` | Local-fork rehearsal (real pm-AMM and Meteora DLMM programs), the first end-to-end fills through the session wallet, open → read back → close for predictions and memes from the pad, `:close` key for outcome positions, sells capped to on-chain holdings, a fix so pad-approved pm-AMM trades can execute at all, fresh reads for signing and read-back, local Chatterbox speech for auto-accept announcements |
| 2026-11-28 | `53e74e7` … (this change) | Autopilot: the XORR grant program (on-chain caps, markets, expiry; vault the agent cannot withdraw from), the pad decoding and signing grants and revokes, a Claude Haiku agent that trades alone inside the grant with visible tool calls, the Autopilot tab, an `autopilot` pad key, KILL stops it, 14-step adversarial chain proof and the pad → agent → chain → revoke proof on a local fork |

**Built from Dec 1 (the event window):**

| When | Commits | What |
|---|---|---|
| Dec 1–8 | `928558e` … (Dec 1–4, Dec 8) | Pad screens and keys, perps and prediction work for the separate Perps & Prediction Markets entry (not part of the Long Tail entry) |
| Dec 7 | `a36d4a9`, `16c0ca1` and the commits after them in `desk/main/longtail/` | The long-tail scout: CoinGecko on-chain client, rule screen, Jupiter one-hop route, the TAIL key, the read-only demo (`apps/longtail-demo`) |
| Dec 11 | the badge app's own history, kept under `badge/` by the subtree merge `2e25208` | XORR on the Breakpoint badge: Lua app, Solana Pay orders, badge server, simulator |
| Dec 15 | `a95588b` … `926915e` and later | **XOR Live**: the hosted agent on CoinGecko's REST and live trade stream (WebSocket), Claude's decisions, Deepgram voice, the badge's XOR tab and its 1.1 features, the pad's voice agent tools for XOR, pad → badge handoff, record, trending, backtests |

`git log --since=2026-12-01 -- apps/xor-live desk/main/longtail badge` lists every one of them.

## Hackathon: Solana Perps & Prediction Markets

Target: [Perps and Prediction Markets](https://hackathons.solana.com/hackathons/perps-and-prediction-markets),
including Spark's **Best use of the pm-AMM by PREDICT** bounty. Its public listing
requires a working public repository and short demo, and weights real on-chain
traction most heavily. The event page (checked Nov 27) says it launches Dec 1, 2026 with
"one week to build"; it states no exact deadline, entry limit or build-window rule —
see [docs/NICK.md](docs/NICK.md). The bounty is a $1,000 investment, with support to raise up to
$25,000 on Backable.

pm-AMM is central to the Predict layer: quotes, YES/NO intent, creation, claims,
creator stats, keeper resolution and hedge proposals all use its actual markets.
Short-lived price-above-strike questions fit its expiry-aware outcome model.
A seeded AMM offers a quote without maintaining a two-sided order book;
parimutuel pools defer payout odds rather than provide the same continuous
entry/exit mechanism. Compared with LMSR or a generic constant-product pool,
the dynamic pm-AMM adjusts liquidity with time to expiry to target uniform
expected arbitrage loss under the paper's assumptions. This is a model property,
not guaranteed LP profit. [Protocol explanation](https://predict-pm-amm.dev/) ·
[Paradigm paper](https://www.paradigm.xyz/2024/11/pm-amm).

We do not claim borrowed reference transactions as users or revenue. Funded
keeper/trade cycles, independent users and a public demo must be demonstrated
before claiming bounty eligibility. The fact-filled draft and Nick-only TODOs
are in [HACKATHON_SUBMISSION_FORM.md](HACKATHON_SUBMISSION_FORM.md).

## Verification and layout

Run the complete discovered test set without parallel RPC bursts:

```sh
node --test --test-concurrency=1 desk/test/*.test.mjs keeper/test/*.test.mjs site/test/*.test.mjs
npm run test:ui --prefix desk
npm run test:ui --prefix site
npm run format:check --prefix site
npm run build --prefix site
make -C tools/uipreview shots
```

[TESTING.md](TESTING.md) gives one consolidated run, all skips, failures and
BLOCKED actions. Tests use real services and SQLite; no mocked quotes or receipts.

`firmware/xorrpad/` is the board sketch; `desk/main/` holds adapters, memory,
policy, agent and executor; `desk/renderer/` holds v1 and Classic; `keeper/` is
the separate oracle process; `site/` is the standalone landing; `tools/padsim/`
and `tools/uipreview/` verify host transport and display layout; `cad/` contains
the printable enclosure. [Spec](docs/v1/SPEC.md) · [Changelog](CHANGELOG.md).

MIT · Copyright (c) 2026 Nivesh Gajengi. No tag is created by T8; Claude tags
`v1.0.0` after review.

Art generated with ChatGPT; pad renders from the real CAD.
The [studio render pipeline](tools/render3d/README.md) and
[asset prompts/provenance](tools/render3d/ART-PROMPTS.md) document the source.

The finishing-pass [desktop contact sheet](docs/screens/v2/sheet-3d.jpg) records
all six screens at 1440 and 375 plus the command palette. The shared offline
studio rig, bounds-based framing and [timestamped SOL snapshot](desk/app/public/media/pad/SCREEN-SNAPSHOT.json)
keep the CAD renders and desktop consistent. `offline.png` is the explicit offline
asset; the hero and turntable show the firmware's real home screen. Teaser media
was copied in a separate local `xorrpad-teaser` commit; nothing was pushed.

## Hardware desk

Hold the knob and tap PORTFOLIO to see Autopilot on the pad. Turn and click to
pause the scheduler or run its rules now. The paired desk supplies its state
and confirmed trade history. Limits lets the pad set, update or revoke its
on-chain grant. An alert can open a $5 BUY decision. Knob + BUY opens a Phoenix
perp ticket with the venue’s liquidation price. Knob + SELL or SCAN opens the
keeper’s YES/NO market. [Screens, fork receipts and tests](docs/HARDWARE-DESK.md).

BLOCKED on the prototype: live key, TFT and speaker verification needs a
connected pad and the SELL switch needs repair. Oracle-backed prediction
settlement needs the keeper’s `PYTH_API_KEY` and signed expiry observation.
