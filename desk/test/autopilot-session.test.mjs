// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The session Autopilot's limits (autopilot-session.mjs): the XORR policy clamp (per trade, per day), markets, venues,
 * leverage, cooldown, the setup it refuses to start without, and KILL. The desk-side quote and queue below are the desk's
 * own functions handed in; no external API is substituted. Claude's tool loop and real fills on a local mainnet fork are
 * in tools/localfork/signals-proof.mjs (docs/hardware-dec16/SIGNALS.md). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { SessionAutopilot, policyCheck, validPolicy, DEFAULT_POLICY, MODEL } from "../main/autopilot-session.mjs";

const day = (spentUsd = 0) => ({ date: new Date().toISOString().slice(0, 10), spentUsd, trades: 0 });

test("policy: the XORR clamp (per trade, then what is left today), markets, leverage and cooldown", () => {
  const p = validPolicy({ perTradeUsd: 5, dailyUsd: 12, markets: ["SOL", "JUP"] });
  assert.deepEqual(policyCheck(p, day(), { asset: "SOL", usd: 50 }), { ok: true, usd: 5, left: 12 });
  assert.deepEqual(policyCheck(p, day(9), { asset: "sol", usd: 5 }), { ok: true, usd: 3, left: 3 }, "clamped to the day's remainder");
  assert.match(policyCheck(p, day(12), { asset: "SOL", usd: 5 }).why, /^has placed \$12 today, its limit of \$12 a day$/);
  assert.match(policyCheck(p, day(), { asset: "BONK", usd: 5 }).why, /BONK is not in the Autopilot's markets \(SOL, JUP\)/);
  assert.match(policyCheck(p, day(), { asset: "SOL", usd: 5, leverage: 3 }).why, /leverage 3x is over the Autopilot's 1x/);
  const now = Date.now(), c = policyCheck(p, day(), { asset: "SOL", usd: 5, now, lastTradeAt: now - 20_000 });
  assert.equal(c.ok, false); assert.equal(c.wait, 40); assert.match(c.why, /cooldown: 40s/);
  assert.equal(policyCheck(p, day(), { asset: "SOL", usd: 5, now, lastTradeAt: now - 61_000 }).ok, true);
  assert.throws(() => validPolicy({ perTradeUsd: 5, dailyUsd: 4 }), /dailyUsd must be at least perTradeUsd/);
  assert.throws(() => validPolicy({ maxLeverage: 50 }), /maxLeverage must be 1 to 20/);
  assert.throws(() => validPolicy({ markets: [] }), /markets must be a non-empty list/);
  assert.throws(() => validPolicy({ autoAccept: true }), /unknown policy field: autoAccept/);
  assert.equal(MODEL, "claude-haiku-5-5");
  assert.deepEqual(DEFAULT_POLICY.markets, ["SOL"]);
});

function pilot({ mode = "session", auto = { venues: { meteora: true }, kinds: { spot: true } }, key = "k", armed = () => true, proposal } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "xorr-pilot-")), signals = new EventEmitter(), sent = [], quoted = [], queued = [];
  signals.refuse = async () => {}; signals.get = () => null;
  const peer = { device: "pad-1", secure: true, verified: true };
  const p = new SessionAutopilot({ dir, signals, executor: { mode: () => mode }, permissions: () => ({ autoAccept: auto }), isArmed: armed,
    llm: { getKey: async () => key, chat: async () => { throw Error("no model call in this test"); } },
    quote: async a => { quoted.push(a); return proposal ?? { signal: { kind: "spot", venue: "meteora" }, verdict: { action: "EXECUTE", sizeUsd: a.usd, autoAccept: true } }; },
    queue: async pr => { queued.push(pr); return { id: "s1", state: "refused", ruleId: "test.stop_here" }; },
    link: { peers: new Set([peer]), send: (_p, r) => sent.push(r) } });
  const log = () => readFileSync(path.join(dir, "autopilot-session.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l));
  return { p, dir, sent, quoted, queued, log, done: () => { p.stop(); rmSync(dir, { recursive: true, force: true }); } };
}
const sig = (over = {}) => ({ call: { id: "c1", asset: "SOL", source: "coingecko", strategy: "Momentum", reason: "+0.12% in 3 min", expiresAt: new Date(Date.now() + 60000).toISOString(), ...over }, side: "buy" });

test("it refuses to start without the session wallet, spot auto-accept on one of its venues, or a Claude key: all listed at once", async () => {
  const r = pilot({ mode: "phone", auto: { venues: {}, kinds: {} }, key: "" });
  try {
    await assert.rejects(r.p.start(), e => /wallet mode "session"/.test(e.message) && /auto-accept for spot/.test(e.message) && /auto-accept for one of the Autopilot's venues \(meteora, jupiter\)/.test(e.message) && /ANTHROPIC_API_KEY/.test(e.message));
    assert.equal(r.p.running(), false);
  } finally { r.done(); }
  const ok = pilot();
  try { assert.equal((await ok.p.start()).running, true); assert.equal(ok.log()[0].decision, "start"); } finally { ok.done(); }
});

test("a trade outside the policy or the permissions never reaches the queue; each refusal is logged with why", async () => {
  const r = pilot();
  try {
    await r.p.start(); r.p.setPolicy({ perTradeUsd: 5, dailyUsd: 10, markets: ["SOL"], venues: ["meteora"] });
    assert.match((await r.p.trade(sig({ asset: "JUP" }), 5, "r")).error, /JUP is not in the Autopilot's markets/);
    const routed = pilot({ proposal: { signal: { kind: "spot", venue: "jupiter" }, verdict: { action: "EXECUTE", sizeUsd: 5, autoAccept: true } } });
    try { await routed.p.start(); routed.p.setPolicy({ venues: ["meteora"] }); assert.match((await routed.p.trade(sig(), 5, "r")).error, /venue jupiter is not in the Autopilot's venues \(meteora\)/); assert.equal(routed.queued.length, 0); } finally { routed.done(); }
    const asks = pilot({ proposal: { signal: { kind: "spot", venue: "meteora" }, verdict: { action: "EXECUTE", sizeUsd: 5, autoAccept: false } } });
    try { await asks.p.start(); assert.match((await asks.p.trade(sig(), 5, "r")).error, /Permissions do not auto-accept spot on meteora; the Autopilot never asks the pad/); assert.equal(asks.queued.length, 0); } finally { asks.done(); }
    const gate = pilot({ proposal: { signal: { kind: "spot", venue: "meteora" }, verdict: { action: "REJECT", sizeUsd: 0, why: ["over the daily budget"] } } });
    try { await gate.p.start(); assert.match((await gate.p.trade(sig(), 5, "r")).error, /over the daily budget/); } finally { gate.done(); }
    // Within limits: quoted at the clamped size, queued once (this queue stops it there), and the cooldown starts.
    const t = await r.p.trade(sig(), 50, "momentum up");
    assert.deepEqual(r.quoted.at(-1), { asset: "SOL", side: "buy", usd: 5, reason: "Autopilot (Momentum): momentum up", held: undefined });
    assert.equal(r.queued.length, 1); assert.equal(t.ok, false); assert.match(t.error, /refused: test.stop_here/);
    assert.match((await r.p.trade(sig({ id: "c2" }), 5, "again")).error, /cooldown/);
    assert.deepEqual(r.log().map(l => l.decision), ["start", "policy", "refused", "trade", "failed", "refused"]);
    assert.equal(r.sent.length, 0, "no pad notice without a fill");
  } finally { r.done(); }
});

test("KILL stops it at once: open signals become passes, it stays off until started again", async () => {
  let armed = true;
  const r = pilot({ armed: () => armed });
  try {
    await r.p.start();
    r.p.consider({ id: "c9", asset: "SOL", side: "buy", source: "bot", strategy: "Bot b", reason: "r", expiresAt: new Date(Date.now() + 60000).toISOString() });
    assert.equal(r.p.status().open.length, 1);
    armed = false;
    assert.equal(r.p.kill("KILL"), true);
    assert.equal(r.p.running(), false); assert.equal(r.p.status().killed.reason, "KILL"); assert.equal(r.p.status().open.length, 0);
    const rows = r.log();
    assert.deepEqual(rows.slice(-3).map(l => l.decision), ["pass", "stop", "kill"]);
    assert.match(rows.at(-3).why, /stopped by KILL/);
    await assert.rejects(r.p.start(), /Killed: re-arm on the pad first/);
    r.p.consider({ id: "c10", asset: "SOL", side: "buy", expiresAt: new Date(Date.now() + 60000).toISOString() });
    assert.equal(r.p.status().open.length, 0, "a stopped Autopilot takes no signals");
  } finally { r.done(); }
});

test("a fill tells the pad through padlink autoTrade() (source badge and reason), or with a reply on a desk without it; the day's spend counts it", async () => {
  for (const withAutoTrade of [true, false]) {
    const dir = mkdtempSync(path.join(tmpdir(), "xorr-pilot-")), signals = new EventEmitter(), sent = [], told = [];
    signals.refuse = async () => {}; signals.get = () => null;
    const proposal = { signal: { kind: "spot", venue: "meteora", symbol: "SOL", side: "BUY", source: "Autopilot", agent: "autopilot", reason: "Autopilot (Momentum): momentum up" },
      verdict: { action: "EXECUTE", sizeUsd: 2, autoAccept: true } };
    const link = { peers: new Set([{ device: "pad-1", secure: true, verified: true }]), send: (_p, r) => sent.push(r), ...(withAutoTrade ? { autoTrade: i => { told.push(i); return 1; } } : {}) };
    const p = new SessionAutopilot({ dir, signals, executor: { mode: () => "session" }, permissions: () => ({ autoAccept: { venues: { meteora: true }, kinds: { spot: true } } }),
      llm: { getKey: async () => "k", chat: async () => { throw Error("no model call in this test"); } }, quote: async () => proposal,
      queue: async pr => ({ id: "s7", state: "executed", proposal: pr, receipt: { signature: "5igFork", usd: 2, venue: "meteora", cluster: "localfork" } }), link });
    try {
      await p.start(); p.setPolicy({ perTradeUsd: 2, dailyUsd: 10, markets: ["SOL"], venues: ["meteora"] });
      const t = await p.trade(sig(), 5, "momentum up");
      assert.equal(t.ok, true); assert.equal(t.signature, "5igFork"); assert.equal(p.status().today.spentUsd, 2);
      if (withAutoTrade) {
        assert.equal(told.length, 1); assert.equal(sent.length, 0, "one notice, not two");
        const { signalId, state, side, symbol, sizeUsd, venue, source, agent, reason } = told[0];
        assert.deepEqual({ signalId, state, side, symbol, sizeUsd, venue, source, agent, reason },
          { signalId: "s7", state: "executed", side: "buy", symbol: "SOL", sizeUsd: 2, venue: "meteora", source: "session-autopilot", agent: "autopilot", reason: "momentum up" });
        assert.equal(told[0].proposal.signal.source, "Autopilot", "padlink reads the badge from the signal");
      } else assert.deepEqual(sent, [{ type: "reply", headline: "Autopilot", text: "Autopilot bought $2 SOL: momentum up" }]);
      assert.equal(p.status().recent.find(r => r.decision === "filled")?.signature, "5igFork");
    } finally { p.stop(); rmSync(dir, { recursive: true, force: true }); }
  }
});
