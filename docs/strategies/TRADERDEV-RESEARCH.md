# trader.dev research: Solana-ecosystem strategies, re-expressed and re-validated by XORR

Researched 2026-12-07 through trader.dev's MCP server (`https://mcp.trader.dev/mcp`), authenticated with
`TRADERDEV_API_KEY` from `xorrpad/.env`. The key was never printed or committed.

## Method

- **Search:** `search_strategies` for SOLUSDT, 1000BONKUSDT, WIFUSDT, JTOUSDT, JUPUSDT, RAYDIUMUSDT and ORCAUSDT, sorted
  by Sharpe and by drawdown, with at least 30 trades.
- **Read:** `get_strategy` for seven candidates, chosen for diverse, describable logic and for being runnable on spot.
- **Terms checked:**
  - All seven are `visibility: "public"`, and none is a fork.
  - trader.dev's own flow invites forking public strategies.
  - We re-implement the *idea* with the author's published parameters, credit the strategy and link its backtest.
  - We do **not** redistribute the Pine source: no source text is in this repo, the strategy files or the report.
  - Authors are shown as "a trader.dev user" because trader.dev's API returns no public username for them.

## The top public strategies (trader.dev's own numbers, Bybit perp data, ≥ 30 trades)

| Pair | Strategy | TF (min) | Net | Sharpe | Max DD | Trades | Win | Link |
|---|---|---|---|---|---|---|---|---|
| SOLUSDT | audit SOL G87E mutually exclusive verification | 60 | 209.2% | 25.13 | 1.2% | 2010 | 66.0% | [backtest](https://mcp-api.trader.dev/backtest/01M8TFEPYYPEWYVSXQX03VJ86Q) |
| SOLUSDT | audit OOS 12m rerun · SAHM kit SOLUSDT P2 | 60 | 847.8% | 24.73 | 1.0% | 8081 | 66.8% | [backtest](https://mcp-api.trader.dev/backtest/01M8TFESGDH4PJX0AHP5D7K1VK) |
| 1000BONKUSDT | ALT-bot A068 VolGate 1000BONK | 15 | 17.5% | 12.79 | 1.6% | 137 | 75.9% | [backtest](https://mcp-api.trader.dev/backtest/01M48EN9087TMC7FHC7B2QZKM3) |
| 1000BONKUSDT | G87E · BONK 4h baseline | 240 | 1082.2% | 7.27 | 14.6% | 364 | 58.8% | [backtest](https://mcp-api.trader.dev/backtest/01M3EQ69T3XTSBV58T1D6XRVXC) |
| 1000BONKUSDT | EMA9+VWAP sens SMA120 ADX20 BONK 1h | 60 | 218.7% | 4.71 | 3.0% | 1008 | 85.2% | (search result) |
| WIFUSDT | ALT-bot A071 VolGate WIF | 15 | 14.8% | 13.83 | 1.9% | 166 | 77.1% | [backtest](https://mcp-api.trader.dev/backtest/01M48F9ZSATWT5FWVZ8F64CNGT) |
| WIFUSDT | Quant Master WIF 1H | 60 | 99.9% | 6.86 | 11.9% | 457 | 57.5% | [backtest](https://mcp-api.trader.dev/backtest/01M3XXR1GFNWEGFC2M85Q96RRE) |
| JTOUSDT | BRK | 120 | 66.3% | 6.51 | 1.8% | 189 | 88.9% | [backtest](https://mcp-api.trader.dev/backtest/01M3NRZP8J3B8ZYJH8W0RVY6YW) |
| JTOUSDT | Audit Vanta JTO 1h late | 60 | 793.3% | 4.33 | 19.2% | 755 | 60.8% | [backtest](https://mcp-api.trader.dev/backtest/01M0QCQR520V25RZ7ZQBP26G22) |
| JUPUSDT | Quant Master JUP Tuned | 60 | 126.2% | 6.12 | 9.0% | 416 | 51.0% | [backtest](https://mcp-api.trader.dev/backtest/01M3Y95FVX0H7HBX0D0D80NGVD) |
| JUPUSDT | BRK | 120 | 78.9% | 3.08 | 2.3% | 186 | 84.9% | [backtest](https://mcp-api.trader.dev/backtest/01M3NRQKTM7P77QRD4MACBR3AM) |
| RAYDIUMUSDT | B Donchian20 Breakout LO EMA200 | 240 | 97.5% | 0.84 | 41.9% | 86 | 47.7% | [backtest](https://mcp-api.trader.dev/backtest/01M3BQA5M61BS0EDS70D1VTV2Y) |
| ORCAUSDT | LC research btw_transfer15 | 15 | 0.8% | 0.80 | 0.9% | 304 | 71.7% | [backtest](https://mcp-api.trader.dev/backtest/01M4FJH90DQBB51AEJ29P472J4) |

**Why we distrust the headline Sharpes.**
- Ratios of 13 to 25 over hundreds of trades are far outside what live trading shows.
- The top SOL, BONK and WIF strategies share one pattern. They enter on almost every bar and exit with a 0.1 to 0.3 ×
  ATR trailing stop under `process_orders_on_close`.
- That pattern lets a backtest take intrabar moves a live order could not fill.

## What each one does, how we re-expressed it, and what our test said

**Engine** ([`tools/train/validate-traderdev.mjs`](../../tools/train/validate-traderdev.mjs)), the same test as our own
trainer:
- **Rules:** the desk's own families ([`desk/main/trained-rules.mjs`](../../desk/main/trained-rules.mjs)), with the
  **author's parameters, not refit**.
- **Data:** Binance spot 1 h, 2024-12-07 → 2026-12-07, with the out-of-sample split on 2026-05-02.
- **Fills and costs:** next-bar-open fills, 20 bps round trip, flat $1,000 a trade.
- **Survival gates:** out-of-sample return > 0, Sharpe ≥ 0.30, ≥ 20 trades, max drawdown ≤ 25%, positive at double cost,
  and positive on another Solana-ecosystem asset.

| trader.dev strategy | Logic, in our words | Our rule | Changes | Out of sample (ours) | Verdict |
|---|---|---|---|---|---|
| QR-T ConnorsV3 (JTO, 1h) | RSI(2) < 2 above the 200 SMA (ATR% > 0.4); exit on a close above the 5 SMA; 3 ATR stop | `connors:2:2:200:5` | stop and ATR gate dropped | −3.58%, Sharpe −0.38, 20 trades | rejected: negative, and negative at double cost |
| Quant Master WIF 1H | under VWMA(25) by 0.45 sd with RSI(2) ≤ 18, inside a Hurst/OU mean-reverting regime; 0.25 ATR trail | `zrev:25:0.45:18` | regime gate and trail dropped; exit at the mean | −24.2%, Sharpe −0.65, 197 trades, DD 52% | rejected |
| Quant Master JUP Tuned | same engine, 0.6 sd, RSI(2) ≤ 14 | `zrev:25:0.6:14` | same | −4.4%, Sharpe −0.11, 158 trades | rejected |
| Meme OU-Connors v8 (BONK, 1h) | under VWMA(50) by 0.8 sd, RSI(2) ≤ 12, above EMA 200, in an OU regime; 0.1 ATR trail | `zrev:50:0.8:12` | EMA, regime and stops dropped | −101%, Sharpe −2.68 | rejected |
| EMA9+VWAP SMA120 ADX20 (BONK, 1h) | EMA 9 crosses VWAP with SMA 120 and ADX > 20; 0.3 ATR trail, 3 ATR stop | `vwapx:9:120:20` | long only; UTC-day VWAP; exit on the cross back | **+4.73%**, Sharpe 0.25, 57 trades, DD 22% | rejected: Sharpe under 0.30, −6.7% at double cost |
| BRK (JTO, 2h) | close above the prior 10-bar high, above EMA 200, with volume; 2 ATR stop, 0.2 ATR trail, 6-bar time stop | `brk:10:200:6` | on 1 h bars; exit under the prior 6-bar low | −40.4%, Sharpe −0.79 | rejected |
| G87E (SOL, 1h) | long while the close is above its close 3, 12 or 30 bars ago (short otherwise); 0.5 ATR stop, 0.1 ATR trail, max 2 bars | `mom:3:12:30` | long only; held while the condition holds | −93.8%, Sharpe −3.01, 408 trades | rejected: the original's edge is the 0.1 ATR trail, which a bar-close engine cannot fill |

**Result: 0 of 7 survived, so none ships as a runnable strategy.** The full numbers are in
[`strategies/traderdev/report-traderdev.json`](../../strategies/traderdev/report-traderdev.json): in-sample, out of
sample, double cost and each other asset.

## What this means, and what would change it

- **Re-expressing these strategies changes them.**
  - Each port drops what xorrpad's stateless bar-close rules cannot express: ATR trailing stops, time stops, and the
    Hurst/OU regime gates.
  - The EMA9 + VWAP port came closest. Positive out of sample but thin, it is the one worth a second look once the desk
    supports a stateful trailing stop.
- **Running them more faithfully needs** stateful exits in the desk's bot runner (trailing stop, time stop), and those
  exits in the trainer. Then each strategy should be re-tested with the same gates.
- **trader.dev's own engine is not this test.** Its parity engine fills orders when bars close, and its trailing stops
  get intrabar fills. Our test is next-bar-open fills with 20 bps of cost.
