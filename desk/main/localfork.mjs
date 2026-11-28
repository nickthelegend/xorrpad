// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Opt-in LOCAL FORK rehearsal (never on by default).
 *
 * `tools/localfork/start.sh` runs a local validator with the real pm-AMM program and Metaplex
 * cloned from devnet, and the devnet mUSDC mint cloned with a throwaway local mint authority.
 * It also holds the real Meteora DLMM program and a mainnet snapshot of one meme pool, so mainnet-beta
 * spot builds can fill there too. Code paths that insist on a real genesis accept that validator ONLY
 * when all of these hold:
 *   - XORR_LOCALFORK=1
 *   - XORR_LOCALFORK_GENESIS is set to the local validator's genesis hash
 *   - the RPC endpoint in use is loopback (127.0.0.1 / localhost / [::1])
 * Receipts made there are labelled `localfork` and link the explorer to the custom RPC, so a
 * rehearsal fill can never be mistaken for devnet or mainnet traction.
 */
export const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
export const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const REAL = { devnet: DEVNET_GENESIS, "mainnet-beta": MAINNET_GENESIS };

export function localForkActive(endpoint) {
  if (process.env.XORR_LOCALFORK !== "1" || !process.env.XORR_LOCALFORK_GENESIS) return false;
  try {
    const host = new URL(endpoint).hostname;
    return ["127.0.0.1", "localhost", "[::1]", "::1"].includes(host);
  } catch { return false; }
}

/** True only for the opted-in local fork behind a loopback RPC; a real cluster's genesis never is. */
export function isLocalForkGenesis(hash, endpoint) {
  return !!hash && localForkActive(endpoint) && hash === process.env.XORR_LOCALFORK_GENESIS && !Object.values(REAL).includes(hash);
}

/** True when `hash` is the cluster's real genesis, or the opted-in local fork. */
export function genesisOk(cluster, hash, endpoint) {
  return (cluster in REAL && hash === REAL[cluster]) || isLocalForkGenesis(hash, endpoint);
}
export const devnetGenesisOk = (hash, endpoint) => genesisOk("devnet", hash, endpoint);

/** Cluster label for records and receipts: "localfork" whenever the fork answered. */
export function clusterLabel(cluster, endpoint, hash) {
  return isLocalForkGenesis(hash, endpoint) ? "localfork" : cluster;
}

export function explorerTx(signature, cluster, endpoint) {
  if (cluster === "localfork") return `https://explorer.solana.com/tx/${signature}?cluster=custom&customUrl=${encodeURIComponent(endpoint)}`;
  return `https://explorer.solana.com/tx/${signature}${cluster === "devnet" ? "?cluster=devnet" : ""}`;
}
