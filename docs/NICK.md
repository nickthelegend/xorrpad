# For Nick: only your steps, in order

Pad market rehearsals updated December 3, 2026. The November 29 mainnet budget is in [MAINNET.md](MAINNET.md).
Scorecard: [JUDGE.md](JUDGE.md).

## Pad voice

**BLOCKED** for the live Aura → Nova-3 test — put DEEPGRAM_API_KEY=… in ~/.config/grokbot/deepgram.env

The desk reads the key on each request. The microphone and speaker default to Deepgram.
The pad retains a completed reply and shows its Voice off chip if speech is unavailable.

## Pad market rehearsal needs

- **Jupiter live fill — BLOCKED.** Fund the paired pad's attended venue-owner
  public key with SOL for fees and USDC for collateral. Find it under Jupiter
  Perps → Markets / position → Detail, labeled **Pad venue owner**. The public witness used
  for simulation belongs to another wallet. Phoenix's registered trader is a
  fork fixture. The separate mainnet Phoenix desk adapter needs a registered, funded
  `PHOENIX_AUTHORITY`. The Phoenix pad ticket uses the local fork.
- **Physical knob demo — BLOCKED.** The prototype described in the README has
  no wired encoder. Use a compatible encoder-equipped pad for the physical demo.
- **XORR resolve and claim — BLOCKED on `PYTH_API_KEY`.** Supply it to the
  keeper environment for a new round. The trade-only market has no signed
  strike. A later key cannot supply that missing strike retroactively.
- **Jupiter Prediction live purchase — BLOCKED.** The pad venue owner needs
  SOL for fees and at least 5 USDC per order. A manual claim also needs an
  eligible winning position. Devnet XORR discovery needs the keeper creator’s
  public address in `XORR_KEEPER_PUBLIC_KEY` or `KEEPER_PUBLIC_KEY`.
- **Optional devnet receipt regression — BLOCKED.** Its test wallet
  `DbHsbDBtPHKGzEd4iC9QPPrKYhH68zchpznThZFbjxtD` needs 0.01 devnet SOL
  and 1 mUSDC. The fork buys used a separate, locally funded owner.
- The [current deadline](HACKATHON.md) is December 8 at 21:00 UTC.

## Event facts (read from the event page's own data, 2026-11-29)

| Item | Value |
|---|---|
| Launch | **2026-12-01 13:30 UTC** |
| Submission deadline | **2026-12-08 21:00 UTC** ("late submissions aren't accepted"). Earlier notes said Dec 11; that was wrong |
| Judging ends | 2026-12-15 21:00 UTC |
| Rules | none published (`rules: null`); no entries-per-team limit and no build-window rule on the page or the guide |
| Prizes | Main track $100,000 (1st $50k, 2nd $30k, 3rd $20k, Solana Foundation, "score 1 to 10"); Spark pm-AMM bounty $1,000; OrbitFlare free RPC |
| Submit | repo, live demo (devnet or mainnet), pitch ≤ 3 min, technical ≤ 5 min, up to 3 sponsor tracks (all optional) |
| Questions | https://t.me/sparkdotfun/4496 |

## Your steps, in order

1. **Decide the entry.** XORR is the Perps & PM entry and xorrpad is its hardware (your Nov 12 call).
   The page sets no limit on entries per team, so a separate xorrpad entry is allowed by the page
   but would split the story; recommended: **one entry, XORR, with xorrpad as its hardware**, or ask
   the Telegram before submitting two.
> **Dec 8 status:** the wallet exists: `DZzTzyFtWHYfwY7Njy6F47XgC2vBqfNf3wXc517QrBYi` (key in
> `~/.config/xorrpad-mainnet/wallet.json`, mode 600, never printed). The rehearsal passed on mainnet today
> (Jupiter Perps SOL long 229,301 CU, Meteora BONK buy 52,610 CU, simulated, nothing signed;
> `docs/proof/mainnet-dryrun.json`). Fund it, then run step 4 with `--lite`.

2. **Create and fund the mainnet wallet** (3.0 SOL + 15 USDC for everything; 0.1 SOL + 15 USDC without
   the program deploy):
   ```sh
   tools/mainnet/new-wallet.sh
   ```
   It prints only the address. Send the SOL and USDC there.
