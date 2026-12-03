#!/usr/bin/env bash
# Fork-only pad proofs. Reuse the snapshot and throwaway funding keys outside the repo.
# Requires the native drivers (sh firmware/test/run.sh). One isolated ledger per run.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root"
case "${1:-}" in grant|alert|perp|prediction) feature=$1;; *) echo 'Choose grant, alert, perp or prediction' >&2; exit 2;; esac
locks="$(cd ../grokbot && pwd)/.locks"
work=""
validator=""
owned=()
unlock(){
  if [[ -n "$validator" ]]; then kill "$validator" 2>/dev/null || true; wait "$validator" 2>/dev/null || true; fi
  if [[ -n "$work" && -s "$work/validator.pid" ]]; then
    local p; p=$(cat "$work/validator.pid")
    if [[ "$p" =~ ^[0-9]+$ ]]; then
      kill "$p" 2>/dev/null || true
      for _ in {1..100};do kill -0 "$p" 2>/dev/null || break;sleep .1;done
    fi
  fi
  [[ -z "$work" ]] || rm -rf "$work"
  for lock in "${owned[@]}"; do
    [[ "$(cat "$lock" 2>/dev/null)" != "$$" && "$(cat "$lock" 2>/dev/null)" != "xorrpad-hardware pid=$$" ]] || rm -rf "$(dirname "$lock")"
  done
}
trap unlock EXIT
trap 'exit 130' INT TERM
take(){
  local name=$1 file=$2 path="$locks/$1" record pid
  while ! mkdir "$path" 2>/dev/null;do
    record=$(cat "$path/$file" 2>/dev/null || true)
    pid=$(sed -nE 's/.*pid=([0-9]+).*/\1/p;s/^([0-9]+)$/\1/p' <<< "$record")
    if [[ "$pid" =~ ^[0-9]+$ ]] && ! kill -0 "$pid" 2>/dev/null && [[ "$record" == "$(cat "$path/$file" 2>/dev/null)" ]];then
      rm -rf "$path"
    else sleep 30;fi
  done
  if [[ "$name" == heavy ]];then echo $$ > "$path/$file";else echo "xorrpad-hardware pid=$$" > "$path/$file";fi
  owned=("$path/$file" "${owned[@]}")
}
mkdir -p "$locks"
take heavy pid
make -C tools/uipreview keyframes
take chain owner
work=$(mktemp -d "$root/../xorrpad-hardware-XXXXXXXX")
export XORR_LOCALFORK=1
if [[ "$feature" == perp ]];then
  export XORR_PHOENIX_FORK_DIR="${XORR_PHOENIX_FORK_DIR:-$root/../xorrpad-phoenix-fork}"
  bin="${XORR_AGAVE_VALIDATOR:-$root/../grokbot/projects/clashy/chain/.localnet/agave-4.5.0-beta.0/solana-release/bin/solana-test-validator}"
  args=(--ledger "$work/ledger" --quiet --rpc-port 8970 --faucet-port 8972 --gossip-port 8973
    --dynamic-port-range 8974-9010 --bind-address 127.0.0.1 --account-dir "$XORR_PHOENIX_FORK_DIR/accounts"
    --clone-feature-set --url https://api.mainnet-beta.solana.com)
  for p in $(node -e 'console.log(require(process.env.XORR_PHOENIX_FORK_DIR+"/meta.json").programs.join(" "))');do
    args+=(--bpf-program "$p" "$XORR_PHOENIX_FORK_DIR/accounts/$p.so")
  done
  "$bin" "${args[@]}" > "$work/validator.log" 2>&1 & validator=$!
  export SOLANA_RPC=http://127.0.0.1:8970 XORR_PAD_PERP_TEST=1
  for _ in {1..60};do kill -0 "$validator" || { tail -12 "$work/validator.log";exit 1; }
    solana cluster-version --url "$SOLANA_RPC" >/dev/null 2>&1 && break;sleep 1
  done
else
  source_dir="${XORR_LOCALFORK_DIR:-$root/../xorrpad-localfork}"
  [[ -f "$source_dir/accounts/musdc-localfork.json" && -f "$source_dir/keys/trader.json" ]] &&
    rg -q '"solPools"' "$source_dir/accounts/mainnet/snapshot.json" || { echo 'Prepare the tools/localfork snapshot and funding keys first' >&2;exit 1; }
  ln -s "$(cd "$source_dir/keys" && pwd)" "$work/keys"
  ln -s "$(cd "$source_dir/accounts" && pwd)" "$work/accounts"
  export XORR_LOCALFORK_DIR="$work" SOLANA_RPC=http://127.0.0.1:8930
  zsh tools/localfork/start.sh
fi
export PMAMM_RPC="$SOLANA_RPC"
XORR_LOCALFORK_GENESIS=$(solana genesis-hash --url "$SOLANA_RPC");export XORR_LOCALFORK_GENESIS
if [[ "$feature" == prediction ]];then
  (cd "${XORR_V2_SERVER:-$root/../xorr-v2/server}" && KEEPER_RPC="$SOLANA_RPC" ./node_modules/.bin/tsx keeper/fork-cycle.mjs --out "$work/keeper-cycle.json")
fi
suite=$feature
if [[ "$feature" == grant ]];then suite=hardware;fi
node --test "desk/test/pad-$suite-fork.test.mjs"
node tools/padsim/keys-capture-fork.mjs --hardware "docs/proof/pad-$feature-fork.json"
python3 tools/uipreview/v5-heroes.py
