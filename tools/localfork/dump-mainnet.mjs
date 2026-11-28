// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Snapshot the mainnet state a local-fork meme swap needs, as solana-test-validator --account files:
 * the Meteora DLMM BONK/USDC pool (pair, reserves, oracle, bitmap extension, the bin arrays a swap
 * walks in both directions), the BONK mint, and the USDC mint with its mint authority replaced by the
 * throwaway local key (fork-only collateral). Reads mainnet; writes only $XORR_LOCALFORK_DIR/accounts.
 * The DLMM program bytes themselves are dumped by start.sh with `solana program dump`.
 *
 *   node tools/localfork/dump-mainnet.mjs <mint-authority-pubkey>
 */
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const require = createRequire(new URL("../../desk/package.json", import.meta.url));
const { Connection, PublicKey } = require("@solana/web3.js");
const DLMM = require("@meteora-ag/dlmm");

export const DLMM_PROGRAM = "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo";
export const BONK_USDC_POOL = "31p1hptjhFo6ZD8oBqkfutNXQKGGPyi7YcEAfsyKW777";
export const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

const authority = process.argv[2];
if (!authority) throw new Error("usage: dump-mainnet.mjs <local mint-authority pubkey>");
const dir = path.join(process.env.XORR_LOCALFORK_DIR || ".", "accounts", "mainnet");
mkdirSync(dir, { recursive: true });
const rpc = new Connection(process.env.XORR_MAINNET_READ_RPC || "https://api.mainnet-beta.solana.com", "confirmed");
if ((await rpc.getGenesisHash()) !== "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d") throw new Error("snapshot source must be mainnet-beta");

const pool = await DLMM.create(rpc, new PublicKey(BONK_USDC_POOL));
const bins = [...await pool.getBinArrayForSwap(true, 6), ...await pool.getBinArrayForSwap(false, 6)];
const keys = [...new Set([BONK_USDC_POOL, pool.lbPair.reserveX.toBase58(), pool.lbPair.reserveY.toBase58(),
  pool.lbPair.tokenXMint.toBase58(), pool.lbPair.tokenYMint.toBase58(), pool.lbPair.oracle.toBase58(),
  ...(pool.binArrayBitmapExtension ? [pool.binArrayBitmapExtension.publicKey.toBase58()] : []),
  ...bins.map((b) => b.publicKey.toBase58())])];
const { context, value } = await rpc.getMultipleAccountsInfoAndContext(keys.map((k) => new PublicKey(k)));
let usdcSeen = false;
value.forEach((a, i) => {
  if (!a) throw new Error(`mainnet account missing: ${keys[i]}`);
  let data = Buffer.from(a.data);
  if (keys[i] === USDC) { // COption<Pubkey> mint_authority = Some(local key); fork-only.
    data = Buffer.from(data); data.writeUInt32LE(1, 0); new PublicKey(authority).toBuffer().copy(data, 4); usdcSeen = true;
  }
  writeFileSync(path.join(dir, `${keys[i]}.json`), JSON.stringify({ pubkey: keys[i], account: {
    lamports: a.lamports, data: [data.toString("base64"), "base64"], owner: a.owner.toBase58(),
    executable: a.executable, rentEpoch: 0, space: data.length } }));
});
if (!usdcSeen) throw new Error("pool is not a USDC pair");
writeFileSync(path.join(dir, "snapshot.json"), JSON.stringify({ slot: context.slot, at: new Date().toISOString(),
  pool: BONK_USDC_POOL, accounts: keys.length, binArrays: bins.length, activeId: pool.lbPair.activeId,
  activationType: pool.lbPair.activationType, activationPoint: pool.lbPair.activationPoint.toString() }, null, 2));
console.log(`mainnet snapshot slot ${context.slot}: ${keys.length} accounts (${bins.length} bin arrays) -> ${dir}`);
