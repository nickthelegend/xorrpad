# xorrpad: submission films (beat sheets, not rendered)

Two cuts, as the event asks: a **pitch ≤ 3:00** and a **technical walkthrough ≤ 5:00**.

Rules both follow (from Nick's film notes): the live product within the first 15 s and no title
cards; open on the landing and sell from it; the whole workflow on screen, full-width app, no tight
zooms (≤ 1.35, measured); every transaction visibly signed (the pad hold) and then shown on the
explorer; one honest competitor beat; one small honesty note, not provenance chips on every scene;
narration in local Chatterbox; the pad's own earcons as sound effects; no caption boxes; nothing
text-edited (redactions are visible boxes).

Recording rig: `tools/localfork/start.sh` → `node tools/localfork/demo.mjs` → XOR Desktop
`#autopilot` at 1440 × 900, the site on :8717, Solana Explorer with `?cluster=custom` on the fork RPC.
The fork is what makes every fill real without Nick's money; it is said once, at the end.

## Pitch (≤ 3:00)

| Time | Beat | On screen | Proof |
|---|---|---|---|
| 0:00–0:12 | "Every trading agent asks you to babysit it or trust it with your keys." | The xorrpad landing (site/), scrolling from the hero pad to the keys | — |
| 0:12–0:30 | "xorrpad: a trading pad for Solana, and an agent that trades by itself inside limits the chain enforces." | XOR Desktop → Autopilot, New grant: tick Bonk and "SOL above 80 in 1h", $3 per trade, $8 total, 1 hour | Real BONK / SOL / USDC logos, live fork catalog |
| 0:30–0:50 | Sign once, on the pad | Sign on pad → the pad's screen pages through "XORR agent grant / per trade $3.00 / total $8.00 / expires … UTC" → hold YES, progress ring, earcon | Grant card flips to "Live on chain"; explorer shows the grant account |
| 0:50–1:25 | The agent trades, no confirmations | Type "Buy $2 of BONK and $2 of YES on SOL above 80, then try $4 more BONK." Tool chips appear: Buy Bonk $2 · Filled, Buy YES $2 · Filled, Buy Bonk $4 · **Refused on chain · PerTradeCapExceeded** | Click the refused chip → explorer: failed transaction, program log `PerTradeCapExceeded` |
| 1:25–1:55 | It runs alone | Standing rule ("each tick: hold no BONK, buy $1; otherwise sell"), press Run → ticks arrive every 15 s, chips fill by themselves; the pad prints AUTOPILOT lines | Trades list growing with signatures |
| 1:55–2:15 | Why it can't go rogue | The refusal table from the README, read top to bottom (per-trade, total, market, expiry, own account, DAO fee, no withdraw) | `grant.fork.e2e` run: 6 refusals, each with a signature |
| 2:15–2:35 | Why pm-AMM | "Short-dated questions ('SOL above 80 in an hour') need a quote that exists without market makers and liquidity that tightens toward expiry. pm-AMM does both: an order book needs makers, LMSR and constant-product pools don't adapt liquidity to the time left, and a parimutuel pool won't let you exit before the end." | pm-AMM market on the grant, YES price moving after the agent's buy |
| 2:35–2:50 | Revoke | Revoke on pad → hold YES → vault returns to the wallet, grant closed | Explorer: revoke transaction, owner balance up |
| 2:50–3:00 | Close | The pad on the desk; "xorrpad · XORR hardware · MIT · github.com/nickthelegend/xorrpad". One small line: "Fills shown on a local fork of mainnet and devnet programs." | — |

## Technical walkthrough (≤ 5:00)

| Time | Beat | On screen |
|---|---|---|
| 0:00–0:30 | The same 15-second product open (grant signed, one fill) | XOR Desktop |
| 0:30–1:30 | The grant program | `programs/xorr-grant/src/lib.rs`: `Venue` table (DLMM `swap2`, pm-AMM `swap`), `execute`: market check, signer slot, owned token accounts, canonical budget accounts, DAO fee slot, `invoke_signed`, outflow measured after the CPI |
| 1:30–2:15 | The pad signs it | `firmware/xorrpad/logic/solana.h` grant decoder; `session-sign.h` `grantExposure` (only the grant, its funding, vault accounts, ≤ 0.1 SOL float) and the 3.8 s hold; `firmware/test/session-sign.cpp` |
| 2:15–3:00 | Autopilot | `desk/main/grant-agent.mjs` (tools, system prompt: never pre-check, report what the chain said), `agent-trader.mjs` (every attempt sent, refusals land with signatures), `grant-desk.mjs` routes |
| 3:00–4:00 | Tests, live | Terminal: `node --test test/grant.fork.e2e.test.mjs` (14 steps) and `grant.desk.e2e` (pad → Haiku → chain → revoke), then `tools/localfork/proof-table.mjs` regenerating the README table |
| 4:00–4:40 | Everything else the pad does | Device screen 3D mirror, Markets (Jupiter, Meteora, Phoenix, Jupiter Perps, pm-AMM live counts), Predict on the pad, tilt guard, KILL |
| 4:40–5:00 | What's blocked and why | Perps fills need a funded, onboarded mainnet trader (Phoenix) or Jupiter's keepers; devnet traction needs devnet SOL (docs/NICK.md) |

## Before rendering

- Re-run both fork tests on the recording machine and regenerate the README table, so the film's
  signatures match the repo.
- Record the pad screen from the native padsim (`tools/uipreview`) or the real board once flashed.
- Chatterbox: start `wave1/chatterbox-api/run.sh`, record, stop it (RAM).
- Judge the cut against `docs/JUDGE.md` before sending it to Nick.
