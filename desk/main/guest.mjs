// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The XOR demo: a shareable guest pass. Anyone holding the link can talk to the desk's agent (typed or spoken), see
 * the trade it calls, and confirm it in the browser, or the owner holds YES on the pad. Nothing else is reachable:
 * no settings, wallets, keys, strategies or hires.
 *
 * Limits are layered, and each can only shrink what the one before allows:
 *   1. the pass: a per-trade cap, a total for the pass and an expiry, set by the owner when sharing;
 *   2. the desk's own gate (decide.mjs + permissions): remembered limits, allowlist, daily cap, cooldowns;
 *   3. KILL on the pad disarms the desk, and every guest order is then refused.
 * A guest can confirm only the calls its own words created. Tokens are random, kept as SHA-256 hashes, and travel
 * in the URL fragment (never sent to a server as a path or query). */
import { randomBytes, createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs";
import path from "node:path";

const hash = t => createHash("sha256").update(String(t)).digest("hex");
export const GUEST_LIMITS = Object.freeze({ maxTradeUsd: 25, maxTotalUsd: 100, maxMinutes: 24 * 60, sayEveryMs: 2500, perHour: 90 });

export class GuestPasses {
  #file; #passes = new Map();
  constructor({ dir, now = () => Date.now() } = {}) {
    this.now = now; this.#file = dir ? path.join(dir, "guest-passes.json") : null;
    try { for (const p of JSON.parse(readFileSync(this.#file, "utf8"))) this.#passes.set(p.hash, p); } catch { /* none yet */ }
  }
  #save() {
    if (!this.#file) return;
    mkdirSync(path.dirname(this.#file), { recursive: true, mode: 0o700 });
    const tmp = `${this.#file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify([...this.#passes.values()], null, 2), { mode: 0o600 }); renameSync(tmp, this.#file);
  }
  /** Owner only. Returns the token once; the desk keeps only its hash. */
  create({ capUsd = 5, totalUsd = 20, minutes = 120, label = "" } = {}) {
    const cap = Number(capUsd), total = Number(totalUsd), mins = Number(minutes);
    if (!(cap > 0 && cap <= GUEST_LIMITS.maxTradeUsd)) throw new Error(`guest per-trade cap must be above $0 and at most $${GUEST_LIMITS.maxTradeUsd}`);
    if (!(total >= cap && total <= GUEST_LIMITS.maxTotalUsd)) throw new Error(`guest total must be at least the per-trade cap and at most $${GUEST_LIMITS.maxTotalUsd}`);
    if (!(Number.isInteger(mins) && mins >= 5 && mins <= GUEST_LIMITS.maxMinutes)) throw new Error("guest pass minutes must be a whole number from 5 to 1440");
    const token = randomBytes(24).toString("base64url"), id = randomUUID().slice(0, 8);
    const pass = { id, hash: hash(token), label: String(label).slice(0, 40), capUsd: cap, totalUsd: total, spentUsd: 0,
      createdAt: new Date(this.now()).toISOString(), expiresAt: new Date(this.now() + mins * 60000).toISOString(), revoked: false, signals: [], said: [] };
    this.#passes.set(pass.hash, pass); this.#save();
    return { token, ...this.public(pass) };
  }
  public(p) { return { id: p.id, label: p.label, capUsd: p.capUsd, totalUsd: p.totalUsd, spentUsd: p.spentUsd, createdAt: p.createdAt, expiresAt: p.expiresAt, revoked: p.revoked, calls: p.signals.length }; }
  list() { return [...this.#passes.values()].map(p => this.public(p)); }
  revoke(id) { const p = [...this.#passes.values()].find(x => x.id === id); if (!p) throw new Error("no such guest pass"); p.revoked = true; this.#save(); return this.public(p); }
  /** The pass for a token, or a readable refusal. */
  check(token) {
    const p = token && this.#passes.get(hash(token));
    if (!p) throw Object.assign(new Error("This demo link is not valid on this desk"), { status: 401 });
    if (p.revoked) throw Object.assign(new Error("The owner closed this demo link"), { status: 401 });
    if (this.now() >= Date.parse(p.expiresAt)) throw Object.assign(new Error("This demo link has expired"), { status: 401 });
    return p;
  }
  /** Pace a guest: one message every 2.5 s, 90 an hour. */
  pace(p) {
    const t = this.now(); p.said = p.said.filter(x => t - x < 3.6e6);
    if (p.said.length && t - p.said.at(-1) < GUEST_LIMITS.sayEveryMs) throw Object.assign(new Error("One message at a time: try again in a moment"), { status: 429 });
    if (p.said.length >= GUEST_LIMITS.perHour) throw Object.assign(new Error("This demo link has reached its hourly message limit"), { status: 429 });
    p.said.push(t);
  }
  /** Room left for an order of `usd` on this pass, or the refusal in words. */
  room(p, usd) {
    if (!(usd > 0)) return null;
    if (usd > p.capUsd) return `Guest trades are capped at $${p.capUsd} each; you asked for $${usd}.`;
    if (p.spentUsd + usd > p.totalUsd + 1e-9) return `This demo link has $${Math.max(0, p.totalUsd - p.spentUsd).toFixed(2)} of its $${p.totalUsd} left.`;
    return null;
  }
  own(p, id) { if (!p.signals.includes(id)) p.signals.push(id); this.#save(); }
  owns(p, id) { return p.signals.includes(id); }
  byCall(id) { return id ? [...this.#passes.values()].find(p => p.signals.includes(id)) || null : null; }
  spend(p, usd) { p.spentUsd = Number((p.spentUsd + usd).toFixed(6)); this.#save(); }
}

/** What a guest may say: no hiring, listing or paying strategies, no settings. Orders and questions only. */
export function guestRefusal(text, strategyKind) {
  if (strategyKind === "hire" || strategyKind === "list") return "Guests can't hire or publish strategies here. Ask about a market, or ask for a trade.";
  if (/\b(withdraw|transfer|send (?:sol|usdc|money)|private key|seed|api key|password|revoke|grant|settings?)\b/i.test(text)) return "Guests can ask about markets and ask for a trade; wallets and settings stay with the owner.";
  return null;
}
