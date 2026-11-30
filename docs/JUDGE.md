# xorrpad · judging against the real rubric

Judged by the xorrpad owner session (Claude), 2026-11-28, honestly, as a judge who clones the repo
fresh, runs every test, clicks every screen and tries to break every trade path. Scores move only
with evidence in this repo.

## The rubric, word for word

Read from the live event pages on 2026-11-28 (IST) in a browser:
[Perps and Prediction Markets](https://hackathons.solana.com/hackathons/perps-and-prediction-markets)
and [How it works](https://hackathons.solana.com/how-it-works).

**Main track** ($100,000; "Awarded by the Solana Foundation, judged across every submission."):
no criteria are published. The guide says: "Main track judges (selected by Solana Foundation) review
all submissions." Judges "Review submissions, score 1 to 10, and help pick winners." What to submit:
"GitHub repo — Open-source code", "Live demo — Deployed to devnet or mainnet", "Pitch video — 3 min
max, sell your project", "Technical video — 5 min walkthrough of the code" (each "Optional").

**Best use of the pm-AMM by PREDICT** (Spark, $1,000 investment):

> Eligibility
> - The pm-AMM must be a core part of the product, not a side feature or a mock.
> - Working code with a public repo and a short demo.
>
> Judging criteria
> - Traction (biggest weight): how many users did you actually bring? We judge real, on-chain
>   results, not plans or projections: number of users, trades, volume, and fees generated on the
>   pm-AMM. Show us the numbers.
> - Why the pm-AMM: show you understand the tech (docs). Explain why the pm-AMM works better for your
>   product than other options (order book, LMSR, constant-product AMM, parimutuel…) and what it
>   makes possible that they don't.
> - Narrative: why does this product matter, why now, and why will people care? A clear, compelling
>   story that can attract users and backers.
> - Depth of pm-AMM integration: how central and well-built the integration is.
> - Product today: what works right now. A hackathon build doesn't need to be perfect, but it should
>   work end to end.
> - Standalone potential: could this become a real project after the hackathon?
>
> "If no submission meets the eligibility bar, no winner will be selected."

Dates on the page: "Launches Dec 1, 2026", "One week to build". The guide says "You have 14 days
from launch to submission deadline" and "late submissions aren't accepted". No deadline date or
time is printed on the event page (the film index carries Dec 11 21:00 UTC; unconfirmed).

The scorecard below is filled in after each judging round.

## How I judged (round 1, 2026-11-28)

- **Fresh clone.** `git clone` of local `main` into a temp folder; followed the README top to bottom:
  `anchor build -p xorr_grant`, `npm ci --prefix desk`, `tools/localfork/start.sh`, the two fork
  tests, `tools/localfork/demo.mjs`, XOR Desktop `#autopilot`. Results in "Fresh clone" below.
- **Every test.** Native firmware (`bash firmware/test/run.sh`), both ESP32 images
  (`firmware/build-unsigned.sh`), the full desk suite (`npm test --prefix desk`, no fork env, no
  keys, as the README documents), and the fork suites with the fork env (`grant.fork.e2e`,
  `grant.desk.e2e`, `localfork.trade.e2e`). Counts in TESTING.md.
- **Every screen at 1440 and 375.** XOR Desktop's seven tabs from the demo desk; the Autopilot tab
  driven by hand: pick markets, sign on pad, chat, Run, Pause, the trades list. Captures in
  `docs/screens/autopilot/`.
- **Break it on purpose.** Over the per-trade cap, over the total, a market outside the grant,
  after expiry, the swap's output sent to the agent's own account, pm-AMM's DAO fee routed to the
  agent, a short hold on the pad, trading after revoke, trading while disarmed, fast double taps in
  the market picker (found a bug, fixed), a stale browser cache of the app (found a crash, fixed).

## Fresh clone (2026-11-28, 18:14–18:25 IST)

`git clone` of `main` at `8c3c2f3` into a new folder, a fresh fork directory (new keys, a new
mainnet snapshot of the BONK/USDC pool at slot 474,957,957), following the README:

| Step | Result |
|---|---|
| venv + `pip install`, `npm ci --prefix desk` | OK (npm 11 lists 4 packages with install scripts as unreviewed; advisory, they still run; now recorded in `desk/package.json` `allowScripts`) |
| `anchor build -p xorr_grant` | OK, 41 s, `xorr_grant.so` 284,568 bytes |
| `bash firmware/test/run.sh` | **Failed first**: "Setup required: npm ci --prefix sdk/abilities/assemblyscript", which the README never said. After that: 308/308 cases, 4,537 assertions. **Fixed**: README run steps now include it |
| `tools/localfork/start.sh` (fresh dir) | OK, fork up in 7 s |
| `grant.fork.e2e` | **Pass**, 14 steps, 29.1 s |
| `grant.desk.e2e` (pad → Haiku → chain → revoke) | Failed first (no native pad signer, because the firmware step had failed; it took 122 s to fail). **Fixed**: the test now skips at once with "Setup required: bash firmware/test/run.sh". After the firmware step: **pass**, 59.3 s |

## Scorecard

### Best use of the pm-AMM by PREDICT

| Criterion | Score | Evidence | What moves it |
|---|---:|---|---|
| Eligibility: pm-AMM core, not a mock | Pass | The grant program forwards real pm-AMM `swap` CPIs; the agent buys and closes YES on the real program (devnet bytes on the fork); Predict layer, keeper and pad keys all use real markets | — |
| Eligibility: public repo + short demo | **Not yet** | Repo is local only (no push); film is a beat sheet | Push (Nick), render the ≤ 3:00 film |
| **Traction (biggest weight)** | **1** | Zero devnet/mainnet users, trades, volume or fees. Fork fills don't count and are never shown as traction | Devnet deploy + funded keeper + real people running grants (Nick: devnet SOL) |
| Why the pm-AMM | 7.5 | README + form: expiry-aware liquidity for short-dated questions, a quote with no makers, exit before expiry vs parimutuel, vs LMSR/CPMM; Autopilot trades exactly those short-dated markets | A one-screen comparison on the landing and in the film |
| Narrative | 8.5 | "An agent that trades by itself, inside limits the chain enforces, signed on a pad": a real problem (babysit vs hand over keys) with a clear answer | The film |
| Depth of integration | 9 | pm-AMM swaps CPI'd from our own program with vault-owned token accounts, DAO-fee slot pinned, positions read back from chain, close-all, keeper resolution, pad decoding of pm-AMM swaps | — |
| Product today | 8 | Works end to end on the fork from pad to chain to revoke, in a real UI, with an LLM agent; 308/308 native tests. Not flashed; not on devnet | Devnet deploy, flashed pad on camera |
| Standalone potential | 8 | Hardware + desk + an agent primitive (on-chain grant) any Solana agent could use | Real users |
| **Bounty overall (traction-weighted)** | **5.5** | Strong build, zero traction | Traction is the only path past 7 here |

### Main track (no published criteria; judged as a 1–10 overall)

| Area | Score | Evidence |
|---|---:|---|
| Perps | 4 | Live Phoenix and Jupiter Perps quotes, unsigned builds, perps cockpit and liquidation guard on the pad; **no perp fill anywhere** (BLOCKED, docs/NICK.md) |
| Prediction markets | 8.5 | pm-AMM trading from the pad, the desk and Autopilot, with open → read back → close proven |
| Originality | 9 | On-chain-capped autonomous agent + hardware signer that decodes the grant; I haven't seen this combination on Solana |
| Technical depth | 9 | Anchor CPI guard measuring outflow after the swap, firmware clear-signing, encrypted pad link, 14-step adversarial chain proof |
| UX | 8 | Autopilot tab in the XORR look, visible tool calls with chain results, 375 px clean; the rest of the desk predates this round |
| Demo-ability | 6.5 | A fresh clone reproduces every proof in about 10 minutes; `demo.mjs` gives a judge the full UI on a fork. No public URL, no rendered film yet |
| **Main track overall** | **7.5** | Perps fills and a live devnet deployment are the gap |

## Gap list to 9

| Gap | Needs money/account? | Status |
|---|---|---|
| Rendered pitch film (≤ 3:00) from the demo desk | No | Beat sheet done (docs/FILM-DRAFT.md) |
| Landing sells Autopilot | No | Section added, real capture |
| Autopilot from the pad (key) + KILL stops it | No | Done (`autopilot` key, panic/KILL stop, opens refused while disarmed) |
| Grant program on devnet + a public demo | **Yes**: ~3 devnet SOL, hosting | BLOCKED (Nick) |
| Real pm-AMM traction | **Yes**: devnet SOL, real users | BLOCKED (Nick) |
| A perp fill | **Yes**: funded mainnet trader | BLOCKED (Nick) |
| Flashed pad on camera | Hardware fix | BLOCKED (Nick) |
| Push + submit | **Yes**: Nick | BLOCKED (Nick) |

## Round 2 (2026-11-28 evening): Solana and agent tech, for real

Added and proven on the fork in `grant.desk.e2e` (now 16 proof rows): an MCP server any agent can
use inside the grant (buy, refused over the cap, close), the agent's on-chain activity log (a memo
the agent key signs, carrying a hash of its reason that the receipt re-hashes to), priority fees
from recent fees on every agent trade, Solana Actions/Blinks (another wallet fetched, signed and
confirmed a shared trade), and Pyth prices read from Pyth's on-chain accounts with no key.
Everything is mapped in [TECH-COVERAGE.md](TECH-COVERAGE.md), including what is deliberately not
used: Solana Agent Kit (raw-keypair signing defeats the grant), x402, and Jupiter Ultra.

| Area | Round 1 | Round 2 | Why |
|---|---:|---:|---|
| Agent tech | — | 9 | Haiku with visible tools, MCP for any agent, signed on-chain log, chain-enforced limits |
| Solana tech depth | 9 | 9.5 | Own Anchor CPI guard + memo log + compute budget + Actions + Pyth on-chain reads |
| Perps | 4 | 4 | Still no perp fill: Jupiter Perps fills need Nick to run the mainnet script with funds; Phoenix needs account activation |
| **Main track overall** | 7.5 | **8** | Breadth and depth are real now; the missing perp fill and the lack of a public deployment hold it below 9 |
| **pm-AMM bounty** | 5.5 | 5.5 | Traction is still zero |

The remaining gap to 9 is entirely Nick's: a mainnet perp fill (budget in
[MAINNET.md](MAINNET.md)), a devnet deployment for real users, a public demo URL, and
the push.

