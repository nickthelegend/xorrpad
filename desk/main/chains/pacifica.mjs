// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Pacifica perps (Solana; matched on an off-chain order book, settled on Solana) for the venue router: the shorts
 * Phoenix can't take as a cross-margin perp (memes it doesn't list) and gold / silver. REST API at api.pacifica.fi
 * (testnet: test-api.pacifica.fi; PACIFICA_API overrides). Every order is Ed25519-signed by the trading wallet over
 * Pacifica's canonical JSON (docs.pacifica.fi/api-documentation/api/signing).
 *
 * Orders can't be simulated (the book is off-chain): a dry run prices the order on the live book. A live order needs
 * a wallet that has made its first deposit on Pacifica; without one, `account()` returns null and the router answers
 * "Setup required". Signing takes a web3.js Keypair passed in by the caller: this module never loads a key. */
import { createPrivateKey, createPublicKey, sign as edSign, verify as edVerify, randomUUID } from "node:crypto";

export const API = () => process.env.PACIFICA_API || "https://api.pacifica.fi";
export const TESTNET_API = "https://test-api.pacifica.fi";

async function get(path, base = API()) {
  const r = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.success === false) throw Object.assign(new Error(`Pacifica ${path.split("?")[0]} HTTP ${r.status}: ${JSON.stringify(j.error ?? j).slice(0, 200)}`), { status: r.status });
  return j.data;
}

let marketsCache;
/** Every Pacifica perp market: lot size, minimum order (USD), maximum leverage, isolated-only flag. */
export async function markets() {
  if (marketsCache && Date.now() - marketsCache.at < 60000) return marketsCache.rows;
  const rows = (await get("/api/v1/info")).filter(m => !m.instrument_type || m.instrument_type === "perpetual").map(m => ({
    symbol: m.symbol, base: m.base_asset ?? m.symbol, lotSize: Number(m.lot_size), tickSize: Number(m.tick_size), minOrderUsd: Number(m.min_order_size),
    maxOrderUsd: Number(m.max_order_size), maxLeverage: Number(m.max_leverage), isolatedOnly: !!m.isolated_only, fundingRate: Number(m.funding_rate) }));
  marketsCache = { at: Date.now(), rows };
  return rows;
}

/** Walk Pacifica's live book for `usd` of notional on one side: the base amount in whole lots, average fill, worst level. */
export async function quote({ symbol, side, usd, lotSize }) {
  if (side !== "long" && side !== "short") throw new Error('side must be "long" or "short"');
  usd = Number(usd);
  if (!(usd > 0)) throw new Error("usd must be positive");
  if (!/^[A-Za-z0-9-]{1,24}$/.test(String(symbol || ""))) throw new Error("invalid Pacifica symbol");
  if (!(lotSize > 0)) lotSize = (await markets()).find(m => m.symbol === symbol)?.lotSize;
  if (!(lotSize > 0)) throw new Error(`Pacifica doesn't list ${symbol}`);
  const b = await get(`/api/v1/book?symbol=${encodeURIComponent(symbol)}`);
  const [bids, asks] = b.l;
  const levels = (side === "long" ? asks : bids).map(x => [Number(x.p), Number(x.a)]);
  let left = usd, base = 0, cost = 0, worst = 0;
  for (const [p, a] of levels) {
    if (!(p > 0) || !(a > 0)) continue;
    const take = Math.min(a, left / p);
    base += take; cost += take * p; left -= take * p; worst = p;
    if (left <= 1e-9) break;
  }
  if (left > 1e-6) throw new Error(`not enough depth on Pacifica's ${symbol} book for ${usd} USD`);
  const lots = Math.floor(base / lotSize + 1e-9), amount = +(lots * lotSize).toFixed(10);
  if (amount <= 0) throw new Error(`${usd} USD is below one ${symbol} lot on Pacifica`);
  const avgPrice = cost / base;
  return { symbol, side, amount, avgPrice, worstPrice: worst, notionalUsd: amount * avgPrice, bestBid: Number(bids[0]?.p) || null, bestAsk: Number(asks[0]?.p) || null,
    observedAt: new Date(Number(b.t) || Date.now()).toISOString() };
}

