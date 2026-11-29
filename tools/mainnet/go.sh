#!/bin/zsh
# MIT · Copyright (c) 2026 Nivesh Gajengi
# xorrpad on mainnet in one command (Nick runs it after funding the wallet new-wallet.sh printed):
#
#   XORR_ALLOW_MAINNET=I_ACKNOWLEDGE_REAL_FUNDS tools/mainnet/go.sh --return <your own address> --i-understand-real-money [--lite]
#
#   1. deploy-grant.sh   deploys the grant program; upgrade authority goes to --return   (skipped with --lite)
#   2. prove.mjs         Phoenix round trip, Jupiter Perps long + short, Meteora BONK round trip,
#                        then the sweep: every token and all SOL back to --return (wallet ends at 0)
#   3. record.mjs table  fills the README mainnet table from docs/proof/mainnet.json
# Rehearse first with no money:  node tools/mainnet/prove.mjs --phoenix --perps --meme --dry-run --as <any funded address>
set -euo pipefail
HERE="${0:A:h}"; RET=""; REAL=""; LITE=0; RPC_ARGS=()
while (( $# )); do
  case "$1" in
    --return) RET="$2"; shift 2;;
    --i-understand-real-money) REAL="$1"; shift;;
    --lite) LITE=1; shift;;
    --url) RPC_ARGS=(--url "$2"); export SOLANA_RPC="$2"; shift 2;;
    *) echo "unknown argument: $1" >&2; exit 2;;
  esac
done
[[ -n "$RET" ]] || { echo "Setup required: --return <your own wallet address>" >&2; exit 1; }
[[ -n "$REAL" && "${XORR_ALLOW_MAINNET:-}" == I_ACKNOWLEDGE_REAL_FUNDS ]] || { echo "mainnet refused: pass --i-understand-real-money and set XORR_ALLOW_MAINNET=I_ACKNOWLEDGE_REAL_FUNDS" >&2; exit 1; }
if (( ! LITE )); then "$HERE/deploy-grant.sh" --upgrade-authority "$RET" --i-understand-real-money "${RPC_ARGS[@]}"; fi
node "$HERE/prove.mjs" --phoenix --perps --meme --return "$RET" --i-understand-real-money "${RPC_ARGS[@]/--url/--rpc}"
node "$HERE/record.mjs" table
