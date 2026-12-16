# XORR on the BP26 badge: the server wallet signs (Dec 16)

Press SELECT on the badge and the trade happens. **The XORR server's built-in wallet signs; the badge itself never
holds a key.** No Phantom, no QR to scan, no prompt. Solana Pay is still there as an option, off by default.

Everything below ran on a local validator holding copies of mainnet's accounts. No mainnet transaction was sent. The
first real trade is Nick's, after the steps at the end.

## What was broken

- **Every badge trade stopped at a QR code.** At `HEAD` (`d59843b`), `POST /b/order` answered only a Solana Pay link
  (`badge/server/src/app.ts` lines 109 and 173: `url: solana:${origin}/pay/${id}`). `main.lua`'s `place()` always
  called `show_scan()`, and nothing moved until a phone wallet scanned it and the player approved. That applied to the
  Ticket, XOR's call, Trending, an alert's "buy on hit", the xorrpad handoff and the Wallet-tab sell. The README said
  so too ("every trade is signed in your own wallet").
- **The Wallet tab showed a linked phone wallet**, not a wallet the server could trade from.
- **Found while proving it:** `trade.fork.test.ts` failed 3 of 14 at `HEAD`. The Calls tab (added in `d59843b`) moved
  Trades one more tab to the left, and the test still pressed LEFT three times. It now presses four times, and 14/14
  pass.

## What changed

