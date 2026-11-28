#!/usr/bin/env python3
"""Clone the devnet mUSDC mint and set its mint authority to the throwaway local key, so the local
fork can mint test collateral. Runs inside $XORR_LOCALFORK_DIR; never touches devnet state."""
import base64, json, subprocess
raw = subprocess.check_output(["solana", "account", "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ", "--url", "devnet", "--output", "json-compact"])
a = json.loads(raw); data = bytearray(base64.b64decode(a["account"]["data"][0]))
pk = subprocess.check_output(["solana-keygen", "pubkey", "keys/mint-authority.json"]).decode().strip()
A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"; n = 0
for c in pk: n = n * 58 + A.index(c)
data[0:4] = (1).to_bytes(4, "little"); data[4:36] = n.to_bytes(32, "big")
a["account"]["data"][0] = base64.b64encode(bytes(data)).decode()
json.dump(a, open("accounts/musdc-localfork.json", "w")); print("mUSDC mint authority (local fork only) ->", pk)
