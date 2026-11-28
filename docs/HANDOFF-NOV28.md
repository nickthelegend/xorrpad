# xorrpad hand-off · 2026-11-28

From the Nov 27–28 session (local fork trading) to the new dedicated xorrpad session.
Everything here is committed on `main`; nothing was pushed.

## Commits in this range (on top of `74bc88e`)

| Commit | What |
|---|---|
| `e818e15` | Opt-in local fork for pm-AMM (devnet clone), `localfork` receipts, first fork e2e |
| `e0ffb40` | pm-AMM builds read the market fresh before signing (SlippageExceeded fix) |
| `1479f58` | `withinApproval`: a fresh quote inside the shown slippage keeps the pad approval |
| `91b86f3` | Local Chatterbox speech for auto-accept announcements (no Deepgram needed) |
| `0db93e4` | Fork also holds a mainnet BONK/USDC DLMM snapshot; mainnet-fork signing gate; fork-aware router |
| `318052f` | pm-AMM positions read live right after a fill |
| `4aede59` | Close from the pad: `pmamm:<m>:yes|no:close`; sells capped to on-chain holdings; chain-verified sells pass the memory gate |
| `d3b61aa` | Ignore skidl REPL byproducts |
| docs commit | README proof table, TESTING.md, NICK.md (rules, blockers, honest score), FILM-DRAFT.md, submission form, this note |

## What works (proven)

On the local fork, from the pad (padsim v2, encrypted, paired), signed by the desk's session wallet
under the gate's one-shot permit, confirmed on chain, then read back through the desk's own routes:

| Venue | Step | Signature (local fork, genesis `9UJFwy3THKh7iuGYkfA4P1ToZXzFWzcnPLyLVBd5bqFS`) | Read back |
|---|---|---|---|
| pm-AMM | open YES $2 | `5WKFr8XfmJsm1VcfokWdajycLijPSHmzZJwNf3B3RT6s31oAWC8Tu6StcS46nkxCgMKGS5mudmKJSryBLUHqZT64` | 3.895841 YES |
| pm-AMM | close (all shares) | `2qyuYD3djNN2FcTJ2pgCJF937xvW9NZCctqPPkPGbNPT5kWJ8RSmeS2qUS5jFDLMECuei2tuSDpN2tMn1kTLb3UX` | 0 YES (+1.920797 mUSDC) |
| Meteora DLMM | BUY Bonk $2 | `3pyRCQhhrHiiY5mF5YLaCE8Pc52EgyrUNYg5ejEy8fLXEsrqpMY9WQM8d6KFJsb6w6UA4phj1GQtbLQG1JCBNTs6` | 944,753.54127 BONK |
| Meteora DLMM | SELL (capped to holdings) | `M7U1kU7wQ8PedKqtYCfvRiNuADbj9TC17rzRAiaDkVXkcjymLu3LtbRAq7a22XgJEi9CfNLb7AHdNQb1xMc1PLw` | 0 BONK (+1.991816 USDC) |

Also on the fork (Nov 27, code at `91b86f3`): capped auto-accept filled a second pm-AMM trade after a
spoken announcement, and an $8 proposal over the $5 cap was refused (`permissions.per_trade`).

The fork ledger resets on every start, so these signatures only verify on a fork you start yourself.
**None of this is traction.**

## What is NOT done / half-done

- **Full desk suite not re-run on the final code.** The targeted run is 73 tests / 71 pass / 0 fail /
  2 skipped (TESTING.md). Run `SIBYL_PY=$PWD/.venv/bin/python npm test --prefix desk` (about 1.5 h)
  first. If anything fails, the likely suspects are the new SELL holdings read in `onKey`
  (`server.mjs` `heldQty`) and the `trustedSignal` side change for predict SELL (`pad-v2.mjs`).
- `localfork.e2e.test.mjs` (auto-accept) was not re-run after `0db93e4`…`4aede59`.
- **Perps: zero fills anywhere.** Phoenix and Jupiter Perps are live quotes plus unsigned builds.
  On the fork they're refused with the reason (see Venues).
