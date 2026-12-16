# XORR pad · Long Tail (CoinGecko API on Solana) · AI Agents track: paste-ready package

Prepared 2026-12-15 (UTC). **The product is XORR pad**: a 14-key trading pad for Solana, its desktop app, and the XORR
app on the Solana (Breakpoint 2026) badge. XOR, the long-tail agent on XOR Live, is one of its strategies, not the name
of the entry.

**Deadline:** 2026-12-15 23:59 UTC (05:29 IST Dec 16), submitted on Superteam Earn.
Facts are from `grokbot/research/coingecko-hackathon/FACTS.md` (event page, track page, access form).

**One track per project.** This entry is **AI Agents**.

## Form fields

**Project name:** XORR pad

**One-line pitch:**

```
Hold a key and say the trade: an AI brain hears it, watches CoinGecko for strategy calls, and puts a ticket on your pad, while your own desktop holds the key and signs only when you press YES.
```

**Description** (paste):

```markdown
Trading on Solana means three monitors, fourteen tabs and no sleep. XORR pad replaces them with fourteen keys, a knob,
a screen and your voice.

**Say the trade.** Hold MIC and talk: "long SOL, twenty dollars, five x", "BTC up in the next fifteen minutes, five
dollars", "close half my SOL", "close everything", "buy five dollars of the top trending coin", "make my preset ten
dollars three x", "what's my P&L?", "send that call to my badge". The pad streams your voice to the XORR pad brain, a
hosted service: Deepgram Nova-3 hears it and Claude Haiku turns it into intents (open, close, close_all, predict,
buy/sell, alert, strategy, take_call/skip_call, preset, pnl, price, send_to_badge, kill, ask).

**Hosted brain, local keys.** The intents go back to the XORR pad desktop on your machine. It builds the trade (perps on
Jupiter Perps, Up/Down on Jupiter Prediction, spot on the better of Jupiter or Meteora DLMM; on a local mainnet fork,
perps go to Phoenix SOL-PERP and Up/Down to a pm-AMM market), puts the ticket on the pad's screen, and signs with its
own key only after you press YES. Without `XORR_ALLOW_MAINNET`, mainnet perps are simulated, not sent. The brain never holds a key, and its page shows how many desktops are connected.

**Strategy calls from CoinGecko.** The brain watches BTC, ETH and SOL on CoinGecko's live price stream (WebSocket,
seeded with 24 h over REST) and runs rules from XORR's strategy book (momentum breakout, fade). When one fires, every
paired pad lights up: "NEW CALL · BTC moving up · Momentum · +0.31% in 5 min", at the owner's preset size. BUY ↑
agrees, SELL ↓ fades it, ✗ skips. The pad's home chart ticks live from the same stream. Nothing is replayed: when no
rule holds, there is no call.

**KILL.** Hold KILL for 2 s: every bot, rule and pending ticket stops, and the pad offers a reduce-only flatten-all.

**The Solana badge.** The XORR app on the Breakpoint badge shows the same calls (Calls tab), live prices, CoinGecko
trending Solana pools bought through a Solana Pay QR that your phone wallet signs, XOR's long-tail calls and graded
record, and anything you send from the pad.

**Try it without hardware:** https://xorrpad.201-18-198-162.sslip.io: type or hold-to-talk a command and watch it go
through Deepgram and Haiku to intents; see the live strategy calls and the brain's latency. Data by CoinGecko.
```

**Track:** AI Agents.

**Team X handles:** Nick fills this in.

**API feedback (optional field):** paste [`COINGECKO-API-FEEDBACK.md`](COINGECKO-API-FEEDBACK.md).

## Links

| Field | Value |
|---|---|
| GitHub (public) | `https://github.com/nickthelegend/xorrpad` |
| Live app / demo URL | **https://xorrpad.201-18-198-162.sslip.io**: the XORR pad brain. Try a command (typed or spoken) and see its transcript, intents and timings; live CoinGecko strategy calls; desks connected |
| Also live | https://xor-live.201-18-198-162.sslip.io (XOR, the long-tail agent, with every decision and tool call) · https://xor-live.201-18-198-162.sslip.io/pad (the pad's full voice agent in a browser, no wallet) · https://xorr-badge.201-18-198-162.sslip.io (the badge server) |
| Video (≤ 3 min) | Film Dec 15: the 20 s XORR pad ad (Priyanshu), then the pad live (voice trades, a strategy call taken with BUY ↑, Up/Down, close, trending buy, KILL), then 50 s of the badge. **Nick uploads it** and pastes the link |
| Setup | README → "Hosted brain, local keys" and "Long Tail entry"; `.env.example` files in `apps/pad-cloud`, `apps/xor-live`, `desk` |

## What is new since Dec 1 (the rules allow earlier work only with a separate new feature)

The pad hardware, firmware and desk existed before Dec 1. Built from Dec 1, all in this repo's history:
- the XORR pad brain (`apps/pad-cloud`): hosted Deepgram + Haiku intents, desk heartbeat, the public try page;
- the desk's hosted-brain client (`desk/main/brain.mjs`) and the intent executor through the pad's gate and tickets;
- CoinGecko strategy calls (`desk/main/strategy-calls.mjs`), the pad's CALL page, the live CoinGecko chart;
- XOR, the long-tail agent (`desk/main/longtail`, `apps/xor-live`), and the web pad (`apps/pad-web`);
- the XORR app on the Solana badge (`badge/`), including its Calls tab.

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

It is the whole input. Discovery, the screen, the deep reads (OHLCV, token info), the top holders Claude asks for, the live trade stream that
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
