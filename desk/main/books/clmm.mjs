// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Concentrated-liquidity pools drawn as order books.
 *
 * A CLMM has no orders, but its liquidity between two prices is exactly the size a taker can trade there, so it
 * reads as a ladder: for a constant-liquidity range [a, b] (raw prices), the base token it holds is
 * L·(1/√a − 1/√b). Asks are the ranges above the pool price (base you can buy), bids the ranges below (base you
 * can sell into). Each level is one price step of the ladder; nothing is interpolated or invented.
 *
 *   Orca Whirlpools  official SDK @orca-so/whirlpools-sdk: the pool and its tick arrays around the current tick,
 *                    walked by liquidityNet from the pool's active liquidity.
 *   Raydium CLMM     Raydium's official API v3 (api-v3.raydium.io): /pools/info/ids for the pool and
 *                    /pools/line/position for its liquidity by tick (its SDK v2 is 120 MB; the API is the same data).
 *   Meteora DLMM     official SDK @meteora-ag/dlmm: getBinsAroundActiveBin, each bin's own X and Y amounts.
 * Reads mainnet (XORR_MAINNET_READ_RPC, then XORR_MAINNET_RPC, then the public endpoint). Never signs. */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { Connection, PublicKey, Keypair } = require("@solana/web3.js");

