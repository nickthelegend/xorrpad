# XOR Live · Long Tail (CoinGecko API on Solana) · AI Agents track: paste-ready package

Prepared 2026-12-15 (UTC). Replaces the Dec 7 package: the entry is now **one agent on two pieces of hardware**, the
xorrpad and the Breakpoint 2026 badge.

**Deadline:** 2026-12-15 23:59 UTC (05:29 IST Dec 16), submitted on Superteam Earn.
Facts are from `grokbot/research/coingecko-hackathon/FACTS.md`, which cites the event page, the track page and the
access form.

**One track per project.** This entry is **AI Agents**. Clashy is entered in Consumer Apps. XORR Radar is not entered
unless Nick decides otherwise.

## Form fields

**Project name:** XOR Live: the agent on the xorrpad and the Breakpoint badge

**One-line pitch:**

```
An AI agent that watches Solana's long tail trade by trade on CoinGecko's live stream, says no to almost all of it, and puts the rare good call on your hardware: hold YES on the xorrpad or scan the QR on the Breakpoint badge.
```

**Description** (paste):

```markdown
Hundreds of Solana pools launch every hour and almost all of them are traps. XOR is an agent that watches them for
you, trade by trade, and says no to almost all of them.

XOR Live is one hosted agent, with two pieces of hardware as its hands:
- the xorrpad, a 14-key Solana trading pad: XOR's call is spoken aloud and lands on the pad; hold YES and it fills
  through Jupiter v6 on the exact pool;
- the Breakpoint 2026 badge: its first tab is XOR's signal, a call or its latest pass with the reason, plus the live
  trade tape and the last minute's buyers vs sellers, with the LEDs pulsing. SELECT takes a call: a Solana Pay QR, and
  your own wallet signs. With no call open, SELECT closes XOR's position (sells all of it); DOWN shows XOR's graded
  record; UP passes the call to badges nearby over the badge mesh. Its other tabs: **Trending** (CoinGecko's trending
  Solana pools, any of them bought by mint), Stocks, Crypto, Memes, **Strategies** (the desk's strategy book,
  backtested on real candles from the badge), Wallet (sells any priced token, or all of it) and Trades. Alerts can be
  armed to open the buy and its QR on their own. A trade said out loud to the xorrpad ("send it to my badge") shows
  up on the badge to sign. Installing it from the badge store keeps Solana OS's built-in apps (checked in the
  official Solana OS 2.5.1 emulator: XORR under Apps, every built-in app still in the launcher; see `badge/README.md`).

On the pad, hold MIC and talk to the agent (Deepgram Nova-3 in, Claude with 38 desk tools, Aura out). Ask what XOR is
watching, change your trade size, backtest strategies on real history, arm "short SOL below $50", set buy-the-dip
rules, start strategy bots, take Jupiter Prediction's 15-minute BTC rounds, or just buy. Nothing signs without you: a
trade is a ticket you hold YES on, or runs inside the on-chain grant you signed on the pad.

No pad? Try it in your browser: https://xor-live.201-18-198-162.sslip.io/pad. A drawn xorrpad runs the pad's own
voice agent (same desk tools, Claude Haiku, Nova-3 and Aura): hold MIC or type, and watch its tool calls. It has no
wallet and no signing key, so a trade ends at a real quote and "On the real pad you'd hold YES; this web pad can't sign."

How it decides:
1. Scan with CoinGecko's REST API every 5 minutes: trending and new Solana pools, a numbers-only screen (liquidity,
   volume, FDV, age, buyers vs sellers, no vertical run), then deep reads of the survivors (hourly OHLCV, token info,
   top holders) and the mint's authorities from Solana.
2. Listen to every swap on those pools through CoinGecko's WebSocket (OnchainTrade): side, USD size, price, wallet.
3. Trigger when one survivor's last minute looks like real buying: 8+ trades from 4+ wallets, buyers ahead of sellers,
   $300+ bought and 1.5x the selling, price not already vertical.
4. Decide with Claude in a visible tool loop (survivors, live tape, minute candles, top holders, then call or pass).
   Every number in its reason must be one it read. Most of the time it passes, and says why in plain numbers.
5. Speak with Deepgram: the call in Aura's voice; "Ask XOR" takes a spoken question (Nova-3) and answers from the same
   tools.
6. Take it on the pad or the badge. The fill is reported back, and XOR grades the position from the live stream.

The live page shows the agent's every decision, its tool calls, the live tape of the pools it watches and the scan
funnel. Data by CoinGecko.
```

