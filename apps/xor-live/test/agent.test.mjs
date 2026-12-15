// MIT · Copyright (c) 2026 Nivesh Gajengi
// XOR Live's pure parts: the live flow, the live trigger and the badge's view. The live suite below needs a running
// server (XOR_LIVE_URL) and skips without one; nothing external is mocked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { flow, XorLive, kusd } from "../agent.mjs";

const T = (s, usd, who, secAgo, px = 1) => ({ t: Date.now() - secAgo * 1000, s, usd, who, px, tx: "x" });

test("flow counts buys, sells, wallets and price change inside the window only", () => {
  const f = flow([T("b", 100, "A", 5, 1.02), T("b", 50, "B", 10, 1.01), T("s", 30, "C", 20, 1.0), T("b", 999, "D", 120, 0.5)], 60);
  assert.deepEqual([f.trades, f.buys, f.sells, f.buyUsd, f.sellUsd, f.buyers, f.sellers], [3, 2, 1, 150, 30, 2, 1]);
  assert.equal(f.changePct, 2);
});

test("the live trigger needs two-sided, bid, many-wallet flow on a survivor, and no open call", () => {
  const x = new XorLive({ llm: null, agentGapS: 0 });
  const trades = [...Array(8)].map((_, i) => T("b", 80, `W${i}`, i + 1, 1 + i / 1000)).concat([T("s", 50, "S1", 9), T("s", 40, "S2", 12)]);
  x.pools.set("P", { address: "P", sym: "TEST", survivor: true, trades });
  assert.equal(x.liveSignal()?.sym, "TEST");
  x.pools.get("P").survivor = false;
  assert.equal(x.liveSignal(), null, "only survivors wake XOR");
  x.pools.get("P").survivor = true;
  x.pools.get("P").trades = [...Array(10)].map((_, i) => T("b", 80, "ONE", i + 1));
  assert.equal(x.liveSignal(), null, "one wallet doing all the buying is not a signal");
});

test("the badge view stays small and 32-bit safe", () => {
  const x = new XorLive({ llm: null });
  x.pools.set("P", { address: "P", sym: "TEST", survivor: true, trades: [T("b", 1234.5, "7UpnXYZ", 3, 0.000123)] });
  const b = x.badge();
  assert.equal(b.tapeSym, "TEST"); assert.equal(b.tape[0].usd, "1.2k"); assert.equal(b.tape[0].who, "7Upn");
  assert.ok(JSON.stringify(b).length < 1500); assert.equal(b.src, "Data by CoinGecko");
  assert.equal(kusd(2_500_000), "2.5M");
});

const LIVE = process.env.XOR_LIVE_URL;
test("live: a running XOR Live reads CoinGecko on the Analyst plan and hears trades", { skip: !LIVE && "set XOR_LIVE_URL" }, async () => {
  const h = await (await fetch(`${LIVE}/api/health`)).json();
  assert.equal(h.plan, "pro"); assert.equal(h.stream.ready, true); assert.ok(h.stream.trades > 0, "trades heard on the WebSocket");
  const l = await (await fetch(`${LIVE}/api/live`)).json();
  assert.ok(l.scan.discovered > 0); assert.ok(Array.isArray(l.agent));
  const b = await (await fetch(`${LIVE}/api/badge`)).json();
  assert.equal(b.v, 1);
});
