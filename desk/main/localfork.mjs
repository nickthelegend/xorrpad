// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Opt-in LOCAL FORK rehearsal (never on by default).
 *
 * `tools/localfork/start.sh` runs a local validator with the real pm-AMM program and Metaplex
 * cloned from devnet, and the devnet mUSDC mint cloned with a throwaway local mint authority.
 * Code paths that insist on the devnet genesis accept that validator ONLY when all of these hold:
 *   - XORR_LOCALFORK=1
 *   - XORR_LOCALFORK_GENESIS is set to the local validator's genesis hash
 *   - the RPC endpoint in use is loopback (127.0.0.1 / localhost / [::1])
 * Receipts made there are labelled `localfork` and link the explorer to the custom RPC, so a
 * rehearsal fill can never be mistaken for devnet or mainnet traction.
 */
export const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

export function localForkActive(endpoint) {
  if (process.env.XORR_LOCALFORK !== "1" || !process.env.XORR_LOCALFORK_GENESIS) return false;
  try {
    const host = new URL(endpoint).hostname;
    return ["127.0.0.1", "localhost", "[::1]", "::1"].includes(host);
  } catch { return false; }
}

/** True when `hash` is the devnet genesis, or the opted-in local fork behind a loopback RPC. */
export function devnetGenesisOk(hash, endpoint) {
  return hash === DEVNET_GENESIS || (localForkActive(endpoint) && hash === process.env.XORR_LOCALFORK_GENESIS);
}

/** Cluster label for records and receipts: "localfork" whenever the fork answered. */
export function clusterLabel(cluster, endpoint, hash) {
  return cluster === "devnet" && hash && hash !== DEVNET_GENESIS && localForkActive(endpoint) ? "localfork" : cluster;
}

export function explorerTx(signature, cluster, endpoint) {
  if (cluster === "localfork") return `https://explorer.solana.com/tx/${signature}?cluster=custom&customUrl=${encodeURIComponent(endpoint)}`;
  return `https://explorer.solana.com/tx/${signature}${cluster === "devnet" ? "?cluster=devnet" : ""}`;
}
