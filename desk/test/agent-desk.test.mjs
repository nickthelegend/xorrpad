// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Alerts, buy-the-dip / sell-the-high rules, strategy signals, hire caps, the strategy-payment signer's
 * check, and KILL / panic stopping the desk scheduler. Loopback HTTP and real files; no network service
 * is substituted (the chain paths are in agent-market.fork.e2e.test.mjs). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Keypair, PublicKey, Transaction, SystemProgram } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, createTransferCheckedInstruction, createAssociatedTokenAccountIdempotentInstruction } from "@solana/spl-token";
import { newAlert, evalAlert, newRule, evalRule, rearmRule, parseStrategy, evalStrategy, capRefusal } from "../main/agent-rules.mjs";
import { strategyPaymentOnly, USDC_MAINNET } from "../main/strategy-market.mjs";
import { AgentDesk, TOOLS } from "../main/agent-desk.mjs";
import { GrantAgent, TOOLS as GRANT_TOOLS } from "../main/grant-agent.mjs";

const T0 = Date.parse("2026-11-30T12:00:00Z");

test("price alerts fire once on their side of the level; time reminders at their time", () => {
  const up = newAlert({ kind: "price", asset: "sol", direction: "above", level: 150 }, { id: "a1", now: T0 });
  assert.equal(up.asset, "SOL");
  assert.equal(evalAlert(up, 149.99, T0), null);
  assert.match(evalAlert(up, 150.2, T0).text, /^SOL rose above \$150\.00: now \$150\.20/);
  const down = newAlert({ kind: "price", asset: "SOL", direction: "below", level: 120, note: "buy zone" }, { id: "a2", now: T0 });
  assert.equal(evalAlert(down, 121, T0), null);
  assert.match(evalAlert(down, 119.5, T0).text, /fell below \$120\.00: now \$119\.50\. buy zone/);
  const at = newAlert({ kind: "time", asset: "SOL", at: "2026-11-30T17:00:00Z" }, { id: "a3", now: T0 });
  assert.equal(evalAlert(at, 140, Date.parse("2026-11-30T16:59:59Z")), null);
  assert.match(evalAlert(at, 140.25, Date.parse("2026-11-30T17:00:01Z")).text, /^SOL is \$140\.25 at 17:00 UTC/);
  assert.equal(evalAlert({ ...up, status: "fired" }, 999, T0), null, "a fired alert never fires again");
  for (const bad of [{ kind: "price", asset: "SOL", level: 1 }, { kind: "price", asset: "SOL", direction: "above", level: -1 },
    { kind: "time", asset: "SOL", at: "2026-11-29T00:00:00Z" }, { kind: "time", asset: "SOL", at: "tomorrow" }, { kind: "x", asset: "SOL" }])
    assert.throws(() => newAlert(bad, { id: "x", now: T0 }), /invalid|direction|passed|ISO|kind/);
});

test("buy the dip: fires on a pct fall from the observed high, then waits the cooldown and stops at maxFires", () => {
  const r = newRule({ mode: "dip", venue: "meteora", market: "Bonk", pct: 5, usd: 2, cooldownMin: 10, maxFires: 2 }, { id: "r1", now: T0 });
  assert.equal(evalRule(r, 100, T0), null);
  assert.equal(evalRule(r, 110, T0 + 1000), null);            // new high 110
  assert.equal(evalRule(r, 105, T0 + 2000), null);            // -4.5%
  const hit = evalRule(r, 104, T0 + 3000);                    // -5.45%
  assert.match(hit.why, /^Bonk fell 5\.45% from its recent high \$110\.00 to \$104\.00$/);
  r.fires.push({ at: new Date(T0 + 3000).toISOString(), signature: "sig1" }); rearmRule(r, 104);
  assert.equal(evalRule(r, 90, T0 + 60000), null, "inside the 10 min cooldown");
  assert.ok(evalRule(r, 90, T0 + 11 * 60000), "after the cooldown it measures from where it fired");
  r.fires.push({ at: new Date(T0 + 11 * 60000).toISOString(), signature: "sig2" }); rearmRule(r, 90);
  assert.equal(r.status, "done", "two decided fires reach maxFires 2");
  assert.equal(evalRule(r, 1, T0 + 99 * 60000), null);
});

