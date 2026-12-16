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