**Track:** AI Agents.

**Team X handles:** Nick fills this in.

## Links

| Field | Value |
|---|---|
| GitHub (public) | `https://github.com/nickthelegend/xorrpad` (README → "Long Tail entry (Dec 15)") |
| Live app / demo URL | **https://xor-live.201-18-198-162.sslip.io**: the hosted agent. Live tape from CoinGecko's WebSocket, XOR's current call or last pass with its reason, every decision with its tool calls, positions with their network label, Ask XOR (voice) |
| Try the pad (browser) | **https://xor-live.201-18-198-162.sslip.io/pad**: the pad's own voice agent behind a drawn xorrpad, with no wallet and no signing ([`apps/pad-web`](../../apps/pad-web), [`desk/main/hosted-pad.mjs`](../../desk/main/hosted-pad.mjs)). Hold MIC (push-to-talk, at most 15 s) or type: trade size, XOR's call and why, backtests on real history, alerts and price strategies for the session, quotes, a proposed trade (held for a spoken "yes" over $25, then a real quote that can't sign), "turn it on". Rate-limited per visitor and overall; sessions in memory |
| Video (≤ 3 min) | 2:58 cut (`tools/film/xor-live-cut.py`): hosted XOR Live tape and decisions (LIVE), the badge app showing XOR's latest decision (a pass on BASILISK, with its reason), then a TSLAx buy from its Stocks tab filled on a local copy of mainnet (SIM), four spoken turns with the pad agent (FORK). Every scene is labelled with where it ran. **Nick uploads it** and pastes the link |
| Setup | README → "Long Tail entry" → Run XOR Live locally; [`apps/xor-live/.env.example`](../../apps/xor-live/.env.example); the badge server in [`badge/README.md`](../../badge/README.md) |

## Screenshots (2–4)

1. [`docs/xor-live/screens/xor-live-1440.png`](../xor-live/screens/xor-live-1440.png): the live page: XOR's last
   decision, Ask XOR, and the pools it watches with their live CoinGecko tape.
2. [`docs/xor-live/screens/xor-live-375.png`](../xor-live/screens/xor-live-375.png): the same page on a phone.
3. [`docs/xor-live/screens/badge-sim.png`](../xor-live/screens/badge-sim.png): the Breakpoint badge's XOR tab, drawn by
   the badge's own Lua app running in the live simulator, with "Data by CoinGecko".
4. A still of the pad's decision screen from the film take (added when the take is recorded).
5. [`docs/xor-live/screens/pad-web-spoken-1440.png`](../xor-live/screens/pad-web-spoken-1440.png): the web pad after a
   spoken question, with the agent's tool calls (also `pad-web-1440.png` idle, `pad-web-typed-*.png`, `pad-web-confirm-*.png` for a held trade and YES, and 375 px versions).

## How CoinGecko data is used

It is the whole input. Discovery, the screen, the deep reads (OHLCV, token info, top holders), the live trade stream that
triggers a decision, the agent's tools, the badge's tape and the position grading all come from CoinGecko's Analyst API:
REST at `pro-api.coingecko.com` and the WebSocket at `stream.coingecko.com` (`OnchainTrade`). "Data by CoinGecko"
appears on the live page, on the badge's XOR tab and in the desk's Long tail tab.

## How Solana is used

