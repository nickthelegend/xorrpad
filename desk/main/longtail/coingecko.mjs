// MIT · Copyright (c) 2026 Nivesh Gajengi
/** CoinGecko API client for the long-tail scout (on-chain / GeckoTerminal endpoints, Solana network).
 *
 * Three plans, picked from the environment. The key is read by name and never logged or returned:
 *   COINGECKO_API_KEY + COINGECKO_PLAN=pro  -> https://pro-api.coingecko.com/api/v3, header x-cg-pro-api-key
 *                                             (Analyst and up: 500 calls/min; top holders and megafilter included)
 *   COINGECKO_API_KEY (COINGECKO_PLAN=demo) -> https://api.coingecko.com/api/v3, header x-cg-demo-api-key (30/min)
 *   no key                                  -> https://api.coingecko.com/api/v3, keyless public access. It is shared per
 *                                             IP and refuses or throttles most on-chain calls; those then read the same
 *                                             CoinGecko dataset from GeckoTerminal's public API (api.geckoterminal.com).
 *
 * Every result carries `source` (endpoint, plan, fetchedAt, attribution) so each screen and spoken line that shows
 * CoinGecko data can say where it came from. Nothing here is mocked: a failure throws a readable error. */

export const ATTRIBUTION = Object.freeze({ text: "Data by CoinGecko", url: "https://www.coingecko.com/en/api" });
const NETWORK = "solana";

export function cgPlan(env = process.env) {
  const key = (env.COINGECKO_API_KEY || "").trim();
  let plan = key ? ((env.COINGECKO_PLAN || "demo").trim().toLowerCase()) : "keyless";
  // CoinGecko's paid plans (Analyst, Lite, Pro, Enterprise) all use the pro-api host and header.
  if (/^(analyst|lite|enterprise|paid)\b/.test(plan)) plan = "pro";   // e.g. "analyst-hackathon-until-2026-12-31"
  if (!["pro", "demo", "keyless"].includes(plan)) throw new Error("Setup required: COINGECKO_PLAN must be pro (or analyst/lite/enterprise) or demo");
  return {
    plan, hasKey: !!key,
    base: plan === "pro" ? "https://pro-api.coingecko.com/api/v3" : "https://api.coingecko.com/api/v3",
    header: plan === "pro" ? "x-cg-pro-api-key" : plan === "demo" ? "x-cg-demo-api-key" : null,
    // Spacing between calls: Analyst 500/min, Demo 30/min, keyless measured at a few per minute per IP.
    gapMs: Number(env.COINGECKO_GAP_MS) || (plan === "pro" ? 150 : plan === "demo" ? 2100 : 7000),
  };
}

// Minute candles are cached for one minute (CoinGecko refreshes on-chain OHLCV every ~10-60 s); hourly ones for five.
const TTL = { trending: 60_000, new: 60_000, ohlcv: 300_000, ohlcvMinute: 60_000, info: 600_000, holders: 600_000, pool: 60_000 };

export class CoinGecko {
  #key; #cache = new Map(); #last = 0; #gtLast = 0; #tail = Promise.resolve();
  constructor({ env = process.env, fetchImpl = fetch, log = () => {} } = {}) {
    this.cfg = cgPlan(env); this.#key = (env.COINGECKO_API_KEY || "").trim(); this.fetch = fetchImpl; this.log = log;
    this.calls = 0; this.errors = 0;
  }
  status() { return { plan: this.cfg.plan, base: this.cfg.base, calls: this.calls, errors: this.errors, attribution: ATTRIBUTION }; }

