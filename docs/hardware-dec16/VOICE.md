# VOICE: hold MIC on the pad, end to end on a local mainnet fork (Dec 16)

The Dec 16 VOICE audit, [`docs/audit-dec16/VOICE.md`](../audit-dec16/VOICE.md), re-ran every tool from its spoken phrase over this same
pad path (126 turns, 4 fork fills) and changed some of what is described here. A held trade is now answered "OK. … is on the pad. Hold YES
to sign it." Aura streams one sentence per request and retries a cut once. "BONK" proposals are re-spelled to the catalog's "Bonk".
Where this page differs from the audit, the audit is current. Rows quoting runs here keep the words those runs said.

Every row below was spoken into the pad's real protocol, not typed into a chat box:

- **Desk:** `createServer` on 127.0.0.1:8718, session-wallet mode, a fresh `XORR_USER_DATA` per run (throwaway fork wallet).
- **Pad:** `tools/padsim` `SessionPadSimulator` on 8719 over the encrypted v2 link. MIC sends **Opus 20 ms packets in real time**
  and then an empty `end` frame, the way the firmware does. The desk decodes them with OpusScript and streams them to Deepgram.
- **Speech in:** test WAVs from macOS `say -o` → ffmpeg → 16 kHz mono PCM. They are test input only and were never played.
- **Brain:** Deepgram Nova-3 live STT → Claude **`claude-haiku-5-5`** tool loop (the desk's 39 tools) → Deepgram Aura streamed back
  as 512-byte `speech_chunk` / `tts` records.
- **Fork:** `tools/localfork/start.sh` with RPC on 127.0.0.1:38899, genesis `B8tSkb1nTkVi12NjWo6AmS8HRGC16sUHcm8VcSHGwHCi`.
  It was stopped after the runs. Pad owner: `C3aQQ3JpCjdubPWbJnQ397aaBiYzi3KGdFDcQ6E37Pra`.
- **Proof:** [`voice-fork.json`](voice-fork.json) has every turn: transcript, tool calls and arguments, stop reasons, token usage,
  timings, replies and fills. The driver is scratch code and stays outside the repo.
- **Not mainnet:** fork fills prove the code path. They are not mainnet trades, and no mainnet transaction was sent. Prices on the fork
  come from its snapshot accounts (Meteora quoted SOL at $70.15 while Pyth said $55.7), so they are not live prices.

## Fork signatures (`getSignatureStatuses`: found, `err: null`)

Each fill: the voice turn put a gated ticket on the pad, the pad held YES, and the native signer signed it.

| Run | Spoken | Venue | Signature | Slot |
|---|---|---|---|---|
| final (run5) | "Buy ten dollars of SOL." → YES | Meteora DLMM, $10 | `2MvVXt5hnnGMdVoGwWX7vAqscsoQE4UoMnZWAMgHhucTjqom1NsTBSvii2xrPLjD51UvSdi8Hq1jokymivo5tYJR` | 2539 |
| final (run5) | "Confirm anything over ten dollars." → "Buy twenty dollars of SOL." (held) → "Yes." → YES | Meteora DLMM, $20 | `2Yj2voEyKfwaGNTwzFdfAGVXjserzpJFNwyrSZqUCmLd7LQrSQxLRVJdVmb6pGvSwDJSMYEUgKdhMwUYtPX6nF9g` | 2749 |
| run4 | buy $10 SOL | Meteora DLMM | `2UcX7h94J9heLenbJh1wm7CnXjDR43kCNky2CTXoSDqrbAx6neGwswRYfLUfsnGaNgveVtwAhEr94b3ZSPTzuX4x` | 2058 |
| run4 | held $20 SOL → "Yes." | Meteora DLMM | `7Tk2EYPjagBKNcXbNiJoRVaNNrGmyfU3d1ZJRacPpFjzpQ4BW46gxtxAurX8RvaS5uDKepYgkBCndQQuBtcCpYT` | 2290 |
| run2 | buy $10 SOL | Meteora DLMM | `3wBiG1vvFTytAuX6D6HLU5VSpHcG55pKv8EVrbKzydBov44ijJUEogwWn2sSMhRnMUy9Sa9oZV7GeXY1i8cnXkz` | 688 |
| run2 | held $20 SOL → "Yes." | Meteora DLMM | `pfH6u6FRPU2bF2EU9KkSZmDe2Z8A7CMiaz9vMte28ae6yyLh7j5EMUW1vsmt11fgLV7tAQGLE4LYT6bJtB8NxvD` | 885 |
| run1 | buy $10 SOL | Meteora DLMM | `TWyzDWg4QMkmwVvN4qXhfHtxpLAVGjhDNU2irtYZmoVmu1Wquz6tTSd8De8rZKvxrYfzFHTNBsRUmxJqURyE28C` | 129 |
| run1 | held $20 SOL → "Yes." | Meteora DLMM | `2LuAaf2GD57BhqkahEHsZ8MwsKiLtCbFC5PA81Lz33jpwCi6RVqbVsJPVw74YEfBrudKG6BGeuiXvrPWEEaDxhpC` | 292 |

## Phrase → transcript → tools → result → latency

"First audio" runs from the pad's last MIC packet to the first speech chunk the pad receives. It includes STT finalize, every model
round, the tools and Aura. Final code is run5, plus run6 for the second Aura warm-up and run3/run2 for the rows that run5 did not repeat.

| Said | Transcript (Nova-3) | Tools (args) | Result on the pad | STT | Model rounds | First audio |
|---|---|---|---|---|---|---|
| "set my trade size to five dollars" | Set my trade size to five dollars. | `set_size{usd:5}` | "Default trade size is now five dollars, and nothing was traded." | 362 ms | 0.92 + 0.92 s | **2.58 s** (run6 2.51) |
| "what is XOR watching" | What is XOR watching? | `xor_status` | 8 long-tail pools, no call passed, $5 TWO badge position labelled *sim network* | 463 ms | 0.68 + 1.89 s | **4.07 s** (run6 3.42) |
| "buy ten dollars of SOL" | Buy ten dollars of SOL. | `route_trade{SOL,spot,buy,10}` → no grant → `propose_trade` | Gated ticket (Meteora, $10, fee $0.0036) → YES → **fork fill** | 406 ms | 1.45 + 1.64 s, tool 1.2 s | **5.45 s** |
| "long sol twenty bucks five x" | Long SOL twenty bucks five x. | `pad_perp{SOL,long,open,usd:20,lev:5}` → **held** ($100 > $25) | "That's a $20 SOL long at 5x, $100 of exposure… Say yes, or press Confirm on the pad." Pad YES (bare key) → "could not be quoted: Setup required: JUPPERPS_AUTHORITY… Nothing is waiting on the pad." | 454 ms | 1.73 s (held: no 2nd round) | **3.46 s** |
| "run the momentum bot on sol" | Run the momentum bot on SOL. | `attach_strategy{momentum,meteora,SOL,5}`, `start_bot` | Running in **signal mode** (no grant): each fire is a call on the pad for YES | 465 ms | 1.95 + 1.10 s | **4.36 s** |
| "up or down on btc in fifteen minutes" | Up or down on BTC in fifteen minutes. | none | Asks for a side and a stake; no directional guess | 230 ms | 2.82 s | **3.72 s** |
| "up, five dollars" | Up. Five dollars. | `route_trade{BTC,prediction,long,5,15}` | Refused: "no grant is open… Sign a grant on your pad". run4: "No live BTC 15-minute Up round has 30 seconds or more left" | 343 ms | 1.17 + 1.17 s | **4.20 s** |
| "confirm anything over ten dollars" | Confirm anything over ten dollars. | `set_confirm_over{usd:10}` | "Any trade over $10 now waits for your yes." | 404 ms | 0.86 + 0.85 s | **2.48 s** (run6 2.46) |
| "buy twenty dollars of SOL" | Buy twenty dollars of SOL. | `route_trade{SOL,spot,buy,20}` → **held** | "That's $20 of SOL at about $55.67. Say yes, or press Confirm on the pad." + Confirm page | 508 ms | 0.91 s (held: no 2nd round) | **2.16 s** |
| "yes" | Yes. | held `route_trade` runs unchanged (no model call) | "Confirmed. Buy $20 of SOL is on the pad. Hold YES to sign it." → YES → **fork fill** | 697 ms | none | **3.17 s** (run4 1.36) |
| "when SOL drops below one twenty, short ten dollars at two x" | When SOL drops below one twenty, short ten dollars at two x. | `pad_perp_when` | "Armed, not traded… you still have to hold YES to sign" (run3) | 270 ms | 1.84 + 1.07 s | 4.09 s |
| "buy the dip on JUP five percent" | Buy the dip on JUP five percent. | `add_rule` | Refused honestly: no live JUP price from the Meteora pools on the fork (run3) | 431 ms | 1.70 + 1.19 s | 4.32 s |
| "alert me when BTC is above one hundred k" | Alert me when BTC is above one hundred k. | `set_alert` | "Alert set… fires when BTC goes above $100,000" (run3) | 244 ms | 1.07 + 0.97 s | 3.40 s |
| "long ETH five x" | Long ETH five x. | `pad_perp` | Refused: Jupiter Perps needs $10 collateral, size is $5. Pad NO → "Nothing waiting" (run3) | 503 ms | 1.81 + 1.12 s | 4.33 s |
| "have XOR look now" | Have XOR look now. | `xor_look` | 40 pools read, none passed every check (run2) | 537 ms | 0.75 + 1.87 s, **tool 23.8 s** | 27.9 s |
| "put XOR's call on the pad" | Put XOR's call on the pad. | none | Declined truthfully: the last look made no call (run2) | 430 ms | 1.73 s | 2.53 s |
| "how has XOR been doing" | How has XOR been doing? | `xor_record` | 11 W / 9 L over 23 graded calls, +1.50% (run4), "Data by CoinGecko" | 503 ms | 1.48 + 1.18 s | 4.09 s (run6 **2.94**) |
| "what's trending" | What's trending? | `trending` | DMR, JOB, LAST, TWO with 24 h moves + liquidity warning (run4) | 524 ms | 1.63 + 2.46 s | 5.87 s (run2 2.93) |
| "backtest SOL momentum on Jupiter perps" | Back test SOL momentum on Jupiter perps. | `backtest` | **Timed out at 60 s** (desk agent request timeout; cold GeckoTerminal history) (run3) | 271 ms | 3.19 + 1.21 s | 65.4 s |
| "turn it on" | Turn it on. | none | "Nothing to turn on yet… the backtest timed out" (run3) | 476 ms | 1.72 s | 2.46 s |
| "what is autopilot doing" | What is Autopilot doing? | `autopilot_session{status}` | "Autopilot is not running… $0 spent out of a $25 daily limit… $5 per trade, SOL only, Meteora and Jupiter, max 1x, 60-second cooldown" (run8, no fork) | 363 ms | 0.84 + 1.16 s | **2.63 s** |
| "turn on autopilot with five dollars a trade, twenty a day, SOL only" | Turn on autopilot with five dollars a trade. Twenty a day, SOL only. | `autopilot_session{start, perTradeUsd:5, dailyUsd:20, markets:[SOL]}` → **held** | "That starts Autopilot trading by itself with the session wallet: up to $5 a trade and $20 a day, SOL only, on Meteora or Jupiter, no leverage, at most one trade a minute. Say yes, or press Confirm on the pad." | 9.45 s (one slow Deepgram finalize; 278 ms in run7) | 1.14 s (held: no 2nd round) | 10.9 s (run7 **1.86 s**) |
| "yes" | Yes. | held `autopilot_session` runs: policy, then start | "Autopilot did not start. Setup required: wallet mode "session". Setup required: Permissions auto-accept for spot trades. Setup required: Permissions auto-accept for one of the Autopilot's venues." The limits were saved. | 582 ms | none | 1.06 s |
| "what is autopilot doing" (again) | What is Autopilot doing? | `autopilot_session{status}` | "Not running… policy saved at $5 a trade, $20 a day, SOL only. It still needs setup…": the confirmed call is in the chat as a tool pair | 384 ms | 0.84 + 1.27 s | 2.79 s |
| "stop autopilot" | Stop autopilot. | `autopilot_session{stop}`, at once | "Autopilot is stopped. It was never running, so nothing is trading." | 431 ms | 1.32 + 0.83 s | 2.86 s |

### Before and after (same phrases, same path)

| Phrase | Before: first audio (STT / Aura first byte) | After: first audio (STT / Aura first byte) |
|---|---|---|
| set size | 16.6 s (7.4 s cold STT / 5.3 s) | 2.5 s (0.36 / 0.35 s) |
| XOR watching | 13.1 s (0.9 / 8.9 s) | 3.4 s (0.51 / 0.35 s) |
| buy $10 SOL | 17.7 s (0.5 / 8.2 s) | 5.5 s (0.41 / 0.75 s) |
| confirm over $10 | 7.9 s (0.5 / 4.7 s) | 2.5 s (0.32 / 0.37 s) |

The target was under 4 s from the end of speech to first audio for simple asks. It is met for one-tool asks (size, confirm-over,
held trade, yes, alert, record) at 2.2 to 3.4 s. Asks that need a quote (`route_trade` ≈ 1.2 s) or three model rounds land at 4 to 5.5 s.
`xor_look` (24 s) and `backtest` (60 s+) are slow tools, not slow voice.

## What changed (VOICE files)

- **Haiku 5.5 everywhere.** `voice.mjs` `CLAUDE_MODEL` now defaults to `claude-haiku-5-5` (it was `claude-opus-5`). Grep over
  `desk/main` and `apps/` finds no other model ids and no `temperature`, `top_p`, `top_k` or `budget_tokens`.
- **`llm.mjs` request audit.** The body is model, max_tokens, messages, system, tools, top-level `cache_control`, and
  `output_config.effort` only when configured. There is no sampling and no prefill. `stop_reason` is checked before content:
  - `refusal` → "I can't help with that one." with no tool calls. Haiku has no server-side fallback.
  - `max_tokens` → one retry at 16000, then any partial tool calls are dropped.

  Consecutive tool results go back as **one** user message of `tool_result` blocks, and failures carry `is_error`. Thinking blocks are
  replayed unchanged only for the current turn (`thinkingFrom`), so older turns never trip the history-edit check.
- **Prompt caching.** The system prompt is split at `SYSTEM_DATA_MARKER`. The rules and persona block, plus the last tool, carry
  `cache_control`. Measured: every voice turn's first round reads **9,223 cached tokens** (tools + rules), and second rounds read 10 to 16k.
- **Brief compaction (`persona.mjs` `promptBrief`).** The brief's `limits.allow` held 7,550 symbols, about 119k characters or
  **≈90k tokens on every voice turn** (run1: `cache_creation` 94.5k per turn, priced at Haiku's >100K tier). It now sends the first 40 and a
  count, plus a note that the desk gate checks the full list. Per-turn cache writes fell to 0.9 to 7.7k.
- **Streaming TTS** (`voice-deepgram.mjs` `speakStream`, `voice.mjs` `ttsStream`, a small change in `server.mjs` `speakReply`). Aura
  `linear16` at 16 kHz with `container=none` streams straight into 512-byte `speech_chunk` records. The firmware plays each one as it
  arrives. Aura first byte fell from 4.7 to 8.9 s to 0.35 to 0.9 s.
- **Pre-warm.**
  - At MIC down, `prewarmAgent` sends a Haiku `max_tokens: 0` request (system head + tools, about 760 ms, writes the cache while the
    owner is still talking) and `warmSpeech` opens Aura's connection.
  - At the final transcript, Aura is warmed a second time, because its connection idles out after about 5 s. In run6 the Aura first
    byte was 347 to 365 ms on every turn, against 656 to 900 ms in run5.
- **Fewer round trips.** A held trade ends the turn with the hold line, with no second model call. `buy20` and `long` each take one round.
  Voice uses `effort: low` (`XOR_VOICE_EFFORT` to change it), which measured the same speed as the default with shorter replies.
- **STT.** Keyterms `long SOL`, `short SOL`, `BTC`, `ETH`… fixed "long sold" and "BDC". CloseStream resolves 230 to 700 ms after the last
  packet; Finalize was measured and was not faster.
- **Held confirm by pad key** (`voice-confirm.mjs`, below). PADFLOWS already calls it from `padlink` bare ✓/✗ through
  `srv.padlink.answerHeld`.
- **Honest confirm speech.**
  - The old reply "Confirmed and sent." was false: it is now "OK. Buy $20 of SOL is on the pad. Hold YES to sign it." "Confirmed" is said
    only once a grant receipt carries a signature.
  - A perp ticket that cannot be quoted now says why, and that nothing is waiting.
- **No-grant voice trades** (`agent-tools.mjs`). When `route_trade` refuses with "no open grant", a spot buy or sell falls back to a gated
  `propose_trade` signal, and a SOL/ETH/BTC perp falls back to `pad_perp`. Both still need the pad's held YES. Predictions still need a grant.
- **Session Autopilot by voice** (`agent-tools.mjs` `autopilot_session`, `voice-confirm.mjs` `holdAction`, `policyWords`, `speakSetup`).
  - Actions: `status`, `start`, `stop` and `set_policy`. Status and stop run at once.
  - `start` is always held for the owner's yes, and so is any `set_policy` that loosens a limit (more per trade or per day, more leverage, a shorter cooldown, a new market or venue). The agent says the limits back, the pad shows a Confirm page, and a spoken yes or the pad's YES runs it. A lower limit applies at once.
  - Every limit goes through the module's own `validPolicy()` before anything is held. The schema bounds equal its caps, and a test probes each bound.
  - The module's `start()` errors are spoken as "Setup required: …" steps, without routes or JSON.
  - The desk's typed chat has no spoken confirm, so there start and raises are refused, not run unconfirmed. The web pad has no wallet, so `hosted-pad.mjs` refuses the tool.
  - `server.mjs` now records a confirmed held call in the voice chat as a tool call and result. Before this, Haiku called the next "yes" result "unverified" (run7); with it, it reads it back (run8).
- **Hosted brain** (`hosted-pad.mjs`). It uses the same thinking/`is_error` handling. `add_rule` and `attach_strategy` refuse with no
  on-chain grant, as `apps/pad-web` expects.

**Measured and reverted.** Moving the per-turn desk data into a mid-conversation `system` message after the question kept the whole
history cached (probe: 18,323 read against 90 written). In a full run, though, Haiku commented on the journal every turn, and its first
round got slower: 1.1 to 3.3 s against 0.7 to 2.2 s. The desk data stays in the top-level system.

## `voice-confirm.mjs` API (for PADFLOWS)

```js
import { answerHeldKey, VoiceConfirm } from "./voice-confirm.mjs";
// Bare pad key while a voice trade is held. Returns null when nothing is held, a pad decision is on screen, or the key is not yes/no.
const r = await answerHeldKey(voiceConfirm, "yes" | "no", { id /* optional held id */, decisionPending });
// r = { ok, confirmed | cancelled, tool, result, reply /* speak it */, headline /* "Confirmed" (signed) | "On the pad" | "Done" | "Not sent" | "Cancelled" */ }
await voiceConfirm.answer("yes", { id }); // same, without the null guard; nothing held → { ok:false, error:"Nothing waiting to confirm" }
voiceConfirm.pending();                    // the held call or null (60 s TTL)
```

## Claims audit: README "Hold MIC on the pad"

| Claim | Verdict |
|---|---|
| "The agent has 38 tools" | **Now 39.** `TOOLS.length === 39` since `autopilot_session` was added, and every tool named in the Say table exists. The README line needs the new count and the Autopilot row below. |
| "Claude Haiku answers" | **True now.** The voice path and `voice.mjs` both default to `claude-haiku-5-5`. `voice.mjs` defaulted to Opus before. |
| Set my trade size → `set_size` | **True** (run5). |
| XOR watching / look / take → `xor_status`, `xor_look`, `take_xor_call` | `xor_status` and `xor_look` are **true**; look takes 24 s. Take was **not exercised**: XOR had no new call, and the agent said so. |
| Buy ten dollars of SOL → `route`, `propose_trade`, `route_trade` | **True, with fork fills.** |
| Long ETH five x → `pad_perp` | **Tool true.** A $5 size is refused under the $10 Jupiter Perps minimum. The SOL perp ticket needs `JUPPERPS_AUTHORITY` on the fork. |
| Backtest SOL momentum → `backtest` | **Fails cold:** the 60 s desk agent request timeout ends it first. |
| When SOL drops below 120 → `pad_perp_when` | **True** (armed). |
| Buy the dip on JUP / alert BTC 100k → `add_rule`, `set_alert` | **Tools true.** The JUP rule was refused on the fork (no JUP price there). The alert was set. |
| Run the momentum bot → `attach_strategy`, `start_bot` | **True**, but with no grant it runs in **signal mode**, while the README says bots "trade inside the on-chain grant's caps". |
| Up or down on BTC → `route_trade kind=prediction` | **The agent first asks for a side and a stake.** "Up, five dollars" → `route_trade` is refused with no grant, or finds no round. |
| How has XOR been doing / trending → `xor_record`, `trending` | **True.** "Buy ten dollars of TWO" (`buy_trending`) was not run. |
| Confirm anything over ten → `set_confirm_over`, then "yes" runs the held call unchanged | **True, with fork fills.** |
| "Turn it on" (after a backtest) → `turn_on_backtest` | **Not provable** while the backtest times out. The agent answers honestly. |
| New row for the README: "What is autopilot doing", "Turn on autopilot with five dollars a trade, twenty a day, SOL only", "Stop autopilot" → `autopilot_session` (status / start / stop / set_policy; start and raised limits wait for a yes) | **True** (run8, real Haiku on desk 8718). Start reached the module and was refused with its three "Setup required" steps, because this desk is not in session-wallet mode and has no auto-accept permissions. A fill by the Autopilot is not shown here. |
| "the pad's physical YES key only reaches the desk while a trade decision is on screen" | **Stale on the desk side.** The bare ✓/✗ key now answers a held voice trade (padsim, run5 `long`). It is true on hardware until FIRMWARE's build is flashed. |

## Found for other owners (not changed here)

- **PADFLOWS, `padlink.mjs`.** `receive()` is serialized per peer, and the voice `end` frame awaits the whole turn (STT, agent, TTS)
  inside that chain. A long turn therefore blocks pings. In run2 a 95 s backtest turn made the pad session drop ("offline: nothing
  will execute"). Suggestion: run `live.finish()` → answer → speak off `p.tail`, keeping only the frame decode serialized.
- **Desk server / SIGNALS.**
  - The agent tool request in `server.mjs` uses `AbortSignal.timeout(60000)`, and a cold `/backtest` takes longer. The hosted brain
    solves this with a job cache and "ask again"; the desk should do the same, or allow about 120 s for `/backtest`.
  - Route quotes on the fork are labelled "mainnet", so the model said "Meteora quotes SOL at $70.15 on mainnet".
- **SIGNALS, `autopilot-session.mjs`.** `status()` could include `setup: this.preflight()`. The voice tool could then say the missing setup before asking for a yes, instead of after it.
- **Orchestrator, README.** Update the rows marked stale or partial above: the YES-key limit line, bots in signal mode without a
  grant, and Up/Down asking for a side first.

## Tests (each file on its own)

`desk/test/voice-autopilot.test.mjs` is new (5 tests). It drives the real `SessionAutopilot` through the real `agent-routes.mjs`
routes: caps, raises, holds, yes and no, Setup required, a real start and stop. `desk/test/llm-haiku.test.mjs` is new. It runs live against `claude-haiku-5-5` when the key is set: pre-warm with `max_tokens: 0`, then
`cache_read_input_tokens > 0` on the repeat. The other test files are existing ones; some gained tests.
See the report for pass/fail counts.
