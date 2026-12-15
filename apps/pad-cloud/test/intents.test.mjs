// MIT · Copyright (c) 2026 Nivesh Gajengi
/** normalize() and the server's small helpers, offline. */
import test from "node:test";
import assert from "node:assert/strict";
import { normalize, normalizeIntent, SCHEMA, INTENT_TYPES } from "../intents.mjs";
import { pcmToWav } from "../wav.mjs";

const blank = Object.fromEntries(Object.keys(SCHEMA.properties.intents.items.properties).map(k => [k, null]));
const raw = fields => ({ ...blank, ...fields });

test("SCHEMA: every intent field is required and the type enum is INTENT_TYPES", () => {
  const item = SCHEMA.properties.intents.items;
  assert.deepEqual(item.required.sort(), Object.keys(item.properties).sort());
  assert.deepEqual(item.properties.type.enum, INTENT_TYPES);
  assert.equal(item.additionalProperties, false);
});

test("open: aliases, sizes, and refusals", () => {
  assert.deepEqual(normalizeIntent(raw({ type: "open", market: "soul", side: "long", usd: 20, leverage: 5 })), { type: "open", market: "SOL", side: "long", usd: 20, leverage: 5 });
  assert.deepEqual(normalizeIntent(raw({ type: "open", market: "ethereum", side: "short", usd: -3, leverage: null })), { type: "open", market: "ETH", side: "short", usd: null, leverage: null });
  assert.throws(() => normalizeIntent(raw({ type: "open", market: "DOGE", side: "long" })), /SOL, ETH or BTC/);
  assert.throws(() => normalizeIntent(raw({ type: "open", market: "SOL", side: "up" })), /long or short/);
});

test("close, predict, buy/sell, alert", () => {
  assert.deepEqual(normalizeIntent(raw({ type: "close", fraction: 0.5 })), { type: "close", market: null, fraction: 0.5 });
  assert.deepEqual(normalizeIntent(raw({ type: "close", market: "sol", fraction: 3 })), { type: "close", market: "SOL", fraction: 1 });
  assert.deepEqual(normalizeIntent(raw({ type: "predict", market: "bitcoin", side: "up", usd: 5, window: "15m" })), { type: "predict", asset: "BTC", direction: "up", usd: 5, window: "15m" });
  assert.deepEqual(normalizeIntent(raw({ type: "buy", token: "Trending:2", usd: 3 })), { type: "buy", token: "trending:2", usd: 3 });
  assert.deepEqual(normalizeIntent(raw({ type: "sell", token: "wif", usd: 10 })), { type: "sell", token: "WIF", usd: 10 });
  assert.deepEqual(normalizeIntent(raw({ type: "alert", market: "ETH", price: 4000, condition: "above", then_side: "long", then_usd: 10, then_leverage: 3 })),
    { type: "alert", market: "ETH", price: 4000, condition: "above", then: { type: "open", side: "long", usd: 10, leverage: 3 } });
  assert.throws(() => normalizeIntent(raw({ type: "alert", market: "ETH" })), /price/);
});

test("take_call: fade, and long/short heard as up/down", () => {
  assert.deepEqual(normalizeIntent(raw({ type: "take_call" })), { type: "take_call", id: null, side: null, fade: false });
  assert.deepEqual(normalizeIntent(raw({ type: "take_call", name: "fade" })), { type: "take_call", id: null, side: null, fade: true });
  assert.equal(normalizeIntent(raw({ type: "take_call", side: "short" })).side, "down");
  assert.equal(normalizeIntent(raw({ type: "take_call", side: "long" })).side, "up");
});

test("normalize: bad intents are reported, not guessed", () => {
  const out = normalize({ intents: [raw({ type: "kill" }), raw({ type: "preset" }), { type: "nope" }], say: "ok" });
  assert.deepEqual(out.intents, [{ type: "kill" }]);
  assert.deepEqual(out.rejected.map(r => r.type), ["preset", "nope"]);
  assert.equal(out.say, "ok");
  assert.deepEqual(normalize(null), { intents: [], rejected: [], say: "" });
});

test("pcmToWav: 44-byte header, 16 kHz mono 16-bit", () => {
  const w = pcmToWav(Buffer.alloc(320));
  assert.equal(w.length, 364); assert.equal(w.toString("ascii", 0, 4), "RIFF"); assert.equal(w.readUInt32LE(24), 16000);
  assert.equal(w.readUInt16LE(22), 1); assert.equal(w.readUInt16LE(34), 16); assert.equal(w.readUInt32LE(40), 320);
});

test("normalize is idempotent: the desk re-checks canonical intents and gets the same ones back", () => {
  const raw = [
    { type: "open", market: "sol", side: "long", usd: 20, leverage: 5 }, { type: "close", market: "SOL", fraction: 0.5 }, { type: "close_all" },
    { type: "predict", market: "btc", side: "up", usd: 5, window: "15m" }, { type: "buy", token: "trending", usd: 5 }, { type: "sell", token: "wif", usd: 10 },
    { type: "alert", market: "eth", price: 3000, condition: "below", then_side: "long", then_usd: 10, then_leverage: 2 },
    { type: "strategy", action: "arm", name: "momentum", market: "SOL" }, { type: "take_call", side: "long", name: "fade" }, { type: "skip_call" },
    { type: "preset", usd: 10, leverage: 3 }, { type: "price", market: "BTC" }, { type: "kill" }, { type: "ask", question: "what's trending?" },
  ].map(i => ({ ...Object.fromEntries(Object.keys(SCHEMA.properties.intents.items.properties).map(k => [k, null])), ...i }));
  const once = normalize({ intents: raw, say: "" });
  assert.equal(once.rejected.length, 0, JSON.stringify(once.rejected));
  assert.deepEqual(normalize({ intents: once.intents, say: "" }).intents, once.intents);
});
