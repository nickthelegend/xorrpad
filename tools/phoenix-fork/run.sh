#!/usr/bin/env bash
# MIT · Copyright (c) 2026 Nivesh Gajengi
# Phoenix perps on a LOCAL mainnet fork, one command, no real money (ported from Clashy's chain/scripts/phoenix-fork):
#   1. build.mjs reads mainnet (read-only, XORR_MAINNET_RPC from the repo's .env, never printed) and writes the patched
#      accounts + the desk-built instructions into the fork dir (outside the repo);
#   2. under the chain lock (v2), a local Agave 4.5 validator starts on :8970 (websocket :8971) with those accounts and mainnet's feature
#      set, and send.mjs runs register, deposit, open SOL, reduce-only close, withdraw and the Flight builder flow as
#      real transactions -> docs/proof/phoenix-fork.json.
#   bash tools/phoenix-fork/run.sh
# Env: XORR_AGAVE_VALIDATOR (solana-test-validator path), XORR_PHOENIX_FORK_DIR (fork state), XORR_LOCK_WAIT (s).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
export XORR_PHOENIX_FORK_DIR="${XORR_PHOENIX_FORK_DIR:-$(cd "$REPO/.." && pwd)/xorrpad-phoenix-fork}"
BIN="${XORR_AGAVE_VALIDATOR:-/Volumes/Extreme SSD/Projects/grokbot/projects/clashy/chain/.localnet/agave-4.5.0-beta.0/solana-release/bin/solana-test-validator}"
LOCK="/Volumes/Extreme SSD/Projects/grokbot/.locks/chain"
PORT=8970
[ -x "$BIN" ] || { echo "Setup required: XORR_AGAVE_VALIDATOR (an Agave 4.5 solana-test-validator)" >&2; exit 1; }
export XORR_AGAVE_VERSION="$("$BIN" --version | head -1)"
mkdir -p "$XORR_PHOENIX_FORK_DIR"

# Memory: the validator holds a few hundred MB; refuse under pressure (16 GB Mac, other agents running).
FREE=$(memory_pressure | tail -1 | sed -E 's/.*: ([0-9]+)%.*/\1/')
echo "== memory free ${FREE}%"
[ "${FREE:-0}" -ge 20 ] || { echo "refusing: only ${FREE}% memory free" >&2; exit 1; }

echo "== $(date -u +%FT%TZ) reading mainnet state (read-only) and building the steps"
node "$HERE/build.mjs"

if lsof -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; then echo "refusing: something already listens on :$PORT" >&2; exit 1; fi

# Chain lock v2: take it with mkdir right before the validator starts; a lock is stale when its owner's pid is dead,
# or when it has no pid, is older than 15 min and no validator or anvil runs. Release only our own.
PID="" TOOK=""
cleanup() {
  if [ -n "$PID" ]; then kill "$PID" 2>/dev/null || true; wait "$PID" 2>/dev/null || true; fi
  if [ -n "$TOOK" ] && grep -q "^xorrpad-venues " "$LOCK/owner" 2>/dev/null; then rm -rf "$LOCK"; fi
}
trap cleanup EXIT INT TERM
stale() {
  local owner pid age
  owner="$(cat "$LOCK/owner" 2>/dev/null || true)"
  pid="$(printf '%s' "$owner" | sed -nE 's/.*pid=([0-9]+).*/\1/p')"
  if [ -n "$pid" ]; then ! kill -0 "$pid" 2>/dev/null; return; fi
  age=$(( $(date +%s) - $(stat -f %m "$LOCK/owner" 2>/dev/null || stat -f %m "$LOCK") ))
  [ "$age" -gt 900 ] && ! pgrep -f solana-test-validator >/dev/null && ! pgrep -x anvil >/dev/null
}
WAITED=0
until mkdir "$LOCK" 2>/dev/null; do
  if stale; then echo "== stale chain lock ($(cat "$LOCK/owner" 2>/dev/null || echo 'no owner')): taking it over"; rm -rf "$LOCK"; continue; fi
  [ "$WAITED" -lt "${XORR_LOCK_WAIT:-1200}" ] || { echo "gave up waiting for the chain lock: $(cat "$LOCK/owner" 2>/dev/null)" >&2; exit 1; }
  echo "waiting for the chain lock ($(cat "$LOCK/owner" 2>/dev/null))"; sleep 30; WAITED=$((WAITED + 30))
done
TOOK=1
echo "xorrpad-venues $(date -u +%FT%TZ) pid=$$" > "$LOCK/owner"

cd "$XORR_PHOENIX_FORK_DIR"
rm -rf ledger
ARGS=(--ledger ledger --reset --quiet --rpc-port $PORT --faucet-port 8972 --gossip-port 8973 --dynamic-port-range 8974-9010 --bind-address 127.0.0.1
  --account-dir accounts --clone-feature-set --url https://api.mainnet-beta.solana.com)
for p in $(node -e 'console.log(JSON.parse(require("fs").readFileSync("meta.json")).programs.join(" "))'); do ARGS+=(--bpf-program "$p" "accounts/$p.so"); done
"$BIN" "${ARGS[@]}" > validator.out 2>&1 &
PID=$!
echo "xorrpad-venues $(date -u +%FT%TZ) pid=$PID" > "$LOCK/owner"
cd - >/dev/null
for i in $(seq 1 90); do
  curl -sf -X POST -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' "http://127.0.0.1:$PORT" | grep -q ok && break
  kill -0 "$PID" 2>/dev/null || { echo "validator exited:" >&2; tail -20 "$XORR_PHOENIX_FORK_DIR/validator.out" >&2; exit 1; }
  sleep 2
done
echo "== fork up on :$PORT (validator pid $PID, $XORR_AGAVE_VERSION)"
XORR_PHOENIX_FORK_RPC="http://127.0.0.1:$PORT" node "$HERE/send.mjs"
