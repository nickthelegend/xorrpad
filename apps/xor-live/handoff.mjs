// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Pad → badge handoff: the xorrpad's agent asks for a trade the badge signs. The pad POSTs it (bearer XOR_FILL_TOKEN),
 * the badge reads the latest unexpired one inside GET /api/badge and shows the ticket; SELECT has the badge server's
 * built-in wallet sign it (or a Solana Pay QR when that server is set to Solana Pay), and the badge server marks it done. Kept in memory for 10 minutes; nothing here signs or moves money. */
import { randomBytes } from "node:crypto";

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** The bytes of a base58 string, or null when it is not base58. */
export function base58Bytes(s) {
  if (typeof s !== "string" || !s || s.length > 64) return null;
  let n = 0n;
  for (const ch of s) { const v = B58.indexOf(ch); if (v < 0) return null; n = n * 58n + BigInt(v); }
  const out = [];
  while (n > 0n) { out.unshift(Number(n & 255n)); n >>= 8n; }
  for (const ch of s) { if (ch !== "1") break; out.unshift(0); }
  return Uint8Array.from(out);
}
export const isMint = s => base58Bytes(s)?.length === 32;

export function validateHandoff(b) {
  if (!b || typeof b !== "object" || Array.isArray(b)) throw new Error("need a JSON body");
  const extra = Object.keys(b).filter(k => !["side", "sym", "mint", "usd", "note"].includes(k));
  if (extra.length) throw new Error(`unknown field ${extra[0]}`);
  if (!["buy", "sell"].includes(b.side)) throw new Error("side must be buy or sell");
  const sym = String(b.sym || "").trim();
  if (!/^[A-Za-z0-9$._-]{1,16}$/.test(sym)) throw new Error("sym must be 1–16 letters or digits");
  if (!isMint(b.mint)) throw new Error("mint must be a base58 Solana address (32 bytes)");
  if (!Number.isInteger(b.usd) || b.usd < 1 || b.usd > 100) throw new Error("usd must be a whole number of dollars, 1–100");
  const note = b.note === undefined || b.note === null ? null : String(b.note).slice(0, 80);
  return { side: b.side, sym: sym.slice(0, 16), mint: b.mint, usd: b.usd, note };
}

export class Handoffs {
  constructor({ ttlMs = 10 * 60_000, now = () => Date.now() } = {}) { this.ttlMs = ttlMs; this.now = now; this.items = []; }
  add(body) {
    const h = { id: randomBytes(4).toString("hex"), ...validateHandoff(body), at: Math.floor(this.now() / 1000), from: "xorrpad", done: false };
    this.items = [h, ...this.items.filter(x => this.live(x))].slice(0, 20);
    return h;
  }
  live(h) { return !h.done && this.now() - h.at * 1000 < this.ttlMs; }
  /** The latest unexpired handoff that isn't done, as the badge reads it; null when there is none. */
  current() { const h = this.items.find(x => this.live(x)); if (!h) return null; const { done, ...rest } = h; return rest; }
  done(id) { const h = this.items.find(x => x.id === id); if (!h) return false; h.done = true; return true; }
}
