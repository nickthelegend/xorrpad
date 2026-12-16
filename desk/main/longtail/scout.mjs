// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The long-tail scout: reads CoinGecko's on-chain data for Solana and says no to almost everything.
 *
 *   1. Discover   CoinGecko trending pools + new pools (Solana).
 *   2. Screen     every pool against plain rules on CoinGecko's own numbers: liquidity, 24 h volume, buyers vs
 *                 sellers in the last hour, age, FDV (long tail only), no vertical chase, not dumping right now.
 *   3. Deep read  the best few survivors: CoinGecko hourly OHLCV (trend, distance from the 24 h high) and token info
 *                 when the plan allows it; Solana mainnet RPC for the mint (mint and freeze authority revoked?) and
 *                 holder concentration (top 10 wallets, pool vaults excluded); a Jupiter quote through that exact pool
 *                 (route exists, price impact).
 *   4. Rank       what is left. The agent (longtail/agent.mjs) picks one or passes.
 * Every number a call quotes is a number read here; every check keeps its value and its threshold. */
import { createRequire } from "node:module";
import { CoinGecko, ATTRIBUTION } from "./coingecko.mjs";
import * as jupiter from "./jupiter.mjs";
const require = createRequire(import.meta.url);
const { Connection, PublicKey } = require("@solana/web3.js");

export const DEFAULT_RULES = Object.freeze({
  minLiquidityUsd: 20_000, minVolume24hUsd: 25_000, maxFdvUsd: 50_000_000, minAgeHours: 2,
  minBuysH1: 10, minBuyerRatioH1: 1.0, maxChangeH1Pct: 60, maxChange24hPct: 300, minChangeM5Pct: -10,
  maxTop10Pct: 45, maxImpactPct: 2.5, pullbackPct: 2, minHolders: 200, deepRead: 8,
});
/** Majors and stables are not the long tail. */
export const MAJORS = new Set([jupiter.WSOL, jupiter.USDC, "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
  "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", "jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL",
  "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3", "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R", "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So",
  "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn", "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh", "cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij",
  "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs", "27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4", "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo"]);

const QUOTE_OK = new Set([jupiter.WSOL, jupiter.USDC]);
const check = (rule, ok, value, need) => ({ rule, ok: !!ok, value, need });
/** A check the current plan or RPC cannot run: shown as unchecked, never as passed, and it does not block. */
const unchecked = (rule, why) => ({ rule, ok: null, value: "unchecked", need: why });
const round = (v, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? null : Number(v.toFixed(d)));

/** Orientation: the long-tail token is whichever side is not SOL/USDC. Null when neither side is SOL/USDC. */
export function orient(p) {
  if (!p) return null;
  if (QUOTE_OK.has(p.quoteMint) && !QUOTE_OK.has(p.baseMint)) return { mint: p.baseMint, symbol: p.baseSymbol, quoteMint: p.quoteMint, quoteSymbol: jupiter.QUOTES[p.quoteMint].symbol, priceUsd: p.priceUsd, quotePriceUsd: p.quotePriceUsd };
  if (QUOTE_OK.has(p.baseMint) && !QUOTE_OK.has(p.quoteMint)) return { mint: p.quoteMint, symbol: p.quoteSymbol, quoteMint: p.baseMint, quoteSymbol: jupiter.QUOTES[p.baseMint].symbol, priceUsd: p.quotePriceUsd, quotePriceUsd: p.priceUsd };
  return null;
}