| File | Change |
|---|---|
| `badge/server/src/wallet.ts` (new) | `HotWallet`. On first start it makes a keypair in `XORR_BADGE_WALLET_KEY` (mode 600, folder 700, never overwritten). It refuses a key file others can read. The key sits in a private field: printing, inspecting or serializing the wallet shows only its address |
| `badge/server/src/guard.ts` (new) | Owner-only (`XORR_BADGE_OWNERS`, matched against the badge id signed by the Solana badge server). Caps: $25 per trade, $100 per rolling 24 h (kept in `spend.json`), 4 trades a minute, one at a time. A trade that never leaves gives its allowance back |
| `badge/server/src/execute.ts` (new) | Prices the route, checks the quote and the transaction, signs and sends it (preflight on), resends until it lands or its blockhash expires, reads the fill, and reports XOR fills. Route rules: one Jupiter v6 swap plus compute budget, system, token, ATA and memo only. Money may move only into the wallet's own accounts, and the wallet must be the only signer. Quote rules: slippage ≤ 300 bps, impact ≤ 3%, value lost ≤ 5% at Jupiter prices, fee ≤ 0.001 SOL. Refusals are plain ("Wallet empty: send SOL to <address>"). A failed preflight logs the program's error by name |
| `badge/server/src/app.ts` | Wallet mode for every trade path: `POST /b/order` checks the owner, the caps and a known token, answers `{id, mode: "wallet"}` and runs the trade. Known tokens are listed markets, trending (seen here in the last 30 min, or on XOR Live now), XOR's call, or the handoff naming it. `GET /b/order/:id` carries the step. New `GET /b/me` gives the address, the caps and what is left today. `/pay/*` returns 404 in wallet mode |
| `badge/server/src/server.ts` | `XORR_BADGE_SIGNER=wallet` (default) or `solana-pay`. The first log line is `wallet created/loaded: <address>`, plus the limits and owners |
| `badge/server/src/{trade,tx,orders,rpc,jupiter}.ts` | Slippage bound and a check hook in `buildOrderTx`, `lastValidBlockHeight`, refusal codes (no SOL, low funds), `readFill` shared by both modes, preflight logs on `RpcError`, and an optional `JUPITER_DEXES` / `JUPITER_EXCLUDE_DEXES` (unset on mainnet). The "sent" log line names the route's venues |
| `badge/app/main.lua`, `lib/api.lua`, `app.json` 1.2.0 | SELECT now shows **Sending** (step by step, lavender breathing), then the existing **Filled** screen (got, paid, slot, "Confirmed" from the badge's own RPC, green chase, LEFT for the Solscan receipt QR). The **Wallet** tab shows the server wallet's address as a QR, its holdings, and what is left of today's cap (refreshed each visit). On USDC or an empty wallet, SELECT shows the address full size to fund it. "Wallet empty" shows **Fund**. CANCEL while sending leaves the trade running, and it lands in Trades. The ticket tops out at the server's cap. The Solana Pay QR flow stays unchanged when the server runs `solana-pay`. Same look and tabs |
| `badge/deploy/compose.vps.yml`, `badge/.gitignore`, `server/.dockerignore` | Key volume `../wallet:/srv/wallet`, signer and cap env. Key files (`wallet/`, `*.key`, `badge-wallet*.json`, `spend.json`) are ignored by git and the Docker build |
| Tests | `test/unit/wallet.test.ts` (14 new tests), `test/sim/wallet.fork.test.ts` (new, 8), `recorded-xor-call.json` (the real hosted call bc88b4). Validator and live-sim default ports moved to 20899 / 8730, and `live.ts` signs with the server wallet by default |

## Proof: 5 trades signed by the server wallet, on a local copy of mainnet

`bun test test/sim/wallet.fork.test.ts`: **8 / 8 pass** (run at 2026-12-15 21:53 UTC; re-run 2026-12-16 09:48 UTC after the
claims audit: 8 / 8, 5 new fork signatures, 57 server answers across 8 routes, none carrying key material). The setup:

- **Chain:** Agave 4.4.2 `solana-test-validator` on `127.0.0.1:20899`, genesis
  `H9N4Lp42ST5pCx44BVEkQ7rtSySdx3jDRGSp5orZN8Tx`.
- **Accounts:** copies of the live Jupiter routes' accounts from `api.mainnet-beta.solana.com`.
- **Badge:** the real `main.lua` runs in Lua 5.5 under the badge's limits as owner badge `T3ST01`. The real XORR
  server signs with a throwaway server wallet, `G9viZ6huauywYMA2usatQjHwMUpVXVT1pcUDhDaqEbG9` (2 SOL and 50 USDC on
  the copy).

Every row was read back with `getTransaction`: the server wallet is the fee payer and only signer, `err: null`, and
the memo is as shown.

| # | Badge path | The badge showed | Route | Fork signature | Slot | Memo |
|---|---|---|---|---|---|---|
| 1 | Ticket buy $5 TSLAx | Filled, +0.0136 TSLAx, paid 5 USDC | Whirlpool | `2V6vMsQtHToyQTe6jokHcXjFE9RYWTMLS4GqZb6ZobsKB6RhtgQqH1TR56Qk5hoG6awnUbjJ1Nwqc8t24UY832RD` | 34 | `XORR badge T3ST01 buy TSLAx` |
| 2 | Wallet-tab sell $2 TSLAx | Filled, +1.9999 USDC, paid 0.0054 TSLAx | Whirlpool | `468Beyy6JV7qtBwy9Luxm4HSrXQq5uCR22G4cvhre8WDggcEeCXJMs9B6Dk6uRHBCaqB3GCktNTRw477dqEAxvZB` | 37 | `XORR badge T3ST01 sell TSLAx` |
| 3 | Alert "TSLAx above $1.00", buy $2 on hit (no key pressed) | toast "TSLAx above $1.00: buying $2", Filled, paid 2 USDC | Whirlpool | `MHmgCLLzDdK2CvQrSHCFV6LCnSHvVwbu1WgUPL3eJZtnJCaL1WfSEkDMDqpNzgreYDtvpT8s3UNm4fHFSLi5JwH` | 42 | `XORR badge T3ST01 buy TSLAx` |
| 4 | XOR tab: SELECT takes XOR's call bc88b4 (recorded real call, NOVA), $5 | Filled, +11884.9136 NOVA, paid 5 USDC; fill reported to XOR (`via: badge, side: buy, network: sim`) | Whirlpool > Pump.fun Amm | `3w4FDi3a8pLfYk5CThadC4bQ9NdjsirZ5aZdnSaHDXcNbkBexxAa8eaQx9zkX2ZbznYy6Af5EAoJZthWWw42atto` | 47 | `xorr xor bc88b4` |
| 5 | XOR tab: SELECT closes XOR's position (sell all NOVA) | Filled, +4.899 USDC, paid 11884.9136 NOVA; NOVA balance 0; exit reported to XOR | Pump.fun Amm > Whirlpool | `3d8WxNKWxaFGAW2pofzP5hgGDbXv5YufXt124GssNqX65X4a8BDDGa8ASsqFNJyZaaaCmGaZ2dkEHXhsYfJWSNff` | 52 | `xorr xor exit bc88b4` |

The same run also checked:

- **Trades tab:** shows Buy NOVA and Sell NOVA, kept in the badge's storage.
- **Empty wallet:** an app with a fresh, empty wallet showed "Wallet empty / Send SOL to 526K..Z9mz". SELECT
  showed the funding QR, and the server logged `refused: Wallet empty: send SOL to 526KdE3C18wZq7pP4ewr3jrQWx91aTxxPsKNBqhsZ9mz`.
- **The key never leaked:** the throwaway key, in base58, base64, hex, JSON-array and comma forms (64-byte and 32-byte
  seed), was in none of the server's 54 answers and none of its 19 log lines.

The full proof is in `badge/proof/wallet-fork.json`, with the five Filled screens in `badge/proof/wallet-fork-*.svg`.

A sixth server-signed trade ran in the browser simulator (`live.ts`, headless Chrome): a $5 TSLAx Ticket buy, signature
`5sT5rsp7eCkz5csjPZNiTi3tJBrHZMwLDhEuTkmUSkXv6iduEqxPwnfM42zP1Ajx6DnsAG1bHDiQFvwSAXzk7oL7` on its own copy. Its
screens are in `badge/proof/screens/`: XOR tab, Stocks, market, ticket, **Sending**, **Filled** (LED chase), receipt
QR, **Wallet tab** ("$95 of $100 left today" after the trade), and **fund** QR.

**What the copy can't do, said plainly.** The proof routes only over `JUPITER_DEXES=Whirlpool,Pump.fun Amm`; on
mainnet the server uses every venue.

- Venues priced by quotes their operators push every slot pay zero on a frozen copy. An earlier run routed
  BisonFi > Pump.fun Amm and failed preflight with pump-amm `ZeroQuoteAmount`.
- With ten venues, NOVA's route moved within three minutes to pools the copy didn't hold ("lookup table … not found").
- The test retries only those refusals, which happen before anything is signed into a block, and records each one.
  The final run needed none.

## Tests run (Dec 16)

| Suite | Result |
|---|---|
| `bun test test/unit` | 26 / 26 pass (12 existing + 14 new) |
| `bunx tsc --noEmit -p .` | clean |
| `bun test test/sim/wallet.fork.test.ts` (server wallet, local mainnet copy) | 8 / 8 pass, 5 fork signatures above |
| `bun test test/sim/trade.fork.test.ts` (Solana Pay, kept as the option; `JUPITER_DEXES=Whirlpool,Pump.fun Amm`) | 14 / 14 pass (was 11 / 14 at `HEAD`: the stale tab count above) |
| `live.ts` in headless Chrome (Playwright, system Chrome) | every screen above, no Lua errors |
| `luac -p` and `tools/pack.sh` | `badge/dist/xorr-badge-app.zip`, 1.2.1 (Dec 16 audit: chart screen credits GeckoTerminal), 8 files, 24 KB |

Not re-run: `test:live` (mainnet simulation of the Solana Pay transactions) and `features.live.test.ts` (hosted XOR
Live). The Helius key in `~/.config/grokbot/solana-rpc.env` answers 429 "max usage reached", so the runs above
copied from `api.mainnet-beta.solana.com`.

## Deploy (prepared, not run)

From the repo's `badge/` folder:

```bash
rsync -a --delete --exclude node_modules --exclude test --exclude wallet server/ <vps>:/opt/hk/xorr-badge/server/
rsync -a --delete app/ <vps>:/opt/hk/xorr-badge/app/
rsync -a deploy/ <vps>:/opt/hk/xorr-badge/deploy/
ssh <vps> 'install -d -m 700 -o 1000 -g 1000 /opt/hk/xorr-badge/wallet'      # the key's folder (container user bun = 1000)
ssh <vps> 'echo XORR_BADGE_OWNERS=<your badge id> >> /opt/hk/xorr-badge/env/server.env'
ssh <vps> 'cd /opt/hk/xorr-badge && docker compose -f deploy/compose.vps.yml up -d --build && docker compose -f deploy/compose.vps.yml logs --tail 5 server'
```

The last command prints `wallet created: <address>`. Back up `/opt/hk/xorr-badge/wallet`: it is the wallet. Check
that `SOLANA_RPC_URL` in `env/server.env` isn't the exhausted Helius key.

**Your badge id:** open XORR's Wallet tab. A badge that isn't the owner shows "Badge <id> can't trade", and the server
logs `order refused for badge=<id>`. Put that id in `XORR_BADGE_OWNERS` and restart.

**Fund it:** Wallet tab, SELECT on USDC, and scan the address QR. Send about 0.05 SOL for fees plus the USDC to trade
with. It is a hot wallet: send only what you mean to trade.

## Put 1.2.1 on the badge

1. Open solana.com/breakpoint/badge, sign in, then go to `/apps/submit`.
2. Drop in `badge/dist/xorr-badge-app.zip` (or the `badge/app/` folder).
3. Plug the badge into desktop Chrome with a USB-C data cable and click **Run on badge**.
4. During a test run, `badge/tools/.venv/bin/python badge/tools/load.py` re-sends changed files over USB.
5. **Publish** from the same page.
