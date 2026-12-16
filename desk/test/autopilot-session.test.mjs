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

// ── Dec 16 AGENTS audit ───────────────────────────────────────────────────────────────────────────────────────────────
/** A pilot whose model answers with the given turns (Claude's own tool-call shape from llm.mjs) and whose queue fills. */
function thinking(turns, { policy = { perTradeUsd: 2, dailyUsd: 3, markets: ["SOL"], venues: ["meteora"], cooldownSec: 0 } } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "xorr-pilot-")), signals = new EventEmitter(), asked = [], quoted = [];
  signals.refuse = async () => {}; signals.get = () => null;
  const llm = { getKey: async () => "k", chat: async req => { asked.push(req); return turns.shift() || { role: "assistant", content: "", toolCalls: [], stopReason: "end_turn", model: MODEL }; } };
  const mk = () => new SessionAutopilot({ dir, signals, executor: { mode: () => "session" }, permissions: () => ({ autoAccept: { venues: { meteora: true }, kinds: { spot: true } } }), llm,
    quote: async a => { quoted.push(a); return { signal: { kind: "spot", venue: "meteora" }, verdict: { action: "EXECUTE", sizeUsd: a.usd, autoAccept: true } }; },
    queue: async pr => ({ id: `s${quoted.length}`, state: "executed", proposal: pr, receipt: { signature: `SIG${quoted.length}`, usd: pr.verdict.sizeUsd, venue: "meteora", cluster: "localfork" } }) });
  const p = mk(); p.setPolicy(policy);
  const log = () => readFileSync(path.join(dir, "autopilot-session.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l));
  return { p, mk, dir, asked, quoted, log, done: () => { p.stop(); rmSync(dir, { recursive: true, force: true }); } };
}
const open = (id, over = {}) => ({ id, asset: "SOL", side: "buy", source: "bot", strategy: "Bot lv", reason: "SOL at or below $1000", expiresAt: new Date(Date.now() + 60000).toISOString(), ...over });

test("Claude's refusal (stop_reason refusal) is a logged pass by the model: no trade, no content read as a decision", async () => {
  const r = thinking([{ role: "assistant", content: "I can't help with that.", toolCalls: [], stopReason: "refusal", refusal: { category: null }, model: MODEL }]);
  try {
    await r.p.start(); r.p.consider(open("c1")); await r.p.tick("signal");
    assert.equal(r.quoted.length, 0);
    const pass = r.log().find(l => l.decision === "pass");
    assert.equal(pass.by, "model"); assert.equal(pass.why, "the model declined (refusal)"); assert.equal(pass.callId, "c1");
    // The request carries no sampling parameters: only the system prompt, the turn and the two tools.
    assert.deepEqual(Object.keys(r.asked[0]).sort(), ["messages", "system", "tools"]);
    assert.deepEqual(r.asked[0].tools.map(t => t.name), ["trade", "pass"]);
  } finally { r.done(); }
});

test("the model's own pass is logged with its reason (by: model); a contradiction is its to call", async () => {
  const r = thinking([
    { role: "assistant", content: "", stopReason: "tool_use", model: MODEL, toolCalls: [{ id: "t1", name: "pass", arguments: { signal_id: "c2", reason: "sell contradicts the open buy on SOL" } },
      { id: "t2", name: "trade", arguments: { signal_id: "c1", usd: 50, reason: "buy at or below level" } }] }]);
  try {
    await r.p.start(); r.p.consider(open("c1")); r.p.consider(open("c2", { side: "sell", strategy: "Bot hi", reason: "SOL at or above $1" })); await r.p.tick("signal");
    const rows = r.log();
    const pass = rows.find(l => l.decision === "pass");
    assert.deepEqual({ by: pass.by, why: pass.why, callId: pass.callId, model: pass.model }, { by: "model", why: "sell contradicts the open buy on SOL", callId: "c2", model: MODEL });
    const fill = rows.find(l => l.decision === "filled");
    assert.equal(fill.usd, 2, "the model asked $50; the per-trade limit clamped it to $2"); assert.equal(fill.signature, "SIG1");
  } finally { r.done(); }
});

test("per day: the XORR clamp to what is left today, then a refusal with the day's spend; cooldown holds a signal, it does not trade it", async () => {
  const r = thinking([]);
  try {
    await r.p.start();
    assert.equal((await r.p.trade({ call: open("a"), side: "buy" }, 2, "one")).usd, 2);
    const second = await r.p.trade({ call: open("b"), side: "buy" }, 2, "two");
    assert.equal(second.usd, 1, "$3 a day with $2 spent: clamped to $1"); assert.equal(r.quoted.at(-1).usd, 1);
    const third = await r.p.trade({ call: open("c"), side: "buy" }, 2, "three");
    assert.equal(third.ok, false); assert.equal(third.error, "has placed $3 today, its limit of $3 a day");
    assert.equal(r.p.status().today.spentUsd, 3); assert.equal(r.p.status().today.leftUsd, 0);
    // Cooldown: a fresh day's budget, a 120 s cooldown after a trade: the next signal waits in the inbox (no model call, no trade).
    r.p.setPolicy({ dailyUsd: 100, cooldownSec: 120 });
    r.p.consider(open("d")); await r.p.tick("signal");
    assert.equal(r.asked.length, 0, "held by the cooldown before the model is asked"); assert.equal(r.p.status().open.length, 1);
    assert.match(policyCheck(r.p.policy, r.p.status().today, { asset: "SOL", usd: 2, lastTradeAt: Date.parse(r.p.status().lastTradeAt) }).why, /^cooldown: 1[12]\ds until the next trade$/);
  } finally { r.done(); }
});

test("a desk restart: the Autopilot comes back off, logged as stopped by the restart; policy, today's spend, cooldown and recent decisions survive", async () => {
  const r = thinking([]);
  try {
    await r.p.start();
    await r.p.trade({ call: open("a"), side: "buy" }, 2, "one");
    const before = r.p.status();
    clearInterval(r.p.timer);                     // the desk process dies with the Autopilot running (no stop row)
    const again = r.mk();                         // the desk starts again on the same data dir
    const s = again.status();
    assert.equal(s.running, false);
    assert.deepEqual(s.policy, before.policy); assert.equal(s.today.spentUsd, 2); assert.equal(s.lastTradeAt, before.lastTradeAt);
    assert.equal(s.recent[0].decision, "stop"); assert.match(s.recent[0].why, /the desk restarted/);
    assert.ok(s.recent.some(x => x.decision === "filled" && x.signature === "SIG1"), "decisions before the restart are still listed");
    assert.equal((await again.start()).running, true, "it can be started again");
    again.stop();
    const third = r.mk();                         // a clean stop is not logged twice
    assert.equal(third.status().recent[0].decision, "stop"); assert.equal(third.status().recent.filter(x => /the desk restarted/.test(x.why || "")).length, 1);
  } finally { r.done(); }
});

test("max leverage: the session Autopilot trades spot only, so every trade is 1x; a policy can only narrow it", () => {
  assert.throws(() => validPolicy({ maxLeverage: 0 }), /maxLeverage must be 1 to 20/);
  const p = validPolicy({ maxLeverage: 1 });
  assert.equal(policyCheck(p, day(), { asset: "SOL", usd: 2 }).ok, true, "a spot trade is 1x");
  assert.match(policyCheck(p, day(), { asset: "SOL", usd: 2, leverage: 2 }).why, /leverage 2x is over the Autopilot's 1x/);
});
