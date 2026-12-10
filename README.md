# XORR on the Breakpoint badge

Trade tokenized stocks, SOL and memecoins on Solana mainnet from the Breakpoint 2026 badge.
Pick a market, pick buy or sell and a dollar amount, then scan the badge's QR code with Phantom or
Solflare. Your wallet signs a real Jupiter swap. The badge watches the chain, lights up when the
swap fills, and checks the signature with its own RPC.

The badge never holds a key. Solana OS forbids it ("a badge is not a wallet"), and XORR follows
that rule: every trade is signed in your own wallet.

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
| Badge app on the official Solana OS 2.5.1 emulator | console `lua put` and `lua run` | boots in 36 KB of Lua heap, offline and unclaimed states shown |

The live suite covers:
- a $5 USDC to TSLAx buy, which carries the reference and memo and simulates with `err: null`;
- a SOL to USDC sell;
- an empty wallet, refused with a plain reason;
- amounts and markets outside the menu, refused;
- a second wallet trying to take a scanned order, refused;
- a real wallet's portfolio.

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