/** Stage 2: the cheap screen, on the pool numbers CoinGecko already returned. */
export function screen(p, rules = DEFAULT_RULES) {
  const side = orient(p), h1 = p.tx?.h1 || {};
  const ratio = h1.sellers > 0 ? h1.buyers / h1.sellers : h1.buyers > 0 ? Infinity : null;
  const checks = [
    check("pairs with SOL or USDC", !!side, p.name, "SOL or USDC pair"),
    check("long tail (not a major)", side && !MAJORS.has(side.mint), side?.symbol, "not SOL, stables, LSTs or blue chips"),
    check("Jupiter can route its DEX", !!jupiter.jupiterLabel(p.dex), p.dex, "a DEX Jupiter routes"),
    check("a ticker XOR can say", /^\$?[A-Za-z][A-Za-z0-9]{1,11}$/.test(side?.symbol || ""), side?.symbol, "letters and digits"),
    check("liquidity", p.liquidityUsd >= rules.minLiquidityUsd, round(p.liquidityUsd, 0), `≥ $${rules.minLiquidityUsd.toLocaleString("en-US")}`),
    check("24 h volume", p.volumeUsd.h24 >= rules.minVolume24hUsd, round(p.volumeUsd.h24, 0), `≥ $${rules.minVolume24hUsd.toLocaleString("en-US")}`),
    check("FDV", p.fdvUsd === null || p.fdvUsd <= rules.maxFdvUsd, round(p.fdvUsd, 0), `≤ $${(rules.maxFdvUsd / 1e6).toFixed(0)}M`),
    check("pool age", p.ageHours >= rules.minAgeHours, round(p.ageHours, 1), `≥ ${rules.minAgeHours} h`),
    check("buys in the last hour", h1.buys >= rules.minBuysH1, h1.buys, `≥ ${rules.minBuysH1}`),
    check("buyers vs sellers (1 h)", ratio !== null && ratio >= rules.minBuyerRatioH1, ratio === Infinity ? "no sellers" : round(ratio), `≥ ${rules.minBuyerRatioH1}`),
    check("not a vertical chase (1 h)", p.changePct.h1 === null || p.changePct.h1 <= rules.maxChangeH1Pct, round(p.changePct.h1, 1), `≤ +${rules.maxChangeH1Pct}%`),
    check("not a vertical run (24 h)", p.changePct.h24 === null || p.changePct.h24 <= rules.maxChange24hPct, round(p.changePct.h24, 1), `≤ +${rules.maxChange24hPct}%`),
    check("not dumping now (5 min)", p.changePct.m5 === null || p.changePct.m5 >= rules.minChangeM5Pct, round(p.changePct.m5, 1), `≥ ${rules.minChangeM5Pct}%`),
  ];
  const pass = checks.every(c => c.ok);
  // Rank: depth and flow first, with a nudge for buyers outnumbering sellers and a positive 6 h trend.
  const score = pass ? Math.log10(Math.max(1, p.liquidityUsd)) + Math.log10(Math.max(1, p.volumeUsd.h24)) +
    Math.min(2, Number.isFinite(ratio) ? ratio : 2) + Math.max(-1, Math.min(1, (p.changePct.h6 || 0) / 50)) : null;
  return { pool: p, token: side, checks, pass, failed: checks.filter(c => !c.ok).map(c => c.rule), score: round(score, 3) };
}

/** Candles -> the plain numbers the agent may quote. */
export function candleRead(candles) {
  if (!candles?.length) return null;
  const last = candles.at(-1), hi = Math.max(...candles.map(c => c.h)), lo = Math.min(...candles.map(c => c.l));
  const back = (n) => candles.length > n ? candles.at(-1 - n).c : candles[0].o;
  const vol = candles.reduce((s, c) => s + (c.v || 0), 0);
  return { hours: candles.length, close: last.c, high: hi, low: lo, fromHighPct: round((last.c / hi - 1) * 100, 1),
    change6hPct: round((last.c / back(6) - 1) * 100, 1), change24hPct: round((last.c / candles[0].o - 1) * 100, 1),
    volumeUsd: round(vol, 0), greenHours: candles.filter(c => c.c >= c.o).length,
    spark: candles.map(c => c.c) };
}

/** The deep read's checks on the hourly candles. "Not a vertical run" is checked again here: the pool's own 24 h
 * figure can lag far behind the candles (a 6.7 h old pool showed +249% while its candles said +792%), and for a pool
 * younger than a day the candles' first open is its launch, so this covers its whole life. */
export function candleChecks(c, rules = DEFAULT_RULES) {
  return [
    check("off the 24 h high", !!c && c.fromHighPct <= -rules.pullbackPct, c?.fromHighPct, `≤ -${rules.pullbackPct}% from the high`),
    check("6 h trend up", !!c && c.change6hPct > 0, c?.change6hPct, "> 0%"),
    check(`not a vertical run (${c && c.hours < 24 ? `candles, ${c.hours} h` : "candles, 24 h"})`, !!c && c.change24hPct !== null && c.change24hPct <= rules.maxChange24hPct, c?.change24hPct, `≤ +${rules.maxChange24hPct}%`),
  ];
}