- **Reads:** each survivor's mint account (mint and freeze authority, decimals) from Solana mainnet RPC.
- **Trades:** Jupiter v6 swaps on the called pool. On the pad, built by the desk and signed after YES. On the badge, a
  Solana Pay transaction request (the badge server builds it with a `xorr xor <callId>` memo); the user's own wallet
  signs, since the badge holds no key.
- **Simulation for the film:** the pad on a local mainnet fork with the called pool's accounts snapshotted in one slot;
  the badge on a local validator holding copies of the live Jupiter route's mainnet accounts.

## Tests

| Suite | Result (2026-12-15) |
|---|---|
| `apps/xor-live` unit (flow, live trigger incl. one-wallet rejection, badge view) + live (hosted agent hears trades) | 4/4 |
| `desk/test/longtail.test.mjs` | 5/5 |
| `badge/server` unit | 12/12 |
| `badge/server` simulated badge trading on a local copy of mainnet | 14/14 |
| `badge/server/test/sim/features.live.test.ts`: the badge app against the hosted XOR Live (Trending buy by mint to the QR, a real SOL backtest, XOR's record, a pad handoff taken and cleared, an alert that buys, a call shared over the mesh) | 6/6 |
| `apps/xor-live` badge API (record, trending, strategies, backtest, handoff, sell fills): 4 unit + 1 live | 5/5 |
| `desk` agent tools (`agent.test.mjs`, `agent.http.test.mjs`, `backtest.test.mjs`, `strategy-voice.test.mjs`) | 28 (25 pass, 3 skip without keys) |
| Pad voice agent, live on the fork rig (`tools/film/voice-pad.sh`): 7 spoken turns via Deepgram → Claude Haiku → Aura | 7/7 answered from tools: size set, XOR Live read, month backtest (15 trades), SOL short trigger armed, BTC 15-min round routed (refused: pad wallet has no mainnet USDC), BONK dip rule, $10 BONK bought inside the grant (fork tx `3Kos58e…`) |
| `apps/pad-web` web pad: rate limits, 15 s audio cap, Setup required, refusal to sign, spoken confirm, a real quote that can't sign, one turn on the hosted pad | 10/10 (8 server checks incl. history via CoinGecko's on-chain API + 2 live) |
| `badge/server/test/sim/xor.fork.test.ts` (XOR's call → QR → wallet → fill → reported) | 4/4 on Dec 15 (runs only while XOR has a call open): XOR's call `d61d4d` on TWO taken on the simulated badge, filled on a local validator (fill `4YxGLU3…EK22C`), reported to the hosted XOR Live as `sim`; XOR's record graded it a win, +4.32% over 30 min ([proof](../proof/xor-loop-2026-12-15.json)) |

## Honest limits

- **Calls are rare by design.** In most scans no pool survives, or XOR passes. The live page shows every pass with its
  numbers.
- **Fills in the film are simulated** (fork / local validator) and labelled `fork` / `sim` everywhere, including on the
  live page. No mainnet money moved. The badge server is deployed for mainnet: a real trade needs only a wallet scan.
- **Mint reads use the public Solana RPC** since the Helius key ran out of credits on Dec 15.
- **The badge can't sign or hear.** Solana OS gives apps no keys, and the badge has no microphone: every badge trade
  (an armed alert and a pad handoff included) is signed in the player's phone wallet, and voice lives on the pad.
  Perps and shorts stay on the pad, since Jupiter Perps needs its relay to co-sign, which a Solana Pay QR can't do.
- **Backtests:** SOL, BTC, ETH, JUP and the xStocks only (GeckoTerminal history); the four BTC-gated strategies take
  no trades because GeckoTerminal won't page 200 days back, and the result says so. A cold run takes 1–3 minutes.
- **Mesh sharing** needs the event Wi-Fi on the mesh channel; otherwise XORR gives the radio back to Wi-Fi and says so.

## Nick's checklist

1. Upload the film and paste the link.
2. Add the team's X handles.
3. Submit on Superteam Earn under **AI Agents** before 2026-12-15 23:59 UTC (05:29 IST Dec 16).
