#!/usr/bin/env zsh
# MIT · Copyright (c) 2026 Nivesh Gajengi
# The pad's voice agent, end to end on a local fork (film/rehearsal only): start the fork and the film rig, then hold
# MIC once per question WAV (16 kHz mono s16) in order; the desk hears it (Deepgram), answers with its tools (Claude
# Haiku) and speaks (Deepgram Aura). After a turn whose name ends in -yes, ✓ is held on the ticket it proposed.
# A trade over the spoken-confirm threshold (default $25, desk/main/voice-confirm.mjs) is only said back and held: add a
# WAV of the owner saying "yes" as the next turn (name it …-yes so ✓ is then held on the ticket that yes put on the pad).
#   zsh tools/film/voice-pad.sh <outDir> q1.wav q2.wav q5-yes.wav …   (keys by name from KEY_ENV_FILES)
set -euo pipefail
OUT="${1:?usage: voice-pad.sh <outDir> <question.wav>…}"; shift; mkdir -p "$OUT"; OUT="${OUT:A}"
ROOT="${0:A:h}/../.."; cd "$ROOT"
FORK_DIR="${XORR_LOCALFORK_DIR:-$ROOT/../xorrpad-localfork}"
ENVS=(--env-file=.env); for f in ${=KEY_ENV_FILES:-}; do ENVS+=(--env-file="$f"); done
export PAD_TOKEN="${PAD_TOKEN:-xorr-film}" XOR_LIVE_URL="${XOR_LIVE_URL:-https://xor-live.201-18-198-162.sslip.io}"
# A rig already up (RIG_ONLY=1 left one running) is reused and left running; otherwise this script starts the fork
# (with the grant program) and the rig, and stops both when it ends.
if curl -s -m 2 -o /dev/null http://127.0.0.1:8797/info; then
  echo "rig already up: using it"
else
  [ -f "$FORK_DIR/validator.pid" ] && kill "$(cat "$FORK_DIR/validator.pid")" 2>/dev/null || true
  sleep 2
  eval "$(zsh tools/localfork/start.sh | head -1)"
  node $ENVS tools/film/rig.mjs > "$OUT/rig.log" 2>&1 &
  RIG=$!
  echo $RIG > "$OUT/rig.pid"
  if [ "${RIG_ONLY:-}" != 1 ]; then
    cleanup() { kill $RIG 2>/dev/null || true; [ -f "$FORK_DIR/validator.pid" ] && kill "$(cat "$FORK_DIR/validator.pid")" 2>/dev/null || true; }
    trap cleanup EXIT
  fi
  for i in {1..180}; do curl -s -m 2 -o /dev/null http://127.0.0.1:8797/info && break; kill -0 $RIG 2>/dev/null || { tail -20 "$OUT/rig.log"; exit 1; }; sleep 2; done
fi
# The agent trades inside an on-chain grant: open one (the pad simulator holds YES 3.8 s to sign it) unless one is open.
zsh tools/film/open-grant.sh || true
if [ "${RIG_ONLY:-}" = 1 ]; then echo "RIG_ONLY=1: rig left running (pid in $OUT/rig.pid, fork pid in $FORK_DIR/validator.pid)"; exit 0; fi
n=0
for wav in "$@"; do
  n=$((n+1)); name="${${wav:t}%.wav}"; dir="$OUT/$(printf %02d $n)-$name"
  echo "turn $n: $name"
  curl -s -m 400 -X POST http://127.0.0.1:8797/pad -d "$(node -e 'console.log(JSON.stringify({part:"mic",out:process.argv[1],speech:process.argv[2]}))' "$dir" "${wav:A}")" > "$dir.json" || true
  node -e 'const r=require(process.argv[1]);const s=(r.steps||[]).find(x=>x.detail==="mic-detail")||{};console.log("  heard → replied:",JSON.stringify(s.replyText||r.error||r).slice(0,400))' "$dir.json"
  if [[ "$name" == *-yes ]]; then
    curl -s -m 200 -X POST http://127.0.0.1:8797/pad -d "$(node -e 'console.log(JSON.stringify({part:"yes",out:process.argv[1]}))' "$dir-yes")" > "$dir-yes.json" || true
    node -e 'const r=require(process.argv[1]);console.log("  ✓:",JSON.stringify(r.error||r.steps?.at(-1)||r).slice(0,400))' "$dir-yes.json"
  fi
done
grep -E "mic |tool|signal|fill|error" "$OUT/rig.log" | tail -40 > "$OUT/rig-highlights.log" || true
