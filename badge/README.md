# XORR on the Breakpoint badge

Trade tokenized stocks, SOL and memecoins on Solana from the Breakpoint 2026 badge. Pick a market, pick buy or sell and
a dollar amount, and press SELECT. **The XORR server's built-in wallet signs; the badge itself never holds a key.** The
server builds a real Jupiter swap, signs it with its own wallet, sends it and confirms it. The badge shows "Sending…",
then "Filled" with what was got and paid, runs a green LED chase, and checks the signature with its own RPC. There is
no QR code to scan and no phone wallet to approve.

The server builds mainnet transactions. Every fill so far was made on a local validator holding copies of mainnet's
accounts (see Tests and `docs/hardware-dec16/BADGE.md`). The first real mainnet trade waits on a funded wallet and a
claimed badge.

**Why the server signs.** Solana OS gives badge apps no keys and no signing, on purpose ("a badge is not a wallet").
So the key lives on the XORR server, and the badge's requests reach it signed by the Solana badge server. The server
signs only for the **owner's badge**, and only inside the [guard rails](#the-server-wallet-and-its-guard-rails): a
$25 cap per trade, $100 a day, 4 trades a minute, known tokens and routes, and bounded slippage. It is a hot wallet on a
public server, so fund it with only what you are ready to trade.

The old flow is still there: set `XORR_BADGE_SIGNER=solana-pay` and every trade becomes a Solana Pay QR again, signed
in the player's own phone wallet (see [Solana Pay instead](#solana-pay-instead)).

## What it does on the badge

