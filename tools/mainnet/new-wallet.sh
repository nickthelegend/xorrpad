#!/bin/zsh
# MIT · Copyright (c) 2026 Nivesh Gajengi
# Creates the dedicated xorrpad mainnet wallet OUTSIDE the repo, mode 600, and prints only its public
# address. It never prints, copies or uploads the secret. Run by Nick: tools/mainnet/new-wallet.sh
set -eu
DIR="${XORR_MAINNET_DIR:-$HOME/.config/xorrpad-mainnet}"
KEY="$DIR/wallet.json"
mkdir -p "$DIR"; chmod 700 "$DIR"
if [ -e "$KEY" ]; then echo "wallet exists (not overwritten): $(solana-keygen pubkey "$KEY")"; exit 0; fi
umask 077
solana-keygen new --no-bip39-passphrase --silent --outfile "$KEY" >/dev/null 2>&1
chmod 600 "$KEY"
echo "xorrpad mainnet wallet: $(solana-keygen pubkey "$KEY")"
echo "keypair file: $KEY (mode 600, outside the repo; back it up offline before funding)"