## Round 3 (2026-11-28 night): mainnet path, Phoenix, every xStock

- `tools/mainnet/prove.mjs`: one command Nick runs for a Jupiter Perps long and short ($10 minimum)
  and a BONK round trip, always ending with a sweep to his own wallet (`--return`, `--sweep-only`).
  Rehearsed on the fork: perps report mainnet-only, the meme trades confirm, the wallet ends at 0.
- Phoenix: all 110 markets with live L2 books and an order ticket in Markets; registration looks
  invite-free (live check). xStocks: all 1,524 verified, with links to their Phoenix perps.

| Area | Round 2 | Round 3 | Why |
|---|---:|---:|---|
| Perps | 4 | 5.5 | Every Phoenix market and book live, a ticket, and a one-command real fill path; still no fill until Nick runs it |
| UX | 8 | 8.5 | Order book and xStocks in the XORR look, real logos only, clean at 375 |
| **Main track overall** | 8 | **8** | A perp fill on mainnet (Nick runs it) is what moves this to 8.5–9 |

## Round 4 (2026-11-29): Phoenix trading, mainnet-ready, dry run

What changed, each checked by running it:

- **Phoenix is traded, not just shown.** `chains/phoenix-trade.mjs` builds register (Phoenix's
  no-referral route), deposit, market / limit / post-only orders, reduce-only close and withdraw.
  All 8 transactions pass `simulateTransaction` on mainnet against live state
  (`docs/proof/phoenix-sim.json`), and the desk ticket builds, simulates and hands the order to the
  trader's wallet (checked in the browser at 1440 and 375 px, no overflow).
