# CoinGecko API feedback, from building XORR pad

This is for the submission form's optional "API feedback" field. It comes from two weeks of running CoinGecko's API
inside real software:
- the hosted XORR pad brain and its strategy-call scanner;
- XOR, the long-tail agent on XOR Live;
- the XORR app on the Solana badge.

Every point below comes from code in this repo, with the commit or file that shows it.

## What we use

| Feature | Endpoint / channel | Where |
|---|---|---|
| Strategy calls on the pad and badge (BTC/ETH/SOL) | WebSocket `CGSimplePrice`; REST `/coins/{id}/market_chart` for the 24 h seed | `desk/main/strategy-calls.mjs` |
| The pad's live chart | the same live prices, 1 Hz to the pad | `desk/main/strategy-calls.mjs`, the pad link |
| XOR's discovery | `/onchain/networks/solana/trending_pools`, `/new_pools` | `desk/main/longtail/scout.mjs` |
| XOR's deep read | `/onchain/networks/solana/pools/{pool}`, `/ohlcv/{hour,minute}`, `/tokens/{mint}/info`, `/tokens/{mint}/top_holders` | `scout.mjs`, `apps/xor-live/agent.mjs` |
| XOR's live tape | WebSocket `OnchainTrade` (side, USD size, price, trader wallet) | `apps/xor-live/server.mjs` |
| Backtests by voice | on-chain OHLCV history with the Analyst key | `desk/main/backtest.mjs`, web pad |
| Prices in spoken answers | `/simple/price` | desk tools |

## What worked well

- **`OnchainTrade` is the best part of the API for agents.** Every swap arrives with its side, USD size and trader wallet, so an agent can watch the last minute of a pool instead of polling. XOR wakes on it.
- **Trending and new pools on Solana** give a long-tail agent a discovery list it couldn't build from RPC alone.
- **`top_holders` and token `info`** let one agent reject most traps (top-10 share, mint and freeze authority) from a single data source.

## What cost us time, and what would fix it

1. **A young pool's 24 h figures can disagree with its own candles.** BASILISK, 6.7 h old, passed a "not a vertical run"
   check at +248.9% from the pool's 24 h change, while its hourly candles said +791.9% (commit `a24534d`). We now
   recompute from the candles.
   - **Ask:** return the window a 24 h figure actually covers, or `pool_created_at` next to it.
   - **Ask:** say in the OHLCV response how many candles exist when a pool is younger than the window.
2. **Two hosts and two header names for the same API.** The Demo key goes to `api.coingecko.com` with
   `x-cg-demo-api-key`, the paid key to `pro-api.coingecko.com` with `x-cg-pro-api-key`. Every client needs a plan
   switch (`desk/main/longtail/coingecko.mjs`).
   - **Ask:** one host that accepts either key and tells you the plan in a response header. That would remove the most common setup error we saw.
3. **The WebSocket has no backfill.** A strategy needs history before the first tick, so the scanner seeds 24 h over REST,
   then stitches WebSocket ticks onto it, with REST polling as the fallback after a drop (`strategy-calls.mjs`).
   - **Ask:** an optional "last N minutes" replay when subscribing to `CGSimplePrice` / `OnchainTrade`, and a sequence number to detect gaps after a reconnect.
4. **No per-key usage in responses.** We budget calls by hand (XOR's scan is about 25 calls every 300 s, and the brain
   page shows its own count).
   - **Ask:** remaining-quota headers (`x-ratelimit-remaining`, monthly credits left), so a long-running agent can slow itself down before it hits a 429.
## One line

CoinGecko's on-chain API plus its WebSocket is enough to run a trading agent end to end on Solana. The biggest wins for agent
builders would be a backfill on subscribe, quota headers, and one host for every plan.
