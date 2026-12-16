// Guard rails for the server's hot wallet. A public server holds a key that trades real money, so:
// - only the owner's badge trades (badge id or user from the X-Badge-* headers the Solana badge server signs);
// - each trade is at most XORR_BADGE_MAX_TRADE_USD (default 25), and the trades of the last 24 hours at most
//   XORR_BADGE_DAILY_USD (default 100), buys and sells alike; the 24 hours survive a restart (a ledger file);
// - at most XORR_BADGE_TRADES_PER_MIN trades a minute (default 4), and one at a time.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { BadgeCaller } from './badge';

export class GuardRefusal extends Error {
  constructor(message: string, readonly status: number, readonly title: string) {
    super(message);
  }
}

export interface GuardConfig {
  owners: string[]; // badge ids or badge users allowed to trade with the wallet
  maxTradeUsd: number;
  dailyUsd: number;
  perMinute: number;
  ledgerPath?: string; // where the last 24 hours of trades are kept across restarts
  now?: () => number;
}

interface Entry {
  id: string;
  at: number;
  usd: number;
  state: 'held' | 'spent';
}

const DAY_MS = 24 * 60 * 60_000;

export function guardConfigFromEnv(env = process.env, ledgerPath?: string): GuardConfig {
  const num = (v: string | undefined, d: number) => {
    const n = Number(v);
    return v !== undefined && v !== '' && Number.isFinite(n) && n > 0 ? n : d;
  };
  return {
    owners: String(env.XORR_BADGE_OWNERS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    maxTradeUsd: num(env.XORR_BADGE_MAX_TRADE_USD, 25),
    dailyUsd: num(env.XORR_BADGE_DAILY_USD, 100),
    perMinute: Math.floor(num(env.XORR_BADGE_TRADES_PER_MIN, 4)),
    ledgerPath: env.XORR_BADGE_LEDGER || ledgerPath,
  };
}

export class Guard {
  private entries: Entry[] = [];
  private inFlight: string | null = null;
  private now: () => number;

  constructor(readonly cfg: GuardConfig) {
    this.now = cfg.now ?? (() => Date.now());
    if (cfg.ledgerPath && existsSync(cfg.ledgerPath)) {
      try {
        const list = JSON.parse(readFileSync(cfg.ledgerPath, 'utf8'));
        // A trade that was in flight when the server stopped counts as spent: it may have landed.
        if (Array.isArray(list)) this.entries = list.filter((e) => e && typeof e.usd === 'number' && typeof e.at === 'number').map((e) => ({ ...e, state: 'spent' }));
      } catch {
        // An unreadable ledger is not trusted to mean "nothing spent": start the day full.
        this.entries = [{ id: 'unreadable-ledger', at: this.now(), usd: cfg.dailyUsd, state: 'spent' }];
      }
    }
  }

  isOwner(caller: BadgeCaller): boolean {
    return this.cfg.owners.length > 0 && (this.cfg.owners.includes(caller.badge) || (!!caller.user && this.cfg.owners.includes(caller.user)));
  }

  /** Refuses a badge that may not trade with the wallet. */
  owner(caller: BadgeCaller) {
    if (this.cfg.owners.length === 0) {
      throw new GuardRefusal(`Setup required: XORR_BADGE_OWNERS (this badge is ${caller.badge})`, 503, 'Setup required');
    }
    if (!this.isOwner(caller)) throw new GuardRefusal(`Badge ${caller.badge} doesn't own XORR's wallet`, 403, 'Not your wallet');
  }

  private sweep() {
    const since = this.now() - DAY_MS;
    this.entries = this.entries.filter((e) => e.at > since);
  }

  /** Dollars traded (or held for a trade in flight) in the last 24 hours. */
  used(): number {
    this.sweep();
    return Math.round(this.entries.reduce((s, e) => s + e.usd, 0) * 100) / 100;
  }

  left(): number {
    return Math.max(0, Math.round((this.cfg.dailyUsd - this.used()) * 100) / 100);
  }

  /** The per-trade cap alone (for a sell of everything, checked once its dollar value is known). */
  tradeCap(usd: number) {
    if (!(usd <= this.cfg.maxTradeUsd)) {
      throw new GuardRefusal(`$${fmt(usd)} is over the $${fmt(this.cfg.maxTradeUsd)} per-trade cap`, 400, 'Over the cap');
    }
  }

  /** Holds `usd` of today's allowance for order `id`, or refuses (cap, daily cap, rate, one at a time). */
  reserve(id: string, usd: number) {
    this.tradeCap(usd);
    if (this.inFlight) throw new GuardRefusal('The last trade is still sending', 429, 'One at a time');
    this.sweep();
    const minuteAgo = this.now() - 60_000;
    if (this.entries.filter((e) => e.at > minuteAgo).length >= this.cfg.perMinute) {
      throw new GuardRefusal(`At most ${this.cfg.perMinute} trades a minute`, 429, 'Slow down');
    }
    if (this.used() + usd > this.cfg.dailyUsd + 1e-9) {
      throw new GuardRefusal(`Daily cap: $${fmt(this.left())} of $${fmt(this.cfg.dailyUsd)} left today`, 400, 'Daily cap reached');
    }
    this.entries.push({ id, at: this.now(), usd, state: 'held' });
    this.inFlight = id;
    this.save();
  }

  /** Changes what order `id` holds (a sell of everything, once its value is known), within the caps. */
  resize(id: string, usd: number) {
    const e = this.entries.find((x) => x.id === id);
    if (!e) return;
    this.tradeCap(usd);
    const others = this.used() - e.usd;
    if (others + usd > this.cfg.dailyUsd + 1e-9) {
      throw new GuardRefusal(`Daily cap: $${fmt(Math.max(0, this.cfg.dailyUsd - others))} of $${fmt(this.cfg.dailyUsd)} left today`, 400, 'Daily cap reached');
    }
    e.usd = usd;
    this.save();
  }

  /** The trade was sent: what it holds stays counted for 24 hours. */
  spend(id: string) {
    const e = this.entries.find((x) => x.id === id);
    if (e) e.state = 'spent';
    if (this.inFlight === id) this.inFlight = null;
    this.save();
  }

  /** The trade never left the server (refused, or not sent): give its allowance back. */
  release(id: string) {
    this.entries = this.entries.filter((x) => x.id !== id || x.state === 'spent');
    if (this.inFlight === id) this.inFlight = null;
    this.save();
  }

  private save() {
    if (!this.cfg.ledgerPath) return;
    try {
      writeFileSync(this.cfg.ledgerPath, JSON.stringify(this.entries.map(({ id, at, usd }) => ({ id, at, usd }))), { mode: 0o600 });
    } catch {
      // The ledger is a convenience across restarts; the in-memory caps still hold.
    }
  }
}

function fmt(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}
