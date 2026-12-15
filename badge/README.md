# XORR on the Breakpoint badge

Trade tokenized stocks, SOL and memecoins on Solana mainnet from the Breakpoint 2026 badge.
Pick a market, pick buy or sell and a dollar amount, then scan the badge's QR code with Phantom or
Solflare. Your wallet signs a real Jupiter swap. The badge watches the chain, lights up when the
swap fills, and checks the signature with its own RPC.

The badge never holds a key. Solana OS forbids it ("a badge is not a wallet"), and XORR follows
that rule: every trade is signed in your own wallet.

## What it does on the badge

| Screen | What you see | Keys |
|---|---|---|
| **Stocks, Crypto, Memes** | Live price of the picked market, its day, three rows; the top six LEDs show the day (one per half percent, green up, red down) | UP/DOWN pick, L/R tabs, SELECT open |
| **Market** | Price, the day's move, a 24 h chart (48 points from GeckoTerminal), high and low | LEFT buy, RIGHT sell, UP alert |
| **Alert** | A target a whole percent above or below now (-20%..+20%); prices refresh every 30 s on every screen, and a crossed alert flashes all eight LEDs and offers the market | UP/DOWN price, SELECT set, LEFT remove |
| **Ticket** | Buy or sell $1 to $100, with an estimate | UP/DOWN amount, L/R side, SELECT go |
| **Scan** | A Solana Pay QR for Phantom or Solflare, the order's state as the wallet works, lavender breathing on the LEDs | CANCEL back |
| **Filled** | What you got and paid, the slot, then "Confirmed on mainnet" from the badge's own RPC; a green LED chase | LEFT receipt (Solscan QR) |
| **Wallet** | The linked wallet's holdings at live prices | UP/DOWN pick, SELECT sells that holding |
| **Trades** | The last 10 fills, kept across launches | SELECT shows the Solscan receipt QR |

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
- **Amounts** are $1, 2, 5, 10, 25, 50 or 100. The server refuses anything else.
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
| Badge app | `app/`: id `xorr`, permissions `http`, `rpc`, `led`, host `xorr-badge.201-18-198-162.sslip.io` |

## Tests

| Suite | Command | Result (2026-12-11) |
|---|---|---|
| Unit: badge signature check, formatting, market table | `cd server && bun test test/unit` | 8 / 8 pass |
| Live mainnet: real prices, real wallets found on chain, every transaction the wallet would get simulated by a mainnet node (nothing spent) | `cd server && SOLANA_RPC_URL=… bun run test:live` | 8 / 8 pass |
| Typecheck | `cd server && bunx tsc --noEmit -p .` | clean |
| **End to end on a simulated badge** (below) | `cd server && SOLANA_RPC_URL=… SOLANA_TEST_VALIDATOR=… bun run test:sim` | 14 / 14 pass |
| Badge app on the official Solana OS 2.5.1 emulator | console `lua put` and `lua run` | every screen drawn (chart on the real canvas), 56 KB of Lua heap |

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
4. Open **`/apps/submit`** and drop in the `app/` folder (or `dist/xorr-badge-app.zip`). Click **Run on badge**, with the badge on a USB-C data cable in desktop Chrome. That starts a 12-hour test run with the app's permissions and host.
5. While a test run is active, `tools/load.py` re-sends changed files over USB from the Mac:
   ```bash
   tools/.venv/bin/python tools/load.py --shot shots/
   ```
6. **Publish** from the same page so XORR runs without test runs. Publishing needs the automatic review.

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