export class Scout {
  constructor({ cg = new CoinGecko(), rules = DEFAULT_RULES, readRpc = process.env.XORR_MAINNET_READ_RPC || process.env.XORR_MAINNET_RPC || "https://api.mainnet-beta.solana.com",
    tradeRpc = () => process.env.SOLANA_RPC, onStep = () => {} } = {}) {
    Object.assign(this, { cg, rules: { ...DEFAULT_RULES, ...rules }, onStep, tradeRpc });
    this.read = new Connection(readRpc, "confirmed");
  }
  step(name, detail) { this.onStep({ at: new Date().toISOString(), name, ...detail }); }

  /** Mint authority, freeze authority, decimals and token program, read from Solana mainnet. */
  async mint(mint) {
    const r = await this.read.getParsedAccountInfo(new PublicKey(mint));
    const info = r.value?.data?.parsed?.info;
    if (!info) throw new Error(`mint ${mint.slice(0, 8)}… not found on mainnet`);
    return { decimals: info.decimals, supply: Number(info.supply) / 10 ** info.decimals, mintAuthority: info.mintAuthority || null,
      freezeAuthority: info.freezeAuthority || null, program: r.value.owner.toBase58() };
  }
  /** Share of supply in the 10 largest wallets, leaving out program-owned accounts (pool vaults, curves). */
  async concentration(mint, supply) {
    const largest = (await this.read.getTokenLargestAccounts(new PublicKey(mint))).value;
    const parsed = await this.read.getMultipleParsedAccounts(largest.map(a => a.address));
    const rows = largest.map((a, i) => ({ address: a.address.toBase58(), amount: Number(a.uiAmount), owner: parsed.value[i]?.data?.parsed?.info?.owner || null }));
    const wallets = rows.filter(r => r.owner && PublicKey.isOnCurve(new PublicKey(r.owner).toBytes()));
    const top10 = wallets.slice(0, 10).reduce((s, r) => s + r.amount, 0);
    return { top10Pct: supply > 0 ? round((top10 / supply) * 100, 1) : null, programHeldPct: supply > 0 ? round((rows.filter(r => !wallets.includes(r)).reduce((s, r) => s + r.amount, 0) / supply) * 100, 1) : null,
      sampled: rows.length };
  }

