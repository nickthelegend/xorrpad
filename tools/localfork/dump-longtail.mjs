// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Snapshot the long-tail pools the scout would call, so the agent's ✓ can fill through Jupiter on the local fork.
 *
 * 1. The scout's discovery and screen (CoinGecko trending + new Solana pools, desk/main/longtail/scout.mjs).
 * 2. For the best N survivors (plus any pools named on the command line): a Jupiter one-hop quote from the pool's quote
 *    token, then Jupiter's swap-instructions for a throwaway owner, exactly as the desk builds a fill.
 * 3. Every account those instructions read (pool, vaults, mints, configs, fee accounts, event authorities), fetched from
 *    mainnet in one slot, written as solana-test-validator --account files; every program they call that the fork
 *    lacks, dumped with `solana program dump` (Jupiter v6 and the pool's AMM).
 * Reads mainnet; writes only $XORR_LOCALFORK_DIR/accounts/longtail. start.sh loads it.
 *
 *   XORR_LOCALFORK_DIR=… node tools/localfork/dump-longtail.mjs [count=4] [pool …] */
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync, existsSync, rmSync, readdirSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import path from "node:path";
const require = createRequire(new URL("../../desk/package.json", import.meta.url));
const { Connection, PublicKey, Keypair } = require("@solana/web3.js");
const { Scout } = await import("../../desk/main/longtail/scout.mjs");
const { CoinGecko } = await import("../../desk/main/longtail/coingecko.mjs");
const jupiter = await import("../../desk/main/longtail/jupiter.mjs");

const want = Number(process.argv[2]) || 4, named = process.argv.slice(3);
const root = process.env.XORR_LOCALFORK_DIR || ".", dir = path.join(root, "accounts", "longtail"), progs = path.join(dir, "programs");
if (existsSync(dir)) for (const f of readdirSync(dir)) if (f.endsWith(".json")) rmSync(path.join(dir, f)); // one consistent snapshot
mkdirSync(progs, { recursive: true });
const RPC = process.env.XORR_MAINNET_READ_RPC || process.env.XORR_MAINNET_RPC || "https://api.mainnet-beta.solana.com";
const rpc = new Connection(RPC, "confirmed");
if ((await rpc.getGenesisHash()) !== "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d") throw new Error("snapshot source must be mainnet-beta");
// Programs the fork already has (start.sh loads DLMM and the grant; the validator ships SPL, Token-2022, ATA, memo).
const ON_FORK = new Set(["LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo", "84A4WhY3FHciSoQ1k5cQEELEoD4j5RErr1itoofZvfDJ", "11111111111111111111111111111111",
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb", "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  "ComputeBudget111111111111111111111111111111", "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr", "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo"]);
const SKIP = new Set(["SysvarRent111111111111111111111111111111111", "SysvarC1ock11111111111111111111111111111111", "Sysvar1nstructions1111111111111111111111111",
  "SysvarRecentB1ockHashes11111111111111111111", "So11111111111111111111111111111111111111112", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"]); // USDC: start.sh's overridden copy

const scout = new Scout({ cg: new CoinGecko({ log: m => console.log("  " + m) }), onStep: s => console.log(`  ${s.name}`) });
const owner = Keypair.generate().publicKey.toBase58();
const picks = [];
if (named.length) {
  for (const address of named) { const { pool } = await scout.cg.pool(address); picks.push({ pool, token: (await import("../../desk/main/longtail/scout.mjs")).orient(pool) }); }
} else {
  const trending = await scout.cg.trendingPools(); let fresh = { pools: [] };
  try { fresh = await scout.cg.newPools(); } catch (e) { console.log(`  new pools: ${e.message}`); }
  const { screen } = await import("../../desk/main/longtail/scout.mjs");
  const seen = new Map(); for (const p of [...trending.pools, ...fresh.pools]) if (p && !seen.has(p.address)) seen.set(p.address, p);
  picks.push(...[...seen.values()].map(p => screen(p)).filter(s => s.pass).sort((a, b) => b.score - a.score));
}
const pools = [], accounts = new Set(), programs = new Set();
for (const s of picks) {
  if (pools.length >= want) break;
  const qm = s.token?.quoteMint, qp = s.token?.quotePriceUsd;
  if (!qm || !(qp > 0)) continue;
  try {
    // A $5 and a $25 reference quote, so a pool that moves bin or tick arrays across sizes is covered.
    const keys = new Set(); let label, amm;
    for (const usd of [5, 25]) {
      const q = await jupiter.quote({ pool: null, dex: s.pool.dex, inputMint: qm, outputMint: s.token.mint, amountRaw: Math.round(usd / qp * 10 ** jupiter.QUOTES[qm].decimals) });
      const si = await jupiter.swapInstructions(q.raw, owner);
      const made = jupiter.createdBySetup(si, owner);
      for (const k of jupiter.swapAccounts(si)) if (!made.has(k)) keys.add(k);
      // The sell leg back to the quote token, so a held position can be closed on the fork too.
      const back = await jupiter.quote({ pool: q.ammKey, dex: s.pool.dex, inputMint: s.token.mint, outputMint: qm, amountRaw: q.outAmount }).catch(() => null);
      if (back) { const sb = await jupiter.swapInstructions(back.raw, owner); const mb = jupiter.createdBySetup(sb, owner); for (const k of jupiter.swapAccounts(sb)) if (!mb.has(k)) keys.add(k); }
      label = q.label; amm = q.ammKey;
    }
    for (const k of keys) if (!SKIP.has(k)) accounts.add(k);
    pools.push({ name: s.pool.name, cgPool: s.pool.address, jupiterPool: amm, dex: s.pool.dex, label, mint: s.token.mint, symbol: s.token.symbol, quoteMint: qm, accounts: keys.size });
    console.log(`+ ${s.pool.name} (${label}) via ${amm.slice(0, 8)}…: ${keys.size} accounts`);
  } catch (e) { console.log(`- ${s.pool?.name}: ${e.message.slice(0, 120)}`); }
}
if (!pools.length) throw new Error("no long-tail pool had a Jupiter route; nothing snapshotted");
const list = [...accounts], infos = [];
let slot = 0;
for (let i = 0; i < list.length; i += 100) {
  const { context, value } = await rpc.getMultipleAccountsInfoAndContext(list.slice(i, i + 100).map(k => new PublicKey(k)));
  slot = Math.max(slot, context.slot); infos.push(...value);
}
let written = 0;
infos.forEach((a, i) => {
  const key = list[i];
  if (!a) return;                                                     // created by the swap itself (e.g. a fresh PDA)
  if (a.executable) { if (!ON_FORK.has(key)) programs.add(key); return; }
  if (ON_FORK.has(key)) return;
  writeFileSync(path.join(dir, `${key}.json`), JSON.stringify({ pubkey: key, account: { lamports: a.lamports, data: [Buffer.from(a.data).toString("base64"), "base64"],
    owner: a.owner.toBase58(), executable: false, rentEpoch: 0, space: a.data.length } }));
  written++;
});
for (const id of programs) {
  const out = path.join(progs, `${id}.so`);
  // stdio ignored: an RPC URL can carry a key, and the CLI echoes it on errors.
  // The Solana CLI fails to write to a path with a space in it ("/Volumes/Extreme SSD/…"), so dump to the temp dir first.
  if (!existsSync(out)) try {
    const tmp = path.join(tmpdir(), `xorr-dump-${process.pid}-${id}.so`);
    execFileSync("solana", ["program", "dump", "-u", RPC, id, tmp], { stdio: "ignore" });
    copyFileSync(tmp, out); rmSync(tmp);
  } catch { throw new Error(`solana program dump failed for ${id} (check XORR_MAINNET_READ_RPC)`); }
  console.log(`program ${id} -> ${path.basename(out)}`);
}
writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ at: new Date().toISOString(), slot, plan: scout.cg.cfg.plan, owner, pools, accounts: written, programs: [...programs] }, null, 2));
console.log(`long-tail snapshot slot ${slot}: ${pools.length} pools, ${written} accounts, ${programs.size} programs -> ${dir}`);
