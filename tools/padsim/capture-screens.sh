#!/usr/bin/env bash
# MIT · Copyright (c) 2026 Nivesh Gajengi
# A fresh funded film desk. Its private ledger, wallets and logs live only for the take.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root"
sources=${XORR_LOCALFORK_DIR:-"$root/../xorrpad-localfork"}
locks="$root/../grokbot/.locks"
owned=()
work= rig= voice=
release() {
  if [[ -n "$rig" ]]; then kill "$rig" 2>/dev/null || true; wait "$rig" 2>/dev/null || true; fi
  if [[ -n "$voice" ]]; then
    local children child
    children=$(pgrep -P "$voice" || true)
    kill "$voice" 2>/dev/null || true; wait "$voice" 2>/dev/null || true
    for child in $children; do kill "$child" 2>/dev/null || true; done
  fi
  if [[ -s "$work/validator.pid" && -n "$work" ]]; then
    local pid; pid=$(cat "$work/validator.pid")
    if [[ "$pid" =~ ^[0-9]+$ ]]; then
      kill "$pid" 2>/dev/null || true
      for _ in {1..100}; do kill -0 "$pid" 2>/dev/null || break; sleep .1; done
    fi
  fi
  [[ -z "$work" ]] || rm -rf "$work"
  for file in ${owned[@]+"${owned[@]}"}; do
    if [[ "$(cat "$file" 2>/dev/null)" == "$$" || "$(cat "$file" 2>/dev/null)" == "xorrpad-screens pid=$$" ]]; then
      rm -f "$file"; rmdir "$(dirname "$file")"
    fi
  done
}
trap release EXIT
trap 'exit 130' INT TERM HUP
take() {
  local path="$locks/$1" file="$locks/$1/$2" owner pid
  while ! mkdir "$path" 2>/dev/null; do
    owner=$(cat "$file" 2>/dev/null || true)
    pid=$(sed -nE 's/.*pid=([0-9]+).*/\1/p;s/^([0-9]+)$/\1/p' <<< "$owner")
    if [[ "$pid" =~ ^[0-9]+$ ]] && ! kill -0 "$pid" 2>/dev/null && [[ "$(cat "$file" 2>/dev/null)" == "$owner" ]]; then
      rm -f "$file"; rmdir "$path"
    else sleep 30; fi
  done
  if [[ "$1" == chain ]]; then echo "xorrpad-screens pid=$$" > "$file"; else echo $$ > "$file"; fi
  owned+=("$file")
}
mkdir -p "$locks"
take heavy pid
make -C tools/uipreview keyframes
take chain owner
for port in 8930 8710 8716 8797; do
  if nc -z 127.0.0.1 "$port"; then echo "Capture port $port is busy" >&2; exit 1; fi
done
sources=$(cd "$sources" && pwd)
for asset in keys/mint-authority.json keys/trader.json accounts/musdc-localfork.json accounts/mainnet/dlmm.so; do
  [[ -s "$sources/$asset" ]] || { echo "The funded fork is missing $asset" >&2; exit 1; }
done
work=$(mktemp -d "$root/../xorrpad-screens-XXXXXXXX")
mkdir -p "$work/accounts/mainnet"
ln -s "$(cd "$sources/keys" && pwd)" "$work/keys"
ln -s "$sources/accounts/musdc-localfork.json" "$work/accounts/musdc-localfork.json"
ln -s "$sources/accounts/mainnet/dlmm.so" "$work/accounts/mainnet/dlmm.so"
export XORR_LOCALFORK=1 XORR_LOCALFORK_DIR="$work" SOLANA_RPC=http://127.0.0.1:8930 PMAMM_RPC=http://127.0.0.1:8930
export XORR_CAPTURE_STARTED_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)
authority=$(cd "$work" && solana-keygen pubkey keys/mint-authority.json)
node --env-file-if-exists=.env tools/localfork/dump-mainnet.mjs "$authority"
zsh tools/localfork/start.sh > "$work/start.log" 2>&1
kill -0 "$(cat "$work/validator.pid")" || { tail -5 "$work/validator.log"; exit 1; }
XORR_LOCALFORK_GENESIS=$(solana genesis-hash --url "$SOLANA_RPC"); export XORR_LOCALFORK_GENESIS
if [[ "${1:-}" == --voice ]]; then
  shift
  if nc -z 127.0.0.1 8004; then echo 'Chatterbox port already occupied' >&2; exit 1; fi
  CHATTERBOX_DEVICE="${CHATTERBOX_DEVICE:-cpu}" "$root/../wave1/chatterbox-api/run.sh" > "$work/voice.log" 2>&1 & voice=$!
  for _ in {1..120}; do
    kill -0 "$voice" || exit 1
    if curl -fsS --max-time 2 http://127.0.0.1:8004/health -o /dev/null 2>/dev/null; then break; fi
    sleep 1
  done
  curl -fsS --max-time 2 http://127.0.0.1:8004/health -o /dev/null || { echo "Private Chatterbox did not become ready" >&2; exit 1; }
fi
# Cold SCAN must start without the optional cache of real public candles.
previous=
for argument in "$@"; do
  if [[ "$previous" == --part && "$argument" == scan-cold ]]; then unset XORR_CAPTURE_HISTORY_DIR; fi
  previous=$argument
done
export SIBYL_PY="${SIBYL_PY:-$root/.venv/bin/python}"
node --env-file-if-exists=.env --env-file-if-exists="$HOME/.config/grokbot/anthropic.env" tools/film/rig.mjs > "$work/rig.log" 2>&1 & rig=$!
for _ in {1..150}; do
  kill -0 "$rig" || { echo 'Fork desk exited during setup' >&2; exit 1; }
  if curl -fsS --max-time 2 http://127.0.0.1:8797/info -o /dev/null 2>/dev/null; then break; fi
  sleep 1
done
curl -fsS --max-time 2 http://127.0.0.1:8797/info -o /dev/null || { echo "Private fork desk did not become ready" >&2; exit 1; }
node tools/padsim/keys-capture-fork.mjs "$@"
