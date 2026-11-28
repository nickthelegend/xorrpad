#!/bin/zsh
# Local fork for rehearsal: the real pm-AMM program (and Metaplex Token Metadata) cloned from devnet,
# the devnet mUSDC mint cloned with a throwaway local mint authority. Nothing here touches devnet state.
D="${XORR_LOCALFORK_DIR:-${0:A:h}/../../../xorrpad-localfork}"  # keys + ledger live OUTSIDE the repo
mkdir -p "$D/keys" "$D/accounts"; cd "$D"
[ -f keys/mint-authority.json ] || solana-keygen new --no-bip39-passphrase -s -o keys/mint-authority.json >/dev/null
[ -f keys/trader.json ] || solana-keygen new --no-bip39-passphrase -s -o keys/trader.json >/dev/null
[ -f accounts/musdc-localfork.json ] || python3 "${0:A:h}/override-mint.py"
solana-test-validator --ledger ledger --reset --rpc-port 8930 --faucet-port 8962 --gossip-port 8932 --dynamic-port-range 8933-8960 \
  --url https://api.devnet.solana.com \
  --clone-upgradeable-program GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y \
  --clone-upgradeable-program metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s \
  --account 3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ accounts/musdc-localfork.json --quiet > validator.log 2>&1 &
echo $! > validator.pid
for i in {1..40}; do solana cluster-version --url http://127.0.0.1:8930 >/dev/null 2>&1 && break; sleep 1; done
U=http://127.0.0.1:8930; T=$(solana-keygen pubkey keys/trader.json); A=$(solana-keygen pubkey keys/mint-authority.json)
solana airdrop 100 $T --url $U >/dev/null; solana airdrop 10 $A --url $U >/dev/null
spl-token create-account 3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ --owner $T --fee-payer keys/trader.json --url $U >/dev/null 2>&1
spl-token mint 3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ 1000 --recipient-owner $T --mint-authority keys/mint-authority.json --fee-payer keys/mint-authority.json --url $U >/dev/null
echo "export XORR_LOCALFORK=1 XORR_LOCALFORK_DIR=\"$D\" PMAMM_RPC=$U XORR_LOCALFORK_GENESIS=$(solana genesis-hash --url $U)"
echo "localfork ready pid=$(cat validator.pid) trader=$T mUSDC=$(spl-token balance 3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ --owner $T --url $U)"
