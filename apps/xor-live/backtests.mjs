// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Backtests for the badge: the desk's own book (desk/main/strategies.mjs) replayed by the desk's own engine
 * (desk/main/backtest.mjs) on real GeckoTerminal pool history, with Phoenix's current taker fee on both legs.
 * Nothing is simulated beyond what that engine discloses; a failure is a readable error, never a made-up number. */
import { BOOK, PROVENANCE } from "../../desk/main/strategies.mjs";

export const STRATEGIES = Object.keys(BOOK).map(name => ({ name, about: PROVENANCE[name]?.verdict || "" }));

// Markets the badge can backtest: their history resolves to a real pool and Phoenix lists the market (fees).
const CRYPTO = ["SOL", "BTC", "ETH", "JUP"];
const EQUITY = ["TSLA", "NVDA", "AAPL", "GOOGL", "COIN", "MSTR", "SPY", "QQQ"];
export const SYMBOLS = [...CRYPTO, ...EQUITY];
const VENUE = "phoenix";

export function validateBacktestInput(b) {
  if (!b || typeof b !== "object" || Array.isArray(b)) throw new Error("need a JSON body");
  const extra = Object.keys(b).filter(k => !["symbol", "strategy", "days"].includes(k));
  if (extra.length) throw new Error(`unknown field ${extra[0]}`);
  let symbol = String(b.symbol || "").trim().toUpperCase();
  if (symbol.endsWith("X") && EQUITY.includes(symbol.slice(0, -1))) symbol = symbol.slice(0, -1);   // TSLAx -> TSLA
  if (!SYMBOLS.includes(symbol)) throw new Error(`symbol must be one of ${SYMBOLS.join(", ")} (xStocks like TSLAx work too)`);
  const strategy = b.strategy === undefined ? "all" : String(b.strategy);
  if (strategy !== "all" && !Object.hasOwn(BOOK, strategy)) throw new Error(`strategy must be "all" or one of ${Object.keys(BOOK).join(", ")}`);
  const days = b.days === undefined ? 30 : b.days;
  if (!Number.isInteger(days) || days < 1 || days > 90) throw new Error("days must be a whole number, 1–90");
  return { symbol, strategy, days };
}

const pct = v => (Number.isFinite(v) ? Number(v.toFixed(2)) : null);

export class Backtests {
  constructor({ timeoutMs = 150_000, ttlMs = 10 * 60_000, log = () => {} } = {}) {
    Object.assign(this, { timeoutMs, ttlMs, log }); this.cache = new Map(); this.engine = null; this.history = null; this.queue = Promise.resolve();
  }
  async #load() {
    if (!this.engine) {
      const [bt, h] = await Promise.all([import("../../desk/main/backtest.mjs"), import("../../desk/main/history.mjs")]);
      this.engine = bt; this.history = new h.History();   // one History: its pool and candle reads are shared between runs
    }
    return this.engine;
  }
  async #run({ symbol, strategy, days }) {
    const { backtest } = await this.#load();
    const to = Math.floor(Date.now() / 3_600_000) * 3600, from = to - days * 86400;
    const names = strategy === "all" ? Object.keys(BOOK) : [strategy];
    const results = []; let source = null, warnings = new Set();
    for (const s of names) {             // sequential: GeckoTerminal's public API allows ~30 calls a minute
      const r = await backtest({ symbol, from, to, resolution: "60", strategy: s, venue: VENUE }, { history: this.history });
      source ||= r.history?.source || null;
      for (const w of r.warnings || []) warnings.add(w);
      results.push({ strategy: s, returnPct: pct(r.returnPct), winRate: r.winRate === null ? null : pct(r.winRate * 100), trades: r.tradeCount, maxDrawdownPct: pct(r.maxDrawdownPct) });
    }
    return { symbol, days, from, to, source, venue: `${VENUE} (current taker fee on both legs)`, resolution: "1h", results, warnings: [...warnings].slice(0, 6) };
  }
  /** Resolves with the result, or rejects with code 504 when it runs past the timeout (the run keeps going and lands in the cache). */
  run(input) {
    const q = validateBacktestInput(input), key = `${q.symbol}|${q.strategy}|${q.days}`, hit = this.cache.get(key);
    if (hit && (hit.pending || Date.now() - hit.at < this.ttlMs)) return this.#race(hit.promise);
    const promise = (this.queue = this.queue.catch(() => {}).then(() => this.#run(q)));
    const entry = { at: Date.now(), pending: true, promise };
    this.cache.set(key, entry);
    promise.then(() => { entry.pending = false; entry.at = Date.now(); }, e => { this.cache.delete(key); this.log(`backtest ${key}: ${e.message}`); });
    if (this.cache.size > 50) this.cache.delete(this.cache.keys().next().value);
    return this.#race(promise);
  }
  #race(p) {
    let t;
    const timeout = new Promise((_, no) => { t = setTimeout(() => no(Object.assign(new Error(`the backtest is still running after ${this.timeoutMs / 1000} s; ask again in a minute and it answers from the finished run`), { code: 504 })), this.timeoutMs); });
    return Promise.race([p, timeout]).finally(() => clearTimeout(t));
  }
}
