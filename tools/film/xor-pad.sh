#!/usr/bin/env zsh
# MIT · Copyright (c) 2026 Nivesh Gajengi
# XOR Live's call on the pad, end to end on a local fork (film/rehearsal only):
#   1. wait until XOR Live (XOR_LIVE_URL, default the hosted agent) has an open call with MIN_LEFT_S left;
#   2. snapshot that call's pool from mainnet (dump-longtail.mjs 1 <pool>) and restart the fork with it;
#   3. start the film rig with the desk following XOR Live, then run tools/film/xor-take.mjs <outDir>;
#   4. stop the rig and the fork it started.
#   XOR_FILL_TOKEN=… zsh tools/film/xor-pad.sh <outDir>
set -euo pipefail
OUT="${1:?usage: xor-pad.sh <outDir>}"; mkdir -p "$OUT"; OUT="${OUT:A}"
ROOT="${0:A:h}/../.."; cd "$ROOT"
XOR="${XOR_LIVE_URL:-https://xor-live.201-18-198-162.sslip.io}"; XOR="${XOR%/}"
MIN_LEFT_S="${MIN_LEFT_S:-420}"
[ -n "${XOR_FILL_TOKEN:-}" ] || { echo "Setup required: XOR_FILL_TOKEN (XOR Live's bearer for POST /api/fills)"; exit 1; }
FORK_DIR="${XORR_LOCALFORK_DIR:-$ROOT/../xorrpad-localfork}"

# REHEARSE_POOL=<CoinGecko pool> skips the wait: the fork and rig come up with that pool and the take waits for a call.
if [ -n "${REHEARSE_POOL:-}" ]; then POOL="$REHEARSE_POOL"; else
echo "waiting for an open XOR Live call at $XOR (needs ${MIN_LEFT_S}s left)…"
while :; do
  CALL=$(curl -s -m 10 "$XOR/api/badge" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const c=JSON.parse(s).call;if(c&&c.exp>=+process.argv[1])console.log(c.id)}catch{}})' "$MIN_LEFT_S" || true)
  [ -n "$CALL" ] && break; sleep 10
done
POOL=$(curl -s -m 10 "$XOR/api/call/$CALL" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const c=JSON.parse(s);console.log(c.cgPool||c.pool)})')
echo "call $CALL on pool $POOL"
fi

[ -f "$FORK_DIR/validator.pid" ] && kill "$(cat "$FORK_DIR/validator.pid")" 2>/dev/null || true
sleep 2
XORR_MAINNET_READ_RPC="${XORR_MAINNET_READ_RPC:-https://api.mainnet-beta.solana.com}" XORR_LOCALFORK_DIR="$FORK_DIR" node --env-file=.env tools/localfork/dump-longtail.mjs 1 "$POOL"
eval "$(XORR_FORK_NO_GRANT=1 zsh tools/localfork/start.sh | head -1)"
export XOR_LIVE_URL="$XOR" XOR_FILL_TOKEN PAD_TOKEN="${PAD_TOKEN:-xorr-film}"
node --env-file=.env tools/film/rig.mjs > "$OUT/rig.log" 2>&1 &
RIG=$!
cleanup() { kill $RIG 2>/dev/null || true; [ -f "$FORK_DIR/validator.pid" ] && kill "$(cat "$FORK_DIR/validator.pid")" 2>/dev/null || true; }
trap cleanup EXIT
for i in {1..180}; do curl -s -m 2 -o /dev/null http://127.0.0.1:8797/info && break; kill -0 $RIG 2>/dev/null || { tail -20 "$OUT/rig.log"; exit 1; }; sleep 2; done
node tools/film/xor-take.mjs "$OUT"
