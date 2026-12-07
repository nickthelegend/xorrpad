// MIT · Copyright (c) 2026 Nivesh Gajengi
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { parseTrained, signals, rsiSeries, latestSignal } from "../main/trained-rules.mjs";
import { parseStrategy, evalStrategy } from "../main/agent-rules.mjs";
import { verifyStrategyFile } from "../main/strategy-files.mjs";

const bars = (closes) => closes.map((c, i) => ({ t: i * 3600000, open: c, high: c * 1.001, low: c * 0.999, close: c }));
test("trained rule specs parse strictly and run through the desk's strategy parser", () => {
  assert.equal(parseTrained("rsi:21:25:50").len, 21);
  assert.equal(parseTrained("rsi:14:60:30"), null, "buy level must sit under the sell level");
  assert.equal(parseStrategy("donchian:168:12").type, "trained");
  assert.throws(() => parseStrategy("rsi:x:1:2"), /unknown strategy/);
});
test("signals use only bars up to each index (no look-ahead)", () => {
  const closes = Array.from({ length: 120 }, (_, i) => 100 + Math.sin(i / 5) * 8 - (i > 80 ? (i - 80) * 0.9 : 0));
  const full = signals("rsi:14:30:60", bars(closes));
  for (const i of [40, 70, 100]) assert.equal(signals("rsi:14:30:60", bars(closes.slice(0, i + 1)))[i], full[i]);
  const r = rsiSeries(closes, 14); assert.ok(r[13] === null && r[14] !== null);
});
test("a falling market trips the RSI buy, and the desk's one look reports the indicator it read", () => {
  const closes = [...Array.from({ length: 60 }, () => 100), ...Array.from({ length: 30 }, (_, i) => 100 - i * 1.5)];
  const s = latestSignal("rsi:14:30:60", bars(closes));
  assert.equal(s.side, "buy"); assert.match(s.reason, /RSI\(14\) \d+\.\d below 30/);
  const e = evalStrategy("rsi:14:30:60", { assetName: "SOL", price: closes.at(-1), candles: bars(closes) });
  assert.equal(e.side, "buy");
});
test("every bundled strategy file verifies (hash, schema, attribution)", () => {
  for (const sub of ["xorr", "trained"]) {
    const dir = new URL(`../../strategies/${sub}/`, import.meta.url);
    for (const f of readdirSync(dir).filter(n => n.endsWith(".xorr-strategy.json"))) verifyStrategyFile(JSON.parse(readFileSync(new URL(f, dir), "utf8")));
  }
});
test("ported families parse strictly and never read a later bar", () => {
  for (const s of ["connors:2:2:200:5", "brk:10:200:6", "vwapx:9:120:20", "zrev:25:0.45:18", "mom:3:12:30"]) assert.ok(parseTrained(s), s);
  for (const s of ["connors:2:60:200:5", "brk:1:200:6", "zrev:25:9:18", "mom:0:12:30"]) assert.equal(parseTrained(s), null, s);
  const c = Array.from({ length: 320 }, (_, i) => ({ t: i * 3600000, open: 100 + Math.sin(i / 7) * 6, high: 101 + Math.sin(i / 7) * 6, low: 99 + Math.sin(i / 7) * 6, close: 100 + Math.sin((i + 1) / 7) * 6, volume: 500 + (i % 24) * 10 }));
  for (const s of ["connors:2:5:200:5", "brk:10:200:6", "vwapx:9:120:20", "zrev:25:0.45:18", "mom:3:12:30"]) {
    const full = signals(s, c);
    for (const i of [250, 280, 310]) assert.equal(signals(s, c.slice(0, i + 1))[i], full[i], `${s} @${i}`);
  }
});
