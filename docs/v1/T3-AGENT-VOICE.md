# T3 — models, tools, conversations and voice

The desk backend on port 8710 reads `ANTHROPIC_API_KEY` from `~/.config/grokbot/anthropic.env`
and `DEEPGRAM_API_KEY` from `~/.config/grokbot/deepgram.env` when needed. Models & keys shows
whether each is configured. Other provider keys can be saved through Electron safeStorage.

The default trading model is `claude-haiku-5-5`. Override it with `XORR_AGENT_MODEL`,
or set `XORR_VOICE_MODEL` for voice. Missing Anthropic credentials return
`Setup required: ANTHROPIC_API_KEY`. For an explicitly configured chat provider, **Load models**
queries its real catalog. Ollama supports local or Tailscale hosts and OpenAI-compatible services
use the configured API base URL.

The Chats pane lists/searches conversations, opens their transcripts, renames or
deletes them, and exports Markdown. Messages, assistant tool calls, tool results,
provider and model persist in private, atomic per-conversation JSON files in the
app data directory. Concurrent turns, rename and deletion on an active chat are
refused. Interrupted tool calls are recorded as interrupted on recovery and are
not replayed. A model/provider change applies to subsequent turns; each message
keeps its own metadata.

The agent exposes `route`, `propose_trade`, `positions`, `pm_markets`, `pm_stats`,
`backtest` and `explain_refusal`. Tools call the existing real desk endpoints.
`propose_trade` creates a T2 signal via `/signals`, including the memory and
permissions gate. Acceptance requires YES on the paired pad. The model has no accept, signing, execution or policy-write
tool. Tool calls/results appear in chat and authenticated `/events`. Backtest
uses T6's `POST /backtest`; without T6 it reports
`Setup required: T6 backtest engine`.

Edit or reset the persona in settings. The default is xorr's short, slang trader
voice. Fixed prompt rules retain exact supplied numbers, explain unknown fees or
liquidation as unavailable, state venue/risk, and distinguish proposals from
confirmed signatures. Deterministic proposal/auto-accept speech uses the gate's
final size and real quote values. Prompt instructions supplement the actual gate;
they do not authorize signing.

The microphone sends up to 12 seconds of signed 16-bit mono PCM at 16 kHz. Nova-3 streams
transcripts to the desk, and the buffered HTTP path also accepts recorded utterances. The desk
requests Aura-2 Thalia speech as 24 kHz mono WAV and converts it to ordered 16 kHz PCM for pad
I2S and desk playback. Enable desk playback with a user gesture.

With no Deepgram key, the desk reports `Setup required: DEEPGRAM_API_KEY`. The pad shows its
Voice off chip. A missing transcript directs the operator to type on the desk. A completed text
answer remains available if only speech output fails. To opt into local providers, select
`XORR_STT=whisper` and/or `XORR_TTS=chatterbox`. The legacy buffered route also respects these
selections.

## Authenticated HTTP surface

Use the existing pad bearer token for every endpoint below.

| Endpoint | Methods | Purpose |
| --- | --- | --- |
| `/agent/settings` | GET, POST | Provider, URL, model, key status, voice providers and editable persona. POST `{resetPersona:true}` resets style |
| `/agent/keys` | POST | `{provider,key}`; an empty key removes it; requires Electron encryption |
| `/agent/models` | GET | Real model discovery; optional provider/baseUrl/model query parameters |
| `/agent/chat` | POST | `{message,chatId?,speak?}`; creates a chat if needed |
| `/chats` | GET, POST | List/search with `?search=`, or create with optional `{title}` |
| `/chats/:id` | GET, POST, PATCH, DELETE | Read, send `{message,speak?}`, rename `{title}`, delete |
| `/chats/:id?export=markdown` | GET | Download Markdown including tools and results |

Chat replies retain their text if speech setup fails and return `voiceError`.
The desk displays that setup error. Local `/setup` also encrypts credentials;
changing the pad token takes effect after restarting the app.

## Verification

Run `cd desk && npm run test:agent`. See the T3 section of `TESTING.md` for
observed counts and limitations. Live Anthropic/Deepgram checks require their
respective desk credential files. Ollama runs only when localhost is reachable and
has a model. The real OS encryption test starts Electron without a window,
round-trips a generated secret, checks masked listing/ciphertext, and removes it.
No T3 test sends a blockchain transaction.

API formats were checked against [official OpenAI Chat Completions documentation](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create),
[Anthropic Messages](https://platform.claude.com/docs/en/api/messages/create),
[Ollama chat](https://docs.ollama.com/api/chat),
[Deepgram streaming STT](https://developers.deepgram.com/reference/speech-to-text/listen-streaming)
and [Deepgram speech synthesis](https://developers.deepgram.com/reference/text-to-speech/speak-request).