  /** One paced GET. Calls queue behind each other so the plan's rate is never exceeded by this desk. */
  get(path, params = {}, { ttl = 60_000, tag = path } = {}) {
    const url = new URL(this.cfg.base + path);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    const cacheKey = url.toString(), hit = this.#cache.get(cacheKey);
    if (hit && Date.now() - hit.at < ttl) return Promise.resolve(hit.value);
    const run = async () => {
      const again = this.#cache.get(cacheKey);
      if (again && Date.now() - again.at < ttl) return again.value;
      // Keyless CoinGecko always refuses pool OHLCV and token info (401): read those from GeckoTerminal directly.
      if (this.cfg.plan === "keyless" && /\/(ohlcv|info)(\/|$)/.test(path)) return this.#geckoTerminal(path, params, cacheKey, tag);
      let wait = [20_000, 40_000, 60_000];
      for (let attempt = 0; ; attempt++) {
        const gap = this.#last + this.cfg.gapMs - Date.now();
        if (gap > 0) await new Promise(r => setTimeout(r, gap));
        this.#last = Date.now(); this.calls++;
        const headers = { accept: "application/json", "user-agent": "xorrpad-desk" };
        if (this.cfg.header) headers[this.cfg.header] = this.#key;
        let r;
        try { r = await this.fetch(url, { headers, signal: AbortSignal.timeout(20_000) }); }
        catch (e) { this.errors++; throw new Error(`CoinGecko ${tag}: network error (${e.name === "TimeoutError" ? "timeout" : "unreachable"})`); }
        // Keyless: CoinGecko's on-chain dataset is also served by GeckoTerminal (CoinGecko's own DEX tracker) without a key, at
        // 30 calls/min. A keyless refusal (401) or throttle (429) on /onchain goes there instead of waiting.
        if (this.cfg.plan === "keyless" && (r.status === 401 || r.status === 429) && path.startsWith("/onchain/")) return this.#geckoTerminal(path, params, cacheKey, tag);
        if (r.status === 429 && attempt < wait.length) { this.log(`CoinGecko 429 on ${tag}; retrying in ${wait[attempt] / 1000}s`); await new Promise(res => setTimeout(res, wait[attempt])); continue; }
        if (r.status === 401 || r.status === 403) { this.errors++; throw new Error(`Setup required: COINGECKO_API_KEY (CoinGecko answered ${r.status} for ${tag} on the ${this.cfg.plan} plan)`); }
        if (!r.ok) { this.errors++; throw new Error(`CoinGecko ${tag}: HTTP ${r.status}${r.status === 429 ? " (rate limited; add a free Demo key or the Analyst key)" : ""}`); }
        const json = await r.json();
        const value = { json, source: { provider: "CoinGecko API", endpoint: path, plan: this.cfg.plan, fetchedAt: new Date().toISOString(), ...ATTRIBUTION } };
        this.#cache.set(cacheKey, { at: Date.now(), value });
        if (this.#cache.size > 500) this.#cache.delete(this.#cache.keys().next().value);
        return value;
      }
    };
    const p = this.#tail.then(run, run); this.#tail = p.catch(() => {});
    return p;
  }

  // Keyless access refuses optional parameters (include, page, duration=1h) with 401: it gets the 24 h default.
  async #geckoTerminal(path, params, cacheKey, tag) {
    const url = new URL("https://api.geckoterminal.com/api/v2" + path.replace(/^\/onchain/, ""));
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && k !== "currency") url.searchParams.set(k, String(v));
    let r;
    for (let attempt = 0; attempt < 3; attempt++) {
      const gap = this.#gtLast + 2100 - Date.now();
      if (gap > 0) await new Promise(res => setTimeout(res, gap));
      this.#gtLast = Date.now(); this.calls++;
      try { r = await this.fetch(url, { headers: { accept: "application/json", "user-agent": "xorrpad-desk" }, signal: AbortSignal.timeout(20_000) }); }
      catch (e) { this.errors++; throw new Error(`CoinGecko ${tag} (GeckoTerminal): network error`); }
      if (r.status !== 429) break;
      this.log(`GeckoTerminal 429 on ${tag}; retrying in 12 s`); await new Promise(res => setTimeout(res, 12_000));
    }
    if (!r.ok) { this.errors++; throw new Error(`Setup required: COINGECKO_API_KEY (keyless ${tag} refused by CoinGecko, and GeckoTerminal answered HTTP ${r.status})`); }
    const value = { json: await r.json(), source: { provider: "CoinGecko on-chain data via GeckoTerminal's public API (keyless)", endpoint: path, plan: "keyless", fetchedAt: new Date().toISOString(), ...ATTRIBUTION } };
    this.#cache.set(cacheKey, { at: Date.now(), value });
    if (this.#cache.size > 500) this.#cache.delete(this.#cache.keys().next().value);
    return value;
  }
  trendingPools({ duration = "1h", page = 1 } = {}) {
    return this.get(`/onchain/networks/${NETWORK}/trending_pools`, { duration: this.cfg.plan === "keyless" ? undefined : duration, page: page > 1 ? page : undefined }, { ttl: TTL.trending, tag: "trending pools" }).then(r => ({ pools: (r.json.data || []).map(normalizePool), source: r.source }));
  }
  newPools({ page = 1 } = {}) {
    return this.get(`/onchain/networks/${NETWORK}/new_pools`, { page: page > 1 ? page : undefined }, { ttl: TTL.new, tag: "new pools" }).then(r => ({ pools: (r.json.data || []).map(normalizePool), source: r.source }));
  }
  pool(address) {
    return this.get(`/onchain/networks/${NETWORK}/pools/${address}`, {}, { ttl: TTL.pool, tag: "pool" }).then(r => ({ pool: normalizePool(r.json.data), source: r.source }));
  }
  /** Candles, oldest first: [{t, o, h, l, c, v}], t in seconds (the bar's open). `token` is the side to price: the mint
   * (or "base"/"quote"); without it CoinGecko prices the pool's BASE token, which is SOL in a "SOL / X" pool. */
  ohlcv(pool, { timeframe = "hour", aggregate = 1, limit = 24, token } = {}) {
    return this.get(`/onchain/networks/${NETWORK}/pools/${pool}/ohlcv/${timeframe}`, { aggregate, limit, currency: "usd", token: token || undefined },
      { ttl: timeframe === "minute" ? TTL.ohlcvMinute : TTL.ohlcv, tag: "pool OHLCV" })
      .then(r => ({ candles: (r.json.data?.attributes?.ohlcv_list || []).map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v })).sort((a, b) => a.t - b.t), source: r.source }));
  }
  /** Token info: holders (count and top-10 share), mint/freeze authority, GT score, socials. */
  tokenInfo(mint) {
    return this.get(`/onchain/networks/${NETWORK}/tokens/${mint}/info`, {}, { ttl: TTL.info, tag: "token info" }).then(r => ({ info: normalizeInfo(r.json.data), source: r.source }));
  }
  /** Top holders (Analyst plan and up). Keyless and Demo answer 401, which the scout reports as plan-gated. */
  topHolders(mint) {
    if (this.cfg.plan !== "pro") return Promise.resolve({ holders: null, gated: "top holders need the Analyst plan (COINGECKO_PLAN=pro)" });
    return this.get(`/onchain/networks/${NETWORK}/tokens/${mint}/top_holders`, {}, { ttl: TTL.holders, tag: "top holders" })
      .then(r => ({ holders: (r.json.data?.attributes?.holders || []).slice(0, 10), source: r.source }));
  }
}