- **Devnet traction: zero.** The keeper and the agent wallet need devnet SOL (Nick, docs/NICK.md).
- Pad-signer mode (`mode: 'pad'`) on the mainnet fork still requires the real-funds ack; only session
  mode is exempted on the fork.
- There's no XOR Desktop "Close" button for outcome positions; close is the pad key only. A button
  needs Nick's OK on the XORR UI (theme is sacred, no explanation copy).
- The film is a draft only (`docs/FILM-DRAFT.md`), not rendered.

## Venues and keys

| Venue | Kind | Where it fills today | Needs |
|---|---|---|---|
| pm-AMM (`GV1FMG…N16y`) | predictions | Local fork; devnet once funded | Devnet SOL for keeper `GFvUgcVeEwBHnirG1jwcjaMJ8qJhRq1DM33c78trum2f` and the agent wallet (faucet needs Nick's GitHub sign-in; agents never solve the CAPTCHA) |
| Meteora DLMM | spot / memes | Local fork (BONK/USDC snapshot) | Mainnet only: `XORR_ALLOW_MAINNET=I_ACKNOWLEDGE_REAL_FUNDS` plus real USDC (Nick's money) |
| Jupiter swap | spot / memes | Nowhere yet (hosted API builds against live mainnet) | Mainnet + real funds |
| Phoenix perps | perps | Nowhere | `PHOENIX_AUTHORITY`: a trader onboarded by Phoenix (onboarder/risk/market authorities co-sign), funded |
| Jupiter Perps | perps | Nowhere | `JUPPERPS_AUTHORITY`: a funded mainnet wallet; fills come from Jupiter's keepers |
| Speech | auto-accept announce | Local Chatterbox (`CHATTERBOX_URL=http://127.0.0.1:8004`) or `DEEPGRAM_API_KEY` | — |

## How to re-run the fork proof

```sh
pgrep -fl "anvil|solana-test-validator"      # one fork machine-wide; coordinate with Orak
tools/localfork/start.sh                    # prints the export line; keys/ledger in ../xorrpad-localfork
export XORR_LOCALFORK=1 XORR_LOCALFORK_DIR=… PMAMM_RPC=http://127.0.0.1:8930 SOLANA_RPC=http://127.0.0.1:8930 XORR_LOCALFORK_GENESIS=…
cd desk && SIBYL_PY=$PWD/../.venv/bin/python node --test test/localfork.trade.e2e.test.mjs
kill "$(cat "$XORR_LOCALFORK_DIR/validator.pid")"
```

The trade e2e rewrites `docs/proof/localfork-trades.json` with that run's signatures; update the
README table if you re-run it.

## Gotchas

- **Playwright:** desk UI tests need `chromium_headless_shell-1254`. If it's missing they fail in
  milliseconds and `price-chart.test.mjs` can hang the whole suite. Fix: `npx playwright install
  chromium-headless-shell` in `desk/`.
- **Tests rewrite `docs/screens/**` PNGs.** Run `git checkout -- docs/screens` after a run unless you
  meant to update them.
- **`solana-keygen` breaks on paths with spaces** (the SSD path). start.sh `cd`s and uses relative paths.
- **Fork ports:** RPC 8930, websocket 8931, gossip 8932, dynamic 8933–8960, faucet 8962 (the faucet's
  default would collide with the websocket).
- **pm-AMM market creation needs Metaplex** cloned; it is.
- **pm-AMM SDK:** ESM import of BN fails; use CJS `require`. Peer dependency `@anchor-lang/core`.
- **Desk gates:** a SELL with no remembered position is refused unless the desk sized it from a live
  chain balance; flatten refuses to run while any venue's inventory is unreadable (by design).
- **Public devnet airdrop is rate-limited from this Mac.** The web faucet needs a sign-in plus
  CAPTCHA, so leave it to Nick.
- **Low RAM:** run the validator only while testing; kill it by PID. Don't run it together with
  Chatterbox and the full suite.
- **Rules:** never push without Nick's OK, no mainnet spend, the XORR theme is sacred, and no
  explanation copy on screens.
- **Open questions for Nick:** XORR vs xorrpad as the single entry, prior-code rule, real deadline
  (docs/NICK.md).
