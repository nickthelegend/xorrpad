# xorrpad on mainnet: budget, commands, what comes back

Read live on **2026-11-29**: SOL = **$70.73** (Jupiter price API `lite-api.jup.ag/price/v3`); every
rent below is `getMinimumBalanceForRentExemption` on mainnet RPC (5,080 lamports per byte + 128).
Nothing here is spent until Nick funds the wallet and runs the command himself.

## The one funding address

`tools/mainnet/new-wallet.sh` creates `~/.config/xorrpad-mainnet/wallet.json` (mode 600) and prints
**only its address**. Fund that address. Everything below pays from it, and the last step sends every
token and all SOL left back to your own `--return` address (the wallet ends at 0).

## Budget: every line

| # | Item | Amount | USD | Comes back? | Source |
|---:|---|---:|---:|---|---|
| 1 | Grant program data account (`xorr_grant.so`, 284,568 bytes, `--max-len` = its size; 284,613-byte account) | 1.44648428 SOL | $102.31 | **Yes**: `solana program close 84A4…` by the upgrade authority (your `--return` address) | mainnet RPC rent(284,613) |
| 2 | Grant program account (36 bytes) | 0.00083312 SOL | $0.06 | Yes, with #1 | rent(36) |
| 3 | Upload buffer during the deploy (same size as #1) | ≈ 1.4465 SOL | $102.31 | **Yes, seconds later**: the deploy closes it into #1; on failure the script runs `solana program close --buffers` | rent(284,605) |
| 4 | Deploy transaction fees (≈ 290 write transactions: 284,568 bytes at ≈ 1 KB each, 20,000 µlamports/CU) | ≈ 0.0015 SOL | $0.11 | No | measured on the fork: payer spent 1,526,155 lamports beyond rent |
| 5 | Phoenix trader account (`register`, 32 positions, 1,520 bytes) | 0.00837184 SOL | $0.59 | **No** (Phoenix has no close-trader instruction) | mainnet simulation, `docs/proof/phoenix-sim.json` |
| 6 | Phoenix PhUSD token account (created by the deposit) | 0.00148844 SOL | $0.11 | Yes: the sweep closes it | rent(165) |
| 7 | Phoenix deposit | $10 USDC | $10 | Yes: withdrawn to USDC after the close | prove.mjs |
| 8 | Phoenix order: SOL-PERP market buy, then reduce-only sell, **1 base lot = 0.01 SOL** (the minimum; ≈ $0.71 notional) | taker 3.5 bps × 2 | < $0.01 | No (fee) | `/exchange/markets` takerFee 0.00035; [fees](https://docs.phoenix.trade/phoenix/matching-engine/fees.md) |
| 9 | Jupiter Perps collateral: SOL long, then SOL short, **$10 each** (the venue minimum) at 1.1×, reused | $10 USDC | $10 | Yes on close, minus fees and price move | [Jupiter perps](https://docs.jup.ag/user-docs/trade/perps): $10 minimum collateral |
| 10 | Jupiter Perps fees: 0.06% open + 0.06% close on $11, × 2 positions | ≈ $0.03 | $0.03 | No | [fees](https://docs.jup.ag/user-docs/trade/perps/fees.md) |
| 11 | Jupiter Perps request + position account rent | ≤ 0.01 SOL | $0.71 | Yes when the keeper executes / the position closes | same |
| 12 | Meteora DLMM: $2 USDC → BONK, sell all back | $2 + pool fee (≈ 0.1–1%) | $2.02 | $2 back, minus fee and price move | Meteora DLMM docs |
| 13 | BONK token account | 0.00148844 SOL | $0.11 | Yes: the sweep closes it | rent(165) |
| 14 | Trading transaction fees (≈ 15 txs; CU price = 75th percentile of recent fees, 1,000–200,000 µlamports, ≤ 1.4M CU) | ≤ 0.005 SOL | ≤ $0.35 | No | `priorityFee` in phoenix-trade.mjs / agent-trader.mjs |
| 15 | Margin for price moves and a retry | 0.05 SOL + $3 USDC | $6.54 | Yes (swept back) | — |

Optional, from the desk (not in `go.sh`): an Autopilot grant on mainnet with a $5 USDC vault
(grant + 3 vault accounts 0.0079 SOL rent, agent fee float 0.03 SOL); revoke returns the vault and
the rent.

## What to send

| Run | SOL | USDC | ≈ USD at $70.73 | Comes back | Gone for good |
|---|---:|---:|---:|---|---|
| **Full** `go.sh` (deploy + Phoenix + Jupiter Perps + Meteora) | **3.0 SOL** | **$15** | **$227** | everything except the lines on the right; the program's 1.447 SOL returns when you close it | ≈ 0.0084 SOL Phoenix trader + ≈ 0.007 SOL fees + ≈ $0.05 trading fees + market moves (≈ $1.15 total) |
| **Lite** `go.sh --lite` (no deploy) | **0.1 SOL** | **$15** | **$22** | all but the right column | same ≈ $1.15 |

Why 3.0 SOL: the deploy script refuses to start below 2 × rent(284,568) + 0.05 SOL = 2.9425 SOL
(program + buffer live at the same moment), and the trading steps need ≈ 0.03 SOL after it. $15 USDC
because the venues run one after another on the same $10 (Phoenix returns it before Jupiter takes it)
and Jupiter's minimum is $10 after Phoenix's fees; $2 for BONK and $3 of margin.

## The commands (Nick)

```sh
tools/mainnet/new-wallet.sh                    # prints the address to fund; send 3.0 SOL + 15 USDC
node tools/mainnet/prove.mjs --phoenix --perps --meme --dry-run --as <that address>   # optional: simulate with your funds, nothing sent
export XORR_ALLOW_MAINNET=I_ACKNOWLEDGE_REAL_FUNDS
tools/mainnet/go.sh --return <your own wallet> --i-understand-real-money             # or --lite
```

- `deploy-grant.sh`: deploys `84A4WhY3FHciSoQ1k5cQEELEoD4j5RErr1itoofZvfDJ`, hands the upgrade
  authority to your address, records programdata, slot, signature and the `.so` sha256.
- `prove.mjs --phoenix`: registers your Phoenix trader (Phoenix's no-referral route; its API
  co-signs as onboarder), deposits $10, market-buys 0.01 SOL-PERP, reads the position, closes it
  reduce-only, withdraws everything to USDC.
- `--perps`: Jupiter Perps SOL long then short, $10 each at 1.1×; signs, posts to Jupiter's execute
  relay (Jupiter co-signs these now), waits for the keeper, reads the position, closes it.
- `--meme`: $2 USDC → BONK on Meteora DLMM, read back, sell all.
- `--return`: always runs last, even after a failed step: every token to your address, each account
  closed, then all SOL; the wallet ends at 0.
- Everything lands in `docs/proof/mainnet.json`; the README mainnet table fills itself.
- After the repo is public: `solana-verify verify-from-repo -u https://api.mainnet-beta.solana.com --program-id 84A4WhY3FHciSoQ1k5cQEELEoD4j5RErr1itoofZvfDJ https://github.com/nickthelegend/xorrpad --library-name xorr_grant --mount-path programs/xorr-grant` (Solscan's verified badge).
- To get the program's 1.447 SOL back later: `solana program close 84A4WhY3FHciSoQ1k5cQEELEoD4j5RErr1itoofZvfDJ --recipient <you> --keypair <your wallet>` (this makes the address unusable forever).

## Dry run (done, no money): `docs/proof/mainnet-dryrun.json`

| What | Where | Result |
|---|---|---|
| `deploy-grant.sh` deploys the program | mainnet-style local fork (real Meteora DLMM + mainnet BONK/USDC snapshot, real pm-AMM), program **not** preloaded | Deployed in 7.4 s; authority handed off; record written |
| grant + trade + gates e2e on that freshly deployed program | same fork | 6/6 |
| pad → Claude Haiku → chain → revoke | same fork | 1/1 |
| `prove.mjs` rehearsal with a throwaway wallet | same fork | BONK bought and sold; all tokens and SOL swept; wallet 0 |
| Phoenix register, deposit, 1-lot buy, open + reduce-only close, close a real position, limit, post-only, withdraw | `simulateTransaction` on **mainnet**, as public traders | **8/8** (`docs/proof/phoenix-sim.json`) |
| `prove.mjs --phoenix --dry-run` for an unregistered funded address | mainnet simulation | register OK (Phoenix onboarder `EzkM8YbC…`) |
| Jupiter Perps SOL long open ($10, 1.1×) | mainnet simulation | OK, 239,815 CU, `submit: jupiter-execute` |
| Meteora DLMM $2 BONK buy | mainnet simulation | OK, 51,943 CU |

Not provable without money: Jupiter's keeper fill and the real Phoenix registration (Phoenix's API
co-signs and sends it; the exchange reports `gated: true`, and only a funded registration settles
whether a fresh wallet is accepted).

## Phoenix facts used

Exchange snapshot (`/v1/exchange/snapshot`, 2026-11-29): program `EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih`,
collateral mint PhUSD `PhUsd11YkbjSaWjFncfAAmatntsjx3MgDR9B6g1ks3A` (Ember converts USDC 1:1),
`withdrawalsAvailable: true`, `gated: true`. SOL market: base lot 0.01 SOL, tick 100, taker 3.5 bps,
maker 0.5 bps, up to 25×. Market orders are all-or-nothing IOC (`OrderIocMinimumNotMet` otherwise),
and a reduce-only order that would add exposure is refused on chain (`OrderReduceOnlyIncreaseExposure`).
