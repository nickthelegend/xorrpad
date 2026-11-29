import {deltaText, patchText} from "./ota.mjs";
/** Portable protocol v2 primitives. Also consumed by the phone relay and padsim. */
import {
  createHash,
  createCipheriv,
  createDecipheriv,
  generateKeyPairSync,
  createPublicKey,
  diffieHellman,
  sign,
  verify,
  randomBytes,
} from "node:crypto";
export const sha = (b) => createHash("sha256").update(b).digest();
export const crc32 = (s) => {
  let c = 0xffffffff;
  for (const b of Buffer.from(s)) {
    c ^= b;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ((c ^ 0xffffffff) >>> 0).toString(16).padStart(8, "0");
};
export function base58(bytes) {
  const a = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let n = BigInt("0x" + Buffer.from(bytes).toString("hex")),
    s = "";
  while (n) {
    s = a[Number(n % 58n)] + s;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b) break;
    s = "1" + s;
  }
  return s;
}
/** The trusted fee when the venue's quote states the fee cannot be separated from its price (Jupiter
 * reports no per-hop fee). The pad shows it as FEE UNKNOWN: never a zero, never an estimate. */
export const FEE_UNKNOWN = "unknown";
export function canonicalSignal(s) {
  const out = {};
  for (const k of [
    "fee",
    "market",
    "price",
    "side",
    "signalId",
    "size",
    "venue",
  ]) {
    if (
      typeof s[k] !== "string" ||
      !s[k].length ||
      s[k].length > (k === "signalId" ? 96 : 64)
    )
      throw Error("invalid trusted signal");
    out[k] = s[k];
  }
  for (const k of ["size", "price", "fee"])
    if (!(k === "fee" && out.fee === FEE_UNKNOWN) &&
        (!/^\d+(?:\.\d+)?$/.test(out[k]) || !Number.isFinite(Number(out[k]))))
      throw Error("missing executable price/fee/size");
  if (!["buy", "sell", "yes", "no", "long", "short"].includes(out.side))
    throw Error("invalid signal side");
  return JSON.stringify(out);
}
export const fingerprint = (s) => base58(sha(canonicalSignal(s))).slice(0, 6);
export function trustedSignal(e) {
  const { signal: s, verdict: v, routing: r } = e.proposal;
  const q = r?.best;
  const decimal = (x) => {
    if (
      x === null ||
      x === undefined ||
      !Number.isFinite(Number(x)) ||
      Number(x) < 0
    )
      return "";
    return Number(x).toLocaleString("en-US", {
      useGrouping: false,
      maximumFractionDigits: 20,
    });
  };
  const t = {
    // `fees.usd === null` is the router saying the quote carries no separable fee (aggregate.mjs spotFees).
    fee: q?.fees && q.fees.usd === null ? FEE_UNKNOWN : decimal(q?.fees?.usd ?? s.feeUsd),
    market: String(s.symbol || s.market || ""),
    price: decimal(q?.effectivePrice ?? s.price),
    side: String(s.kind === "predict" && s.side === "SELL" ? "sell" : s.outcomeSide || s.side).toLowerCase(),
    signalId: e.id,
    size: decimal(v.sizeUsd),
    venue: String(q?.venue || s.venue || ""),
  };
  canonicalSignal(t);
  return t;
}
/** The terms a person approved on the trusted display still hold for a fresh quote when the market,
 * side, size and venue are identical and the price is no worse than the displayed price plus the
 * slippage the signal carries (buy: not higher; sell: not lower), with the fee bounded the same way.
 * Time-decaying venues (pm-AMM) re-price every second, so an exact-decimal match can never hold. */
export function withinApproval(shown, fresh, slippageBps = 50) {
  if (!shown || !fresh) return false;
  for (const k of ["market", "side", "size", "venue", "signalId"]) if (shown[k] !== fresh[k]) return false;
  const bps = Number.isFinite(slippageBps) && slippageBps >= 0 && slippageBps <= 500 ? slippageBps : 50, tol = bps / 1e4;
  const p0 = Number(shown.price), p1 = Number(fresh.price);
  if (!(p0 > 0 && p1 > 0)) return false;
  const sell = ["sell", "short", "no_sell"].includes(shown.side);
  if (sell ? p1 < p0 * (1 - tol) : p1 > p0 * (1 + tol)) return false;
  if (shown.fee === FEE_UNKNOWN || fresh.fee === FEE_UNKNOWN) return shown.fee === fresh.fee;
  const f0 = Number(shown.fee), f1 = Number(fresh.fee);
  return Number.isFinite(f0) && Number.isFinite(f1) && f1 <= f0 * (1 + tol) + 1e-9;
}
export function wire(m, serial = false) {
  let s = JSON.stringify(m);
  if (serial) s = s.slice(0, -1) + ',"crc":"' + crc32(s) + '"}';
  return s + "\n";
}
export function checkCRC(m) {
  if (typeof m.crc !== "string") throw Error("serial CRC required");
  const { crc, ...body } = m;
  if (crc !== crc32(JSON.stringify(body))) throw Error("serial CRC mismatch");
  return body;
}
export const keypair = (type = "x25519") => generateKeyPairSync(type);
export const rawPublic = (k) =>
  k.export({ type: "spki", format: "der" }).subarray(-32).toString("hex");