- **Broke it on purpose:** a reduce-only order the wrong way is refused on chain
  (`OrderReduceOnlyIncreaseExposure`); a market order that can't fill completely is refused
  (`OrderIocMinimumNotMet`); the ticket without `PHOENIX_AUTHORITY`, or for an unregistered wallet,
  answers "Setup required"; mainnet without the two opt-ins is refused by `go.sh`,
  `deploy-grant.sh` and `prove.mjs`.
- **The dry run caught a real bug:** Jupiter's perps API now returns transactions Jupiter has
  already co-signed, and our builder refused them, so Nick's mainnet run would have failed at the
  first perps step. Fixed: the owner signs and posts to Jupiter's execute relay, as Jupiter's CLI
  does. Simulated OK on mainnet.
- **Mainnet in one command** (`tools/mainnet/go.sh`): deploy the grant program, Phoenix round trip,
  Jupiter Perps long + short, BONK round trip, sweep to 0, README table. The deploy command was run
  for real on the fork, and the grant and Autopilot e2e suites then passed against that program.
  Found and fixed on the way: Solana CLI 3.1 can't read keypair paths with a space.
- **Event facts corrected:** the deadline is **2026-12-08 21:00 UTC** (from the page's own data),
  not Dec 11.

| Area | Round 3 | Round 4 | Why |
|---|---:|---:|---|
| Perps | 5.5 | **6.5** | Real Phoenix order flow end to end, simulated on mainnet; Jupiter path fixed; still no fill |
| Demo-ability | 6.5 | 7 | One command to mainnet with a no-money dry run; still no public URL or film |
| **Main track overall** | 8 | **8** | A real perp fill (Nick's `go.sh`) is what moves it to 8.5; a film and a public demo to 9 |
| **pm-AMM bounty** | 5.5 | **5.5** | Traction is still zero |

Gap list changes: "a perp fill" now needs only Nick's funds and `go.sh`. New gap, no money but
not fixable inside Solana Pay: a phone wallet signing a Jupiter Perps request broadcasts it itself,
without Jupiter's relay; the desk and `prove.mjs` paths are unaffected.

## Round 5 (2026-11-30): the product film, judged frame by frame

The film is [docs/film/xorr-product-film.mp4](film/xorr-product-film.mp4) (cut 2, 2:37, 1920 × 1080),
beat sheet [FILM.md](FILM.md). I judged it from a contact sheet every 10 s, a pad-beat sheet every 3 s
and the audio, against Nick's film rules: story first, live product inside 15 s, whole screens, no
replays, Chatterbox voice, nothing text-edited.

**Cut 1 (2:58) scored 6.** Its pad beat read as a run of errors ("No open positions",
"SELL SOL $0 REJECT", "phoenix: Setup required"), MIC fell back to a canned answer (an expired
`claude` CLI login) and whisper heard "SOL" as "Seoul", and one explorer frame said "Account does not
exist". Fixes landed before cut 2: Haiku over the API as the pad's brain, whisper primed with the
desk's tickers (`ba19b3f`); SELL counts native SOL (`e3993f9`); a pad fill is remembered as a
position (`ca618e1`); a re-quoted sell keeps its amount (`64b46d1`); the fork clones the SOL/USDC
pools (`6229b30`); spoken answers kept short and prices rounded (`eb582ad`, `4709b4e`).

**Cut 2 scores 7.** What works, all live:

- Landing hero held 5 s, desk on screen at 0:08.
- Autopilot: a chat buy fills on Meteora, an alert is set, a 5× long is refused over the $3 cap.
- Buy-the-dip fills by itself; its $4 twin is refused on chain (`PerTradeCapExceeded` in the log).
- A strategy hire pays two real $0.05 USDC payments.
- On the pad: BUY → decision (venue Meteora, fee $0.0018) → ✓ → a real receipt. PORTFOLIO shows
  SOL 0.0712722 with P&L +$0.08, the six agent keys evaluate that position, SELL → ✓ → confirmed,
  then SCAN.
- MIC answers aloud in Chatterbox from Haiku: "SOL's sitting at $71.26 right now, per Jupiter…".
- KILL stops the scheduler, bot, rule and hire, and the desk speaks the notice.

What holds it below 8, each visible in the frames:

1. The decision screen prints `PRICE $70.1535792335079`: the feed price is unrounded on screen, the
   same bug `4709b4e` fixed for speech.
2. The pad's one-line status row cuts every agent answer ("RISK – no remembere…",
   "REBALANCE – BUY SPY…", "MOMENTUM BOT ON – S…"). The evaluations are real; the viewer can't read
   them.
3. "PORTFOLIO – $0.00 (…" next to a positions view that shows +$0.08. Fork balances carry no USD value
   by design, but on screen it reads as a contradiction.
4. The KILL screen's main text is "Phoenix: Setup required: PHOENIX_AUTHORITY…". It's honest (no
   Phoenix trader on the fork), but it puts a setup error in the climax of the film.
5. Two desk shots show "Setup required: CHATTERBOX_URL" in Notifications. Chatterbox timed out while
   another agent's GPU render ran.

| Film | Cut 1 | Cut 2 | To reach 8.5 |
|---|---:|---:|---|
| Flow and story | 6 | 7.5 | Unchanged |
| Pad beat | 4.5 | 6.5 | Items 1–4 fixed in firmware/desk, pad beat re-recorded |
| Honesty (no fakes, errors explained) | 8 | 8 | Unchanged |
| **Film overall** | **6** | **7** | Items 1–5; a mainnet fill instead of the fork is what reaches 9 |

### Cut 3 (2026-11-30): 8

Cut 3 is 2:43, recorded live on one desk instance. It was checked from a contact sheet every 10 s.
- **Narration:** rendered offline with Chatterbox.
- **Live voice:** the in-app voice (MIC answer, KILL notice, notifications) stayed live, using `CHATTERBOX_TIMEOUT_MS=600000` (`0356f8d`). Chatterbox ran on the CPU because Nick's reel renders held the GPU.

Round-5 items:
1. **Price, fixed.** The decision screen shows `PRICE $70.15` (`f885bd9`, `9dc52f6`).
2. **Status row, fixed.** Agent answers scroll in place (`e84cb29`). MOMENTUM and RISK scroll in full; the cut shows only the opening words of GRID, YIELD and REBALANCE.
3. **PORTFOLIO, fixed.** It reads "value: fork, no USD feed" (`0c16a0f`).
4. **KILL, partly.** The screen now leads with "STOPPED: SCHEDULER, AUTOPILOT, 1 BOT, 1 RULE, 0 HIRES" (`f23f096`, `1129981`). "Phoenix: Setup required: PHOENIX_AUTHORITY" stays underneath, muted. It's genuine: the fork can't have a funded Phoenix trader.
5. **Notifications, fixed.** No "Setup required" or "Voice busy" in any notification.

Also fixed on the way:
- ✓, ✗ and ± rendered as `?` on the pad (`600ec96`).
- The pad cut off its own spoken answer at 65 s (`17a0ff3`).

Still on screen:
- the Phoenix line under KILL;
- "jupperps: Jupiter Perps requires mainnet-beta RPC" in the venue strip;
- Haiku's own retry chip in the hire beat.

| Film | Cut 2 | Cut 3 |
|---|---:|---:|
| Flow and story | 7.5 | 8 |
| Pad beat | 6.5 | 8 |
| Honesty | 8 | 8.5 |
| **Film overall** | **7** | **8** |

Fills on mainnet are what take it to 9. They need Nick's funded wallet and `tools/mainnet/go.sh`, which would also remove the Phoenix and Jupiter Perps fork lines.