| Screen | What you see | Keys |
|---|---|---|
| **XOR** (first tab) | XOR's open call, the live CoinGecko tape and the last minute's flow (see [XOR on the badge](#xor-on-the-badge)) | SELECT take the call (or close XOR's position), UP share it with nearby badges, DOWN XOR's record, L/R tabs |
| **XOR's record** | XOR's graded calls: wins, losses, net return, the last five with WIN/LOSS/OPEN chips | CANCEL back |
| **Calls** | The xorrpad's live strategy calls (its scanner reads CoinGecko): asset, UP or DOWN, the strategy (Momentum, Fade…), the window, the reason, price and move. The badge server reads them from the xorrpad brain (`GET /v1/calls/latest`, with `XORR_BRAIN_URL` and `XORR_BRAIN_TOKEN`); a call lives about 90 seconds, so the tab is often empty | UP/DOWN pick, SELECT opens that market (SOL) |
| **Trending** | CoinGecko's trending Solana pools (via XOR Live): price, 24 h move, volume, liquidity. Any of them can be bought by mint | UP/DOWN pick, SELECT buy |
| **Stocks, Crypto, Memes** | Live price of the picked market, its day, three rows; the top six LEDs show the day (one per half percent, green up, red down) | UP/DOWN pick, L/R tabs, SELECT open |
| **Market** | Price, the day's move, a 24 h chart (48 points from GeckoTerminal), high and low | LEFT buy, RIGHT sell, UP alert |
| **Alert** | A target a whole percent above or below now (-20%..+20%). RIGHT arms it to **buy on hit**: when the price crosses, the badge places the order by itself and the server wallet sends it (with Solana Pay: its QR shows). A plain alert flashes all eight LEDs and offers the trade | UP/DOWN price, RIGHT buy on hit, SELECT set, LEFT remove |
| **Strategies** | The desk's strategy book (from XOR Live). SELECT sets up a **backtest** on real candles: SOL, BTC, ETH, JUP, TSLAx, NVDAx or SPY, over 7, 30 or 90 days, one strategy or all of them, ranked by return with win rate and trade count | UP/DOWN pick, SELECT backtest; then L/R market, UP/DOWN days, SELECT run |
| **Ticket** | Buy or sell **any whole dollar from $1 to the server wallet's per-trade cap** ($25 by default; $100 with Solana Pay; hold UP/DOWN to run), with an estimate. On a sell, below $1 is **All** (except SOL, which keeps its fee money) | UP/DOWN amount, L/R side, SELECT go |
| **From your xorrpad** | A trade said out loud to the xorrpad's agent ("send it to my badge"), shown on the badge to send | SELECT send, CANCEL dismiss |
| **Sending** | The trade, the estimate and what the server wallet is doing ("Pricing the route", "Signing", "Landing on chain"), lavender breathing on the LEDs. No QR | CANCEL home (the trade still goes through, and lands in Trades) |
| **Filled** | What you got and paid, the slot, then "Confirmed on mainnet" from the badge's own RPC; a green LED chase | LEFT receipt (Solscan QR) |
| **Wallet** | The server wallet: its address as a QR (to fund it), its holdings at live prices (the listed markets and any other token Jupiter prices, like a trending buy or XOR's position), and what is left of today's cap. A badge that isn't the owner's is told so | UP/DOWN pick, SELECT sells that holding (on USDC or an empty wallet: the address full size, to fund it) |
| **Scan** (Solana Pay only) | A Solana Pay QR for Phantom or Solflare, the order's state as the wallet works | CANCEL back |
| **Trades** | The last 50 fills, kept across launches | UP/DOWN scroll, SELECT shows the Solscan receipt QR |

**What the badge can't do, and why.**
- **Hold a key.** Solana OS gives apps no keys and no signing, on purpose ("a badge is not a wallet"). So the XORR
  server's wallet signs every trade (or, with Solana Pay, the player's phone wallet).
- **Hear you.** The BP26 badge has no microphone. Voice lives on the xorrpad: say the trade there, and it appears on
  the badge to send.
- **Perps and shorts.** The badge trades spot swaps through Jupiter only (the server wallet signs nothing else). Perps
  stay on the xorrpad.
- **Share calls without the event Wi-Fi.** With `mesh`, the radio sits on the mesh channel. If Wi-Fi isn't joined on
  that channel, XORR gives the radio back to Wi-Fi (so the server keeps answering) and sharing says to join the
  event Wi-Fi.

## XOR on the badge

XOR is the agent behind XORR. It runs as XOR Live, a hosted service. It watches CoinGecko's live trades
on Solana's long tail and makes one small call at a time with Claude. The badge is one of its two clients;
the xorrpad is the other.

**What the tab shows.** XOR is the first tab. The tab asks the XORR server for XOR's view every 3 seconds
while it is on screen (`GET /b/xor`), so it uses 20 of the badge's 60 http calls a minute.
- The header line: "XOR" and its state (scanning, watching, call open, holding).
- The call card, when there is a call: "BUY $5 SYM", the trigger ("live" trades or the "scan"), the
  conviction out of 5, the time left, and XOR's reason in up to three lines.
- With no call, the card shows what XOR is doing ("40 pools read · 3 survive · 5 live").
- With a position, the card shows "HOLD $5 SYM" and its live pnl.
- Below the card: the last minute on the watched pool (buys:sells, dollars in and out, price change),
  then the tape of the last eight trades: B or S in green or red, the dollars, the age and the wallet.
- "Data by CoinGecko" is always on the tab.
- If XOR Live can't be reached, the tab says "XOR offline" and keeps trying. Nothing is made up.

**The LEDs.** Each new trade on the tape flashes one LED (green buy, red sell), sweeping across all
eight. A new call pulses all eight lavender. A position shows its pnl on the top six, like the day
readout on the market tabs (one LED per half percent).

**Keys.** SELECT takes the call. L/R change tabs. CANCEL exits.

**How a call is taken.**
1. SELECT opens the ticket for the call's token. It is buy only; UP/DOWN pick the dollar amount
   (XOR's own size is picked first).
2. SELECT sends `POST /b/order {market: "xor", callId, usd}`. The server reads the call from XOR Live
   (`GET /api/call/:id`) and refuses unknown or expired calls.
3. The server wallet signs and sends a Jupiter swap to the call's mint, with the memo `xorr xor <callId>`,
   and the badge shows "Sending…". (With Solana Pay, the badge shows the QR and the server checks the call
   again when the phone wallet scans.)
4. When the swap fills, the badge shows it as for any trade. The server reports the fill to XOR Live
   (`POST /api/fills`, `via: "badge"`, with the signature and amount). XOR then grades the position live
   and the tab shows it. SELECT on a held position sells all of it (memo `xorr xor exit <callId>`), and
   XOR hears the exit the same way.

**Server settings.**
- `XOR_LIVE_URL`: where XOR Live is. The default is `http://xor-live:8080` (its name on the VPS network).
- `XOR_FILL_TOKEN`: XOR Live's bearer for fills. Without it, fills are logged as not reported.
- Fills are reported with `network: "sim"` when `SOLANA_RPC_URL` is a local validator, else `"mainnet"`.

## How a trade flows

```
badge (Lua app)              badge server (Solana)         XORR badge server (VPS)
pick TSLAx, buy $5, SELECT ──http──▶ signs X-Badge headers ──▶ POST /b/order: check the signature, the owner's
                                                               badge, the caps, the token
"Sending…"  ◀───────────────────────────────────────────────  order id (no QR, no link)
                                                               the server wallet's balances, Jupiter quote
                                                               (bounded slippage), one v0 swap, checked:
                                                               only Jupiter + system/token/memo programs,
                                                               the wallet the only signer, value in vs out
                                                               sign with the server wallet, send, resend until
                                                               it lands or its blockhash expires
poll GET /b/order/<id> every 1.5 s ─────────────────────────▶  "Signing" / "Landing on chain" / filled
"Filled +0.0144 TSLAx, paid 5 USDC" ◀───────────────────────  fill read from the confirmed transaction
rpc getSignatureStatuses (badge's own RPC) ─▶ "Confirmed on mainnet", green LED chase, LEFT Solscan receipt QR
```

- **Buys** pay with USDC when the wallet has enough, otherwise with SOL. It always keeps 0.015 SOL for fees.
- **Sells** go to USDC. They sell at most what the wallet holds.
- **Amounts** are any whole dollar from $1 to the per-trade cap, or "all" on a sell. The server refuses anything else.
- **Every place the badge trades** goes this way: the Ticket's buy and sell, taking XOR's call and closing its position,
  a Trending buy, an alert's buy on hit, a trade from the xorrpad, and a sell from the Wallet tab.
- **Leaving "Sending…"** (CANCEL) doesn't stop the trade: the badge keeps asking in the background and adds the fill to
  Trades.

## The server wallet and its guard rails

The XORR server's built-in wallet is one Solana keypair, made on the server's first start in the key file named by
`XORR_BADGE_WALLET_KEY` (mode 600; on the VPS a mounted folder, see Deploy). The key is never logged, printed, served
or committed: the server prints and serves only the public address, and `badge/.gitignore` and the Docker build skip
key files. A key file anyone else can read is refused.

It is a hot wallet on a public server, so the server signs only inside these limits:

| Rail | Default | Setting |
|---|---|---|
| Only the owner's badge trades. The badge id comes from the `X-Badge-*` headers that the Solana badge server signs (Ed25519, checked against its published key, 60 s, no replays). Other badges are refused with "doesn't own XORR's wallet". With no owner set, every trade is refused with "Setup required" | none (refuse all) | `XORR_BADGE_OWNERS` (badge ids or badge users, comma-separated) |
| Per-trade cap, in dollars (a sell of everything is valued at its live price first) | $25 | `XORR_BADGE_MAX_TRADE_USD` |
| Daily cap: the dollars of every buy and sell in the last 24 hours, kept across restarts in `spend.json` next to the key | $100 | `XORR_BADGE_DAILY_USD` |
| Rate: trades a minute, and one trade at a time | 4 | `XORR_BADGE_TRADES_PER_MIN` |
| Known tokens: buys only of a listed market, a token this server showed as trending in the last 30 minutes (or trending now), XOR's open call, or the xorrpad's handoff naming it. Sells only of what the wallet holds | | `XORR_BADGE_EXTRA_MINTS` adds mints |
| Known routes: one Jupiter v6 swap (`restrictIntermediateTokens`), plus only compute budget, system, token, associated token and memo instructions. SOL and tokens may move only into the wallet's own accounts, and the wallet must be the only signer | | |
| Slippage at most 300 bps (memes ask 300, the rest 100); price impact at most 3%; the route's output at most 5% below its input by Jupiter's live prices; fee at most 0.001 SOL | | `XORR_BADGE_SLIPPAGE_BPS`, `XORR_BADGE_MAX_IMPACT_PCT`, `XORR_BADGE_MAX_LOSS_PCT`, `XORR_BADGE_MAX_FEE_LAMPORTS` |

Refusals are said plainly on the badge: "Wallet empty: send SOL to <address>" (SELECT then shows the address as a QR),
"$26 is over the $25 per-trade cap", "Daily cap: $0 of $100 left today", "At most 4 trades a minute", "Price moved past
the slippage bound. Nothing was taken".

**Your badge id.** The Wallet tab shows "Badge <id> can't trade" on a badge that isn't the owner's, and the server logs
`order refused for badge=<id>` on each refused order. Put that id in `XORR_BADGE_OWNERS`.

**Fund the wallet.** Open the Wallet tab on the badge and press SELECT on USDC (or on the empty list). The badge shows
the address full size as a `solana:` QR. From any Solana wallet or exchange, send it **SOL for fees** (0.05 SOL is
plenty: each trade keeps 0.015 SOL back) and **USDC to trade with** (buys pay with USDC first, then SOL). The address is
also in the server's first log line (`wallet created: <address>`) and in `GET /b/me`. Send only what you are ready to
trade: it is a hot wallet.

**Take money out.** The key file is a standard solana-keygen JSON keypair: `solana transfer --keypair <key file> …` (on
the VPS: `docker compose -f deploy/compose.vps.yml exec server …` or copy the key out over ssh). Sell the tokens back to
USDC from the Wallet tab first.

## Solana Pay instead

`XORR_BADGE_SIGNER=solana-pay` turns the server wallet off: no key is made or read, and every badge's trade becomes a
Solana Pay QR that the player's phone wallet signs. That flow:

```
badge (Lua app)            badge server (Solana)          XORR badge server (VPS)         wallet (phone)
pick TSLAx, buy $5  ──http──▶ signs X-Badge headers ──▶  POST /b/order: check signature,
                                                          new order + random reference
QR "solana:https://…/pay/<id>"  ◀─────────────────────── link + reference
                                                                       ◀── GET/POST /pay/<id> (Solana Pay)
                                                          read the wallet's balances, Jupiter quote,
                                                          one unsigned v0 swap with the reference
                                                          and a memo  ───────────────────────────▶  approve, sign, send
poll GET /b/order/<id>  ─────────────────────────────▶   getSignaturesForAddress(reference),
"Filled +0.0144 TSLAx"  ◀────────────────────────────    fill read from the confirmed transaction
rpc getSignatureStatuses (badge's own RPC) ─▶ "Confirmed on mainnet"
```

- **Amounts** are any whole dollar from $1 to $100 (`MAX_USD`).
- **The wallet sees one signer (itself).** It also sees the exact amounts in the Solana Pay message and its own simulation.
- **Taking an order:** the first wallet that scans an order owns it, and a second wallet is refused.
- **Order lifetime:** orders expire after 5 minutes.
- In wallet mode `/pay/*` answers 404 ("Solana Pay is off on this server").

## Markets

| Kind | Markets |
|---|---|
| Stocks (xStocks) | TSLAx, NVDAx, AAPLx, GOOGLx, COINx, MSTRx, SPYx, QQQx |
| Crypto | SOL, JUP |
| Memes | BONK, WIF |

Prices come live from Jupiter's price API. Routes come from Jupiter's Swap API (`lite-api.jup.ag`).

## Live deployment

| Piece | Where |
|---|---|
| Badge server | `https://xorr-badge.201-18-198-162.sslip.io` (hackathon VPS, Docker behind Traefik), `/health` |
| Chain | Solana mainnet-beta |
| Badge app | `app/`: id `xorr`, permissions `http`, `rpc`, `led`, `mesh`, host `xorr-badge.201-18-198-162.sslip.io` |

## Tests

| Suite | Command | Result |
|---|---|---|
| Unit: badge signature check, formatting, market table, XOR routes when XOR Live is down; **the server wallet**: key file mode 600 and refused when others can read it, the key never printed, inspected or serialized, per-trade/daily/rate caps (daily cap kept across a restart), owner-only (another badge, no owner set, a forged signature), Solana Pay off, the key in no answer or log line on every route, the real server's boot output, plain refusals | `cd server && bun test test/unit` | 26 / 26 pass (Dec 16) |
| Live mainnet: real prices, real wallets found on chain, every transaction the wallet would get simulated by a mainnet node (nothing spent) | `cd server && SOLANA_RPC_URL=… bun run test:live` | 8 / 8 pass (Dec 15) |
| Typecheck | `cd server && bunx tsc --noEmit -p .` | clean (Dec 16) |
| **The server wallet, end to end on a simulated badge** (below): 5 trades signed and sent by the server wallet on a local copy of mainnet | `cd server && SOLANA_RPC_URL=… SOLANA_TEST_VALIDATOR=… bun test test/sim/wallet.fork.test.ts` | 8 / 8 pass (Dec 16), signatures in `docs/hardware-dec16/BADGE.md` |
| **End to end on a simulated badge, Solana Pay** (below) | `cd server && SOLANA_RPC_URL=… SOLANA_TEST_VALIDATOR=… bun run test:sim` | 14 / 14 pass (Dec 16, `JUPITER_DEXES=Whirlpool,Pump.fun Amm`) |
| The 1.1 features against the hosted XOR Live (Trending buy to the QR, a real backtest, XOR's record, a pad handoff, an alert that buys, a mesh call) | `cd server && XOR_LIVE_URL=… XOR_FILL_TOKEN=… bun test test/sim/features.live.test.ts` | 6 / 6 pass |
| Badge app on the official Solana OS 2.5.1 emulator | console `lua put` and `lua run` | 1.0.0, Dec 11: every screen drawn (chart on the real canvas), 56 KB of Lua heap. Dec 15: installed next to every built-in app, boots to "Badge not claimed" without a claimed badge. 1.1.0: files uploaded and hash-checked on Dec 15, not yet run there |

The live suite covers:
- a $5 USDC to TSLAx buy, which carries the reference and memo and simulates with `err: null`;
- a SOL to USDC sell;
- an empty wallet, refused with a plain reason;
- amounts and markets outside the menu, refused;
- a second wallet trying to take a scanned order, refused;
- a real wallet's portfolio.

The end-to-end suite runs the app's own `main.lua` in Lua 5.5 (the badge's version) under
`server/test/sim/host.lua`. That host gives the app only the badge's APIs and limits: 128 objects, one QR, 8 timers, 200k instructions per callback, 32-bit json numbers and 16 KB of storage.

`badge.ts` plays the badge server:
- it adds signed `X-Badge-*` headers;
- it enforces the hosts list, 60 http calls and 30 rpc calls a minute, the answer caps and the rpc method list.

The chain is an Agave 4.4 test validator holding copies of the mainnet accounts and programs that live Jupiter routes use. Jupiter's program is SBPF v3; surfpool 1.0 and Agave 3.1 can't load it. A wallet pays the Solana Pay request, signs and sends, and the real swap executes.

On that copy the routes are limited to `JUPITER_DEXES=Whirlpool,Pump.fun Amm` (the server reads it; unset on
mainnet, where every venue is used). Venues priced by quotes their operators push every slot (BisonFi, HumidiFi,
SolFi…) pay zero on a frozen copy: a NOVA buy routed BisonFi > Pump.fun Amm failed there with pump-amm
`ZeroQuoteAmount`. With ten venues, the route also moved to pools the copy didn't hold within three minutes.

The server-wallet suite (`wallet.fork.test.ts`) runs the same badge with the server wallet signing, owner badge
`T3ST01`, $25 and $100 caps, and a stub of XOR Live serving a recorded real call (`recorded-xor-call.json`, NOVA,
recorded from the hosted XOR Live on Dec 15). It covers a Ticket buy, a Wallet-tab sell, an alert's buy on hit,
taking XOR's call (the fill reported to XOR), closing XOR's position (sell all), the Trades tab, an empty wallet
("Wallet empty: send SOL to <address>", then the funding QR), and the key in no answer or log line of the run.
Each trade is checked on chain: the server wallet is the fee payer and only signer, `err` is null, and the memo names
the badge (or XOR's call).

`test/sim/live.ts` runs the same thing in a browser (`http://127.0.0.1:8730`), with the server wallet by default and
`LIVE_SIGNER=solana-pay` for the QR flow. `badge/proof/screens/` holds its screens from Dec 16.

The suite covers:
- live prices and the LED readout of the day;
- the chart;
- setting, changing and removing an alert;
- a $5 TSLAx buy, from QR to "Confirmed";
- the Trades tab and its receipt;
- a $2 sell from the Wallet tab;
- the badge server's limits;
- trades kept across a relaunch;
- offline, not linked, denied, host not allowed and a forged signature;
- an alert firing with the LEDs.

The tests sign badge requests with a local test key, so they don't exercise the badge server's own signature.

## Put it on your badge

1. **Solana OS 2.1 or later** is needed for `crypto`/`solana`, the 6 MB heap and the faster screen. Update in Settings > Software update, or with the site's flasher (`/stock`, USB-C).
2. **Wi-Fi on, and the badge claimed** to your account (My Badge shows a claim code).
3. **Sign in** at [solana.com/breakpoint/badge](https://solana.com/breakpoint/badge) and **link X** at `/profile`. Test runs of `http` and `rpc` need it.
4. Open **`/apps/submit`** and drop in the `app/` folder (or `dist/xorr-badge-app.zip`, built by `zsh tools/pack.sh`). Click **Run on badge**, with the badge on a USB-C data cable in desktop Chrome. That starts a 12-hour test run with the app's permissions and host.
5. While a test run is active, `tools/load.py` re-sends changed files over USB from the Mac:
   ```bash
   tools/.venv/bin/python tools/load.py --shot shots/
   ```
6. **Publish** from the same page so XORR runs without test runs. Publishing needs the automatic review.

**XORR sits next to the badge's own apps.** Installing it changes nothing else: Wi-Fi, My Badge, Mailbox, Guide,
X Dex, Trade, Quests, App Store, Services, Collaborator, ESP-NOW, HW Debug, Settings and About stay in the launcher,
and XORR is listed under **Apps**. Checked on Dec 15 2026 in the official Solana OS 2.5.1 browser emulator
(solana.com/breakpoint/badge/emulator, the firmware's own C sources built to WebAssembly). The app's six files were
written with the console's `lua put`, and `lua sums` matched their SHA-256. `lua list` showed
`xorr 1.0.0 led,http,rpc`. Apps > XORR booted it (`xorr: booted (74777 bytes of Lua heap, main.lua, compiled here)`)
to its "Badge not claimed" screen: its `http` calls go through the badge server, which needs a claimed badge and a
signed-in test run.

To trade, open XORR, pick a market and press SELECT, pick buy or sell and the amount, and press SELECT again. The
server wallet signs and sends it; the badge shows "Sending…" and then "Filled". First put your badge id in
`XORR_BADGE_OWNERS` (the Wallet tab shows it on a badge that isn't the owner's) and fund the wallet (Wallet tab, SELECT
on USDC). With `XORR_BADGE_SIGNER=solana-pay`, the second SELECT shows a QR instead: scan it with your wallet's own
**scan** button, with the wallet on **mainnet**, and approve the trade there.

## Run the server

```bash
cd server && bun install
PUBLIC_ORIGIN=https://your-host SOLANA_RPC_URL=https://… \
  XORR_BADGE_WALLET_KEY=$PWD/wallet/badge-wallet.json XORR_BADGE_OWNERS=<your badge id> bun src/server.ts
```

The first start makes the key file (mode 600) and prints `wallet created: <address>`; later starts print
`wallet loaded: <address>` and the limits. `XORR_BADGE_SIGNER=solana-pay` runs the Solana Pay flow instead, with no key.

To deploy on the VPS (the badge server lives in `/opt/hk/xorr-badge`, not a git checkout):

```bash
# from the repo's badge/ folder: code and app only, never node_modules, tests or a key
rsync -a --delete --exclude node_modules --exclude test --exclude wallet server/ <vps>:/opt/hk/xorr-badge/server/
rsync -a --delete app/ <vps>:/opt/hk/xorr-badge/app/
rsync -a deploy/ <vps>:/opt/hk/xorr-badge/deploy/
# on the VPS, once: the wallet folder, owned by the container's bun user (uid 1000), and the owner's badge id
ssh <vps> 'install -d -m 700 -o 1000 -g 1000 /opt/hk/xorr-badge/wallet && \
  grep -q ^XORR_BADGE_OWNERS= /opt/hk/xorr-badge/env/server.env || echo XORR_BADGE_OWNERS=<badge id> >> /opt/hk/xorr-badge/env/server.env'
ssh <vps> 'cd /opt/hk/xorr-badge && docker compose -f deploy/compose.vps.yml up -d --build && \
  docker compose -f deploy/compose.vps.yml logs --tail 5 server'   # shows "wallet created: <address>"
```

The env file `env/server.env` is mode 600 and holds `SOLANA_RPC_URL`, `XOR_FILL_TOKEN` and `XORR_BADGE_OWNERS`. The
wallet folder `/opt/hk/xorr-badge/wallet` holds the key and `spend.json`: back it up, it is the wallet.

## License

MIT, Copyright (c) 2026 Nivesh Gajengi.
