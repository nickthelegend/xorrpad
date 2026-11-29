#!/usr/bin/env bash
# MIT · Copyright (c) 2026 Nivesh Gajengi
# FILM: the Phoenix perps fork, live, for one take. Same steps as tools/phoenix-fork/run.sh (build.mjs reads mainnet
# read-only; a local Agave validator on :8970 with those accounts; send.mjs runs register, deposit, open, close,
# withdraw and the Flight builder flow as real transactions), then, while the validator is still up, films the Flight
# open's explorer page (tools/film/takes.mjs phoenix) and stops it. Chain lock v2 as "xorrpad-film".
#   bash tools/film/phoenix-take.sh <takesDir>
# send.mjs rewrites docs/proof/phoenix-fork.json; restore it with git checkout if the film run should not change it.
set -euo pipefail
OUT="${1:?usage: phoenix-take.sh <takesDir>}"
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
PF="$REPO/tools/phoenix-fork"
export XORR_PHOENIX_FORK_DIR="${XORR_PHOENIX_FORK_DIR:-$(cd "$REPO/.." && pwd)/xorrpad-phoenix-fork}"
BIN="${XORR_AGAVE_VALIDATOR:-/Volumes/Extreme SSD/Projects/grokbot/projects/clashy/chain/.localnet/agave-4.5.0-beta.0/solana-release/bin/solana-test-validator}"
LOCK="/Volumes/Extreme SSD/Projects/grokbot/.locks/chain"
PORT=8970
[ -x "$BIN" ] || { echo "Setup required: XORR_AGAVE_VALIDATOR (an Agave 4.5 solana-test-validator)" >&2; exit 1; }
export XORR_AGAVE_VERSION="$("$BIN" --version | head -1)"
mkdir -p "$XORR_PHOENIX_FORK_DIR"
FREE=$(memory_pressure | tail -1 | sed -E 's/.*: ([0-9]+)%.*/\1/')
[ "${FREE:-0}" -ge 20 ] || { echo "refusing: only ${FREE}% memory free" >&2; exit 1; }
cd "$REPO"
node --env-file-if-exists=.env "$PF/build.mjs"
if lsof -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; then echo "refusing: something already listens on :$PORT" >&2; exit 1; fi
PID="" TOOK=""
cleanup() {
  if [ -n "$PID" ]; then kill "$PID" 2>/dev/null || true; wait "$PID" 2>/dev/null || true; fi
  if [ -n "$TOOK" ] && grep -q "^xorrpad-film " "$LOCK/owner" 2>/dev/null; then rm -rf "$LOCK"; fi
}
trap cleanup EXIT INT TERM
mkdir "$LOCK" || { echo "chain lock held: $(cat "$LOCK/owner" 2>/dev/null)" >&2; exit 1; }
TOOK=1
echo "xorrpad-film $(date -u +%FT%TZ) pid=$$" > "$LOCK/owner"
cd "$XORR_PHOENIX_FORK_DIR"
rm -rf ledger
ARGS=(--ledger ledger --reset --quiet --rpc-port $PORT --faucet-port 8972 --gossip-port 8973 --dynamic-port-range 8974-9010 --bind-address 127.0.0.1
  --account-dir accounts --clone-feature-set --url https://api.mainnet-beta.solana.com)
for p in $(node -e 'console.log(JSON.parse(require("fs").readFileSync("meta.json")).programs.join(" "))'); do ARGS+=(--bpf-program "$p" "accounts/$p.so"); done
"$BIN" "${ARGS[@]}" > validator.out 2>&1 &
PID=$!
echo "xorrpad-film $(date -u +%FT%TZ) pid=$PID" > "$LOCK/owner"
cd "$REPO"
for i in $(seq 1 90); do
  curl -sf -X POST -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' "http://127.0.0.1:$PORT" | grep -q ok && break
  kill -0 "$PID" 2>/dev/null || { echo "validator exited:" >&2; tail -20 "$XORR_PHOENIX_FORK_DIR/validator.out" >&2; exit 1; }
  sleep 2
done
echo "== fork up on :$PORT (validator pid $PID)"
XORR_PHOENIX_FORK_RPC="http://127.0.0.1:$PORT" node "$PF/send.mjs"
node "$HERE/takes.mjs" phoenix "$OUT"
