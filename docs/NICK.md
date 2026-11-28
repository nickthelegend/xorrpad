# For Nick: what's built, what's blocked, and what only you can do

Updated 2026-11-28 by the xorrpad owner session. Event pages re-read in a browser on 2026-11-28
([event](https://hackathons.solana.com/hackathons/perps-and-prediction-markets),
[how it works](https://hackathons.solana.com/how-it-works)); the rubric is quoted word for word in
[JUDGE.md](JUDGE.md).

## What changed today

- **Autopilot, the agent "that takes trades without any shit".** You sign one grant on the pad
  (markets, $ per trade, $ total, expiry). After that Claude Haiku opens and closes trades by
  itself, with no confirmations, by chat or on a timer, from XOR Desktop's new **Autopilot** tab or a
  pad key. Every tool call shows with its signature.
- **The limits are on chain.** A new Anchor program (`programs/xorr-grant`) holds the budget in a
  vault the agent can't withdraw from. Over the per-trade cap, over the total, another market, after
  expiry, output to the agent's own account, or pm-AMM's fee routed to itself: all refused by the
  chain, each with a signature in the README.
- **The pad decodes and signs the grant** (firmware: grant decoder + 3.8 s hold; never charged to
  the trade budget). Both ESP32 images compile; 308/308 native tests.
- Proven end to end on the local fork: pad-signed grant → Haiku buys BONK and YES → chain refuses $4
  → ticks trade alone → panic stops it → close everything → pad-signed revoke.

## What the event page says (unchanged facts)

| Item | Exact wording / finding |
|---|---|
| Start | "Launches Dec 1, 2026" (no time zone) |
| Length | Event page: "One week to build". Guide: "You have 14 days from launch to submission deadline." |
| Deadline | **Not printed.** The film index says Dec 11 21:00 UTC (unconfirmed). Ask in the Telegram. |
| Main track | "$100,000 … judged across every submission". No criteria published; judges "score 1 to 10". |
| pm-AMM bounty | "$1,000 investment … plus support … to raise up to $25,000 on Backable". Traction is the biggest weight: "real, on-chain results". |
| Submit | Repo, live demo (devnet or mainnet), pitch video ≤ 3 min, technical video ≤ 5 min, up to 3 sponsor tracks (all optional) |
| Questions | https://t.me/sparkdotfun/4496 |

## Decisions only you can make

1. **Which entry.** On Nov 12 you made XORR the entry with xorrpad as its hardware; the Nov 28 brief
   says xorrpad is the entry. Orak Solana is also aimed at this event. If one entry per team, pick.
2. **Prior code.** Most of xorrpad predates Dec 1. The README and form list it with commit ranges.
   Ask the Telegram whether pre-existing code is allowed before submitting.
3. **Push.** Nothing from this session is pushed (all local on `main`).

## BLOCKED: exact actions

| Blocked | Why | Exact action (yours) |
|---|---|---|
| Grant program on **devnet** (live demo, pm-AMM traction) | Deploying needs about **3 devnet SOL** (2.89 SOL rent for a 2× program account + fees); the public airdrop is rate-limited and the web faucet needs your sign-in + CAPTCHA | faucet.solana.com (GitHub sign-in) → send 3 devnet SOL to a deployer we create on your go; then `anchor deploy --provider.cluster devnet` (I run it) |
| Devnet traction on pm-AMM (the bounty's biggest weight) | Real users, trades, volume, fees on the pm-AMM, "not plans" | Fund the keeper `GFvUgcVeEwBHnirG1jwcjaMJ8qJhRq1DM33c78trum2f` with 1 devnet SOL so it creates markets; then real people sign grants and let Autopilot trade on devnet |
| Grant program on **mainnet** (memes on Meteora for real) | ~2.9 SOL rent + fees, and real USDC in the vault. Real money | Your yes + a funded deployer; I deploy and run one capped grant ($5) on film |
| Perps fills | Phoenix needs a trader onboarded by Phoenix's authorities; Jupiter Perps fills come from Jupiter's keepers; neither runs on a fork without forging protocol state. Drift is not usable (its recent mainnet transactions all fail, its order-book API is down, checked Nov 28) | A funded mainnet wallet for Jupiter Perps (`JUPPERPS_AUTHORITY`) or an onboarded Phoenix trader (`PHOENIX_AUTHORITY`). Until then perps are live quotes + unsigned builds |
| Physical pad | Firmware compiled, not flashed; SELL r2c1 is a cold joint | Reflow SELL, flash, run `firmware/keytest`; film the real screen |
| Public demo URL | Needs hosting | Your hosting choice; the desk runs headless (`node desk/main/server.mjs`) |
| Submission, videos, push | Your accounts | Form draft: `HACKATHON_SUBMISSION_FORM.md`; film beats: `docs/FILM-DRAFT.md` |

Anthropic: Autopilot uses your key from `~/.config/grokbot/anthropic.env` by variable name only
(Haiku, cents per session). It's never printed or committed.

## Honest score

See [JUDGE.md](JUDGE.md) for the per-criterion scorecard, evidence and the gap list to 9.
