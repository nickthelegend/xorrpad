# Long Tail · AI Agents: self-judging against the published criteria

Judged 2026-12-07 after the film. The criteria come from the track pages: usefulness, central and effective use of
CoinGecko data, an end-to-end build reproducible from the README, Solana integration, and design and storytelling. No
numerical weights are published, so each criterion counts equally.

| Criterion | Score | Why | What would raise it |
|---|---|---|---|
| Usefulness | **8.5** | It does a real job: most new Solana pools are traps, and XOR reads all of them, says no in public with every rule counted, and calls at most one small trade. The owner keeps the last word (YES on a physical pad), and the desk's caps still apply. It passes when the market is bad, and that is on record. | A track record: a week of looks and calls (filled, passed, declined) on mainnet at a few dollars, with Nick's go-ahead and funds |
| CoinGecko data at work | **9** | Every stage runs on CoinGecko: discovery (trending + new pools), the screen, the deep read (hourly OHLCV, token info with holders and top-10 share), Claude's input, and the spoken reason, whose numbers must be ones it read. The film uses the Demo key on the official endpoints, and "Data by CoinGecko" appears wherever the data shows | The Analyst key (`COINGECKO_PLAN=pro`) for top holders; then use top holders and `megafilter` in the screen |
| Runnable from README | **8** | A 2-minute quick run (Node, the Python memory, one backend command) was verified on a fresh desk. The full fork run, the proof script and the film take are scripted, and `.env.example` lists every variable | The full run's pad simulator needs `arduino-cli` libraries for its native signer. A prebuilt `session-driver` or a hosted demo would remove that |
| Solana integration | **8.5** | Real Jupiter v6 one-hop swaps on the called pool, running the real program bytecode (JUP6, Pump.fun AMM, Raydium, Whirlpool) on a mainnet fork snapshotted in one slot. Mint and freeze authorities are read from mainnet. The session wallet signs only after ✓, with a permit bound to the message. Signatures are in the repo | A mainnet fill: it needs Nick's yes and funds (`XORR_ALLOW_MAINNET`) |
| Design + storytelling | **8** | The XORR look: the product is on screen from second one, and every check shows its value and threshold. The film is a 1:07 live take, from TAIL on the pad through XOR's call and YES to the fill on Explorer | Re-shoot with the desk's own spoken call audible (the speech server was down during the take). Add 20 s of problem framing at the end ("why most new pools are traps"). A hosted guest link would let judges talk to XOR themselves |

**Overall: about 8.5.** The three things that would most move it toward 9 are all Nick's:
1. A public demo URL. The XOR demo guest link is built ([proof](../proof/guest-demo-fork.json)); it needs hosting.
2. The Analyst key, claimed by Dec 12.
3. A go-ahead for a few dollars on mainnet.

The film re-shoot with live speech needs no one; the deadline is Dec 15, so there is time.
