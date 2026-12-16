# Our own strategies: the first XORR's book, and what XORR trained in December 2026

Every strategy below is a `xorrpad.strategy/v1` file in [`strategies/`](../strategies). Each one carries:
- a SHA-256 of its body;
- its source and attribution;
- its measured numbers. Out-of-sample is labelled as such, and a `null` stays `null`.

The desk seeds its Strategy library (Autopilot tab) from these files on start. `POST /strategies/run` on a runnable file
looks once at the latest closed hourly bar and, if the rule fires, raises one gated decision that waits for ✓ on the pad.
To run a strategy continuously, attach it to a bot (below). How each one is run and proven: [hardware-dec16/SIGNALS.md](hardware-dec16/SIGNALS.md).

**These are backtests, not a track record.** The first XORR traded on paper only.

## 1. The first XORR's walk-forward survivors (10 of 313)

**Source:** `xorr-solana/server/src/strategies/library.json`, the committed export of the first XORR's research book.

**Gauntlet**, per strategy:
- an in-sample and an out-of-sample split;
- a five-point parameter sweep;
- a double-commission stress test;
- a cross-asset check.

**Data:** 20-asset universe, 1 h bars, 4,000 bars, $1,000 sizing.

**Import:** `node tools/train/import-xorr-book.mjs <library.json> strategies/xorr`.

| Strategy | Family | Portfolio out of sample | Sharpe | Trades | Double cost |
|---|---|---|---|---|---|
| b200_sess_8 | Breadth-200 | +2.50% | 0.934 | 47 | +1.93% |
| liq_squeeze_break_perp | Liquidation Flow | +2.48% | 0.840 | 107 | +1.17% |
| b200_compress_8 | Breadth-200 | +0.52% | 0.654 | 33 | +0.12% |
| b100_volume_5 | Breadth-100 | +1.31% | 0.623 | 20 | +1.07% |
| b200_sess_4 | Breadth-200 | +0.68% | 0.580 | 50 | +0.08% |
| liq_absorption | Liquidation Flow | +0.69% | 0.376 | 80 | −0.27% |
| b200_compress_9 | Breadth-200 | +0.53% | 0.261 | 99 | −0.66% |
| b200_sess_2 | Breadth-200 | +0.52% | 0.199 | 44 | −0.01% |
| b100_geom_4 | Breadth-100 | +0.19% | 0.098 | 27 | −0.13% |
| b200_vwap_6 | Breadth-200 | +0.09% | 0.053 | 36 | −0.34% |

These numbers are as the book recorded them; nothing was re-scored.

**The double-cost column:** the book marks all ten as survivors, yet five are negative there. The book's survival test
read double-cost *expectancy* together with the other tests. The files keep both expectancy and return.

**Not run on this desk:** these ten are `kind: "reference"`. Their logic lives in the first XORR's Python engine
(`backend/strategies/breadth100.py`, `breadth100b.py`, `liq_perf_v2.py`). Porting them to the desk is follow-up work.

**Agent roster:** the first XORR's six agent kinds (dca, grid, momentum, rebalance, yield, risk) are `bot:<kind>` files.
The desk runs them as bots (`attach_strategy`, then `start_bot`), checked on every scheduler pass. With a grant open, a bot
trades inside the grant. With no grant (none is deployed on mainnet), a spot bot runs in **signal mode**: each fire is a
CALL on the pad (YES takes it through the same gate and router as the BUY/SELL keys, NO passes), or the session Autopilot
trades it inside its own limits. These six are simple rules (a recurring buy, a ladder around the remembered entry, a ±2%
24 h move, a drift back to target weights, idle USDC above a buffer deployed, a stop below the remembered entry); they
carry no backtest of their own.

## 2. Trained by XORR, Dec 2026

**Trainer:** [`tools/train/`](../tools/train). It searches the rule families the desk can run, from
[`desk/main/trained-rules.mjs`](../desk/main/trained-rules.mjs). The rules are `rsi:<len>:<buy>:<sell>`,
`ema:<len>:<stretch%>` and `donchian:<len>:<exitLen>`, and the same code is what the desk executes.

**Data:** Binance spot 1 h klines, 2024-12-07 → 2026-12-07, 17,519 bars per asset.

**Contract**, after the first XORR's research loop:
- **Split:** the first 70% of bars is in-sample and the last 30% out-of-sample. The split falls on 2026-05-02.
- **Sweep:** it is handed only the in-sample slice. The test bars are absent from it, not just ignored.
- **Fills:** the next bar's open.
- **Costs:** 10 bps a side, which is 20 bps a round trip.
- **Sizing:** flat $1,000 a trade.
- **Selection:** a single out-of-sample run, once and unchanged.

### Run 1: single asset (SOL, BTC, ETH separately). 0 of 9 survived

Gates: out-of-sample return > 0, Sharpe ≥ 0.30, ≥ 20 trades, max drawdown ≤ 25%, positive at double cost, and positive
out of sample on another asset.