  /** The whole pipeline. Returns {at, source, discovered, screened, deep, callable, rejected, steps}. */
  async scan({ usd = 5, onFork = null } = {}) {
    const at = new Date().toISOString(), steps = [];
    const log = (name, detail = {}) => { const s = { at: new Date().toISOString(), name, ...detail }; steps.push(s); this.onStep(s); };
    log("coingecko.trending_pools", { plan: this.cg.cfg.plan });
    const trending = await this.cg.trendingPools();
    log("coingecko.new_pools", { got: trending.pools.length });
    let fresh = { pools: [] };
    try { fresh = await this.cg.newPools(); } catch (e) { log("coingecko.new_pools failed", { error: e.message }); }
    const seen = new Map();
    for (const p of [...trending.pools.map(p => ({ ...p, list: "trending" })), ...fresh.pools.map(p => ({ ...p, list: "new" }))]) if (p && !seen.has(p.address)) seen.set(p.address, p);
    const screened = [...seen.values()].map(p => screen(p, this.rules));
    const passed = screened.filter(s => s.pass).sort((a, b) => b.score - a.score);
    log("screen", { discovered: seen.size, passed: passed.length });

    const deep = [];
    for (const s of passed.slice(0, this.rules.deepRead)) {
      const d = { ...s, checks: [...s.checks] };
      try {
        log("coingecko.pool_ohlcv", { pool: s.pool.address, token: s.token.symbol });
        // Priced for the long-tail token itself: in a "SOL / X" pool the default (base) side would be SOL's candles.
        const { candles } = await this.cg.ohlcv(s.pool.address, { timeframe: "hour", limit: 24, token: s.token.mint });
        d.candles = candleRead(candles);
        d.checks.push(...candleChecks(d.candles, this.rules));
      } catch (e) { d.checks.push(/^Setup required/.test(e.message) ? unchecked("CoinGecko hourly candles", "pool OHLCV needs COINGECKO_API_KEY (Demo or Analyst)") : check("CoinGecko hourly candles", false, e.message.slice(0, 80), "candles")); }
      try {
        log("coingecko.token_info", { mint: s.token.mint });
        d.info = (await this.cg.tokenInfo(s.token.mint)).info;
        d.checks.push(d.info.holders === null ? unchecked("holders", "CoinGecko has no holder count for this token yet") : check("holders", d.info.holders >= this.rules.minHolders, d.info.holders, `≥ ${this.rules.minHolders}`));
      } catch (e) { d.infoError = e.message; d.checks.push(unchecked("holders", e.message.slice(0, 80))); }
      try {
        log("solana.mint", { mint: s.token.mint });
        d.mint = await this.mint(s.token.mint);
        d.checks.push(check("mint authority revoked", !d.mint.mintAuthority, d.mint.mintAuthority ? "active" : "revoked", "revoked"));
        d.checks.push(check("no freeze authority", !d.mint.freezeAuthority, d.mint.freezeAuthority ? "active" : "none", "none"));
      } catch (e) { d.checks.push(check("Solana mint read", false, e.message.slice(0, 80), "mint account")); }
      const cgTop10 = d.info?.top10Pct ?? null;
      if (cgTop10 !== null) d.checks.push(check("top 10 holders", cgTop10 <= this.rules.maxTop10Pct, cgTop10, `≤ ${this.rules.maxTop10Pct}% of supply`));
      else if (d.mint) {
        try {
          log("solana.largest_accounts", { mint: s.token.mint });
          d.holders = await this.concentration(s.token.mint, d.mint.supply);
          d.checks.push(check("top 10 wallets (Solana RPC)", d.holders.top10Pct !== null && d.holders.top10Pct <= this.rules.maxTop10Pct, d.holders.top10Pct, `≤ ${this.rules.maxTop10Pct}% of supply`));
        } catch (e) { d.checks.push(unchecked("top 10 holders", /not relayed|429|-32601/.test(e.message) ? "this RPC does not serve getTokenLargestAccounts; set COINGECKO_API_KEY or XORR_MAINNET_READ_RPC" : e.message.slice(0, 80))); }
      }
      try {
        const qm = s.token.quoteMint, qd = jupiter.QUOTES[qm].decimals, qp = s.token.quotePriceUsd;
        if (!(qp > 0)) throw new Error("no quote-token price from CoinGecko");
        const amountRaw = Math.round((usd / qp) * 10 ** qd);
        log("jupiter.quote", { pool: s.pool.address, dex: s.pool.dex });
        const q = await jupiter.quote({ pool: null, dex: s.pool.dex, inputMint: qm, outputMint: s.token.mint, amountRaw, slippageBps: 300 });
        d.route = { label: q.label, pool: q.ammKey, samePool: q.ammKey === s.pool.address, impactPct: round(q.impactPct, 3), inAmount: q.inAmount, outAmount: q.outAmount };
        d.checks.push(check(`Jupiter direct route (${q.label})`, true, q.ammKey === s.pool.address ? "this pool" : `deeper ${q.label} pool ${q.ammKey.slice(0, 6)}…`, "one hop"));
        d.checks.push(check("price impact at the stake", q.impactPct <= this.rules.maxImpactPct, round(q.impactPct, 2), `≤ ${this.rules.maxImpactPct}%`));
      } catch (e) { d.checks.push(check("Jupiter route through this pool", false, e.message.slice(0, 100), "direct route")); }
      if (onFork) {
        try { const there = await onFork(d.route?.pool || s.pool.address); d.onFork = there; d.checks.push(check("pool is on this fork", there, there ? "snapshotted" : "not in the snapshot", "snapshotted")); }
        catch (e) { d.checks.push(check("pool is on this fork", false, e.message.slice(0, 80), "snapshotted")); }
      }
      d.pass = d.checks.every(c => c.ok !== false); d.failed = d.checks.filter(c => c.ok === false).map(c => c.rule); d.unchecked = d.checks.filter(c => c.ok === null).map(c => c.rule);
      deep.push(d);
    }
    const callable = deep.filter(d => d.pass);
    log("ranked", { deepRead: deep.length, callable: callable.length });
    const rejected = screened.filter(s => !s.pass).map(s => ({ name: s.pool.name, address: s.pool.address, dex: s.pool.dex, list: s.pool.list, failed: s.failed }));
    return { at, usd, plan: this.cg.cfg.plan, source: { ...ATTRIBUTION, endpoints: ["onchain/networks/solana/trending_pools", "onchain/networks/solana/new_pools", "onchain/networks/solana/pools/{pool}/ohlcv/hour", "onchain/networks/solana/tokens/{mint}/info"] },
      discovered: seen.size, passed: passed.length, rules: this.rules, deep, callable, rejected, steps };
  }
}