/** The deepest SOL/USDC pool of each venue, read on 2026-12-07 from each venue's own pool list. */
export const DEFAULT_POOLS = Object.freeze({
  orca: { SOL: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE" },
  "raydium-clmm": { SOL: "3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv" },
  "meteora-dlmm": { SOL: "5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6" },
});
const rpc = () => new Connection(process.env.XORR_MAINNET_READ_RPC || process.env.XORR_MAINNET_RPC || "https://api.mainnet-beta.solana.com", "confirmed");

/** Ladder levels from constant-liquidity segments. segments: [{a, b, L}] in RAW price (quote raw per base raw). */
export function ladder({ segments, price, decB, decQ, levels = 12, stepBps = 10 }) {
  const toRaw = p => p * 10 ** (decQ - decB), baseHuman = raw => raw / 10 ** decB;
  const baseIn = (lo, hi) => {          // human price bounds -> human base held by the pool between them
    const a = toRaw(lo), b = toRaw(hi); let sum = 0;
    for (const s of segments) {
      const x = Math.max(a, s.a), y = Math.min(b, s.b);
      if (y > x && s.L > 0) sum += s.L * (1 / Math.sqrt(x) - 1 / Math.sqrt(y));
    }
    return baseHuman(sum);
  };
  const step = stepBps / 1e4, asks = [], bids = [];
  for (let i = 0; i < levels; i++) {
    const lo = price * (1 + step * i), hi = price * (1 + step * (i + 1));
    asks.push([hi, baseIn(lo, hi)]);
    const hi2 = price * (1 - step * i), lo2 = price * (1 - step * (i + 1));
    bids.push([lo2, baseIn(lo2, hi2)]);
  }
  const round = v => Number(v.toPrecision(8));
  return { asks: asks.map(([p, s]) => [round(p), round(s)]), bids: bids.map(([p, s]) => [round(p), round(s)]) };
}
const book = (venue, market, pool, price, l, extra) => ({ venue, market, pool, kind: "clmm", mid: price,
  // A pool has no spread: its price is one number and the taker pays the pool fee. Levels end at the price shown.
  bids: l.bids, asks: l.asks, spread: null, spreadBps: null,
  snapshotAt: new Date().toISOString(), ...extra });

/** Orca Whirlpool: active liquidity walked across initialized ticks in the tick arrays around the price. */
export async function orcaLadder(pool, { market = "SOL", levels = 12, stepBps = 10, arrays = 3 } = {}) {
  const orca = require("@orca-so/whirlpools-sdk"), { Wallet } = require("@coral-xyz/anchor");
  const conn = rpc(), ctx = orca.WhirlpoolContext.from(conn, new Wallet(Keypair.generate()));
  const client = orca.buildWhirlpoolClient(ctx), wp = await client.getPool(new PublicKey(pool), orca.IGNORE_CACHE);
  const d = wp.getData(), A = wp.getTokenAInfo(), B = wp.getTokenBInfo();
  const price = orca.PriceMath.sqrtPriceX64ToPrice(d.sqrtPrice, A.decimals, B.decimals).toNumber();
  const span = d.tickSpacing * orca.TICK_ARRAY_SIZE, starts = [];
  for (let i = -arrays; i <= arrays; i++) starts.push(orca.TickUtil.getStartTickIndex(d.tickCurrentIndex, d.tickSpacing, i));
  const addrs = starts.map(s => orca.PDAUtil.getTickArray(ctx.program.programId, new PublicKey(pool), s).publicKey);
  const tas = await ctx.fetcher.getTickArrays(addrs, orca.IGNORE_CACHE);
  const ticks = [];
  tas.forEach((ta, k) => ta?.ticks.forEach((t, j) => { if (t.initialized) ticks.push({ index: starts[k] + j * d.tickSpacing, net: BigInt(t.liquidityNet.toString()) }); }));
  ticks.sort((x, y) => x.index - y.index);
  const raw = i => Math.pow(1.0001, i), lowEdge = starts[0], highEdge = starts.at(-1) + span, cur = d.tickCurrentIndex;
  const segments = []; let L = BigInt(d.liquidity.toString()), from = cur;
  for (const t of ticks.filter(t => t.index > cur)) { segments.push({ a: raw(from), b: raw(t.index), L: Number(L) }); L += t.net; from = t.index; }
  segments.push({ a: raw(from), b: raw(highEdge), L: Number(L) });
  L = BigInt(d.liquidity.toString()); from = cur;
  for (const t of ticks.filter(t => t.index <= cur).reverse()) { segments.push({ a: raw(t.index), b: raw(from), L: Number(L) }); L -= t.net; from = t.index; }
  segments.push({ a: raw(lowEdge), b: raw(from), L: Number(L) });
  const l = ladder({ segments, price, decB: A.decimals, decQ: B.decimals, levels, stepBps });
  return book("orca", market, pool, price, l, { feeBps: d.feeRate / 100, tickSpacing: d.tickSpacing, source: "Orca Whirlpools SDK · tick arrays" });
}

/** Raydium CLMM: Raydium's official API v3, the pool and its liquidity by tick. */
export async function raydiumLadder(pool, { market = "SOL", levels = 12, stepBps = 10 } = {}) {
  const get = async u => { const r = await fetch(u, { signal: AbortSignal.timeout(15_000) }); const j = await r.json().catch(() => null);
    if (!r.ok || !j?.success) throw new Error(`Raydium API ${new URL(u).pathname}: HTTP ${r.status}`); return j.data; };
  const [info] = await get(`https://api-v3.raydium.io/pools/info/ids?ids=${pool}`);
  if (!info || info.type !== "Concentrated") throw new Error("not a Raydium CLMM pool");
  const line = (await get(`https://api-v3.raydium.io/pools/line/position?id=${pool}`)).line.slice().sort((x, y) => x.tick - y.tick);
  const segments = line.map((p, i) => ({ a: Math.pow(1.0001, p.tick), b: Math.pow(1.0001, (line[i + 1]?.tick ?? p.tick + info.config.tickSpacing)), L: Number(p.liquidity) }));
  const l = ladder({ segments, price: info.price, decB: info.mintA.decimals, decQ: info.mintB.decimals, levels, stepBps });
  return book("raydium-clmm", market, pool, info.price, l, { feeBps: info.feeRate * 1e4, tickSpacing: info.config.tickSpacing, source: "Raydium API v3 · /pools/line/position" });
}

/** Meteora DLMM: bins are discrete price levels with their own token amounts. */
export async function meteoraLadder(pool, { market = "SOL", levels = 12, stepBps = 10 } = {}) {
  const DLMM = require("@meteora-ag/dlmm");
  const p = await DLMM.create(rpc(), new PublicKey(pool));
  const decX = p.tokenX.mint.decimals ?? p.tokenX.decimal, decY = p.tokenY.mint.decimals ?? p.tokenY.decimal;
  const { activeBin, bins } = await p.getBinsAroundActiveBin(80, 80);
  const price = Number(bins.find(b => b.binId === activeBin)?.pricePerToken);
  const rows = bins.map(b => ({ price: Number(b.pricePerToken), x: Number(b.xAmount.toString()) / 10 ** decX, y: Number(b.yAmount.toString()) / 10 ** decY, id: b.binId }));
  const step = stepBps / 1e4, asks = [], bids = [];
  for (let i = 0; i < levels; i++) {
    const lo = price * (1 + step * i), hi = price * (1 + step * (i + 1));
    asks.push([hi, rows.filter(r => r.id >= activeBin && r.price >= lo && r.price < hi).reduce((s, r) => s + r.x, 0)]);
    const hi2 = price * (1 - step * i), lo2 = price * (1 - step * (i + 1));
    bids.push([lo2, rows.filter(r => r.id <= activeBin && r.price <= hi2 && r.price > lo2).reduce((s, r) => s + r.y / r.price, 0)]);
  }
  const round = v => Number(v.toPrecision(8));
  return book("meteora-dlmm", market, pool, price, { asks: asks.map(([a, b]) => [round(a), round(b)]), bids: bids.map(([a, b]) => [round(a), round(b)]) },
    { binStepBps: p.lbPair.binStep, feeBps: Number((Number(p.getFeeInfo().baseFeeRatePercentage) * 100).toFixed(2)), source: "Meteora DLMM SDK · bins around the active bin" });
}

export const CLMM_VENUES = Object.freeze({ orca: orcaLadder, "raydium-clmm": raydiumLadder, "meteora-dlmm": meteoraLadder });
export async function clmmBook(venue, { market = "SOL", pool, ...opts } = {}) {
  const fn = CLMM_VENUES[venue];
  if (!fn) throw new Error(`unknown CLMM venue ${venue}`);
  const address = pool || DEFAULT_POOLS[venue]?.[market];
  if (!address) throw new Error(`no ${venue} pool configured for ${market}; pass pool=<address>`);
  return fn(address, { market, ...opts });
}
