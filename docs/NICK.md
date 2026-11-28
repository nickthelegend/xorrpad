# For Nick: hackathon rules, blockers, and what only you can do

Checked 2026-11-27 (IST) on the live pages:
[hackathons.solana.com](https://hackathons.solana.com/) and
[Perps and Prediction Markets](https://hackathons.solana.com/hackathons/perps-and-prediction-markets).
Both serve their content server-side; nothing was guessed.

## What the event page says

| Item | Exact wording / finding |
|---|---|
| Start | "Launches Dec 1, 2026" (no time zone given) |
| Length | "One week to build perpetuals and prediction markets on Solana." |
| Deadline | **Not stated anywhere on the page.** One week from Dec 1 ≈ Dec 8. Our older draft said Dec 5 from an earlier listing. **Confirm in the event Telegram before planning around it.** |
| Build-during-event rule | **Not stated.** No rules / FAQ / terms page is linked. |
| Entries per team | **Not stated.** |
| Main prize pool | "$100,000": 1st "$50,000", 2nd "$30,000", 3rd "$20,000", "Awarded by the Solana Foundation, judged across every submission." |
| pm-AMM by PREDICT bounty | "$1,000 investment in the winning project (not a grant), plus support from the Spark team to raise up to $25,000 on Backable." "If no submission meets the eligibility bar, no winner will be selected." |
| Bounty requirements | "Working code with a public repo and a short demo." "The pm-AMM must be a core part of the product, not a side feature or a mock." |
| Bounty judging | "Traction (biggest weight)": users, trades, volume, fees on the pm-AMM, "on-chain results, not plans or projections"; then why pm-AMM, narrative, depth of integration, product today, standalone potential. |
| Free RPC | OrbitFlare Developer plan "free for one week"; mention them if used. |
| Questions | Telegram linked from the page: https://t.me/sparkdotfun/4496 |

## Flags (decide these)

1. **Pre-Dec-1 code.** The page has no build-during-event rule, but "one week to build"
   reads like a build event. xorrpad has 250+ commits from Nov 12–14 (v1–v4 firmware,
   desktop, PCB). If the rules (or the Telegram) say projects must be built during
   the week, submit only the work done Dec 1–8 and label the rest as pre-existing,
   with commit ranges, as planned for XORR. **Ask in the Telegram before Dec 1.**
2. **Which entry.** On Nov 12 you made **XORR the entry** for this event with xorrpad
   as its hardware (memory: `project-xorr-v2`). The Nov 27 brief says "build xorrpad
   to submission-ready". If the event allows one entry per team, pick one:
   XORR (app, already shipped, xorrpad as its Pad tab) or xorrpad (hardware + desk).
   Both can't be the same team's sole entry.
3. **Traction is the bounty's biggest weight**, and it must be on-chain. Local-fork
   rehearsals (below) prove the code works but do not count as traction.

4. **Ask the organizers about prior code before submitting** (Telegram https://t.me/sparkdotfun/4496): xorrpad predates Dec 1; the README and the form now disclose exactly what existed before and what is new, with commit ranges and dates.

## Blockers only you can clear (exact actions)

| Blocker | Why | Exact action |
|---|---|---|
| Devnet SOL for the keeper | The public devnet airdrop is rate-limited from this Mac (3 tries, Nov 27) and the web faucet needs a sign-in + CAPTCHA, which agents never bypass | Open https://faucet.solana.com, sign in with GitHub, send **1 devnet SOL** to `GFvUgcVeEwBHnirG1jwcjaMJ8qJhRq1DM33c78trum2f` (keeper). Then the keeper funds its own mUSDC from the pm-AMM faucet |
| Devnet SOL for the desk session/agent wallet | Same | Send **0.5 devnet SOL** to the agent wallet address shown in XOR Desktop → Agent → Agent wallet (create it first) |
| Phoenix / Jupiter Perps execution | Mainnet only, needs a funded trader account = real money. Can't be rehearsed on a fork either: Phoenix onboarding is co-signed by Phoenix's onboarder/risk/market authorities, and Jupiter Perps fills come from Jupiter's keepers (checked Nov 28) | Your call; until then they stay live quotes + unsigned builds, "Setup required: PHOENIX_AUTHORITY / JUPPERPS_AUTHORITY" |
| Physical pad | Firmware 4.0.0 is compiled, not flashed; SELL r2c1 is a cold joint | Reflow SELL, flash, run `firmware/keytest` |
| Submission | Needs your account | Form fields are drafted in `HACKATHON_SUBMISSION_FORM.md` |

## Honest score against the event (Claude, 2026-11-28)

The pm-AMM bounty weights **traction** most heavily ("on-chain results, not plans or projections").
The Solana Foundation main-track rubric isn't published.

| Criterion | Today | Evidence | What moves it |
|---|---|---|---|
| Traction (biggest weight) | 1/10 | 0 devnet users/trades/volume; the local-fork fills don't count | Fund the keeper (above), then real people trading pm-AMM from the pad or the phone handoff on devnet |
| Why pm-AMM / narrative | 7/10 | Short-dated questions + a two-step physical YES; pm-AMM is the Predict layer, not a side feature | A 3-minute film that opens on the pad trading (draft in docs/FILM-DRAFT.md) |
| Depth of integration | 8/10 | Quotes, create, buy, close (`:close`), flatten, claims, keeper resolution, hedge proposals, all on the real program; open → read back → close proven on a fork | — |
| Product today | 7/10 | Desk + firmware 4.0.0 + 3D mirror; predictions and memes fill end to end from the pad on a fork; perps are read-only | Flashed hardware on camera; one devnet fill on the live cluster |
| Standalone potential | 7/10 | Hardware + desk, waitlist, terms | Real users |
| **Overall (honest)** | **6.5/10** | Strong product, zero traction | Funded devnet keeper + real users → ~7.5; plus flashed pad on film → ~8; 9 needs real on-chain traction (and a perps fill), which needs your SOL/money |

Built today without your money: open → read back → close for predictions and memes from the pad, the
`:close` key for outcome positions, sells capped to on-chain holdings, fresh reads after fills, a
fork-aware router that refuses venues that can't fill there, and the proof table in the README.
Left that needs no money but wasn't in this brief: rendering the film, a Portfolio "Close" button in
XOR Desktop (needs your OK on the XORR UI), pad-signer (not session) signing on the mainnet fork.
