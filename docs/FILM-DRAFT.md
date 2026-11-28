# xorrpad — submission film draft (beat sheet only, not rendered)

Target ≤ 3:00. Rules it follows: the live product inside the first 15 s, no title cards up front,
every number on screen is a real answer, every fill shows its explorer proof, provenance badged
(`LIVE · devnet`, `LOCAL FORK`, `SIMULATION · padsim`), narration in Chatterbox, the pad's own
earcons as the sound effects. Raw material already exists: 13 workflow films recorded on firmware
4.0.0 (`grokbot/videos/xorrpad-workflows/films4/`) and the local-fork e2e run.

| Time | Beat | Shot | Proof on screen |
|---|---|---|---|
| 0:00–0:12 | Hook: a hand-sized pad trades Solana prediction markets | XOR Desktop's live 3D pad, Predict screen on the mirror, knob turning through live pm-AMM markets | Live devnet market question + YES odds (`LIVE · devnet` badge) |
| 0:12–0:30 | The problem in one line: trading terminals make every action one click from a mistake; prediction markets need a deliberate, fast surface | Desk → Markets, the pm-AMM tab | — |
| 0:30–0:55 | The pm-AMM trade, end to end | Press YES (proposes) → CHECK screen with size/price/fee/60 s → hold YES → fill → receipt | `LOCAL FORK` badge: real pm-AMM program cloned from devnet, explorer custom-RPC link, YES shares landing in the agent wallet. **Swap for a devnet fill once the keeper is funded** |
| 0:55–1:05 | Close it from the pad | `pmamm:<market>:yes:close` → SELL on the CHECK screen → hold YES → shares sold; Portfolio shows 0 | `LOCAL FORK` close signature + `/pm/positions` read-back |
| 1:05–1:15 | A meme, same two-step | Bonk → BUY $2 → 944,753 BONK lands; SELL $5 sells exactly what's held, nothing more | Meteora DLMM signatures (mainnet pool snapshot on the fork) |
| 1:15–1:25 | Auto-accept, capped | Policy: pm-AMM predictions auto-accept ≤ $5 → pad announces "Auto-accepting buy yes…" → fill; an $8 proposal is refused | Second signature + `permissions.per_trade` refusal on the pad |
| 1:25–1:50 | Discipline in firmware | Tilt guard: one trade per hour → second YES refused → Cooldown 59:49; desktop Accept also refused (F10) | Pad frame + Activity entry |
| 1:50–2:10 | KILL and panic flatten | Hold KILL 2 s → STOPPED → flatten plan lists exactly what's missing | Plan record on the pad |
| 2:10–2:30 | Every venue, one pad | Markets: Jupiter, Meteora, Phoenix, Jupiter Perps, pm-AMM live counts; SCAN answer | Live venue counts |
| 2:30–2:50 | Why pm-AMM | One line each: expiry-aware liquidity, a quote without an order book, the pad's two-step YES fits short-dated questions | pm-AMM docs link |
| 2:50–3:00 | Close | The pad on the desk, "xorrpad · XORR hardware", repo URL | — |

Open items before rendering: a funded devnet keeper for a `LIVE · devnet` fill (docs/NICK.md),
Nick's pick of XORR vs xorrpad as the event entry, and the real deadline.
