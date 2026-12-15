# XOR Live: the contract between the agent, the badge and the pad

XOR Live (`apps/xor-live`) is the hosted XOR agent. It reads CoinGecko (Analyst plan): REST for the long-tail scan and
the CoinGecko WebSocket (`OnchainTrade`, channel G2) for every live trade on the pools it watches. Claude Haiku decides,
with every tool call kept. The xorrpad desk and the Breakpoint badge are two clients of the same agent.

Local: `http://127.0.0.1:8790`. Hosted: `https://xor-live.201-18-198-162.sslip.io`. Inside the VPS docker network the
badge server reaches it as `http://xor-live:8080`.

## GET /api/badge (for the badge; small, 32-bit-safe)

```json
{
  "v": 1, "at": 1797314612,
  "state": "watching",                    // "scanning" | "watching" | "call" | "filled"
  "note": "40 pools read · 3 survive · 5 live",           // <= 48 chars
  "call": {                                // null when there is no open call
    "id": "c7f3a1", "sym": "QBTC", "mint": "<base58>", "dec": 6,
    "usd": 5, "why": "Buyers 3 to 1 in the last minute, 4% off the 24 h high, deep pool.",   // <= 110 chars
    "px": "0.0001658", "conv": 3, "trig": "live",   // "scan" | "live"
    "age": 12, "exp": 540                           // seconds since the call, seconds left
  },
  "tapeSym": "QBTC",                        // the pool the tape is from (the call's, else the hottest watched)
  "tape": [ { "s": "b", "usd": "14", "age": 3, "who": "7Upn" } ],   // newest first, <= 8; s = "b" buy | "s" sell
  "flow": { "b": 12, "s": 4, "busd": "1.2k", "susd": "300", "chg": "+2.1%" },  // last 60 s on tapeSym
  "pos": null,                              // or { "sym": "QBTC", "usd": 5, "pnl": "+4.2%", "via": "badge", "sig": "<base58>", "mint": "<base58>", "callId": "c7f3a1" }
  "src": "Data by CoinGecko",
  "record": {                               // XOR's record, one row per call, newest first
    "n": 1, "wins": 1, "losses": 0,          // finished rows only
    "pnlPct": 2.88,                          // AVERAGE pnl of the finished rows, percent; null when none
    "last": [ { "sym": "BASILISK", "result": "win", "pnlPct": 2.88, "ago": 6224 } ]   // <= 5; result win | loss | flat | open
  },
  "handoff": null                           // or { "id": "f63d5869", "side": "buy", "sym": "BONK", "mint": "<base58>", "usd": 10, "note": "from the xorrpad", "at": 1797328041, "from": "xorrpad" }
}
```

How a call is graded: a call that was taken and then sold uses the sell's dollars against the buy's (realized). Any
other call is graded 30 minutes after it was made, taken or not, from CoinGecko's on-chain minute candles for that
token (entry = the minute of the call, exit = 30 minutes later). Within ±1% is flat. A call with no trades in those
30 minutes is left out, not counted as flat. Until then the row is `open` (with the live pnl if a position is open).

## GET /api/call/:id

`{ id, at, pool, mint, symbol, decimals, usd, reason, conviction, trigger, priceUsd, quoteMint, dex, expiresAt, state, deep }`.
404 when unknown, 410 when expired. `deep` is the scout's full record for that pool (checks, candles, route, mint).

## POST /api/fills (bearer `XOR_FILL_TOKEN`)

`{ callId, via: "badge" | "pad", network: "mainnet" | "fork" | "sim", signature, outAmount?, usd?, side?: "buy" | "sell" }`.
A buy (the default) opens a position at the price of that moment, graded live from the CoinGecko trade stream. A sell
closes that call's open position: realized pnl is `usd` (dollars the sell returned) against the dollars the buy paid,
or the last live price when `usd` is missing (`realizedFrom` says which). 400 when there is no open position to close.

## Pad → badge handoff (bearer `XOR_FILL_TOKEN`)

- `POST /api/handoff { side: "buy" | "sell", sym, mint, usd, note? }` → `{ id }`. `usd` is a whole number 1–100; `mint` must
  be a base58 address of 32 bytes. Kept in memory for 10 minutes. The xorrpad's voice agent sends it with `send_to_badge`.
- `GET /api/badge` → `handoff`: the latest one that hasn't expired or been marked done.
- `POST /api/handoff/:id/done` → `{ ok: true }` once the badge has taken it (404 when unknown).

## GET /api/trending

CoinGecko's on-chain trending Solana pools (1 h), as tradeable tokens: the side that isn't SOL or USDC, at most 10,
cached 60 s. 502 with the error when CoinGecko fails; nothing is filled in.

```json
{ "at": "2026-12-15T09:45:53.720Z", "source": "Data by CoinGecko (on-chain trending pools, Solana, 1 h)",
  "pools": [ { "sym": "TWO", "name": "TWO / SOL", "mint": "<base58>", "priceUsd": 0.0048363, "change24h": 160.98,
               "volume24h": 2287065, "liquidityUsd": 194748, "pool": "<base58>" } ] }
```

`change24h` is null for a token on the quote side of its pool (CoinGecko's change is the base token's).

## Strategies and backtests

- `GET /api/strategies` → `{ strategies: [ { name, about } ] }`: the desk's book (`desk/main/strategies.mjs`).
- `POST /api/backtest { symbol, strategy?: "all" | <name>, days?: 1–90 (30) }`. Symbols: SOL, BTC, ETH, JUP, TSLA, NVDA,
  AAPL, GOOGL, COIN, MSTR, SPY, QQQ (`TSLAx` means TSLA). It runs the desk's own engine (`desk/main/backtest.mjs`) on hourly
  GeckoTerminal pool history with Phoenix's current taker fee on both legs, one strategy after another, and caches
  each answer for 10 minutes. Past 150 s it answers 504 and keeps running; asking again returns the finished run.

```json
{ "symbol": "SOL", "days": 30, "from": 1794733200, "to": 1797325200, "source": "GeckoTerminal · SOL / USDC · Orca",
  "venue": "phoenix (current taker fee on both legs)", "resolution": "1h",
  "results": [ { "strategy": "volume_thrust", "returnPct": 0, "winRate": 62.5, "trades": 8, "maxDrawdownPct": 0.48 },
               { "strategy": "mr_band_fade", "returnPct": -1.65, "winRate": 14.29, "trades": 7, "maxDrawdownPct": 1.65 } ],
  "warnings": [ "BTC gate: History unavailable: GeckoTerminal: HTTP 401 while paging older history; coverage is partial." ] }
```

`returnPct` is on the engine's $10,000 account with $1,000 trades, so small moves round to 0. `winRate` is a percentage
(null with no trades). The gated strategies need 200 days of BTC history; when GeckoTerminal won't page that far
back, the warnings say so and those strategies take no trades.

## Others

- `GET /api/ledger?limit=50` (max 500): every decision since launch, newest first, from an append-only file:
  `{ since, decisions, call, pass, error, skipped, rows: [ { id, at, trigger, kind, symbol, reason, model, tools } ] }`.
  `/api/live` carries the same counts as `ledger`.
- `GET /api/live`: the whole state (scan, watched pools with their live flow, calls, positions, the agent log with tool calls).
- `GET /api/stream`: server-sent events `scan`, `trade` (throttled), `agent`, `call`, `fill`, `position`.
- `POST /api/look` (bearer): scan and decide now (the pad's TAIL key).
- `POST /api/ask {text}`: ask XOR; it answers with tools (rate-limited).
- `GET /api/voice/:callId`: the call spoken by Deepgram Aura (audio/mpeg).
