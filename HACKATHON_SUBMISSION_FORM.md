# xorrpad · hackathon submission draft

Prepared 2026-11-12, updated 2026-11-28 evening (Asia/Kolkata). This is a copy-ready draft, not a submitted
entry. TODOs require Nick's account, publication decisions or private details.
Do not invent team identities, links, traction or completed hardware cycles.

Sources checked for this draft:
[Perps and Prediction Markets event and bounty](https://hackathons.solana.com/hackathons/perps-and-prediction-markets),
[submission form](https://hackathons.solana.com/hackathons/perps-and-prediction-markets/submit),
[submission guide](https://hackathons.solana.com/how-it-works),
[pm-AMM builder kit](https://predict-pm-amm.dev/hackathon.md).
The public form's shipped client schema was inspected without logging in or
submitting: Project Info → Links → Team → Bounty Tracks → Review & Submit.
It exposes all fields below; no separate bounty questionnaire was found.
Short description limit: 280 characters. Full description: 5,000 characters.
At least one valid supporting HTTP(S) link is required by the current form.
The bounty additionally requires working public code and a short demo.

## Project Info

**Project Name (`projectName`):** xorrpad

**Short Description (`shortDescription`, 163 characters):**

An agent that trades Solana by itself inside limits the chain enforces: sign one grant on the xorrpad, and Autopilot trades pm-AMM and memes with no confirmations.

**Full Description (Markdown; `longDescription`):**

<!-- Copy the block between these markers into Full Description. -->
<!-- BEGIN FULL DESCRIPTION -->
### An agent that trades by itself, inside limits the chain enforces.

Trading agents make you choose: approve every trade, or hand over a hot key. xorrpad does neither.
You sign **one grant** on a physical pad (the markets, a cap per trade, a cap in total, an end
time) and **Autopilot**, a Claude agent, opens and closes trades on Solana by itself, with no
confirmations, by chat or on a timer.

### How it works

- **The grant program** (Anchor) holds the budget in a vault PDA. The agent's key can only ask it to
  forward one swap to an allowlisted venue: the PREDICT **pm-AMM** or Meteora DLMM. The program
  checks the market, that every user token account belongs to the vault, that the fee accounts are
  the venue's own, then measures how much stable actually left the vault. Over the per-trade cap,
  over the total, another market, after expiry, output to the agent's own account: the transaction
  fails on chain. There is no withdraw for the agent; only the owner's revoke sweeps the vault back.
- **The pad** (ESP32-S3, 14 keys, TFT) decodes the grant on its own screen and signs with its own
  key after you read every row and hold YES for 3.8 s. It also signs the revoke, starts and pauses
  Autopilot from a key, and KILL stops it.
- **XOR Desktop** shows every tool call the agent makes with its on-chain result and signature,
  live caps and spend, the vault, and the trades list. The pad prints each fill and each refusal.

### Why the pm-AMM

Autopilot's best markets are short-dated questions ("SOL above 80 in an hour"). They need a price
the moment the market exists, without market makers, and liquidity that tightens as expiry nears.
The pm-AMM gives both: an order book needs makers; LMSR and constant-product pools don't adapt
liquidity to the time left; a parimutuel pool won't let you exit before the end. The pm-AMM is the
Predict layer of the whole product: quotes, YES/NO keys on the pad, Autopilot's trades (forwarded
through our program as real CPIs), closing from the pad, creator stats and keeper resolution.

### What works today (and what doesn't)

On a local fork holding the real programs (pm-AMM devnet bytes, Meteora DLMM and a mainnet snapshot
of the BONK/USDC pool, our grant program), end to end:

- the pad signs the grant (a short hold is refused by the firmware);
- Autopilot buys BONK and YES, the chain refuses a $4 trade over the $3 cap, ticks trade with
  nobody asking, "close everything" goes flat, the pad signs the revoke;
- 14 adversarial chain steps, each with a signature: per-trade, total, market, expiry, own-account
  output and DAO-fee skim are all refused by the program.

Perps on mainnet are built end to end and simulated against live mainnet state: Phoenix
registration, a $10 deposit, a market order at the minimum size, an open + reduce-only close, limit
and post-only orders and the withdraw all pass `simulateTransaction` (8/8); the desk's order ticket
builds, simulates and hands the order to your wallet. Jupiter Perps opens simulate through Jupiter's
execute relay. One command deploys the grant program and runs every venue on mainnet; it was
rehearsed on a fork, including the deploy itself.

Not done, stated plainly: nothing is on devnet or mainnet yet (that needs Nick's funds), so
**there is no traction** and no real perp fill; the firmware is compiled, not yet flashed.

### Actual traction

None yet, and none is claimed. Fork transactions prove the code, not usage. The next step is the
grant program on devnet, a funded keeper creating short-dated pm-AMM markets, and real people
running capped grants.

### Standalone potential

The grant is a primitive any Solana agent can use: on-chain caps instead of trust. xorrpad is the
hardware edition of XORR (xorr.finance), with a waitlist and reservations on the landing. MIT.
<!-- END FULL DESCRIPTION -->

## Links

| Exact form field | Value to enter |
| --- | --- |
| GitHub Repository (`githubUrl`) | https://github.com/nickthelegend/xorrpad — verified publicly readable. TODO Nick: ensure the reviewed v1 commit is published before submission; T8 does not push. |
| Demo URL (`demoUrl`) | TODO Nick: publish the authenticated demo and supply its actual HTTPS URL and safe reviewer access instructions. No deployment URL is established by this task. |
| Pitch Video URL (`pitchVideoUrl`) | TODO Nick: record/upload the short product demo and paste its URL; the guide allows a pitch of at most 3 minutes. |
| Technical Video URL (`technicalVideoUrl`) | TODO Nick: record/upload a code walkthrough and paste its URL; the guide allows at most 5 minutes. |

Do not paste the repository URL plus its annotation into a URL input; enter
only the actual URL. The public repository currently reflects earlier work,
so public visibility is not evidence that the local v1 release is published.

## Team

| Exact form control | Value / action |
| --- | --- |
| Team Lead (authenticated submitter) | TODO Nick: sign in, confirm the actual platform username and linked payout wallet. Local package author `nickthelegend` is not proof of the platform identity. |
| Invite by username (`teamInvites[].username`) | TODO Nick: supply each teammate's registered hackathon username, or confirm solo entry. |
| Role (`teamInvites[].role`) | TODO Nick: assign each actual teammate's role. |
| Existing team members (`teamMembers`) | TODO Nick: verify accepted members in the form; do not list unconfirmed collaborators. |

## Bounty Tracks

**Selected track (`selectedBounties` / submitted as `bountyIds`):**
Best use of the pm-AMM by PREDICT — Spark.

The main track evaluates submissions automatically. Select this one sponsor
bounty; the form permits up to three. The event page's own data (read 2026-11-29):
launch **2026-12-01 13:30 UTC**, submission deadline **2026-12-08 21:00 UTC**, judging
until 2026-12-15 21:00 UTC, `rules: null` (no entries-per-team limit or build-window rule
published). The main track is $100,000. The pm-AMM award is a $1,000 investment rather than
a grant, plus help raising up to $25,000 on Backable. These facts come from the
[event listing](https://hackathons.solana.com/hackathons/perps-and-prediction-markets).

The full description answers all six published bounty criteria: actual traction,
why pm-AMM versus alternatives, narrative, integration depth, product today and
standalone potential. Working public code and a short demo remain eligibility
requirements, not accomplishments inferred from this draft.

## Review & Submit

TODO Nick: replace the private-detail/link TODOs, review the full description
against the latest test evidence, publish reviewed code and demo, confirm team
and track selection, and submit through the authenticated form before the
listed deadline. Recheck the live form for changes before submission.
No account action, team invitation, submission, push, tag or deployment was
performed by T8.

### Prior work and what is new (disclosure)

The event page says only "Launches Dec 1, 2026" and "One week to build", with no rule on earlier
code. Everything below existed **before Dec 1** and is listed so judges can separate it:

| When | Commits | What |
|---|---|---|
| 2026-09-21 | `dae6a97` + 2 | First prototype: a desk terminal for tokenized stocks (Solana + X Layer), later narrowed to Solana only |
| 2026-11-12 | v1.0.0 `78be390`, v1.0.1 `2b73488`, then firmware 2.0/3.0 | v1 pad + desk + aggregator (Jupiter, Meteora, Phoenix, Jupiter Perps, pm-AMM), signals and permissions, voice, backtest, waitlist; encrypted v2 link, clear signing, pad signer, attestation, abilities, alerts, crew, OTA, PCB |
| 2026-11-13 | `201940d` … `af3b016` | Firmware 4.0.0: Predict on the pad, perps cockpit + liquidation guard, tilt guard (+ desk-side enforcement), panic flatten, earcons, ambient clock, pad journal, SCAN answers, full desktop mirror |
| 2026-11-21 | `5c44e39` … `74bc88e` | XORR look for the desktop and the 3D model |
| 2026-11-27/28 | `e818e15` … `3f845c5` | Local-fork rehearsal (real pm-AMM and Meteora DLMM programs), the first end-to-end fills through the session wallet, open → read back → close for predictions and memes from the pad, `:close` key for outcome positions, sells capped to on-chain holdings, a fix so pad-approved pm-AMM trades can execute at all, fresh reads for signing and read-back, local Chatterbox speech for auto-accept announcements |
| 2026-11-28 | `53e74e7` … (this change) | Autopilot: the XORR grant program (on-chain caps, markets, expiry; vault the agent cannot withdraw from), the pad decoding and signing grants and revokes, a Claude Haiku agent that trades alone inside the grant with visible tool calls, the Autopilot tab, an `autopilot` pad key, KILL stops it, 14-step adversarial chain proof and the pad → agent → chain → revoke proof on a local fork |

| 2026-11-29 | `6ee0abe` … (this change) | Phoenix trading path (register, deposit, market/limit/post-only, reduce-only close, withdraw) with 8/8 mainnet simulations and the desk ticket wired; Jupiter Perps through Jupiter's execute relay; the grant deploy command, one-command mainnet run with sweep, and the fork dry run of both |

Work done during the event window (Dec 1 onward) will be listed here with its own commit range.
