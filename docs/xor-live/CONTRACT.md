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
  "pos": null,                              // or { "sym": "QBTC", "usd": 5, "pnl": "+4.2%", "via": "badge", "sig": "<base58>" }
  "src": "Data by CoinGecko"
}
```

## GET /api/call/:id

`{ id, at, pool, mint, symbol, decimals, usd, reason, conviction, trigger, priceUsd, quoteMint, dex, expiresAt, state, deep }`.
404 when unknown, 410 when expired. `deep` is the scout's full record for that pool (checks, candles, route, mint).

## POST /api/fills (bearer `XOR_FILL_TOKEN`)

`{ callId, via: "badge" | "pad", network: "mainnet" | "fork" | "sim", signature, outAmount?, usd? }` → the agent opens a
position at the price of that moment and grades it live from the CoinGecko trade stream.

## Others

- `GET /api/live`: the whole state (scan, watched pools with their live flow, calls, positions, the agent log with tool calls).
- `GET /api/stream`: server-sent events `scan`, `trade` (throttled), `agent`, `call`, `fill`, `position`.
- `POST /api/look` (bearer): scan and decide now (the pad's TAIL key).
- `POST /api/ask {text}`: ask XOR; it answers with tools (rate-limited).
- `GET /api/voice/:callId`: the call spoken by Deepgram Aura (audio/mpeg).
