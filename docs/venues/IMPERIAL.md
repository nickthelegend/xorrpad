# Imperial (imperial.trade): what its docs say, and what xorrpad does with it

Read 2026-12-07 from [docs.imperial.trade](https://docs.imperial.trade/llms.txt), the
[API page](https://docs.imperial.trade/developers/api.md), the
[OpenAPI spec](https://api.imperial.trade/api/v1/openapi.json) and the live API. Nick confirmed
`https://www.imperial.trade/perps/sol` is the venue he meant. `docs.imperial.space` redirects to `docs.imperial.trade`.

## What Imperial is

- **What it trades:** perpetual futures on Solana, with USDC collateral held in the Imperial program's vault.
  **343** markets were live in `GET /armada/markets` on 2026-12-07: crypto, US equities and indices,
  commodities, FX and pre-IPO names.
- **How an order fills:** this is not a central limit order book you rest orders on.
  - The docs say every order is "priced off Lighter and Hyperliquid together". Imperial's own market makers
    can improve on that price.
  - The L2 book the API serves is that combined book: `GET /armada/orderbook?asset=SOL`.
  - Fills settle on Solana at the fill price. The program refuses on chain any fill worse than the order's slippage limit.
- **Fees:**
  - 1 bp (0.01%) of notional on open, and 1 bp again on close.
  - No maker/taker split.
  - Builder codes can add up to 10 bps per fill for an app.
- **Order types:**
  - market (IOC within the slippage band);
  - limit (minimum $15; rests until the mark comes within 2–4.5%);
  - stop-limit, used for TP/SL;
  - "pro" orders: trailing stop, DCA, ratchets.
- **Mainnet programs:** perps engine `ARmavNtb6xs7SpH3geahw434fwTrVw5BSvJf36CAbWKB` and passthrough
  `pASsDHVUtgG5uomQ29SVMv1sQxon4Gi6g5bJV7KKqZ8`. The upgrade authority is a Squads multisig, vault `AvnjAe6r…Had2gs`.
- **Testnet: none documented.** The API, the docs and the program table are mainnet only.

## API (base `https://api.imperial.trade/api/v1`)

| Endpoint | Auth | Used by xorrpad |
|---|---|---|
| `GET /armada/markets` | public | `/imperial/markets`, the desk's Imperial market list |
| `GET /armada/orderbook?asset=&depth=` | public (higher rate allowance) | `/books/l2?venue=imperial`, the desk book, the pad's BOOK key |
| `GET /armada/quote?asset=&side=long|short&notionalUsd=&wallet=` | public | `/imperial/quote` |
| `POST /mobile/connect` → `POST /mobile/exchange` | wallet signature on `imperial:mobile-connect:{wallet}:{unix-ms}` → JWT | `signIn()` in `desk/main/chains/imperial.mjs` (not run, see below) |
| `POST /mobile/orders/preflight` | JWT | `preflight()` (validation only, no side effects) |
| `POST /mobile/orders` | JWT | `place()`: refused unless `XORR_ALLOW_MAINNET=I_ACKNOWLEDGE_REAL_FUNDS` |
| `POST /mobile/orders/cancel` | JWT | `cancel()` |
| `POST /deposit/build-tx` | JWT | not wired: it returns a transaction for the wallet to sign |
| `GET /positions?walletAddress=` | public | `positions()` |

**Units the API wants:**
- `sizeUsd` and `collateralAmount` are µUSD.
- `marketPrice` is the live price in µUSD. Imperial measures the slippage band against it, so a stale price gets the order refused.
- `slippageBps` must be at least 1.
- `underwriter` is always 7.
- `action` is 0 to open and 1 to close; `closeBps: 10000` closes all.

**Rate limit:** 600 requests per minute per IP or per wallet, with bursts of 120.

## What runs today

- **Live, real data:**
  - The SOL and every-market L2 book on the desk (Markets → Order book → Imperial), refreshed every 1.5 s.
    It shows spread, mark and the 1 h funding.
  - The 343-market list, searchable by group.
  - The pad's **BOOK** key: Imperial and Phoenix top of book for the market in hand, e.g.
    `BOOK SOL · Imperial 62.228 / 62.231 (0.48 bps) · Phoenix 62.270 / 62.280 (1.6 bps)`.
  - The every-venue strip comparing Imperial, Phoenix, Orca, Raydium CLMM and Meteora DLMM.
- **Built, not run:**
  - The desk ticket builds the documented order body from the live mark and shows it.
  - Sign-in, preflight, place and cancel are coded against the spec.
  - Placing or cancelling needs three things:
    1. the owner's Imperial session: a wallet signature, which creates a session at Imperial;
    2. funded USDC on mainnet;
    3. `XORR_ALLOW_MAINNET`.
  - None of these was done. Imperial fills from its own engine, so a local fork cannot fill an Imperial order.
- **Next step, which needs Nick's yes:**
  1. sign in with the pad's venue owner;
  2. run `POST /mobile/orders/preflight` on a $15 SOL long;
  3. with funds and the acknowledgement, place the order and close it at `closeBps 10000`.

The code is in `desk/main/chains/imperial.mjs`, the routes in `desk/main/books/routes.mjs` and the tests in `desk/test/books.test.mjs`.