export function publicKey(raw, type = "x25519") {
  if (!/^[0-9a-f]{64}$/.test(raw)) throw Error("invalid public key");
  return createPublicKey({
    format: "der",
    type: "spki",
    key: Buffer.from(
      (type === "ed25519"
        ? "302a300506032b6570032100"
        : "302a300506032b656e032100") + raw,
      "hex",
    ),
  });
}
export function transcript(device, xpk, deskpk, challenge, nonce) {
  if (
    !/^[\w-]{1,64}$/.test(device) ||
    ![xpk, deskpk, challenge, nonce].every((x) => /^[0-9a-f]{64}$/.test(x))
  )
    throw Error("invalid handshake");
  return `xorrpad-v2|${device}|${xpk}|${deskpk}|${challenge}|${nonce}`;
}
export function sessionKeys(privateKey, remote, code, text) {
  if (!/^\d{6}$/.test(code)) throw Error("six digit code required");
  const shared = diffieHellman({ privateKey, publicKey: publicKey(remote) });
  const root = Buffer.concat([shared, Buffer.from(code + text)]);
  return {
    desk: sha(Buffer.concat([root, Buffer.from("desk")])),
    pad: sha(Buffer.concat([root, Buffer.from("pad")])),
  };
}
const nonce = (seq) => {
  const b = Buffer.alloc(12);
  b.writeUInt32LE(seq, 8);
  return b;
};
export class SecureSession {
  sent = 0;
  received = 0;
  highest = 0;
  replay = new Set();
  pending = new Map();
  queue = [];
  constructor(tx, rx, { serial = false, now = Date.now } = {}) {
    Object.assign(this, { tx, rx, serial, now });
  }
  seal(message, { reliable = !["ack", "ping"].includes(message.type) } = {}) {
    if (reliable && this.pending.size) throw Error("reliable frame already pending");
    if (this.sent >= 0xffffffff) throw Error("rekey required");
    const seq = ++this.sent,
      ack = this.received,
      aad = Buffer.from(`2|${seq}|${ack}`);
    const c = createCipheriv("chacha20-poly1305", this.tx, nonce(seq), {
      authTagLength: 16,
    });
    c.setAAD(aad);
    const body = Buffer.concat([
      c.update(JSON.stringify(message)),
      c.final(),
    ]).toString("base64");
    const m = {
      v: 2,
      seq,
      ack,
      type: "encrypted",
      body,
      tag: c.getAuthTag().toString("hex"),
    };
    const line = wire(m, this.serial);
    if (Buffer.byteLength(line) > 4096) throw Error("outbound pad record too large");
    if (reliable) this.pending.set(seq, { line, at: this.now(), tries: 0 });
    return line;
  }
  open(input) {
    const m = this.serial ? checkCRC(input) : input;
    if (
      m.v !== 2 ||
      m.type !== "encrypted" ||
      !Number.isInteger(m.seq) ||
      m.seq <= 0 ||
      m.seq > 0xffffffff ||
      !Number.isInteger(m.ack) ||
      m.ack < 0 ||
      m.ack > this.sent ||
      !/^([0-9a-f]{32})$/.test(m.tag) ||
      typeof m.body !== "string" ||
      m.body.length > 5464 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(m.body) ||
      Buffer.from(m.body, "base64").toString("base64") !== m.body
    )
      throw Error("invalid encrypted frame");
    const c = createDecipheriv("chacha20-poly1305", this.rx, nonce(m.seq), {
      authTagLength: 16,
    });
    c.setAAD(Buffer.from(`2|${m.seq}|${m.ack}`));
    c.setAuthTag(Buffer.from(m.tag, "hex"));
    const plain = Buffer.concat([
      c.update(Buffer.from(m.body, "base64")),
      c.final(),
    ]);
    const result = JSON.parse(plain);
    if (!result || Array.isArray(result) || typeof result.type !== "string") throw Error("missing type");
    for (const s of this.pending.keys()) if (s <= m.ack) this.pending.delete(s);
    if (this.replay.has(m.seq) || this.highest - m.seq >= 64)
      throw Error("replayed frame");
    this.highest = Math.max(this.highest, m.seq);
    this.replay.add(m.seq);
    for (const s of this.replay) if (this.highest - s >= 64) this.replay.delete(s);
    if (!["ack", "ping"].includes(result.type)) {
      if (m.seq <= this.received) throw Error("replayed frame");
      this.received = m.seq;
    }
    return result;
  }
  retry() {
    const out = [];
    for (const [seq, p] of this.pending) {
      if (this.now() - p.at < Math.min(30000, 250 * 2 ** p.tries)) continue;
      if (p.tries >= 6) throw Error("ack timeout");
      p.tries++;
      p.at = this.now();
      out.push(p.line);
    }
    return out;
  }
}
export function manifestText(m) {
  const text = `${m.channel === undefined ? 'xorrpad-ota-v2' : 'xorrpad-ota-v3'}\n${m.version}\n${m.sha256}\n${m.size}\n${m.minDeskVersion}\n${m.notes}`;
  return m.channel === undefined ? text : `${text}\n${m.channel}\n${m.rolloutPercent}\n${m.delta === undefined ? 'none' : deltaText(m.delta) + '\n' + m.delta.signature}`;
}
export function verifyManifestSignature(m, pk) {
  if (
    !m || (m.channel === undefined ? (m.version !== '2.0.0' || m.rolloutPercent !== undefined || m.delta !== undefined) :
      (typeof m.version !== 'string' || m.version.length > 48 || !/^[0-9]+\.[0-9]+\.[0-9]+$/.test(m.version) ||
       !['stable','beta'].includes(m.channel) || !Number.isInteger(m.rolloutPercent) || m.rolloutPercent < 0 || m.rolloutPercent > 100)) ||
    (m.delta !== undefined && (!m.delta || m.delta.format !== 'xorr-delta-v1' ||
      typeof m.delta.fromVersion !== 'string' || m.delta.fromVersion.length > 48 || !/^[0-9]+\.[0-9]+\.[0-9]+$/.test(m.delta.fromVersion) ||
      !Number.isInteger(m.delta.baseSize) || m.delta.baseSize <= 0 || m.delta.baseSize > 0x300000 ||
      !Number.isInteger(m.delta.size) || m.delta.size <= 0 || m.delta.size >= m.size ||
      !/^[0-9a-f]{64}$/.test(m.delta.baseSha256) || !/^[0-9a-f]{64}$/.test(m.delta.sha256) || !/^[0-9a-f]{128}$/.test(m.delta.signature))) ||
    m.minDeskVersion !== "1.0.0" ||
    !Number.isInteger(m.size) ||
    m.size <= 0 ||
    m.size > 0x300000 ||
    typeof m.notes !== "string" ||
    m.notes.length > 512 ||
    m.notes.includes("\n") ||
    !/^[0-9a-f]{64}$/.test(m.sha256) ||
    !/^[0-9a-f]{128}$/.test(m.signature)
  )
    throw Error("invalid OTA manifest");
  if (
    !verify(
      null,
      Buffer.from(manifestText(m)),
      publicKey(pk, "ed25519"),
      Buffer.from(m.signature, "hex"),
    )
  )
    throw Error("OTA signature mismatch");
  if (m.delta && !verify(null, Buffer.from(patchText(m)), publicKey(pk, 'ed25519'), Buffer.from(m.delta.signature,'hex')))
    throw Error('OTA patch signature mismatch');
  return true;
}
export function verifyManifest(m, image, pk) {
  verifyManifestSignature(m, pk);
  if (image.length !== m.size || sha(image).toString("hex") !== m.sha256)
    throw Error("OTA hash mismatch");
  return true;
}
export const challenge = () => randomBytes(32).toString("hex");
export class ReconnectBackoff {
  attempts = 0;
  next = 0;
  ready(now = Date.now()) { return now >= this.next; }
  fail(now = Date.now()) {
    const delay = Math.min(30000, 250 * 2 ** Math.min(this.attempts++, 7));
    this.next = now + delay;
    return delay;
  }
  reset() { this.attempts = 0; this.next = 0; }
}
export const signHandshake = (text, k) =>
  sign(null, Buffer.from(text), k).toString("hex");
export const verifyHandshake = (text, sig, pk) =>
  /^[0-9a-f]{128}$/.test(sig) &&
  verify(
    null,
    Buffer.from(text),
    publicKey(pk, "ed25519"),
    Buffer.from(sig, "hex"),
  );
