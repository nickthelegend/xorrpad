# Long Tail · AI Agents: self-judging against the published criteria

Judged 2026-12-07; re-judged after the live demo and film cut 2. The criteria come from the track pages: usefulness, central and effective use of
CoinGecko data, an end-to-end build reproducible from the README, Solana integration, and design and storytelling. No
numerical weights are published, so each criterion counts equally.

| Criterion | Score | Why | What would raise it |
|---|---|---|---|
| Usefulness | **9** | It does a real job: most new Solana pools are traps, and XOR reads all of them, says no in public with every rule counted, and calls at most one small trade. The owner keeps the last word (YES on a physical pad), and the desk's caps still apply. It passes when the market is bad, and that is on record. | The hosted page lets anyone watch XOR say no live (https://xorrpad-longtail.vercel.app). A week of looks and calls on mainnet at a few dollars would add a track record; that needs Nick's go-ahead and funds |
| CoinGecko data at work | **9** | Every stage runs on CoinGecko: discovery (trending + new pools), the screen, the deep read (hourly OHLCV, token info with holders and top-10 share), Claude's input, and the spoken reason, whose numbers must be ones it read. The film uses the Demo key on the official endpoints, and "Data by CoinGecko" appears wherever the data shows | The Analyst key (`COINGECKO_PLAN=pro`) for top holders; then use top holders and `megafilter` in the screen |
| Runnable from README | **8.5** | A 2-minute quick run (Node, the Python memory, one backend command) was verified on a fresh desk. The full fork run, the proof script and the film take are scripted, and `.env.example` lists every variable | **Live, no install:** https://xorrpad-longtail.vercel.app runs the same scout and pick on a server (read-only, cached hourly). The full fork run's pad simulator still needs `arduino-cli` libraries for its native signer |
| Solana integration | **8.5** | Real Jupiter v6 one-hop swaps on the called pool, running the real program bytecode (JUP6, Pump.fun AMM, Raydium, Whirlpool) on a mainnet fork snapshotted in one slot. Mint and freeze authorities are read from mainnet. The session wallet signs only after ✓, with a permit bound to the message. Signatures are in the repo | A mainnet fill: it needs Nick's yes and funds (`XORR_ALLOW_MAINNET`) |
| Design + storytelling | **8.5** | The XORR look: the product is on screen from second one, and every check shows its value and threshold. The film (cut 2, 1:52) is one live take, from TAIL on the pad through XOR passing, in its own voice, and the owner taking the trade with YES, to the fill on Explorer and the live demo | Cut 2 has XOR's own live voice: the pass, the owner's call and "Filled". It also has the why, and ends on the live demo. Still to gain: a music bed, and the very first seconds on the problem |

**Overall: about 8.8, rounding to 9.**
- **Done:** the live public demo, the official CoinGecko endpoints, and cut 2 of the film with XOR's own voice.
- **Still Nick's to do:**
  1. Claim the Analyst key (top holders) by Dec 12.
  2. Give the go-ahead for a few dollars on mainnet, for a real fill.
  3. Upload the film and submit.
