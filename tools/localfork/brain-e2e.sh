#!/usr/bin/env bash
# MIT · Copyright (c) 2026 Nivesh Gajengi
# Hosted brain, local keys, end to end (desk/test/brain.fork.e2e.test.mjs) under chain lock v2 ("xorrpad-brain"):
#   bash tools/localfork/brain-e2e.sh phoenix   a local Phoenix fork (tools/phoenix-fork/build.mjs data) on :8740
#   bash tools/localfork/brain-e2e.sh fork      tools/localfork/start.sh (pm-AMM, Meteora, grant program)
# Brain: ~/.config/grokbot/xorrpad-cloud.env (XORR_BRAIN_URL, XORR_BRAIN_TOKEN; never printed). Desk :8744, pad :8745.
set -euo pipefail
PHASE="${1:?usage: brain-e2e.sh phoenix|fork}"
HERE="$(cd "$(dirname "$0")" && pwd)"; REPO="$(cd "$HERE/../.." && pwd)"
LOCK="/Volumes/Extreme SSD/Projects/grokbot/.locks/chain"
set -a; . "$HOME/.config/grokbot/xorrpad-cloud.env"; [ -f "$HOME/.config/grokbot/xor-live.env" ] && . "$HOME/.config/grokbot/xor-live.env"; set +a
export XOR_LIVE_URL="${XOR_LIVE_URL:-https://xor-live.201-18-198-162.sslip.io}"
FREE=$(memory_pressure | tail -1 | sed -E 's/.*: ([0-9]+)%.*/\1/')
[ "${FREE:-0}" -ge 20 ] || { echo "refusing: only ${FREE}% memory free" >&2; exit 1; }
PID="" TOOK=""
cleanup() {
  if [ -n "$PID" ]; then kill "$PID" 2>/dev/null || true; wait "$PID" 2>/dev/null || true; fi
  if [ -n "$TOOK" ] && grep -q "^xorrpad-brain " "$LOCK/owner" 2>/dev/null; then rm -rf "$LOCK"; fi
}
trap cleanup EXIT INT TERM
stale() { local pid; pid="$(sed -nE 's/.*pid=([0-9]+).*/\1/p' "$LOCK/owner" 2>/dev/null || true)"; [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null; }
WAITED=0
until mkdir "$LOCK" 2>/dev/null; do
  if stale; then echo "== stale chain lock ($(cat "$LOCK/owner" 2>/dev/null)): taking it over"; rm -rf "$LOCK"; continue; fi
  [ "$WAITED" -lt "${XORR_LOCK_WAIT:-2400}" ] || { echo "gave up waiting for the chain lock: $(cat "$LOCK/owner" 2>/dev/null)" >&2; exit 1; }
  echo "waiting for the chain lock ($(cat "$LOCK/owner" 2>/dev/null))"; sleep 20; WAITED=$((WAITED + 20))
done
TOOK=1; echo "xorrpad-brain $(date -u +%FT%TZ) pid=$$" > "$LOCK/owner"
if [ "$PHASE" = phoenix ]; then
  export XORR_PHOENIX_FORK_DIR="${XORR_PHOENIX_FORK_DIR:-$(cd "$REPO/.." && pwd)/xorrpad-brain-phoenix-fork}"
  BIN="${XORR_AGAVE_VALIDATOR:-/Volumes/Extreme SSD/Projects/grokbot/projects/clashy/chain/.localnet/agave-4.5.0-beta.0/solana-release/bin/solana-test-validator}"
  [ -f "$XORR_PHOENIX_FORK_DIR/meta.json" ] || (cd "$REPO" && node --env-file-if-exists=.env tools/phoenix-fork/build.mjs)
  cd "$XORR_PHOENIX_FORK_DIR"; rm -rf ledger
  ARGS=(--ledger ledger --reset --quiet --rpc-port 8740 --faucet-port 8742 --gossip-port 8743 --dynamic-port-range 8800-8830 --bind-address 127.0.0.1
    --account-dir accounts --clone-feature-set --url https://api.mainnet-beta.solana.com)
  for p in $(node -e 'console.log(JSON.parse(require("fs").readFileSync("meta.json")).programs.join(" "))'); do ARGS+=(--bpf-program "$p" "accounts/$p.so"); done
  "$BIN" "${ARGS[@]}" > validator.out 2>&1 &
  PID=$!; echo "xorrpad-brain $(date -u +%FT%TZ) pid=$PID" > "$LOCK/owner"; cd "$REPO"
  for i in $(seq 1 90); do
    curl -sf -X POST -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' http://127.0.0.1:8740 | grep -q ok && break
    kill -0 "$PID" 2>/dev/null || { echo "validator exited"; tail -20 "$XORR_PHOENIX_FORK_DIR/validator.out"; exit 1; }
    sleep 2
  done
  GEN="$(curl -s -X POST -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getGenesisHash"}' http://127.0.0.1:8740 | python3 -c 'import json,sys;print(json.load(sys.stdin)["result"])')"
  export SOLANA_RPC=http://127.0.0.1:8740 PMAMM_RPC=http://127.0.0.1:8740 XORR_LOCALFORK=1 XORR_LOCALFORK_GENESIS="$GEN" XORR_BRAIN_E2E=phoenix
  echo "== Phoenix fork up on :8740 (validator pid $PID)"
else
  OUT="$(XORR_LOCALFORK_PORTS="8746 8748 8749 8800-8830" zsh "$HERE/start.sh")"; echo "$OUT" | tail -1
  PID="$(cat "${XORR_LOCALFORK_DIR:-$(cd "$REPO/.." && pwd)/xorrpad-localfork}/validator.pid")"
  echo "xorrpad-brain $(date -u +%FT%TZ) pid=$PID" > "$LOCK/owner"
  eval "$(echo "$OUT" | grep '^export ')"
  export XORR_BRAIN_E2E=fork
fi
cd "$REPO" && node --env-file-if-exists=.env --test --test-force-exit --test-concurrency=1 desk/test/brain.fork.e2e.test.mjs
