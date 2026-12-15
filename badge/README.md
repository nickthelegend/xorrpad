# XORR on the Breakpoint badge

Trade tokenized stocks, SOL and memecoins on Solana from the Breakpoint 2026 badge. The server builds mainnet
transactions; every fill so far was made on a local validator holding copies of mainnet's accounts (see Tests), and a
first real-badge mainnet trade waits on a claimed badge.
Pick a market, pick buy or sell and a dollar amount, then scan the badge's QR code with Phantom or
Solflare. Your wallet signs a real Jupiter swap. The badge watches the chain, lights up when the
swap fills, and checks the signature with its own RPC.

The badge never holds a key. Solana OS forbids it ("a badge is not a wallet"), and XORR follows
that rule: every trade is signed in your own wallet.

## What it does on the badge

| Screen | What you see | Keys |
|---|---|---|
| **XOR** (first tab) | XOR's open call, the live CoinGecko tape and the last minute's flow (see [XOR on the badge](#xor-on-the-badge)) | SELECT take the call (or close XOR's position), UP share it with nearby badges, DOWN XOR's record, L/R tabs |
| **XOR's record** | XOR's graded calls: wins, losses, net return, the last five with WIN/LOSS/OPEN chips | CANCEL back |
| **Calls** | The xorrpad's live strategy calls (its scanner reads CoinGecko): asset, UP or DOWN, the strategy (Momentum, Fade…), the window, the reason, price and move. The badge server reads them from the xorrpad brain (`GET /v1/calls/latest`, with `XORR_BRAIN_URL` and `XORR_BRAIN_TOKEN`); a call lives about 90 seconds, so the tab is often empty | UP/DOWN pick, SELECT opens that market (SOL) |
| **Trending** | CoinGecko's trending Solana pools (via XOR Live): price, 24 h move, volume, liquidity. Any of them can be bought by mint | UP/DOWN pick, SELECT buy |
| **Stocks, Crypto, Memes** | Live price of the picked market, its day, three rows; the top six LEDs show the day (one per half percent, green up, red down) | UP/DOWN pick, L/R tabs, SELECT open |
| **Market** | Price, the day's move, a 24 h chart (48 points from GeckoTerminal), high and low | LEFT buy, RIGHT sell, UP alert |
| **Alert** | A target a whole percent above or below now (-20%..+20%). RIGHT arms it to **buy on hit**: when the price crosses, the badge makes the order and shows its QR by itself (the wallet still signs). A plain alert flashes all eight LEDs and offers the trade | UP/DOWN price, RIGHT buy on hit, SELECT set, LEFT remove |
| **Strategies** | The desk's strategy book (from XOR Live). SELECT sets up a **backtest** on real candles: SOL, BTC, ETH, JUP, TSLAx, NVDAx or SPY, over 7, 30 or 90 days, one strategy or all of them, ranked by return with win rate and trade count | UP/DOWN pick, SELECT backtest; then L/R market, UP/DOWN days, SELECT run |
| **Ticket** | Buy or sell **any whole dollar from $1 to $100** (hold UP/DOWN to run), with an estimate. On a sell, below $1 is **All** (except SOL, which keeps its fee money) | UP/DOWN amount, L/R side, SELECT go |
| **From your xorrpad** | A trade said out loud to the xorrpad's agent ("send it to my badge"), shown on the badge to sign | SELECT sign, CANCEL dismiss |
| **Scan** | A Solana Pay QR for Phantom or Solflare, the order's state as the wallet works, lavender breathing on the LEDs | CANCEL back |
| **Filled** | What you got and paid, the slot, then "Confirmed on mainnet" from the badge's own RPC; a green LED chase | LEFT receipt (Solscan QR) |
| **Wallet** | The linked wallet's holdings at live prices: the listed markets and any other token Jupiter prices (a trending buy, XOR's position) | UP/DOWN pick, SELECT sells that holding |
| **Trades** | The last 50 fills, kept across launches | UP/DOWN scroll, SELECT shows the Solscan receipt QR |

**What the badge can't do, and why.**
- **Sign on its own.** Solana OS gives apps no keys and no signing, on purpose ("a badge is not a wallet"). Every trade,
  including an alert's automatic buy and the xorrpad's handoff, is signed in the player's phone wallet.
- **Hear you.** The BP26 badge has no microphone. Voice lives on the xorrpad: say the trade there, and it appears on
  the badge to sign.
- **Perps and shorts.** Jupiter Perps transactions are often co-signed by Jupiter's own relay, which a wallet scanning
  a Solana Pay QR can't do. Perps stay on the xorrpad.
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
3. The badge shows the Solana Pay QR. The wallet gets a Jupiter swap to the call's mint, with the
   order's reference and the memo `xorr xor <callId>`. The server checks the call again when the wallet scans.
4. When the swap fills, the badge shows it as for any trade. The server reports the fill to XOR Live
   (`POST /api/fills`, `via: "badge"`, with the signature and amount). XOR then grades the position live
   and the tab shows it.

**Server settings.**
- `XOR_LIVE_URL`: where XOR Live is. The default is `http://xor-live:8080` (its name on the VPS network).
- `XOR_FILL_TOKEN`: XOR Live's bearer for fills. Without it, fills are logged as not reported.
- Fills are reported with `network: "sim"` when `SOLANA_RPC_URL` is a local validator, else `"mainnet"`.

## How a trade flows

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

- **Buys** pay with USDC when the wallet has enough, otherwise with SOL. It always keeps 0.015 SOL for fees.
- **Sells** go to USDC. They sell at most what the wallet holds.
- **Amounts** are any whole dollar from $1 to $100 (`MAX_USD`), or "all" on a sell. The server refuses anything else.
- **The wallet sees one signer (itself).** It also sees the exact amounts in the Solana Pay message and its own simulation.
- **Taking an order:** the first wallet that scans an order owns it, and a second wallet is refused.
- **Order lifetime:** orders expire after 5 minutes.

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

| Suite | Command | Result (2026-12-15) |
|---|---|---|
| Unit: badge signature check, formatting, market table, XOR routes when XOR Live is down | `cd server && bun test test/unit` | 12 / 12 pass |
| Live mainnet: real prices, real wallets found on chain, every transaction the wallet would get simulated by a mainnet node (nothing spent) | `cd server && SOLANA_RPC_URL=… bun run test:live` | 8 / 8 pass |
| Typecheck | `cd server && bunx tsc --noEmit -p .` | clean |
| **End to end on a simulated badge** (below) | `cd server && SOLANA_RPC_URL=… SOLANA_TEST_VALIDATOR=… bun run test:sim` | 14 / 14 pass |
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

To trade, open XORR, pick a market and press SELECT. Then press SELECT again and scan the QR code with your wallet's own **scan** button, with the wallet on **mainnet**. Approve the trade in the wallet.

## Run the server

```bash
cd server && bun install
PUBLIC_ORIGIN=https://your-host SOLANA_RPC_URL=https://… bun src/server.ts
```

To deploy on the VPS:

```bash
tar -cf - server deploy app | ssh … 'cd /opt/hk/xorr-badge && tar -xf - && docker compose -f deploy/compose.vps.yml up -d --build'
```

The env file `env/server.env` is mode 600 and holds `SOLANA_RPC_URL`.

## License

MIT, Copyright (c) 2026 Nivesh Gajengi.
