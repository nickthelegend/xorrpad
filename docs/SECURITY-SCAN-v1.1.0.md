# Secret scan for v1.1.0

**Verdict: clean.** No real credential, private key, seed or keypair is in any commit on any ref, or in the working tree. The scanner reports 9 pattern hits; each was checked by hand with its value masked and is listed below with its classification.

Reproduce: `node tools/secret-scan.mjs docs/SECURITY-SCAN-v1.1.0.raw.md`. Exit 1 means hits to review, not leaks.

## Classification of every hit

| file | what it is | verdict |
|---|---|---|
| desk/test/credentials-env.test.mjs | `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` set to an `env-only…` fixture string to test the env loader | test fixture, not a key |
| desk/test/app-agent-wallet.test.mjs, app-d4.test.mjs, pad-v2.e2e.test.mjs, desk-ui.mjs, abilities-ui.mjs | `PAD_TOKEN` set to an `isolated-…` per-test bearer for a loopback desk | test fixture, not a credential |
| tools/render3d/benchmark.mjs | `PAD_TOKEN` set to an `isolated-…` loopback bearer | local fixture |
| desk/main/pmamm-stats.mjs | `TOKEN = "Tokenkeg…"`: the public SPL Token program id | public program id |

No Solana keypair was found in JSON or base58 form. Each 64-byte candidate is checked with the ed25519 relation, so transaction signatures are not counted. No `.env`, `id.json`, `*keypair*.json`, `.pem` or seed file was ever committed. Fork keys live outside the repository (`../xorrpad-localfork/keys`).

## Scanner output


- HEAD: `dca25d3`; refs scanned: 63 (every branch and tag); diff lines read: 1164220; worktree files: 2690
- Rules: Anthropic/OpenAI/GitHub/AWS keys, private key blocks, API_KEY/SECRET/TOKEN/PASSWORD assignments, Solana keypairs (JSON or base58, checked by the ed25519 relation), sensitive file names ever committed.
- Values are never printed: fingerprint = first 4 characters and length.

## Findings (9)

| rule | where | file | fingerprint |
|---|---|---|---|
| deepgram/elevenlabs/generic api key assignment | f8df72e9291c | desk/test/credentials-env.test.mjs | OPEN…(42) |
| deepgram/elevenlabs/generic api key assignment | b3ba2970daf2 | desk/test/credentials-env.test.mjs | ANTH…(45) |
| deepgram/elevenlabs/generic api key assignment | 6a64a6900df0 | desk/test/app-agent-wallet.test.mjs | PAD_…(37) |
| deepgram/elevenlabs/generic api key assignment | 1b82c9f5797e | desk/test/app-d4.test.mjs | PAD_…(37) |
| deepgram/elevenlabs/generic api key assignment | 335827a51a78 | desk/test/abilities-ui.mjs | PAD_…(35) |
| deepgram/elevenlabs/generic api key assignment | 13bef68d826e | tools/render3d/benchmark.mjs | PAD_…(41) |
| deepgram/elevenlabs/generic api key assignment | 9f5f5529a4c4 | desk/test/pad-v2.e2e.test.mjs | PAD_…(37) |
| deepgram/elevenlabs/generic api key assignment | 8271627bebad | desk/test/desk-ui.mjs | PAD_…(37) |
| deepgram/elevenlabs/generic api key assignment | 77bb0f120034 | desk/main/pmamm-stats.mjs | TOKE…(50) |
