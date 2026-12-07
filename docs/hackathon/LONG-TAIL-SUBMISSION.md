# xorrpad · Long Tail (CoinGecko API on Solana) · AI Agents track: paste-ready package

Prepared 2026-12-07 (UTC).

**Deadline:** 2026-12-15 23:59 UTC, submitted on Superteam Earn.
**Analyst key claim:** by 2026-12-12 23:59 UTC.
Facts are from `grokbot/research/coingecko-hackathon/FACTS.md`, which cites the event page, the track page and the access form.

**One track per project.**
- xorrpad enters **AI Agents**.
- XORR (Radar) enters Trading.
- Clashy enters Consumer Apps.

**Existing project rule:** the entry is "a new, clearly separate feature" built from Dec 1, and the README describes it:
[README → New since Dec 1: XOR reads the long tail](../../README.md#new-since-dec-1-xor-reads-the-long-tail-coingecko--solana).

## Form fields

**Project name:** xorrpad: XOR reads the long tail

**One-line pitch:**

```
A hardware trading pad whose agent reads every new Solana pool on CoinGecko, says no to almost all of them, and speaks one small call you take by holding YES.
```

**Description** (paste):

```markdown
Hundreds of Solana pools launch every hour and almost all are traps. XOR, the agent on the xorrpad trading pad, reads
them for you with CoinGecko's on-chain API:

1. Discover: CoinGecko trending pools + new pools (Solana).
2. Screen every pool on CoinGecko's numbers: liquidity, 24 h volume, FDV, age, buyers vs sellers in the last hour,
   no vertical run, not dumping now. The desk shows how many pools failed each rule.
3. Deep-read the survivors: CoinGecko hourly OHLCV (6 h trend, distance from the high), CoinGecko token info (holders,
   top-10 share), Solana RPC (mint/freeze authority revoked), and a Jupiter quote through that pool (price impact).
4. Claude gets only the survivors, as cards of numbers it read, and calls ONE small buy or passes. Every number it
   speaks must be one the scout read; otherwise its reason is rebuilt from the numbers.
5. The call is spoken aloud and lands on the pad as a decision, gated by the desk (opt-in, its own cap, daily cap).
   Hold YES and it fills through Jupiter v6 on the exact pool; NO declines and journals it.

On a local fork of Solana mainnet that runs the real Jupiter v6, Pump.fun AMM, Raydium and Orca bytecode, XOR read 40
pools, kept 1, and called QBTC. The call was accepted and filled; the signature is in the repo. Earlier the same day it
passed on every survivor in a falling market, which is also in the repo.
```

**Track:** AI Agents.

**Team X handles:** Nick fills this in.

## Links

| Field | Value |
|---|---|
| GitHub (public) | `https://github.com/nickthelegend/xorrpad` |
| Live app / demo URL | **https://xorrpad-longtail.vercel.app**: the read-only live scan. It shows the latest CoinGecko scan, the rule counts, every deep-read check, XOR's call (or pass) with its reason, and the Jupiter route and price impact. No wallet. API: `https://xorrpad-longtail-api.201-18-198-162.sslip.io/api/scan`, rescanned at most hourly to stay within the CoinGecko Demo budget. The full desk with the pad runs locally (README → Run it) |
| Video (≤ 3 min, YouTube/Loom/X) | [`docs/film/xorrpad-longtail.mp4`](../film/xorrpad-longtail.mp4): 1:52, one live take on the official CoinGecko endpoints, in XOR's own live voice ([shot notes](../film/LONGTAIL.md)). XOR passes on the one survivor; the owner takes it anyway on the pad; it fills on the fork. It ends on the live demo page. **Nick uploads it** unlisted and pastes the link |
| Setup | README → Run it (from a clean clone); `.env.example` lists `COINGECKO_API_KEY`, `COINGECKO_PLAN`, `XORR_MAINNET_READ_RPC`, `XORR_LONGTAIL_USD`, `XORR_LONGTAIL_SLIPPAGE_BPS` |

## Screenshots (2–4)

1. `docs/screens/longtail/01-xor-calls-qbtc-decision.jpg`: 40 pools read, 4 passed the screen, 1 survived every check;
   the rule counts; XOR's call waiting on the decision sheet.
2. `docs/screens/longtail/02-call-filled-on-fork.jpg`: the call filled, with its fork signature.
3. `docs/screens/longtail/03-deep-reads.jpg`: deep-read cards with CoinGecko sparklines and every check's value and
   threshold. Attributed "Data by CoinGecko".
4. `docs/film/longtail-stills/pad-decision.png` and `pad-tail-passed.png`: the pad's decision screen (Buy QBTC · $3 · jupiter) and its "Tail: passed" answer, rendered by the firmware UI.

## How CoinGecko data is used

It is core: discovery, the screen, the deep read, the model's inputs and the spoken reason all come from it. See the
README table of endpoints and where each one shows. Attribution: "Data by CoinGecko", linked, appears on the Long tail
tab, on every deep-read card and in each spoken call ("Long-tail call from CoinGecko data…").

## How Solana is used

- **Reads:** mainnet mint accounts (authorities, decimals).
- **Trades:** Jupiter v6 one-hop swaps on the called pool, built unsigned and signed by the desk's session wallet only
  after ✓.
- **Fork:** a local mainnet fork carrying the real program bytecode plus a one-slot snapshot of each pool's accounts.

## Proofs in the repo

| File | What it shows |
|---|---|
| [docs/proof/longtail-call-fork.json](../proof/longtail-call-fork.json) | **XOR's own call.** 40 pools read; the model picked QBTC. Its reason was rebuilt from the numbers because it was over the 25-word speech limit; the model's text is kept. Accepted, then filled `nyYSNq86…` on the fork |
| [docs/proof/longtail-fork.json](../proof/longtail-fork.json) | **XOR passing.** XOR passed on the one survivor ("volume about 12 times liquidity looks like churn"). The owner took it and ✓ filled 17,100.02494 QBTC through `JUP6…` → `pAMM…`, signature `4CzuJuQv…` |
| `desk/test/longtail.test.mjs` | normalisation, screen, candles, plan selection |

## Honest limits

- **The film uses a CoinGecko Demo key on the official endpoints.** The two earlier proof files were recorded keyless:
  there, OHLCV and token info came from GeckoTerminal's public API (CoinGecko's own on-chain dataset), labelled as such.
- **Top holders is Analyst-only.** The Demo key refuses it (401).
- **With the Analyst key** (`COINGECKO_PLAN=pro`), the same calls go to `pro-api.coingecko.com` and top holders are added.
- **Fills are fork fills.** They are real transactions run by real programs, but no mainnet money moved and there is no
  traction yet.
- **The public demo is read-only.** Calls are shown, not filled. Filling needs the pad's YES on a desk; the repo's fills are on the fork.

## Nick's checklist

1. Claim the Analyst key by Dec 12 and put `COINGECKO_API_KEY` (+ `COINGECKO_PLAN=pro`) in `xorrpad/.env`.
2. Upload the film unlisted and paste the link.
3. The demo URL is live: https://xorrpad-longtail.vercel.app.
4. Add the team's X handles.
5. Submit on Superteam Earn under **AI Agents** before 2026-12-15 23:59 UTC.
