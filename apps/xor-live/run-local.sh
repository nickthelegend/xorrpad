#!/usr/bin/env bash
# Run XOR Live on this Mac with the keys from ~/.config/grokbot (never printed). PORT defaults to 8790.
set -euo pipefail
cd "$(dirname "$0")"
set -a
for f in coingecko anthropic deepgram xor-live; do . "$HOME/.config/grokbot/$f.env"; done
[ -f "$HOME/.config/grokbot/solana-rpc.env" ] && . "$HOME/.config/grokbot/solana-rpc.env" && SOLANA_READ_RPC="${SOLANA_URL:-}"
set +a
export COINGECKO_PLAN=pro PORT="${PORT:-8790}" DATA_DIR="${DATA_DIR:-$PWD/.data}"
exec node server.mjs