test("sell the high: level and pct legs; an error before sending only waits the cooldown", () => {
  const lvl = newRule({ mode: "high", venue: "meteora", market: "Bonk", level: 0.00003, fraction: 0.5 }, { id: "r2", now: T0 });
  assert.equal(lvl.fraction, 0.5); assert.equal(lvl.cooldownMin, 60); assert.equal(lvl.maxFires, 1);
  assert.equal(evalRule(lvl, 0.0000299, T0), null);
  assert.match(evalRule(lvl, 0.0000301, T0).why, /at or above/);
  lvl.fires.push({ at: new Date(T0).toISOString(), error: "the vault holds no Bonk" }); rearmRule(lvl, 0.0000301);
  assert.equal(lvl.status, "active", "an attempt that never reached the chain does not use up a fire");
  assert.equal(evalRule(lvl, 0.00004, T0 + 59 * 60000), null);
  assert.ok(evalRule(lvl, 0.00004, T0 + 61 * 60000));
  const pct = newRule({ mode: "high", venue: "pmamm", market: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin", pct: 10, side: "no" }, { id: "r3", now: T0 });
  assert.equal(pct.side, "no"); assert.equal(pct.fraction, 1);
  evalRule(pct, 0.5, T0); evalRule(pct, 0.4, T0);
  assert.match(evalRule(pct, 0.441, T0).why, /rose 10\.25% from its recent low/);
  for (const bad of [{ mode: "dip", venue: "meteora", market: "Bonk", pct: 5 }, { mode: "dip", venue: "meteora", market: "Bonk", pct: 5, level: 1, usd: 1 },
    { mode: "dip", venue: "meteora", market: "Bonk", level: 1, usd: 1, side: "yes" }, { mode: "high", venue: "x", market: "Bonk", pct: 1 },
    { mode: "dip", venue: "meteora", market: "Bonk", pct: 120, usd: 1 }, { mode: "dip", venue: "meteora", market: "Bonk", pct: 2, usd: 1, maxFires: 0 }])
    assert.throws(() => newRule(bad, { id: "x", now: T0 }));
});

test("strategies: book, bot kinds and levels parse; levels and bots evaluate on given prices", () => {
  assert.equal(parseStrategy("book:deep_stretch_reversion").type, "book");
  assert.equal(parseStrategy("bot:momentum").name, "momentum");
  assert.equal(parseStrategy("level:below:120").level, 120);
  for (const bad of ["book:nope", "bot:alpha", "level:sideways:1", "level:below:-1", "hire:h1"]) assert.throws(() => parseStrategy(bad), /unknown strategy/);
  assert.equal(evalStrategy("level:below:120", { assetName: "SOL", price: 121 }), null);
  assert.equal(evalStrategy("level:below:120", { assetName: "SOL", price: 119 }).side, "buy");
  assert.equal(evalStrategy("level:above:150", { assetName: "SOL", price: 151 }).side, "sell");
  assert.equal(evalStrategy("bot:dca", { assetName: "SOL", price: 140, state: { lastFireMs: 0 } }).side, "buy");
  assert.equal(evalStrategy("bot:dca", { assetName: "SOL", price: 140, state: { lastFireMs: Date.now() } }), null);
  const bars = Array.from({ length: 30 }, (_, i) => ({ t: i * 3600e3, open: 100, high: 101, low: 99, close: i < 6 ? 100 : 104, volume: 1 }));
  assert.equal(evalStrategy("bot:momentum", { assetName: "SOL", price: 104, candles: bars }).side, "buy", "+4% over 24 bars");
  assert.equal(evalStrategy("bot:risk", { assetName: "SOL", price: 90, state: { qty: 1, avgEntry: 100 } }).side, "sell", "10% under entry, stop 8%");
  assert.throws(() => evalStrategy("book:oversold_exhaustion", { assetName: "SOL", price: 1, candles: [] }), /Setup required: hourly candles/);
  const once = evalStrategy("book:oversold_exhaustion", { assetName: "SOL", price: 104, candles: bars, state: {} });
  assert.equal(evalStrategy("book:oversold_exhaustion", { assetName: "SOL", price: 104, candles: bars, state: { lastBar: once.bar } }), null, "one look per closed bar");
});

test("hire caps: per-hire max spend and the desk's daily max", () => {
  const sub = { spentUsd: 0.9, maxSpendUsd: 1 };
  assert.equal(capRefusal({ priceUsd: 0.1, sub, spentTodayUsd: 0, dailyMaxUsd: 5 }), null);
  assert.match(capRefusal({ priceUsd: 0.2, sub, spentTodayUsd: 0, dailyMaxUsd: 5 }), /^per-hire cap/);
  assert.match(capRefusal({ priceUsd: 0.1, sub: { spentUsd: 0, maxSpendUsd: 10 }, spentTodayUsd: 4.95, dailyMaxUsd: 5 }), /^daily cap/);
});

test("the strategy-payment signer accepts exactly one capped USDC transfer to the author, nothing else", () => {
  const payer = Keypair.generate().publicKey, author = Keypair.generate().publicKey, mint = new PublicKey(USDC_MAINNET);
  const from = getAssociatedTokenAddressSync(mint, payer), to = getAssociatedTokenAddressSync(mint, author, true);
  const check = strategyPaymentOnly({ mint: USDC_MAINNET, author: author.toBase58(), maxRaw: 50_000n });
  const tx = (...ix) => new Transaction({ feePayer: payer, blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 1 }).add(...ix);
  const ata = createAssociatedTokenAccountIdempotentInstruction(payer, to, author, mint);
  check(tx(ata, createTransferCheckedInstruction(from, mint, to, payer, 50_000n, 6)), payer);
  assert.throws(() => check(tx(ata, createTransferCheckedInstruction(from, mint, to, payer, 50_001n, 6)), payer), /over the listed price/);
  const thief = getAssociatedTokenAddressSync(mint, Keypair.generate().publicKey);
  assert.throws(() => check(tx(createTransferCheckedInstruction(from, mint, thief, payer, 1n, 6)), payer), /to the author's only/);
  assert.throws(() => check(tx(createTransferCheckedInstruction(from, mint, to, payer, 1n, 6), SystemProgram.transfer({ fromPubkey: payer, toPubkey: author, lamports: 1 })), payer), /refuses program 1111/);
  assert.throws(() => check(tx(ata), payer), /exactly one transfer/);
  assert.throws(() => check(tx(createTransferCheckedInstruction(from, mint, to, payer, 1n, 6), createTransferCheckedInstruction(from, mint, to, payer, 1n, 6)), payer), /exactly one transfer/);
});

test("the Autopilot's tool list carries the desk tools; each is dispatched to the desk", async () => {
  const calls = [];
  const agent = new GrantAgent({ llm: null, desk: {} }).extend({ tools: TOOLS, system: () => "desk", call: async (n, a) => { calls.push([n, a]); return { ok: true }; } });
  const names = agent.tools().map(t => t.name);
  for (const n of ["set_alert", "list_alerts", "cancel_alert", "add_rule", "list_rules", "cancel_rule", "attach_strategy", "start_bot", "stop_bot",
    "strategy_market_list", "list_strategy", "hire_strategy", "route_trade", ...GRANT_TOOLS.map(t => t.name)]) assert.ok(names.includes(n), n);
  assert.deepEqual(await agent.tool("list_alerts", {}), { ok: true });
  assert.deepEqual(calls, [["list_alerts", {}]]);
  assert.match(agent.system(), /desk$/);
});

const seeded = () => ({
  seq: 9, settings: { dailyMaxUsd: 5 }, notes: [], payments: [], listings: [],
  alerts: [{ id: "a1", kind: "price", asset: "SOL", direction: "above", level: 1e9, status: "active" }],
  rules: [{ id: "r1", mode: "dip", venue: "meteora", market: "Bonk", priceAsset: "Bonk", level: 1e-12, usd: 1, status: "active", fires: [], cooldownMin: 60, maxFires: 1 }],
  bots: [{ name: "dipper", strategy: "level:below:1", venue: "meteora", market: "Bonk", usd: 1, signalAsset: "SOL", cooldownMin: 60, running: true, state: {}, fires: [] }],
  hires: [{ id: "h1", listing: "s1", author: "other", wallet: Keypair.generate().publicKey.toBase58(), strategy: "level:above:1e9", asset: "SOL", priceUsd: 0.01,
    maxSpendUsd: 1, spentUsd: 0, cooldownMin: 0, status: "active", uses: [] }],
  proposals: [{ id: "p1", intent: { asset: "SOL", side: "long", usd: 2 }, venue: "phoenix-perp", status: "awaiting_pad", expiresAt: new Date(Date.now() + 60000).toISOString() }],
});

test("KILL stops the scheduler, every bot and rule, and cancels every hire; it stays off while disarmed", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "xorr-agent-desk-"));
  try {
    await writeFile(path.join(dir, "agent-desk.json"), JSON.stringify(seeded()));
    let armed = true; const events = [];
    const desk = new AgentDesk({ dir, grants: () => ({ autopilot: {} }), publish: e => events.push(e), speak: async () => {}, isArmed: () => armed, tickSec: 3600 });
    assert.equal(desk.start().scheduler.running, true);
    armed = false;
    const after = desk.kill("KILL");
    await desk.passing?.catch(() => {});
    assert.equal(after.scheduler.running, false); assert.equal(desk.timer, null);
    assert.deepEqual(after.scheduler.killed && [after.scheduler.killed.bots, after.scheduler.killed.rules, after.scheduler.killed.hires], [1, 1, 1]);
    const saved = JSON.parse(await readFile(path.join(dir, "agent-desk.json"), "utf8"));
    assert.equal(saved.bots[0].running, false); assert.equal(saved.bots[0].stoppedBy, "KILL");
    assert.equal(saved.rules[0].status, "stopped"); assert.equal(saved.hires[0].status, "cancelled");
    assert.equal(saved.proposals[0].status, "cancelled", "a pad-signed proposal waiting for a hold is cancelled");
    await assert.rejects(desk.signProposal("p1"), /proposal p1 is cancelled/);
    assert.ok(events.some(e => e.type === "agent_scheduler" && e.running === false));
    assert.ok(events.some(e => e.type === "agent_note" && /^KILL: scheduler stopped · 1 bots stopped · 1 rules stopped · 1 hires cancelled/.test(e.note.text)));
    assert.throws(() => desk.start(), /disarmed on the pad \(KILL\)/);
    await assert.rejects(desk.tool("start_bot", { bot: "dipper" }), /disarmed on the pad/);
    await assert.rejects(desk.tool("start_bot", { bot: "dipper", extra: 1 }), /unknown argument extra/);
    armed = true;
    assert.equal(desk.start().scheduler.running, true, "re-armed: the scheduler runs again (alerts only; bots, rules and hires stay stopped)");
    desk.stop(); await desk.passing?.catch(() => {});
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("pad KILL (/key kill) and /panic stop the desk scheduler over HTTP", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "xorr-agent-desk-http-"));
  process.env.XORR_USER_DATA = dir; process.env.PAD_TOKEN = "agent-desk-test"; process.env.XORR_AGENT_TICK_SEC = "3600";
  await writeFile(path.join(dir, "agent-desk.json"), JSON.stringify(seeded()));
  const { createServer, state } = await import("../main/server.mjs");
  const { Memory } = await import("../main/memory.mjs");
  const mem = new Memory({ db: path.join(dir, "memory.db") }), server = createServer(mem);
  const headers = { authorization: "Bearer agent-desk-test", "content-type": "application/json" };
  try {
    await new Promise(r => server.listen(0, "127.0.0.1", r));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const call = async (p, body) => { const r = await fetch(origin + p, { method: body ? "POST" : "GET", headers, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, json: await r.json() }; };
    state.armed = true;
    assert.equal((await call("/autopilot/desk")).json.scheduler.running, false, "nothing runs until asked");
    assert.equal((await call("/autopilot/scheduler", { on: true })).json.scheduler.running, true);
    assert.equal((await call("/autopilot/desk", { on: true })).status, 405);
    assert.equal((await call("/key", { id: "kill" })).status, 200);
    await server.agentDesk.passing?.catch(() => {});
    let d = (await call("/autopilot/desk")).json;
    assert.equal(d.scheduler.running, false); assert.equal(d.scheduler.killed.by, "KILL");
    assert.equal(d.bots[0].running, false); assert.equal(d.rules[0].status, "stopped"); assert.equal(d.hires[0].status, "cancelled");
    assert.equal((await call("/autopilot/scheduler", { on: true })).status, 400, "disarmed: the scheduler refuses to start");
    state.armed = true;
    assert.equal((await call("/autopilot/scheduler", { on: true })).json.scheduler.running, true);
    assert.equal((await call("/panic", {})).status, 200);
    await server.agentDesk.passing?.catch(() => {});
    d = (await call("/autopilot/desk")).json;
    assert.equal(d.scheduler.running, false); assert.equal(d.scheduler.killed.by, "PANIC");
    const bad = await call("/autopilot/tool", { name: "set_alert", arguments: { kind: "price", asset: "SOL", direction: "sideways", level: 1 } });
    assert.equal(bad.status, 400); assert.match(bad.json.error, /invalid direction/);
    const badList = await call("/autopilot/market/list", { author: "x", wallet: "not-a-key", strategy: "bot:dca", asset: "SOL", priceUsd: 0.1 });
    assert.equal(badList.status, 400); assert.match(badList.json.error, /invalid author wallet/);
  } finally {
    server.agentDesk.stop(); server.padlink.close(); server.signals.close(); server.closeAllConnections?.(); await new Promise(r => server.close(r)); mem.stop();
    delete process.env.XORR_USER_DATA; delete process.env.XORR_AGENT_TICK_SEC; await rm(dir, { recursive: true, force: true });
  }
});

test("no grant open: a spot bot runs in signal mode (each fire a call on the pad or for the session Autopilot); KILL stops the session Autopilot too", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "xorr-agent-desk-signal-"));
  try {
    let grant = null; const killed = [];
    const desk = new AgentDesk({ dir, grants: () => ({ meta: () => grant, autopilot: {}, resolve: async (v, m) => { throw new Error(`${m} is not a ${v} market in the grant`); } }),
      publish: () => {}, speak: async () => {}, isArmed: () => true, tickSec: 3600, autostart: false });
    desk.session = { kill: by => { killed.push(by); return true; } };
    const r = await desk.tool("attach_strategy", { bot: "dipper", strategy: "level:below:60", venue: "meteora", market: "sol", usd: 5 });
    assert.equal(r.bot.mode, "signal"); assert.equal(r.bot.market, "SOL"); assert.match(r.note, /^No grant is open, so this runs in signal mode/);
    await assert.rejects(desk.tool("attach_strategy", { bot: "x", strategy: "level:below:60", venue: "meteora", market: "NOT-A-TOKEN-XYZ", usd: 5 }), /not an unambiguous allowlisted Solana token/);
    await assert.rejects(desk.tool("attach_strategy", { bot: "pm", strategy: "level:below:60", venue: "pmamm", market: "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y", side: "yes", usd: 5 }), /sign a grant that includes it first/, "prediction bots still need a grant");
    grant = { markets: [] };
    await assert.rejects(desk.tool("attach_strategy", { bot: "g", strategy: "level:below:60", venue: "meteora", market: "SOL", usd: 5 }), /sign a grant that includes it first/, "an open grant keeps the grant path");
    const after = desk.kill("KILL");
    assert.deepEqual(killed, ["KILL"]); assert.equal(after.scheduler.killed.autopilot, true);
    assert.ok(TOOLS.find(t => t.name === "attach_strategy").description.includes("signal mode"));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// ── Dec 16 AGENTS audit: signal mode (no grant) keeps each rule's and bot's own promises ─────────────────────────────
/** A desk with no grant and a CallDesk stand-in that records offers (the real CallDesk is covered in call-subscriber.test). */
async function signalDesk(dir, price = 50) {
  const offered = [], calls = new Map(), history = [];
  const desk = new AgentDesk({ dir, grants: () => ({ meta: () => null, autopilot: {}, resolve: async (v, m) => { throw new Error(`${m} is not a ${v} market in the grant`); } }),
    publish: () => {}, speak: async () => {}, isArmed: () => true, tickSec: 3600, autostart: false });
  desk.price = async () => price;
  desk.callDesk = { calls, history, offer: async c => { offered.push(c); const v = { ...c, state: "shown" }; calls.set(c.id, v); history.unshift(v); return null; } };
  return { desk, offered, calls };
}

test("signal mode: a rule with maxFires 1 raises ONE call, not one per cooldown (offered calls count as fires)", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "xorr-agent-desk-rule-once-"));
  try {
    const { desk, offered } = await signalDesk(dir, 50);
    const r = await desk.tool("add_rule", { mode: "dip", venue: "meteora", market: "SOL", level: 100, usd: 3, cooldownMin: 0 });
    assert.equal(r.rule.mode_, "signal");
    await desk.pass(); await desk.pass(); await desk.pass();
    assert.equal(offered.length, 1, "one call for a maxFires-1 rule");
    assert.equal(offered[0].side, "buy"); assert.equal(offered[0].usd, 3); assert.equal(offered[0].source, "rule");
    assert.equal(desk.state.rules[0].status, "done");
    // Below the level on the other side (sell-the-high at 100 with the price at 50): nothing fires.
    await desk.tool("add_rule", { mode: "high", venue: "meteora", market: "SOL", level: 100, cooldownMin: 0 });
    await desk.pass();
    assert.equal(offered.length, 1, "a sell-the-high rule above the price does not fire");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("signal mode: a DCA bot raises its buy once per interval (24 h), not once per cooldown", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "xorr-agent-desk-dca-"));
  try {
    const { desk, offered } = await signalDesk(dir, 50);
    await desk.tool("attach_strategy", { bot: "dca-sol", strategy: "bot:dca", venue: "meteora", market: "SOL", usd: 2, cooldownMin: 0 });
    await desk.tool("start_bot", { bot: "dca-sol" });
    await desk.pass(); await desk.pass(); await desk.pass();
    assert.equal(offered.length, 1, "one recurring buy per 24 h");
    assert.match(offered[0].reason, /recurring buy every 24h/);
    assert.ok(desk.state.bots[0].state.lastFireMs > 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("signal mode: a filled call becomes the bot's remembered entry (pad YES or the session Autopilot); a pass does not", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "xorr-agent-desk-settle-"));
  try {
    const { desk, offered, calls } = await signalDesk(dir, 50);
    await desk.tool("attach_strategy", { bot: "lv", strategy: "level:below:1000", venue: "meteora", market: "SOL", usd: 5, cooldownMin: 0 });
    await desk.tool("start_bot", { bot: "lv" });
    await desk.pass();
    assert.equal(offered.length, 1);
    const bot = desk.state.bots[0], f0 = bot.fires[0];
    assert.equal(f0.price, 50); assert.equal(f0.offered, true);
    Object.assign(calls.get(f0.callId), { state: "filled", signature: "SIGPAD", verdict: { sizeUsd: 5 } });   // YES on the pad filled it
    await desk.pass();                                    // settles the first fire, then fires again (cooldown 0)
    assert.equal(f0.settled, "filled"); assert.equal(f0.signature, "SIGPAD");
    assert.equal(bot.state.qty, 0.1); assert.equal(bot.state.avgEntry, 50);
    const f1 = bot.fires[1];
    calls.get(f1.callId).state = "autopilot";             // handed to the session Autopilot, which filled it
    desk.session = { recent: [{ decision: "filled", callId: f1.callId, usd: 5, signature: "SIGAP" }] };
    await desk.pass();
    assert.equal(f1.settled, "filled"); assert.equal(f1.signature, "SIGAP");
    assert.equal(bot.state.qty, 0.2);
    const f2 = bot.fires[2];
    calls.get(f2.callId).state = "skipped";                // NO on the pad
    await desk.pass();
    assert.equal(f2.settled, "skipped"); assert.equal(bot.state.qty, 0.2, "a pass changes nothing");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("a trained rule on a bot enters only when flat and exits only what it holds (the walk-forward contract)", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "xorr-agent-desk-trained-"));
  try {
    const { desk, offered, calls } = await signalDesk(dir, 50);
    let bars = 40, falling = true;
    // Closed hourly bars, newest last: falling closes keep RSI(2) under 30, rising ones over 70.
    desk.candles = async () => Array.from({ length: bars }, (_, i) => { const c = falling ? 100 - i : 60 + i; return { t: Date.UTC(2026, 11, 16) + i * 3600000, time: i, open: c, high: c, low: c, close: c, volume: 1 }; });
    await desk.tool("attach_strategy", { bot: "rsi", strategy: "rsi:2:30:70", venue: "meteora", market: "SOL", usd: 4, cooldownMin: 0 });
    await desk.tool("start_bot", { bot: "rsi" });
    falling = false; await desk.pass();
    assert.equal(offered.length, 0, "RSI over 70 while flat: nothing to exit, no sell call");
    falling = true; bars++; await desk.pass();
    assert.equal(offered.length, 1); assert.equal(offered[0].side, "buy"); assert.match(offered[0].reason, /RSI\(2\)/);
    Object.assign(calls.get(offered[0].id), { state: "filled", signature: "SIGBUY", verdict: { sizeUsd: 4 } });
    bars++; await desk.pass();
    assert.equal(offered.length, 1, "still oversold while holding: no second buy");
    assert.ok(desk.state.bots[0].state.qty > 0);
    falling = false; bars++; await desk.pass();
    assert.equal(offered.length, 2); assert.equal(offered[1].side, "sell", "RSI over 70 while holding: the exit");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("bot:rebalance and bot:yield read the whole book: refused on a one-market bot, a listing and a strategy file, with the reason", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "xorr-agent-desk-bookwide-"));
  try {
    const { desk } = await signalDesk(dir, 50);
    for (const k of ["rebalance", "yield"]) {
      await assert.rejects(desk.tool("attach_strategy", { bot: k, strategy: `bot:${k}`, venue: "meteora", market: "SOL", usd: 3 }), new RegExp(`^Error: bot:${k} reads the whole book`));
      assert.throws(() => desk.publishListing({ author: "x", wallet: Keypair.generate().publicKey.toBase58(), strategy: `bot:${k}`, asset: "SOL", priceUsd: 1 }), /reads the whole book/);
      assert.throws(() => evalStrategy(`bot:${k}`, { assetName: "SOL", price: 50 }), /agent calls \(POST \/autopilot\/call\)/);
    }
    const { verifyStrategyFile, exportStrategy } = await import("../main/strategy-files.mjs");
    const v = verifyStrategyFile(exportStrategy({ spec: "bot:rebalance", asset: "SOL" }));
    assert.equal(v.runnable, false); assert.match(v.why, /reads the whole book/);
    assert.equal(verifyStrategyFile(exportStrategy({ spec: "bot:grid", asset: "SOL" })).runnable, true);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("a book strategy on a bot keeps the backtest's exits: one position, out at its stop, its target or its maximum hold", async () => {
  const { exitPlan } = await import("../main/agent-rules.mjs");
  // The exits themselves (backtest.mjs defaults: stop 8%, target 16%, hold 24 h).
  const x = exitPlan({ stopPct: 5, takeProfitPct: 10, maxHoldMin: 120 }, 50, 0);
  const r2 = v => Math.round(v * 100) / 100, d = exitPlan({}, 100, 0);
  assert.deepEqual([r2(x.stop), r2(x.target), x.until], [47.5, 55, 7_200_000]);
  assert.deepEqual([r2(d.stop), r2(d.target), d.until], [92, 116, 86_400_000]);
  const held = { qty: 0.1, avgEntry: 50, exit: x };
  const look = (price, now = 1000) => evalStrategy("book:deep_stretch_reversion", { assetName: "SOL", price, state: held, now });
  assert.equal(look(50), null, "holding inside its exits: no new entry and no exit (no candles needed)");
  assert.match(look(47).reason, /hit the stop \$47\.500? \(5% under the entry\)/); assert.equal(look(47).side, "sell");
  assert.match(look(56).reason, /reached the target/); assert.equal(look(56).exitBy, "target");
  assert.match(look(50, 7_200_001).reason, /held 2 h, the strategy's maximum hold/);

  const dir = await mkdtemp(path.join(tmpdir(), "xorr-agent-desk-book-exit-"));
  try {
    const { desk, offered, calls } = await signalDesk(dir, 50);
    let price = 50;
    desk.price = async () => price;
    desk.candles = async () => Array.from({ length: 80 }, (_, i) => ({ t: Date.UTC(2026, 11, 16) + i * 3600000, time: i, open: 50, high: 50, low: 50, close: 50, volume: 1 }));
    await desk.tool("attach_strategy", { bot: "book", strategy: "book:deep_stretch_reversion", venue: "meteora", market: "SOL", usd: 4, cooldownMin: 0 });
    await desk.tool("start_bot", { bot: "book" });
    const b = desk.state.bots[0];
    // A buy call this bot raised, with its plan, filled on the pad: the fill becomes the position and its exits.
    b.fires.push({ at: new Date().toISOString(), side: "buy", price: 50, plan: { stopPct: 5, takeProfitPct: 10, maxHoldMin: 120 }, offered: true, callId: "c-buy", mode: "signal" });
    calls.set("c-buy", { id: "c-buy", state: "filled", signature: "SIGBUY", verdict: { sizeUsd: 4 } });
    await desk.pass();
    assert.equal(offered.length, 0); assert.equal(r2(b.state.qty), 0.08); assert.equal(r2(b.state.exit.stop), 47.5);
    price = 47; await desk.pass();
    assert.equal(offered.length, 1); assert.equal(offered[0].side, "sell"); assert.match(offered[0].reason, /hit the stop/);
    Object.assign(calls.get(offered[0].id), { state: "filled", signature: "SIGSELL" });
    price = 50; await desk.pass();
    assert.equal(b.state.qty, 0); assert.equal(b.state.exit, null, "flat again: the next entry is the strategy's to make");
  } finally { await rm(dir, { recursive: true, force: true }); }
});
