import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AgentDesk } from "../main/agent-desk.mjs";
import { GrantDesk } from "../main/grant-desk.mjs";
import { hardwareAction, autopilotKey } from "../main/pad-hardware.mjs";
import { EventEmitter } from "node:events";
import { SessionAutopilot } from "../main/autopilot-session.mjs";

test("fresh desk reports its scheduler budget and refuses an ungranted pass", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pad-desk-"));
  try {
    const grants = new GrantDesk({dir});
    const desk = new AgentDesk({dir, grants: () => grants, autostart:false});
    desk.setDailyMax(7);
    const record = await hardwareAction("desk:autopilot", desk, grants);
    assert.equal(record.state, "Asleep: no grant");
    assert.deepEqual([record.spent,record.cap,record.trades], [0,7,[]]);
    await assert.rejects(hardwareAction("desk:trade", desk, grants), /sign grant/);
    assert.equal((await hardwareAction("desk:pause", desk, grants)).running,false);
  } finally { await rm(dir,{recursive:true,force:true}); }
});

// The session Autopilot (autopilot-session.mjs, no grant) on the pad's Autopilot page and AUTOPILOT key. Its setup,
// policy and permission checks are its own: wallet mode, permissions auto-accept and the Claude key are the desk's
// objects handed in (the module's own test does the same); the fill below is its trade() path with a queue that
// answers executed, as autopilot-session.test.mjs does. Real fork fills are SIGNALS' proof (docs/hardware-dec16/SIGNALS.md).
test("no grant: the page and the AUTOPILOT key run the session Autopilot, its setup word for word", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pad-session-"));
  const setup = { mode: "phone", auto: { venues: {}, kinds: {} }, key: "" }, signals = new EventEmitter();
  signals.refuse = async () => {}; signals.get = () => null;
  try {
    const grants = new GrantDesk({dir});
    const desk = new AgentDesk({dir, grants: () => grants, autostart:false});
    const pilot = desk.session = new SessionAutopilot({ dir, signals, isArmed: () => desk.isArmed(),
      executor: { mode: () => setup.mode }, permissions: () => ({ autoAccept: setup.auto }), llm: { getKey: async () => setup.key },
      quote: async a => ({ signal: { kind: "spot", venue: "meteora" }, verdict: { action: "EXECUTE", sizeUsd: a.usd, autoAccept: true } }),
      queue: async pr => ({ id: "s9", state: "executed", proposal: pr, receipt: { signature: "5igFork", usd: 5, venue: "meteora", cluster: "localfork" } }) });
    // Not set up: no "Asleep: no grant"; the module's preflight lines, each exactly, plus the limits and today's spend.
    let page = await hardwareAction("desk:autopilot", desk, grants);
    assert.equal(page.mode, "session"); assert.equal(page.state, "Setup required"); assert.equal(page.running, false);
    for (const line of pilot.preflight()) assert.ok(page.detail.split("\n").includes(line), line);
    assert.match(page.detail, /^Limits: \$5 a trade, \$25 a day · SOL · meteora, jupiter$/m);
    assert.deepEqual([page.spent, page.cap, page.trades, page.headline], [0, 25, [], "No trades yet"]);
    assert.deepEqual(page.limits, { perTradeUsd: 5, dailyUsd: 25, markets: ["SOL"], venues: ["meteora", "jupiter"], maxLeverage: 1, cooldownSec: 60 });
    // Starting goes through start(): the key and the page both answer with its refusal, unchanged.
    const refusal = await pilot.start().then(() => null, e => e.message);
    assert.match(refusal, /^Setup required: wallet mode "session".*; Setup required: ANTHROPIC_API_KEY for the Autopilot brain$/);
    assert.deepEqual(await autopilotKey(desk, grants).then(r => [r.ok, r.error, r.running]), [false, refusal, false]);
    page = await hardwareAction("desk:resume", desk, grants);
    assert.equal(page.detail.split("\n")[0], refusal); assert.equal(pilot.running(), false);
    // Set up: the key turns it on; the page shows it on duty; a fill shows as the last trade against the daily cap.
    Object.assign(setup, { mode: "session", auto: { venues: { meteora: true }, kinds: { spot: true } }, key: "k" });
    const on = await autopilotKey(desk, grants);
    assert.deepEqual([on.ok, on.running, on.headline], [true, true, "Autopilot on"]);
    const call = { call: { id: "c1", asset: "SOL", strategy: "Momentum", reason: "+0.4% in 3 min", expiresAt: new Date(Date.now() + 60000).toISOString() }, side: "buy" };
    assert.equal((await pilot.trade(call, 5, "momentum up")).ok, true);
    page = await hardwareAction("desk:autopilot", desk, grants);
    assert.deepEqual([page.state, page.running, page.headline, page.spent, page.cap, page.trades], ["On duty", true, "Bought SOL $5", 5, 25, ["Bought SOL $5"]]);
    assert.match(page.detail, /^Today: \$5 of \$25, 1 trade$/m);
    // The key again turns it off; the page's pause and resume do the same through the module.
    const off = await autopilotKey(desk, grants);
    assert.deepEqual([off.ok, off.running, off.headline, pilot.running()], [true, false, "Autopilot off", false]);
    assert.equal((await hardwareAction("desk:autopilot", desk, grants)).state, "Off");
    assert.equal((await hardwareAction("desk:resume", desk, grants)).state, "On duty");
    assert.equal((await hardwareAction("desk:pause", desk, grants)).running, false);
    // KILL (AgentDesk.kill) stops it; the log has start, stop and the fill.
    await hardwareAction("desk:resume", desk, grants); desk.kill("KILL");
    assert.equal((await hardwareAction("desk:autopilot", desk, grants)).running, false);
    assert.deepEqual(pilot.status().recent.map(r => r.decision).filter(d => ["start", "stop", "filled", "kill"].includes(d)).reverse(),
      ["start", "filled", "stop", "start", "stop", "start", "stop", "kill"]);
  } finally { await rm(dir,{recursive:true,force:true}); }
});