const num = v => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const idOf = rel => String(rel?.data?.id || "").replace(/^solana_/, "") || null;

/** One pool in plain fields. The long-tail token is the side that is not SOL/USDC/USDT. */
export function normalizePool(p) {
  if (!p?.attributes) return null;
  const a = p.attributes, r = p.relationships || {};
  const baseMint = idOf(r.base_token), quoteMint = idOf(r.quote_token);
  const [baseName, quoteName] = String(a.name || "").split(" / ").map(s => s?.trim());
  const tx = k => a.transactions?.[k] || {};
  return {
    address: a.address, name: a.name, dex: idOf(r.dex), createdAt: a.pool_created_at,
    ageHours: a.pool_created_at ? (Date.now() - Date.parse(a.pool_created_at)) / 3.6e6 : null,
    baseMint, quoteMint, baseSymbol: baseName || null, quoteSymbol: (quoteName || "").replace(/\s+\d+(\.\d+)?%$/, "") || null,
    priceUsd: num(a.base_token_price_usd), quotePriceUsd: num(a.quote_token_price_usd),
    liquidityUsd: num(a.reserve_in_usd), fdvUsd: num(a.fdv_usd), marketCapUsd: num(a.market_cap_usd),
    volumeUsd: { m5: num(a.volume_usd?.m5), h1: num(a.volume_usd?.h1), h6: num(a.volume_usd?.h6), h24: num(a.volume_usd?.h24) },
    changePct: { m5: num(a.price_change_percentage?.m5), h1: num(a.price_change_percentage?.h1), h6: num(a.price_change_percentage?.h6), h24: num(a.price_change_percentage?.h24) },
    tx: { h1: { buys: tx("h1").buys ?? null, sells: tx("h1").sells ?? null, buyers: tx("h1").buyers ?? null, sellers: tx("h1").sellers ?? null },
          h24: { buys: tx("h24").buys ?? null, sells: tx("h24").sells ?? null, buyers: tx("h24").buyers ?? null, sellers: tx("h24").sellers ?? null } },
    page: a.address ? `https://www.geckoterminal.com/solana/pools/${a.address}` : null,
  };
}

export function normalizeInfo(d) {
  const a = d?.attributes || {};
  const dist = a.holders?.distribution_percentage || {};
  return {
    mint: a.address || null, name: a.name || null, symbol: a.symbol || null, image: a.image_url || null,
    holders: num(a.holders?.count), top10Pct: num(dist.top_10), top11to20Pct: num(dist["11_20"]), top21to40Pct: num(dist["21_40"]),
    mintAuthority: a.mint_authority ?? null, freezeAuthority: a.freeze_authority ?? null,
    gtScore: num(a.gt_score), isHoneypot: a.is_honeypot ?? null,
    websites: a.websites || [], twitter: a.twitter_handle || null, categories: a.categories || [],
  };
}