/** The wallet's Pacifica account, or null when it has never deposited (Pacifica answers 404 / not found). */
export async function account(wallet) {
  try { return await get(`/api/v1/account?account=${encodeURIComponent(wallet)}`); }
  catch (e) { if (e.status === 404 || e.status === 400 || /not found|does not exist/i.test(e.message)) return null; throw e; }
}

const sortKeys = v => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === "object"
  ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sortKeys(v[k])])) : v);

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58(bytes) {
  let n = BigInt("0x" + (Buffer.from(bytes).toString("hex") || "0")), s = "";
  while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; }
  for (const b of bytes) { if (b !== 0) break; s = "1" + s; }
  return s;
}
// Ed25519 keys from raw 32-byte seed / public key, through node:crypto (PKCS8 / SPKI DER prefixes).
const privateKeyOf = seed => createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.from(seed)]), format: "der", type: "pkcs8" });
const publicKeyOf = raw => createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(raw)]), format: "der", type: "spki" });

/** The exact bytes Pacifica verifies: sorted compact JSON of {timestamp, expiry_window, type, data}. */
export function signingMessage({ timestamp, expiryWindow, type, data }) {
  return JSON.stringify(sortKeys({ timestamp, expiry_window: expiryWindow, type, data }));
}
/** Pacifica's signed request body: header + data, Ed25519 over signingMessage, base58. `keypair` is a web3.js
 * Keypair supplied by the caller (its secretKey's first 32 bytes are the seed). */
export function signed(keypair, type, data, { timestamp = Date.now(), expiryWindow = 30_000 } = {}) {
  if (!keypair?.secretKey || !keypair?.publicKey) throw new Error("signing needs a Keypair passed in by the caller");
  const message = signingMessage({ timestamp, expiryWindow, type, data });
  const signature = base58(edSign(null, Buffer.from(message, "utf8"), privateKeyOf(keypair.secretKey.subarray(0, 32))));
  return { account: keypair.publicKey.toBase58(), agent_wallet: null, signature, timestamp, expiry_window: expiryWindow, ...data };
}
/** Check a signed body the way Pacifica does (used by tests and to refuse a tampered order before sending it). */
export function verifySigned(body, type, publicKeyBytes) {
  const { account: _a, agent_wallet: _w, signature, timestamp, expiry_window, ...data } = body;
  const sig = decode58(signature);
  return edVerify(null, Buffer.from(signingMessage({ timestamp, expiryWindow: expiry_window, type, data }), "utf8"), publicKeyOf(publicKeyBytes), sig);
}
function decode58(s) {
  let n = 0n;
  for (const c of String(s)) { const i = B58.indexOf(c); if (i < 0) throw new Error("invalid base58"); n = n * 58n + BigInt(i); }
  let hex = n.toString(16); if (hex.length % 2) hex = "0" + hex;
  const lead = String(s).match(/^1*/)[0].length;
  return Buffer.concat([Buffer.alloc(lead), Buffer.from(n ? hex : "", "hex")]);
}

/** The unsigned market-order payload (bid = buy/long, ask = sell/short); reduce_only for the close. */
export function marketOrderData({ symbol, side, amount, reduceOnly = false, slippagePct = 1, clientOrderId = randomUUID() }) {
  if (side !== "long" && side !== "short") throw new Error('side must be "long" or "short"');
  if (!(Number(amount) > 0)) throw new Error("amount must be positive");
  if (!(Number(slippagePct) > 0 && Number(slippagePct) <= 10)) throw new Error("slippagePct must be above 0 and at most 10");
  return { symbol, amount: String(amount), side: side === "long" ? "bid" : "ask", slippage_percent: String(slippagePct), reduce_only: !!reduceOnly, client_order_id: clientOrderId };
}
/** Sign and post a market order with the caller's Keypair. Live only: the caller decides to send it. */
export async function marketOrder(keypair, p, { base = API() } = {}) {
  const body = signed(keypair, "create_market_order", marketOrderData(p));
  const r = await fetch(`${base}/api/v1/orders/create_market`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok && j.success !== false, status: r.status, orderId: j.data?.order_id ?? j.order_id ?? null, error: j.error ?? null };
}