3. **Optional rehearsal with your own funds, nothing sent:**
   ```sh
   node tools/mainnet/prove.mjs --phoenix --perps --meme --dry-run --as <the wallet address>
   ```
4. **Go live** (deploy the grant program, Phoenix round trip, Jupiter Perps long + short, BONK round
   trip, everything swept back to you, README table filled):
   ```sh
   export XORR_ALLOW_MAINNET=I_ACKNOWLEDGE_REAL_FUNDS
   tools/mainnet/go.sh --return <your own wallet> --i-understand-real-money
   ```
   Add `--lite` to skip the deploy. If anything stops half way:
   `node tools/mainnet/prove.mjs --sweep-only --return <your own wallet> --i-understand-real-money`.
4b. **Trade from the pad itself on mainnet** (the pad's own key signs; no file wallet):
   - Flash the current firmware (it adds "return funds"), plug the pad in, and start the desk with
     `XORR_ALLOW_MAINNET=I_ACKNOWLEDGE_REAL_FUNDS npm --prefix desk start`.
   - Agent → Signer pad → **Mainnet venue owner** shows the pad's address, its SOL and USDC, and what is missing.
     Send it about 0.03 SOL + 15 USDC.
   - On the pad: Markets → Perps → Jupiter SOL, read every page, hold YES. Close it the same way.
   - Take the money back with **Review return on pad** (your wallet address, blank = all); hold YES on the pad.

5. **Point the desk at your Phoenix trader** so the Markets → Order book ticket places your orders:
   add `PHOENIX_AUTHORITY=<the wallet address>` and a public HTTPS `PHOENIX_PUBLIC_URL` (Tailscale
   Funnel) to `.env`. Without the URL the ticket still builds and simulates, and shows the unsigned
   transaction.
6. **Devnet SOL for the pm-AMM bounty traction** (its biggest weight): 1 devnet SOL to the keeper
   `GFvUgcVeEwBHnirG1jwcjaMJ8qJhRq1DM33c78trum2f` (faucet.solana.com needs your sign-in + CAPTCHA).
7. **Push** (nothing is pushed; all local on `main`):
   ```sh
   git -C "/Volumes/Extreme SSD/Projects/xorrpad" log --oneline origin/main..main
   git -C "/Volumes/Extreme SSD/Projects/xorrpad" push origin main
   ```
   Then verify the program for Solscan's badge (command in MAINNET.md).
8. **Record and submit** before **Dec 8 21:00 UTC**: film from [FILM-DRAFT.md](FILM-DRAFT.md),
   form text in [../HACKATHON_SUBMISSION_FORM.md](../HACKATHON_SUBMISSION_FORM.md).

## Still BLOCKED (exact credential)

| Blocked | Needs |
|---|---|
| Real Phoenix / Jupiter Perps / Meteora fills on mainnet | Steps 2 and 4 (your money) |
| Phoenix registration of a fresh wallet | Step 4; the exchange reports `gated: true` and only a funded registration shows whether Phoenix's onboarder accepts it (its API co-signed in simulation) |
| pm-AMM devnet traction | Step 6 + real users |
| Physical pad on film | Reflow SELL (r2c1 cold joint), flash, run `firmware/keytest` |
| Public demo URL and public Blinks | Your hosting choice (the desk runs headless: `node desk/main/server.mjs`) |
| Jupiter Perps from a phone wallet | Jupiter now co-signs perps transactions and expects its execute relay; prove.mjs uses it, but a Solana Pay wallet request would broadcast without it. Use prove.mjs (or relay support in the wallet flow, not built) |

Anthropic: Autopilot reads `ANTHROPIC_API_KEY` from `~/.config/grokbot/anthropic.env` by name only.


## Hardware desk

BLOCKED on physical verification until the ESP32-S3 is connected. Repair the
documented SELL joint to verify that chord. Knob + SCAN also opens Markets.
Oracle market creation, settlement and claim require the keeper’s
`PYTH_API_KEY` and signed price evidence at expiry.
[Hardware desk](HARDWARE-DESK.md).
