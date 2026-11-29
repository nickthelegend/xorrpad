#!/bin/zsh
# MIT · Copyright (c) 2026 Nivesh Gajengi
# Deploy the XORR agent-grant program (programs/xorr-grant) at 84A4WhY3FHciSoQ1k5cQEELEoD4j5RErr1itoofZvfDJ.
#
#   XORR_ALLOW_MAINNET=I_ACKNOWLEDGE_REAL_FUNDS tools/mainnet/deploy-grant.sh \
#     --upgrade-authority <your own wallet address> --i-understand-real-money [--url <mainnet RPC>]
#
# - Mainnet needs BOTH the flag and the env var; the opted-in local fork (XORR_LOCALFORK=1 and its
#   genesis in XORR_LOCALFORK_GENESIS) needs neither. Any other cluster is refused.
# - Pays from the xorrpad wallet (~/.config/xorrpad-mainnet/wallet.json, or --wallet <path>).
# - Prints addresses and signatures only. Never prints or copies a key.
# - Hands the upgrade authority to --upgrade-authority right after the deploy, so no Mac-only key
#   controls the program. Leftover SOL goes home with: prove.mjs --sweep-only --return <address>.
# - Records programId, programdata, authority, slot, signature and the .so sha256 in
#   docs/proof/mainnet.json (docs/proof/mainnet-dryrun.json on the fork) and fills the README table.
set -euo pipefail
HERE="${0:A:h}"; ROOT="${HERE:h:h}"
URL="${SOLANA_RPC:-https://api.mainnet-beta.solana.com}"; WALLET="${XORR_MAINNET_DIR:-$HOME/.config/xorrpad-mainnet}/wallet.json"
AUTH=""; REAL=0; CU_PRICE="${XORR_DEPLOY_CU_PRICE:-20000}"
while (( $# )); do
  case "$1" in
    --url) URL="$2"; shift 2;;
    --wallet) WALLET="$2"; shift 2;;
    --upgrade-authority) AUTH="$2"; shift 2;;
    --i-understand-real-money) REAL=1; shift;;
    *) echo "unknown argument: $1" >&2; exit 2;;
  esac
done
MAINNET_GENESIS=5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d
GENESIS=$(solana genesis-hash --url "$URL")
if [[ "$GENESIS" == "$MAINNET_GENESIS" ]]; then
  [[ $REAL == 1 && "${XORR_ALLOW_MAINNET:-}" == "I_ACKNOWLEDGE_REAL_FUNDS" ]] || { echo "mainnet refused: pass --i-understand-real-money and set XORR_ALLOW_MAINNET=I_ACKNOWLEDGE_REAL_FUNDS" >&2; exit 1; }
  CLUSTER=mainnet-beta; PROOF=mainnet.json
elif [[ "${XORR_LOCALFORK:-}" == 1 && "$GENESIS" == "${XORR_LOCALFORK_GENESIS:-}" ]]; then
  CLUSTER=localfork; PROOF=mainnet-dryrun.json
else
  echo "refused: only mainnet or the opted-in local fork" >&2; exit 1