| Asset | Best in-sample setting | Out of sample | Why rejected |
|---|---|---|---|
| SOL | `donchian:168:12` | +19.69%, Sharpe 1.36 | only 15 trades |
| SOL | `ema:48:6` | +4.63%, Sharpe 0.26 | Sharpe and only 9 trades |
| SOL | `rsi:7:20:70` | −16.9% | negative |
| BTC | `rsi:21:35:70`, `ema:168:3` | −36.3%, −27.2% | negative |
| ETH | `ema:48:4` | −12.3% | negative |
| ETH | `donchian:336:12` | +11.47%, Sharpe 1.05 | only 6 trades |

None of these settings was promoted after the fact. The full report is in
[`strategies/trained/report-single.json`](../strategies/trained/report-single.json).

### Run 2: portfolio mode, declared before running. 1 of 3 survived

**Why a portfolio:** the first XORR judged its book on a portfolio because a selective rule fires too rarely on one chart
to be measured.

**Universe:** SOL, BTC, ETH, JUP, BONK, WIF, RAY, JTO, PYTH.

**Gates:**
- in-sample: ≥ 60 pooled trades;
- out of sample: pooled return > 0, pooled Sharpe ≥ 0.30, ≥ 30 pooled trades, pooled max drawdown ≤ 25%;
- positive at double cost;
- positive on at least half the assets.

| Family | Setting | In-sample | Out of sample | Double cost | Assets positive | Verdict |
|---|---|---|---|---|---|---|
| rsi | **`rsi:21:25:50`** | +12.53%, Sharpe 0.40, 158 trades | **+7.76%, Sharpe 0.69, 73 trades, max DD 8.0%, 67% wins** | +6.13% | 7 of 9 | **survives** |
| ema | `ema:12:8` | +13.49%, Sharpe 0.57 | +1.02%, Sharpe 0.18, 14 trades | +0.71% | 5 of 9 | rejected |
| donchian | none | no setting reached 60 in-sample trades with a positive return | — | — | — | rejected |

**What the survivor is:** buy when RSI(21) closes under 25 and sell when it closes back over 50. It is a Solana-ecosystem
mean reversion.

**Out-of-sample return by asset:**

| Asset | Return | Asset | Return |
|---|---|---|---|
| WIF | +31.5% | PYTH | +6.6% |
| BONK | +22.6% | RAY | +6.0% |
| JTO | +17.5% | SOL | +2.5% |
| JUP | +8.8% | ETH | −6.0% |
| | | BTC | −19.7% |

**On the desk:** it ships as three runnable files (SOL, BTC, ETH, the assets whose hourly candles the desk reads). The
per-asset numbers above are in each file. It is an hourly rule, so a bot on it acts at most once per closed hour. The
portfolio result above comes mostly from the long-tail assets: of the three assets the desk runs it on, only SOL was
positive out of sample (+2.5%); BTC (−19.7%) and ETH (−6.0%) were not. The full report is in
[`strategies/trained/report-portfolio.json`](../strategies/trained/report-portfolio.json).

### Reproduce

```bash
node tools/train/train.mjs /tmp/xorr-train/cache /tmp/xorr-train/out 730            # single asset
node tools/train/train-portfolio.mjs /tmp/xorr-train/cache /tmp/xorr-train/out 730  # portfolio
```

Fresh candles move the window, so expect a re-run on a later day to differ.

## 3. Short-term calls, and the recording profile

The CALL page's live calls come from two simple rules in [`desk/main/strategy-calls.mjs`](../desk/main/strategy-calls.mjs),
on CoinGecko's live prices: **Momentum** (a move of 0.25% in 5 min that breaks the prior hour's range) and **Fade** (2.2
standard deviations from the 20-bar mean of 5-minute bars, no longer extending), for SOL, BTC and ETH. Replayed on
CoinGecko's 24 hours to Dec 15, 2026 21:00 UTC they fired 62 times (SOL 23, BTC 22, ETH 17), about 2.6 an hour. They are market-state signals,
not backtested strategies, and the pad says so by naming the rule and its numbers.

`XORR_SIGNALS_PROFILE=recording` runs the same two rules on the shortest real timeframe: 1-minute candles of each asset's
deepest Solana pool (CoinGecko on-chain OHLCV), for SOL, BTC, ETH and JUP, with a 0.08% move over 3 min past the prior
10 minutes' range, z ≥ 1.8 over 20 one-minute bars, a 3-minute cooldown per asset and rule, and a 60 s call. It exists
so a film shows a real call every one to three minutes. The thresholds were tuned for that cadence on recorded candles
(`desk/test/fixtures/coingecko-minute`), not for profit: **it has no measured edge**, and every call it makes is
labelled "recording profile" on the pad.

## 4. Pine Script

The first XORR's `lab/pine/` holds 148 Pine scripts that its research loop *wrote*, one per lab idea, for TradingView.
It exports Python to Pine; it does not run Pine. It therefore cannot run trader.dev's Pine strategies on this desk.
Those stay stored and attributed, not run ([TRADER-DEV-MCP.md](venues/TRADER-DEV-MCP.md)).
