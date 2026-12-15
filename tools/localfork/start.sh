#!/bin/zsh
# Local fork for rehearsal. One validator holds both:
#   - predictions: the real pm-AMM program (and Metaplex Token Metadata) cloned from devnet, and the
#     devnet mUSDC mint with a throwaway local mint authority;
#   - memes: the real Meteora DLMM program dumped from mainnet, a mainnet snapshot of the BONK/USDC
#     pool it trades against (tools/localfork/dump-mainnet.mjs), and mainnet USDC with a throwaway
#     local mint authority.
#   - the agent grant: the XORR grant program built from programs/xorr-grant.
# Nothing here touches devnet or mainnet state; mainnet and devnet are only read.
D="${XORR_LOCALFORK_DIR:-${0:A:h}/../../../xorrpad-localfork}"  # keys + ledger live OUTSIDE the repo
HERE="${0:A:h}"
mkdir -p "$D/keys" "$D/accounts"; cd "$D"
[ -f keys/mint-authority.json ] || solana-keygen new --no-bip39-passphrase -s -o keys/mint-authority.json >/dev/null
[ -f keys/trader.json ] || solana-keygen new --no-bip39-passphrase -s -o keys/trader.json >/dev/null
A=$(solana-keygen pubkey keys/mint-authority.json)
[ -f accounts/musdc-localfork.json ] || python3 "$HERE/override-mint.py"
# Re-dump when the snapshot predates the SOL/USDC pools (the desk's SOL spot path needs them).
if ! grep -q '"solPools"' accounts/mainnet/snapshot.json 2>/dev/null; then
  find accounts/mainnet -maxdepth 1 -name '*.json' -delete   # one consistent snapshot, no stale bin arrays
  XORR_LOCALFORK_DIR="$D" node "$HERE/dump-mainnet.mjs" "$A" || { echo "Setup required: mainnet snapshot (dump-mainnet.mjs) failed"; exit 1; }
fi
# The XORR agent grant program (programs/xorr-grant), built locally with `anchor build`.
GRANT_SO="$HERE/../../target/deploy/xorr_grant.so"
[ "${XORR_FORK_NO_GRANT:-}" = 1 ] || [ -f "$GRANT_SO" ] || (cd "$HERE/../.." && anchor build -p xorr_grant >/dev/null) || { echo "Setup required: anchor build (Anchor 0.32.1), or XORR_FORK_NO_GRANT=1 to leave the grant program out"; exit 1; }
[ -f accounts/mainnet/dlmm.so ] || solana program dump -u m LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo accounts/mainnet/dlmm.so
MAINNET=()
for f in accounts/mainnet/*.json; do [ "${f:t}" = snapshot.json ] || MAINNET+=(--account "${${f:t}%.json}" "$f"); done
# Long-tail pools the scout calls (tools/localfork/dump-longtail.mjs): their accounts, and the programs they need
# (Jupiter v6 and each pool's AMM). Absent until that script has run.
if [ -d accounts/longtail ]; then
  for f in accounts/longtail/*.json(N); do [ "${f:t}" = manifest.json ] || MAINNET+=(--account "${${f:t}%.json}" "$f"); done
  for f in accounts/longtail/programs/*.so(N); do MAINNET+=(--bpf-program "${${f:t}%.so}" "$f"); done
fi
# XORR_FORK_NO_GRANT=1 leaves the grant program out, so tools/mainnet/deploy-grant.sh can deploy it
# for real (the mainnet deploy dry run).
GRANT=(--bpf-program 84A4WhY3FHciSoQ1k5cQEELEoD4j5RErr1itoofZvfDJ "$GRANT_SO")
[ "${XORR_FORK_NO_GRANT:-}" = 1 ] && GRANT=()
# Ports: defaults unchanged; XORR_LOCALFORK_PORTS="rpc faucet gossip dynamic-range" moves them (e.g. a run beside other forks).
read RPC_PORT FAUCET_PORT GOSSIP_PORT DYN_PORTS <<< "${XORR_LOCALFORK_PORTS:-8930 8933 8932 8934-8959}"
solana-test-validator --ledger ledger --reset --rpc-port $RPC_PORT --faucet-port $FAUCET_PORT --gossip-port $GOSSIP_PORT --dynamic-port-range $DYN_PORTS \
  --url https://api.devnet.solana.com \
  --clone-upgradeable-program GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y \
  --clone-upgradeable-program metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s \
  --account 3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ accounts/musdc-localfork.json \
  --bpf-program LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo accounts/mainnet/dlmm.so \
  "${GRANT[@]}" "${MAINNET[@]}" --quiet > validator.log 2>&1 &
echo $! > validator.pid
for i in {1..40}; do solana cluster-version --url http://127.0.0.1:$RPC_PORT >/dev/null 2>&1 && break; sleep 1; done
U=http://127.0.0.1:$RPC_PORT; T=$(solana-keygen pubkey keys/trader.json)
solana airdrop 100 $T --url $U >/dev/null; solana airdrop 10 $A --url $U >/dev/null
spl-token create-account 3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ --owner $T --fee-payer keys/trader.json --url $U >/dev/null 2>&1
spl-token mint 3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ 1000 --recipient-owner $T --mint-authority keys/mint-authority.json --fee-payer keys/mint-authority.json --url $U >/dev/null
echo "export XORR_LOCALFORK=1 XORR_LOCALFORK_DIR=\"$D\" PMAMM_RPC=$U SOLANA_RPC=$U XORR_LOCALFORK_GENESIS=$(solana genesis-hash --url $U)"
echo "localfork ready pid=$(cat validator.pid) trader=$T mUSDC=$(spl-token balance 3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ --owner $T --url $U) mainnet-snapshot-slot=$(python3 -c 'import json;print(json.load(open("accounts/mainnet/snapshot.json"))["slot"])')"