fi
[[ -n "$AUTH" ]] || { echo "Setup required: --upgrade-authority <your own wallet address>" >&2; exit 1; }
[[ -f "$WALLET" ]] || { echo "Setup required: wallet $WALLET (tools/mainnet/new-wallet.sh)" >&2; exit 1; }
# The Solana CLI cannot read a keypair path that contains a space ("Extreme SSD"), so run from the
# repo root with relative paths. Keys are never copied.
cd "$ROOT"
WALLET=$(python3 -c 'import os,sys;p=os.path.abspath(sys.argv[1]);r=os.path.relpath(p);print(r if " " in p else p)' "$WALLET")
[[ "$WALLET" != *" "* ]] || { echo "Setup required: keep the wallet at a path without spaces (it is $WALLET)" >&2; exit 1; }
SO="target/deploy/xorr_grant.so"; PROGRAM_KEY="target/deploy/xorr_grant-keypair.json"
[[ -f "$SO" && -f "$PROGRAM_KEY" ]] || { echo "Setup required: anchor build -p xorr_grant (target/deploy/xorr_grant.so + its program keypair)" >&2; exit 1; }
PROGRAM_ID=$(solana-keygen pubkey "$PROGRAM_KEY")
DECLARED=$(sed -nE 's/^declare_id!\("([1-9A-HJ-NP-Za-km-z]+)"\);/\1/p' "$ROOT/programs/xorr-grant/src/lib.rs")
[[ "$PROGRAM_ID" == "$DECLARED" ]] || { echo "program keypair $PROGRAM_ID differs from declare_id! $DECLARED" >&2; exit 1; }
PAYER=$(solana-keygen pubkey "$WALLET")
SIZE=$(stat -f %z "$SO"); SHA=$(shasum -a 256 "$SO" | cut -d' ' -f1)
BAL0=$(solana balance "$PAYER" --url "$URL" --lamports | cut -d' ' -f1)
NEED=$(( $(solana rent "$SIZE" --lamports | sed -nE 's/.*: ([0-9]+) lamports/\1/p') * 2 + 50000000 ))
echo "cluster=$CLUSTER program=$PROGRAM_ID payer=$PAYER size=$SIZE balance=$BAL0 need≈$NEED (programdata + upload buffer + fees)"
(( BAL0 >= NEED )) || { echo "Setup required: fund $PAYER with at least $NEED lamports" >&2; exit 1; }
if solana program show "$PROGRAM_ID" --url "$URL" >/dev/null 2>&1; then echo "already deployed: $PROGRAM_ID (use solana program upgrade flow, not this script)" >&2; exit 1; fi

# If the upload dies half way, close our own upload buffers so their rent comes back to the payer.
cleanup() { solana program close --buffers --keypair "$WALLET" --url "$URL" >/dev/null 2>&1 || true; }
trap 'cleanup' ERR

OUT=$(solana program deploy "$SO" --program-id "$PROGRAM_KEY" --keypair "$WALLET" --upgrade-authority "$WALLET" \
  --max-len "$SIZE" --url "$URL" --with-compute-unit-price "$CU_PRICE" --max-sign-attempts 50 --use-rpc --output json-compact)
SIG=$(print -r -- "$OUT" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(j.signature||"")})')
solana program set-upgrade-authority "$PROGRAM_ID" --new-upgrade-authority "$AUTH" --skip-new-upgrade-authority-signer-check \
  --upgrade-authority "$WALLET" --keypair "$WALLET" --url "$URL" >/dev/null
SHOW=$(solana program show "$PROGRAM_ID" --url "$URL" --output json-compact)
BAL1=$(solana balance "$PAYER" --url "$URL" --lamports | cut -d' ' -f1)
JSON=$(print -r -- "$SHOW" | CLUSTER="$CLUSTER" SIG="$SIG" SHA="$SHA" SIZE="$SIZE" SPENT=$(( BAL0 - BAL1 )) PAYER="$PAYER" GENESIS="$GENESIS" node -e '
let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const p=JSON.parse(s),e=process.env;
console.log(JSON.stringify({cluster:e.CLUSTER,genesis:e.GENESIS,programId:p.programId,programData:p.programdataAddress,upgradeAuthority:p.authority,
 lastDeploySlot:p.lastDeploySlot,dataLen:p.dataLen,programDataLamports:p.lamports,signature:e.SIG||null,soBytes:Number(e.SIZE),soSha256:e.SHA,
 payer:e.PAYER,payerSpentLamports:Number(e.SPENT),deployedAt:new Date().toISOString()}))})')
node "$HERE/record.mjs" set "$PROOF" deploy "$JSON"
[[ "$CLUSTER" == mainnet-beta ]] && node "$HERE/record.mjs" table
echo "$JSON"
echo "verify (after the repo is public): solana-verify verify-from-repo -u $URL --program-id $PROGRAM_ID https://github.com/nickthelegend/xorrpad --library-name xorr_grant --mount-path programs/xorr-grant"
