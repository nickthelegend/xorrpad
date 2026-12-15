// MIT · Copyright (c) 2026 Nivesh Gajengi
// The badge's new XOR Live surface: the record, pad → badge handoffs, closing a position with a sell fill, and the
// backtest request checks. Pure parts only; the live suite at the end needs XOR_LIVE_URL and skips without it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { XorLive, result } from "../agent.mjs";
import { Handoffs, validateHandoff, isMint, base58Bytes } from "../handoff.mjs";
import { validateBacktestInput, STRATEGIES, SYMBOLS } from "../backtests.mjs";

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const ago = min => new Date(Date.now() - min * 60_000).toISOString();

test("base58 mints decode to 32 bytes; anything else is refused", () => {
  assert.equal(base58Bytes(USDC).length, 32); assert.ok(isMint(BONK));
  assert.equal(isMint("0OIl"), false); assert.equal(isMint("abc"), false); assert.equal(isMint(USDC + "1"), false);
});

test("a handoff is validated, read back as the latest, expires after 10 minutes and clears when done", () => {
  let now = 1_800_000_000_000;
  const h = new Handoffs({ now: () => now });
  assert.throws(() => validateHandoff({ side: "short", sym: "BONK", mint: BONK, usd: 10 }), /side/);
  assert.throws(() => validateHandoff({ side: "buy", sym: "BONK", mint: "nope", usd: 10 }), /mint/);
  assert.throws(() => validateHandoff({ side: "buy", sym: "BONK", mint: BONK, usd: 101 }), /usd/);
  assert.throws(() => validateHandoff({ side: "buy", sym: "BONK", mint: BONK, usd: 2.5 }), /usd/);
  assert.throws(() => validateHandoff({ side: "buy", sym: "BONK", mint: BONK, usd: 5, extra: 1 }), /unknown field/);
  assert.equal(h.current(), null);
  const a = h.add({ side: "buy", sym: "BONK", mint: BONK, usd: 10, note: "from the pad" });
  now += 1000; const b = h.add({ side: "sell", sym: "USDC", mint: USDC, usd: 5 });
  assert.deepEqual(Object.keys(h.current()).sort(), ["at", "from", "id", "mint", "note", "side", "sym", "usd"]);
  assert.equal(h.current().id, b.id); assert.equal(h.current().from, "xorrpad");
  assert.ok(h.done(b.id)); assert.equal(h.current().id, a.id, "the older one shows once the newer is done");
  assert.equal(h.done("ffffffff"), false);
  now += 10 * 60_000; assert.equal(h.current(), null, "expired after 10 minutes");
});

test("a sell fill closes the call's position with realized pnl, and the record counts it", () => {
  const x = new XorLive({ llm: null });
  x.calls = [
    { id: "c3", at: ago(5), symbol: "NEW", cgPool: "P3", mint: BONK, state: "filled" },
    { id: "c2", at: ago(50), symbol: "UP", cgPool: "P2", mint: BONK, state: "expired", grade: { pnlPct: 4.2, result: "win" } },
    { id: "c1", at: ago(90), symbol: "SOLD", cgPool: "P1", mint: BONK, state: "filled" },
    { id: "c0", at: ago(120), symbol: "DEAD", cgPool: "P0", mint: BONK, state: "expired", grade: { error: "no trades in the 30 minutes after the call" } },
  ];
  x.fill({ callId: "c1", via: "badge", network: "sim", signature: "s1", usd: 5 });
  x.fill({ callId: "c3", via: "badge", network: "sim", signature: "s3", usd: 5 });
  assert.throws(() => x.fill({ callId: "c2", via: "badge", network: "sim", signature: "s", side: "sell" }), /no open position/);
  const closed = x.fill({ callId: "c1", via: "badge", network: "sim", signature: "s1b", side: "sell", usd: 4.5 });
  assert.equal(closed.open, false); assert.equal(closed.realizedPct, -10); assert.match(closed.realizedFrom, /dollars/);
  const b = x.badge();
  assert.equal(b.pos.callId, "c3"); assert.equal(b.pos.mint, BONK, "the badge gets what it needs to close the open one");
  const r = x.record();
  assert.deepEqual({ n: r.n, wins: r.wins, losses: r.losses, pnlPct: r.pnlPct }, { n: 2, wins: 1, losses: 1, pnlPct: -2.9 });
  assert.deepEqual(r.last.map(l => [l.sym, l.result]), [["NEW", "open"], ["UP", "win"], ["SOLD", "loss"]], "newest first; an ungradeable call is left out");
  assert.ok(r.last.every(l => Number.isInteger(l.ago) && Object.keys(l).join() === "sym,result,pnlPct,ago"));
  assert.deepEqual(new XorLive({ llm: null }).record(), { n: 0, wins: 0, losses: 0, pnlPct: null, last: [] });
  assert.deepEqual([result(1), result(0.9), result(-1)], ["win", "flat", "loss"]);
});

test("backtest requests: known symbols (xStocks map to their stock), a book strategy or all, 1–90 days", () => {
  assert.deepEqual(validateBacktestInput({ symbol: "sol" }), { symbol: "SOL", strategy: "all", days: 30 });
  assert.equal(validateBacktestInput({ symbol: "TSLAx", strategy: STRATEGIES[0].name, days: 7 }).symbol, "TSLA");
  assert.throws(() => validateBacktestInput({ symbol: "DOGEWIFHAT" }), /symbol/);
  assert.throws(() => validateBacktestInput({ symbol: "SOL", strategy: "momentum" }), /strategy/);
  assert.throws(() => validateBacktestInput({ symbol: "SOL", days: 91 }), /days/);
  assert.ok(STRATEGIES.length >= 6 && STRATEGIES.every(s => s.name && typeof s.about === "string"));
  assert.ok(SYMBOLS.includes("SOL"));
});

const LIVE = process.env.XOR_LIVE_URL;
test("live: the badge view carries the record and the handoff; strategies and trending answer", { skip: !LIVE && "set XOR_LIVE_URL" }, async () => {
  const b = await (await fetch(`${LIVE}/api/badge`)).json();
  assert.ok("record" in b && "handoff" in b); assert.equal(typeof b.record.n, "number");
  const s = await (await fetch(`${LIVE}/api/strategies`)).json();
  assert.ok(s.strategies.length >= 6);
  const t = await fetch(`${LIVE}/api/trending`);
  if (t.status === 200) { const j = await t.json(); assert.ok(j.pools.length > 0 && j.pools.every(p => isMint(p.mint))); }
  else assert.equal(t.status, 502, "a CoinGecko failure is a 502, never made-up pools");
});
