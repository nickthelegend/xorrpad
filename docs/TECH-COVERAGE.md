# Tech coverage: what xorrpad really uses, where, and the proof

Status words: **Proven** = exercised end to end by a test that ran on 2026-11-28 (signatures in the
README proof tables and `docs/proof/*.json`). **Live** = real calls to the real service, read-only.
**Built, BLOCKED** = code exists but a key, an account or real money is missing (`docs/NICK.md`).
**Not used** = considered and left out, with the reason. Local-fork proofs are code proofs, never
traction.

## Solana

| Tech | What xorrpad does with it | Files | Proof |
|---|---|---|---|
| **Anchor program (our own)**: the agent grant | On-chain caps, markets and expiry for an autonomous agent; vault PDA; CPI guard that measures the budget outflow after the venue swap; owner-only revoke | `programs/xorr-grant/src/lib.rs` | **Proven**: `grant.fork.e2e` (14 steps, 6 on-chain refusals with signatures) |
| **Cross-program invocation** into venues | The grant program `invoke_signed`s Meteora DLMM `swap2` and pm-AMM `swap` with the vault PDA as signer | `lib.rs` `execute` | **Proven**: same |
| **SPL Token**: delegated authority vs the program's own cap | We chose the program's own cap: the vault is owned by a PDA, so the agent never holds or is approved on the funds; SPL `Approve` couldn't bind markets or expiry | `lib.rs`, `desk/main/grant.mjs` | **Proven** (the program path); SPL Approve: **Not used** (it can't enforce markets or expiry) |
| **Associated token accounts** for PDAs (off-curve owners) | Vault accounts for every mint the agent touches | `grant.mjs`, `agent-trader.mjs` | **Proven** |
| **SPL Memo**: the agent's activity log, on chain | Every agent attempt (filled or refused) carries a memo the agent key signs: grant, action, SHA-256 of the agent's stated reason; the full reason is in the receipt and re-hashes to it | `agent-trader.mjs` `activityMemo` | **Proven**: `grant.desk.e2e` reads the memo back from the transaction and re-hashes the reason |
| **Compute budget + priority fees** | Every agent trade sets a CU limit and a CU price from `getRecentPrioritizationFees` on the swap's writable accounts (75th percentile, floor 1,000, cap 200,000 µlamports). Pad-signed grants set no priority fee because the firmware refuses unpriced fees (by design) | `agent-trader.mjs` `priorityFee` | **Proven**: `grant.desk.e2e` asserts both compute-budget instructions on chain |
| **Solana Actions / Blinks** | Share or copy a trade: `GET/POST /api/actions/trade` (+ `/actions.json`) returns the action and builds the clicking wallet's own unsigned swap | `desk/main/actions.mjs`, `server.mjs` | **Proven** on the fork: another wallet fetched the action, got the transaction, signed it itself, confirmed. A public Blink needs a public HTTPS host (**BLOCKED**: hosting) |
| **Solana Pay** | Fund QR (`solana:<address>`) on the pad and desk; transaction-request URLs for phone wallets; the site verifies USDC reservation payments | `agent-wallet.mjs`, `wallet-requests.mjs`, `site/` | **Live** (existing tests); phone signing round trip unverified |
| **Mobile Wallet Adapter** | Not in this repo: the XORR Expo app pairs wallets. Here, Blinks and Solana Pay transaction requests reach any MWA wallet | — | **Not used directly** |
| **Local fork** (`solana-test-validator` with real programs) | Real pm-AMM (devnet bytes), real Meteora DLMM + a mainnet BONK/USDC snapshot, our program, Metaplex | `tools/localfork/*` | **Proven** (all fork suites) |
| **Address lookup tables** (pad decoding) | The pad's clear-sign parser verifies lookup-table evidence | `firmware/xorrpad/logic/solana.h` | Native tests (308/308) |

## Venues and data

