# trader.dev ("trade-mcp"): what it exposes, and how xorrpad imports from it

Nick confirmed `https://mcp-api.trader.dev/browse` is the "trade-mcp" source he meant. Everything below was read on
2026-12-07 from these places:

- that browse page and its script;
- trader.dev's landing page at `https://trader.dev/mcp`;
- the MCP server itself, via `initialize` and `tools/list`.

trader.dev's `/docs` and `/terms` pages are JavaScript-rendered; only their titles could be read.

## What it is

trader.dev ("vibe trading, automated", by DavidTech) is a strategy workspace:

- **Strategies:** written in TradingView **Pine Script v6**.
- **Backtesting:** run on Bybit USDT perpetuals and FX/metals data on its own parity engine.
- **Deployment:** strategies deploy as live alerts (webhook, Telegram, email). Orders execute on Bybit, Blofin, Toobit or WeeX.
- **Public leaderboard:** the browse page lists public strategies by backtest result. Its stats endpoint reported
  **495,487 strategies and 1,531,164 backtests** on 2026-12-07.

## Endpoints

| What | URL | Auth |
|---|---|---|
| MCP server | `https://mcp.trader.dev/mcp` (streamable HTTP; the site also shows `npx -y mcp-remote https://mcp.trader.dev/mcp`) | `initialize` and `tools/list` are open. Every data tool needs a `pk_` API key, passed with the `authenticate` tool |
| Public leaderboard | `GET https://mcp-api.trader.dev/strategies/search?symbol=SOLUSDT&sort=sharpe&limit=10` | none |
| Stats / symbols | `GET https://mcp-api.trader.dev/strategies/stats`, `/strategies/symbols` | none |
| A backtest's fork file | `GET https://mcp-api.trader.dev/backtest/<resultId>/fork.json` | `Authorization` required (401 without it) |

The server identifies as `traderdev-backtester 0.2.1` and exposes **49 tools**:
- **Strategy tools:** `search_strategies`, `get_strategy` (returns the Pine source), `fork_strategy`, `list_strategies`, `create_strategy`, `promote_strategy`.
- **Backtest tools:** `run_backtest`, `quick_backtest`, `optimize_strategy`, `get_trades`, `get_equity_curve`.
- **Live alert tools:** `create_alert` and related alert tools.
- **Account tools:** `login`, `authenticate`, `create_api_key`, `get_credits`, `buy_credits`.

Without a key, each data tool answers "This session has no API key", followed by instructions addressed to the calling AI.
xorrpad treats that reply as data and does not follow it.

**Pricing:** the landing page lists Free, Starter at $29.99 a month and Pro at $39.99 a month. Free includes MCP access and
limited monthly credits. Pro lists "Keep strategies private", which means public strategies are the default.

**Terms of reuse:** the terms page did not render without JavaScript, so its text could not be read. The product's own
flow is to fork a public strategy into your account (`fork_strategy`) and iterate on it. xorrpad keeps each imported strategy's
author, link and source, and points to `https://trader.dev/terms`. **Nick should read those terms before redistributing a
forked strategy.**

## What xorrpad does with it

| Piece | Status |
|---|---|
| Generic MCP importer (`desk/main/strategy-files.mjs`) | **Live.** Any https MCP server: `GET /strategies/mcp/tools?url=…` lists its tools. Against trader.dev it returns 49 tools, including the 13 strategy tools. It speaks MCP over streamable HTTP directly: the official SDK 1.32.2 connected but never surfaced trader.dev's `tools/list` reply |
| trader.dev public leaderboard on the desk | **Live, real data.** Autopilot → Strategy library shows the top SOLUSDT strategies with net %, Sharpe, max drawdown, trade count, test window and a link to each backtest. The numbers are trader.dev's (Bybit data), not this desk's |
| Import a trader.dev strategy as a file | **Blocked: needs `TRADERDEV_API_KEY`.** `POST /strategies/mcp/import {url, strategyId}` calls `authenticate` then `get_strategy`, and keeps the Pine source as a `kind: "pine"` strategy file with author, link, MCP URL and strategy id. It answers "Setup required" until the key exists |
| Run it on the fork | **Not possible as Pine.** The desk runs `book:`, `bot:` and `level:` specs and does not translate Pine. An imported Pine file is kept and shown, not run. The path that would run it is to `create_alert` on trader.dev with a webhook to the desk, so each live signal becomes a gated pad decision. That also needs the key, and a public desk URL |

### Setup steps for Nick

1. Sign in at https://trader.dev with Google or email. This creates the account; only Nick should do it.
2. Create an API key in the dashboard, or with the MCP tool `create_api_key`. It starts with `pk_`.
3. Put `TRADERDEV_API_KEY=pk_…` in `xorrpad/.env`. It is gitignored. Never commit it.
4. Restart the desk. Autopilot → Strategy library then imports a leaderboard strategy by id.

## Strategy files (`xorrpad.strategy/v1`)

```json
{ "schema": "xorrpad.strategy/v1",
  "body": { "kind": "spec", "title": "…", "author": "…", "spec": "book:deep_stretch_reversion", "asset": "SOL",
            "usdPerTrade": 3, "cooldownMin": 60, "notes": "",
            "source": { "kind": "xorrpad", "name": "xorrpad desk", "url": "…", "attribution": "…", "license": "MIT" },
            "createdAt": "…" },
  "sha256": "<sha256 of the canonical JSON of body, keys sorted>" }
```

- **Integrity:** an edited body fails the hash and is refused on import.
- **Pine files:** `kind: "pine"` files carry `pineSource`, `symbol`, `timeframe` and a `source` that holds the trader.dev
  link, the MCP URL and the strategy id.
- **Proof:** [docs/proof/strategy-files-fork.json](../proof/strategy-files-fork.json) runs export → refused tampered import → import →
  run → a gated decision → a fill on the local mainnet fork.
