// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Pyth prices read straight from Pyth's sponsored on-chain price accounts (PriceUpdateV2, owned by
 * the Pyth receiver program), so no Hermes key is needed. Read from mainnet even when trading on the
 * local fork: a fork snapshot of a price account would be stale. */
import { Connection, PublicKey } from "@solana/web3.js";

export const PUSH_ORACLE = new PublicKey("pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT");
export const RECEIVER = new PublicKey("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
export const FEEDS = {
  SOL: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
  BTC: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
  ETH: "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
};
/** The sponsored feed account: PDA of the push oracle with seeds [shard u16 LE, feed id]. */
export function feedAccount(symbol, shard = 0) {
  const id = FEEDS[symbol];
  if (!id) throw new Error(`no Pyth feed for ${symbol}`);
  const s = Buffer.alloc(2); s.writeUInt16LE(shard);
  return PublicKey.findProgramAddressSync([s, Buffer.from(id, "hex")], PUSH_ORACLE)[0];
}
export function decodePriceUpdate(data) {
  const b = Buffer.from(data);
  let o = 8 + 32;
  const level = b[o++]; if (level === 0) o++;
  const feedId = b.subarray(o, o + 32).toString("hex"); o += 32;
  const price = b.readBigInt64LE(o), conf = b.readBigUInt64LE(o + 8), expo = b.readInt32LE(o + 16), publishTime = Number(b.readBigInt64LE(o + 20));
  const scale = 10 ** expo;
  return { feedId, price: Number(price) * scale, conf: Number(conf) * scale, publishTime, verification: level === 1 ? "full" : "partial" };
}
let connection;
export async function pythPrice(symbol) {
  connection ||= new Connection(process.env.PYTH_RPC || "https://api.mainnet-beta.solana.com", { commitment: "confirmed", disableRetryOnRateLimit: true,
    fetch: (u, o) => fetch(u, { ...o, signal: AbortSignal.timeout(10000) }) });
  const account = feedAccount(symbol), info = await connection.getAccountInfo(account);
  if (!info) throw new Error(`Pyth ${symbol}/USD account not found`);
  if (!info.owner.equals(RECEIVER)) throw new Error("Pyth account has the wrong owner");
  const p = decodePriceUpdate(info.data);
  if (p.feedId !== FEEDS[symbol]) throw new Error("Pyth feed id mismatch");
  return { symbol: `${symbol}/USD`, ...p, ageSec: Math.max(0, Math.round(Date.now() / 1000 - p.publishTime)), account: account.toBase58(), source: "Pyth on-chain (mainnet)" };
}