| Tech | Use | Files | Status |
|---|---|---|---|
| **PREDICT pm-AMM** (Spark bounty) | Predict layer: quotes, pad YES/NO keys, Autopilot trades via our CPI, close, creator stats, keeper resolution | `chains/pmamm.mjs`, `keeper/`, `lib.rs` | **Proven** on fork; devnet trades **BLOCKED** (devnet SOL) |
| **Meteora DLMM** | Memes: direct pool quotes, vault swaps for the agent, pad buy/sell | `chains/meteora.mjs` | **Proven** on fork (mainnet pool snapshot); mainnet **BLOCKED** (Nick runs it) |
| **Jupiter Swap API** (`/swap/v1`) | Spot and xStocks routing, unsigned swaps | `chains/solana.mjs` | **Live** quotes; fills need mainnet (Nick). Jupiter **Ultra**: **Not used** (v1 swap builds the unsigned transaction we clear-sign) |
| **Jupiter Perps** | SOL/ETH/BTC marks, quotes, on-chain fee reads, open/close builders; Jupiter now co-signs these transactions, so the owner signs and posts them to Jupiter's `/transaction/execute` relay (as Jupiter's own CLI does) | `chains/jupperps.mjs`, `tools/mainnet/prove.mjs` | **Live** reads; open request **simulated on mainnet** (239,815 CU, `docs/proof/mainnet-dryrun.json`); fills come only from Jupiter's keepers: **BLOCKED** until Nick runs `go.sh` with funds (`docs/MAINNET.md`) |
| **Venue router** (ported from Clashy) | A trader's intent → Phoenix perps, Jupiter Perps, Jupiter spot, Pacifica perps or Jupiter Prediction, or a refusal with the reason; built unsigned for the owner and simulated on mainnet; `GET /venues/markets`, `POST /venues/route`, `POST /venues/build` | `desk/main/venue-route.mjs`, `venue-routes.mjs`, `docs/VENUES.md` | **Unit-tested** 14/14 (pure); **live** 7/7 (`LIVE=1`, one simulated build per venue) |
| **Jupiter Swap API v2** (`/swap/v2/build`) | Router spot leg: raw Metis instructions compiled for the owner, a buy + sell round trip in one transaction, rebuilt with fewer accounts when a route exceeds 1232 bytes | `chains/jupiter-venue.mjs` | **Simulated on mainnet** (swap + WIF round trip); fills need a funded owner |
| **Jupiter Prediction** | Live BTC/ETH 5- and 15-minute "Up or Down" rounds; order built by Jupiter, owner signs, `/prediction/v1/execute` relays; claim after resolution | `chains/jupiter-venue.mjs` | **Simulated on mainnet** (5 USDC "Up" order); real orders need a funded owner |
| **Pacifica perps** | Shorts Phoenix can't take and gold/silver: markets, live book quote, Ed25519-signed market orders (caller's Keypair, never loaded here) | `chains/pacifica.mjs` | **Live** quotes; testnet accepts our signature and refuses a tampered one; live orders **Setup required: a Pacifica account** (first deposit) |
| **Phoenix Flight** (builder codes) | `XORR_PHOENIX_BUILDER` routes every desk order through Flight; `registerBuilder`, `builderState` | `chains/phoenix-trade.mjs` | **Fork-proven**: builder fee 5 bps paid on each fill (`docs/proof/phoenix-fork.json`); mainnet builder **BLOCKED** (Nick registers a funded trader) |
| **Jupiter token list** (logos) | Every meme and subject logo in Autopilot comes from Jupiter's verified token search (`lite-api.jup.ag/tokens/v2/search`) | `grant-desk.mjs` `iconFor` | **Live** |
| **xStocks** | Every Jupiter-verified xStock (1,524; Backed `Xs…` mints, look-alikes dropped) with icon, price, liquidity and a link to its Phoenix perp; the mint-pinned trading book with NYSE-hours warnings | `desk/main/markets-live.mjs`, `xstocks.mjs`, `components/PhoenixBook.jsx` | **Live** |
| **Phoenix Perps** (on-chain order book) | All 110 markets with live L2 books in Markets → Order book. **Trading:** register (Phoenix's no-referral `build-register-ixs` → `send-register-ixs`, Phoenix co-signs as onboarder), deposit USDC via Ember, market / limit / post-only orders, reduce-only close from a fresh snapshot, withdraw; the desk ticket builds the order for `PHOENIX_AUTHORITY`, simulates it on mainnet and hands it to that wallet unsigned; `prove.mjs --phoenix` runs the whole round trip | `chains/phoenix-trade.mjs`, `markets-live.mjs`, `components/PhoenixBook.jsx`, `tools/mainnet/{prove,phoenix-sim}.mjs`, `tools/phoenix-fork/` | **Simulated on mainnet 8/8** (`docs/proof/phoenix-sim.json`), live test 4/4; **fork-proven 10/10** (register, deposit, open, reduce-only close, withdraw, Flight; `docs/proof/phoenix-fork.json`); real fills **BLOCKED** until Nick funds the wallet (`go.sh`) |
| **Mainnet deploy** (grant program) | `tools/mainnet/deploy-grant.sh` (opt-in flags, declare_id check, buffer cleanup, upgrade authority handed to Nick); `go.sh` runs deploy + every venue + sweep | `tools/mainnet/*` | **Rehearsed on the fork** (the deploy itself, then the e2e suites on that program); mainnet **BLOCKED** on Nick's funds |
| **Pyth** | Price of a prediction market's subject (SOL/BTC/ETH) read straight from Pyth's sponsored on-chain `PriceUpdateV2` accounts (owner, feed id and age checked); the agent's `markets` tool shows it next to the strike | `desk/main/pyth.mjs`, `grant-desk.mjs` | **Live** (mainnet RPC, no key). Hermes: **BLOCKED** (`PYTH_API_KEY`, HTTP 401) |

## Agent tech

| Tech | Use | Files | Proof |
|---|---|---|---|
| **Claude Haiku** (`claude-haiku-5-5`, Anthropic API, tool use) | Autopilot: trades alone inside the grant, by chat and on ticks, with visible tool calls | `grant-agent.mjs`, `llm.mjs` | **Proven**: `grant.desk.e2e` |
| **MCP server** (`@modelcontextprotocol/sdk` 1.32.2, stdio) | Any agent (Claude Code, Desktop, Cursor) gets `grant_status`, `markets`, `open_trade`, `close_trade`, `activity_log`, bounded by the same on-chain grant | `desk/main/mcp.mjs`, `/grant/tool` | **Proven**: `grant.desk.e2e` connects a real MCP client, buys, is refused over the cap, closes |
| **Signed agent activity log** | On-chain memo per attempt, signed by the agent key, with the reason hash; receipts persist with the full reason | `agent-trader.mjs`, `grant-desk.mjs` | **Proven** |
| **Hardware approval** (pad decodes, then signs) | The owner's grant and revoke are clear-signed on the ESP32 with a 3.8 s hold | `firmware/xorrpad/logic/{solana,session-sign}.h` | **Proven** (native firmware signer in the fork e2e; 308/308 native tests) |
| **Solana Agent Kit** (sendaifun, npm `solana-agent-kit` 2.0.10) | **Not used**: its actions sign with a raw keypair wallet, which is exactly what the grant exists to avoid, and its swap tools duplicate ours. Our MCP server is the bridge for any agent framework | — | Repo checked: github.com/sendaifun/solana-agent-kit |
| **x402** (pay-per-call; Solana support exists) | **Not used**: nothing in xorrpad charges per call today; adding a payment wall to the MCP or Actions endpoints would be decoration | — | — |

## Event sponsors (hackathons.solana.com, read 2026-11-28)

| Sponsor | Fit | Status |
|---|---|---|
| **Spark: Best use of the pm-AMM by PREDICT** | The Predict layer and Autopilot's prediction trades are pm-AMM | **Proven** on fork; traction **BLOCKED** (devnet SOL, real users) |
| **OrbitFlare: free RPC for participants** | Every RPC URL is configurable (`SOLANA_RPC`, `PMAMM_RPC`, `PYTH_RPC`) | **BLOCKED**: sign-up opens when the hackathon starts (Dec 1); mention it in the submission if used |
| **Solana Foundation (main track)** | — | — |
