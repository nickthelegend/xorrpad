# Mainnet budget (for Nick to fund once)

Prices and rents read live on 2026-11-28: SOL = **$70.65** (Jupiter price API); rent from
`solana rent` on mainnet RPC. Venue numbers come from each venue's own docs (links below). Nothing
here is spent until Nick funds the xorrpad wallet and runs the scripts himself.

| Item | Amount | USD | Refundable? | Source |
|---|---:|---:|---|---|
| Deploy the grant program (`xorr_grant.so`, 284,568 bytes, `--max-len` = its size) | 1.4463 SOL locked + the same again as a deploy buffer during upload | $102 locked (+$102 for minutes) | **Yes**: `solana program close` returns it; the buffer returns right after deploy | `solana rent 284568` |
| Jupiter Perps: one SOL long, then one SOL short, each at the **$10 minimum collateral**, 1.1× | $10 collateral, reused (open → close → open → close) | $10 | Collateral back on close, minus fees and PnL | [docs.jup.ag perps](https://docs.jup.ag/user-docs/trade/perps): "$10" minimum collateral |
| Jupiter Perps fees: 0.06% open + 0.06% close on $11 size, ×2 positions; price-impact fee at this size is negligible; borrow is hourly (minutes held) | ≈ $0.03 | $0.03 | No | [fees](https://docs.jup.ag/user-docs/trade/perps/fees.md) |
| Jupiter Perps position-request rent ("a few thousandths of a SOL", refunded when the keeper executes) | 0.01 SOL | $0.71 | Yes | same |
| Meme buy and sell on Meteora DLMM (BONK/USDC), $2 | $2 + pool fee (pool-specific, about 0.1–1%) | $2.02 | $2 back on sell, minus fee and price move | Meteora DLMM docs (no minimum stated) |
| Autopilot grant: $5 deposit (per trade $2, total $5), a few trades on its own | $5 USDC | $5 | Yes: revoke sweeps the vault back | our program |
| Grant account + 3 vault token accounts (rent) | 0.0034 + 3 × 0.0015 = 0.0079 SOL | $0.56 | Yes: revoke closes them | `solana rent 534`, `solana rent 165` |
| Agent fee float (agent pays its own fees) | 0.03 SOL | $2.12 | Leftover stays on the agent key | our program |
| Owner token accounts (USDC, BONK) | 2 × 0.0015 SOL | $0.21 | Yes, if closed | `solana rent 165` |
| Network + priority fees, about 60 transactions | 0.005 SOL | $0.35 | No | — |
| Buffer (slippage, a retry, price moves) | 0.1 SOL + $3 | $10 | — | — |

**Prediction markets on mainnet:** the PREDICT pm-AMM runs on **devnet** only in this app (its
program and mUSDC collateral are devnet), so its trades need devnet SOL (free, faucet), not mainnet
money. Jupiter's mainnet prediction markets are integrated in the XORR app, not in xorrpad.

**Phoenix Perps:** taker 3.5 bps, maker 0.5 bps ([fees](https://docs.phoenix.trade/phoenix/matching-engine/fees.md)).
Trading needs an activated trader; registration is `POST /v1/exchange/build-register-ixs` →
`send-register-ixs`, or a referral via `/v1/referral/activate-tx`. The legacy `/v1/invite/activate`
route is deprecated as of June 30, 2026 ([register](https://docs.phoenix.trade/sdk/register.md)).
The docs state no minimum order or deposit in USDC (0.01 SOL for native SOL deposits). Budget a
**$10** test position if Nick gets access.

## Recommended total

| Fund the xorrpad wallet with | Why |
|---|---|
| **3.2 SOL** | Program deploy (2.9 SOL needed at deploy time; 1.45 SOL comes straight back from the buffer, 1.45 SOL stays locked until the program is closed) + rents 0.011 + fees 0.005 + agent float 0.03 + perps request rent 0.01 + the long's $10 SOL collateral 0.142 + buffer 0.1 = 3.198 SOL |
| **$20 USDC** | Short collateral ($10), the grant deposit ($5), the meme trade ($2), buffer |

About **$246** at $70.65/SOL, of which roughly **$105** is rent that comes back
(`solana program close` + revoke), and the trading capital is returned on close minus about $1 of
fees and whatever the market does in a few minutes. Without the program deploy (perps + meme only),
**0.2 SOL + $15 USDC (≈ $29)** is enough.

## How it gets spent (Nick runs these)

```sh
tools/mainnet/new-wallet.sh                       # prints only the new wallet's address; fund it
export XORR_ALLOW_MAINNET=I_ACKNOWLEDGE_REAL_FUNDS
node tools/mainnet/prove.mjs --perps --meme --return <your own wallet> --i-understand-real-money
node tools/mainnet/prove.mjs --sweep-only --return <your own wallet> --i-understand-real-money   # any time
```

- `--perps`: Jupiter Perps SOL long, then short, $10 USDC collateral each at 1.1x; waits for
  Jupiter's keeper to fill, reads the position, closes it, waits until it's gone.
- `--meme`: $2 USDC → BONK on Meteora DLMM, read back, sell all.
- `--return`: always runs at the end, even after a failed step: every token goes to your address,
  each token account is closed (rent back), then all the SOL left goes too; the wallet ends at 0.
- Every signature lands in `docs/proof/mainnet.json` with a Solscan link for the README table.

Rehearsed on the local fork with a throwaway wallet (`docs/proof/mainnet-rehearsal.json`): perps
correctly report mainnet-only; the BONK buy and sell confirm; USDC, the BONK account and all SOL
swept back; wallet at 0.

**Phoenix:** checked live on 2026-11-28. The exchange reports `gated: true` and a fresh wallet is
not whitelisted, but the documented no-referral registration (`build-register-ixs` →
`send-register-ixs`) was co-signed by Phoenix's onboarder and failed only because the throwaway
fee payer had no SOL. A funded wallet should be able to register without an invite code; this is
unconfirmed until it lands.
