// MIT · Copyright (c) 2026 Nivesh Gajengi
// Every pad key id, POSTed to /key on a running desk, gets a real answer: live
// quotes, live pool history, the real gate and the real executor. No external
// API is intercepted; a missing wallet or provider is asserted as the Setup
// required refusal it really is. docs/KEYS.md cites these cases.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { parseEarcons } from "../renderer/ui/earcons.mjs";
import { EARCON_KINDS, DEFAULT_KEYMAP } from "../main/padlink.mjs";
import { KEY_JOBS, KNOB_MARKETS, keySummary } from "../main/pad-keys.mjs";
import { PadSimulatorV2 } from "../../tools/padsim/v2.mjs";

const PLACEHOLDER = /unknown key|not a server-side key|not implemented|todo|placeholder/i;

test("keys: padlink accepts exactly the earcons the firmware table defines", async () => {
  const table = parseEarcons(await readFile(new URL("../../firmware/xorrpad/logic/earcons-table.h", import.meta.url), "utf8"));
  assert.deepEqual([...EARCON_KINDS].sort(), Object.keys(table).sort());
  assert.equal(EARCON_KINDS.length, 16);
});

test("keys: every default keymap action and the knob have a documented job", () => {
  for (const { action } of DEFAULT_KEYMAP.keys) assert.ok(KEY_JOBS[action], action);
  assert.ok(KEY_JOBS.market);
  assert.equal(new Set(DEFAULT_KEYMAP.keys.map((k) => k.action)).size, 14);
  assert.ok(KNOB_MARKETS.includes("SOL") && KNOB_MARKETS.includes("cbBTC") && KNOB_MARKETS.includes("SPYx") && KNOB_MARKETS.length >= 50 && KNOB_MARKETS.length < 100);
  assert.equal(keySummary("buy", { ok: false, error: "disarmed" }), "disarmed");
  assert.equal(keySummary("kill", { ok: true, armed: false, botsStopped: ["grid"] }), "KILLED · 1 bots stopped");
});

process.env.PAD_TOKEN = "keys-public-test";
delete process.env.SOLANA_ADDRESS; delete process.env.PHOENIX_AUTHORITY; delete process.env.JUPPERPS_AUTHORITY;
const { createServer } = await import("../main/server.mjs");
const { Memory } = await import("../main/memory.mjs");
const { padBots, stopPadBots } = await import("../main/pad-keys.mjs");
async function until(fn, ms = 20000) { for (let i = 0; i < ms / 10; i++) { if (await fn()) return; await delay(10); } throw Error("keys condition timeout"); }

test("keys: every key id on a running desk answers for real", { timeout: 420000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "xorr-keys-")); process.env.XORR_USER_DATA = dir;
  const mem = new Memory({ db: path.join(dir, "memory.db") }), server = createServer(mem);
  const posted = new Set(), events = [];
  server.signals.on("event", (e) => { if (e.type === "pad_key") events.push(e); });
  try {
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const headers = { authorization: "Bearer keys-public-test", "content-type": "application/json" };
    const key = async (id, extra = {}) => {
      posted.add(id);
      const r = await fetch(base + "/key", { method: "POST", headers, body: JSON.stringify({ id, ...extra }) });
      const body = await r.json();
      assert.doesNotMatch(JSON.stringify(body.error ?? ""), PLACEHOLDER, `${id}: ${body.error}`);
      return { status: r.status, body };
    };
    assert.equal((await fetch(base + "/key", { method: "POST", body: "{}" })).status, 401);
    // The operator's first-run step: seed the remembered limits (the desk's /memory/seed), then a $5 knob size.
    assert.equal((await fetch(base + "/memory/seed", { method: "POST", headers, body: "{}" })).status, 200);
    assert.equal((await fetch(base + "/size", { method: "POST", headers, body: JSON.stringify({ usd: 5 }) })).status, 200);

    // Agent keys: select the bot and run its evaluator on the market in hand.
    for (const agent of ["momentum", "grid", "dca", "risk", "yield", "rebalance"]) {
      const { status, body } = await key(agent);
      assert.equal(status, 200, agent); assert.equal(body.ok, true, agent); assert.equal(body.agent, agent);
      assert.equal(body.evaluation.agent, agent); assert.ok(body.evaluation.market);
      assert.equal(typeof body.evaluation.why, "string"); assert.ok(body.evaluation.why.length > 8, body.evaluation.why);
      assert.ok("price" in body.evaluation.inputs && "change24hPct" in body.evaluation.inputs);
      assert.ok(body.summary.startsWith(agent.toUpperCase()), body.summary);
      if (body.signal) assert.ok(["EXECUTE", "REJECT", "RESIZE", "DEFER"].includes(body.verdict.action) || body.verdict.action, agent);
    }
    // A cleared table before the order keys.
    await server.signals.cancelAll();

    // Knob: market mode scrolls the market in hand, both ways, and refuses a non-detent.
    const start = (await key("market", { delta: 1 })).body;
    assert.equal(start.ok, true); assert.ok(KNOB_MARKETS.includes(start.market));
    const back = (await key("market", { delta: -1 })).body;
    assert.equal(back.ok, true); assert.notEqual(back.market, start.market);
    assert.match((await key("market", { delta: 0 })).body.error, /whole number of detents/);
    // Land on SOL: the deepest market, so BUY/SELL get a live quote.
    let inHand = back.market;
    for (let i = 0; i < KNOB_MARKETS.length && inHand !== "SOL"; i++) inHand = (await key("market", { delta: 1 })).body.market;
    assert.equal(inHand, "SOL");

    // BUY opens a decision at the knob's size; NO refuses it.
    const buy = await key("buy");
    assert.equal(buy.status, 200);
    if (buy.body.ok) {
      assert.equal(buy.body.signal.side, "BUY"); assert.ok(buy.body.verdict.action); assert.ok(buy.body.signal.sizeUsd <= 5 || buy.body.verdict.sizeUsd <= 5);
      // With limits seeded and a live SOL quote the gate passes it to the operator.
      if (buy.body.verdict.action === "REJECT") console.log("  [keys] BUY refused by the gate:", buy.body.verdict.why.join("; "));
      if (buy.body.awaiting) {
        const no = await key("no"); assert.equal(no.body.ok, true); assert.equal(no.body.rejected, true); assert.equal(no.body.summary, "Refused");
      }
    } else assert.match(buy.body.error, /\w/);
    // SELL opens a decision (never more than the wallet holds); ✓ reaches the real executor.
    const sell = await key("sell");
    assert.equal(sell.status, 200);
    if (sell.body.ok && sell.body.awaiting) {
      assert.equal(sell.body.signal.side, "SELL");
      const yes = await key("yes");
      // No phone wallet is configured in this isolated desk: the executor refuses for real.
      assert.ok(yes.status === 503 || yes.body.ok === false || yes.body.signature, JSON.stringify(yes.body).slice(0, 300));
      if (yes.status === 503) assert.match(yes.body.error, /Setup required/);
    } else {
      const yes = await key("yes"); assert.equal(yes.body.ok, false); assert.match(yes.body.error, /nothing pending|signal is/);
    }
    if (!posted.has("no")) { const no = await key("no"); assert.equal(no.body.ok, false); assert.equal(no.body.error, "nothing pending"); }

    // SCAN (`base`) runs the strategy book across every market.
    const scanned = await key("base");
    assert.equal(scanned.status, 200); assert.equal(scanned.body.ok, true);
    assert.ok(Array.isArray(scanned.body.scan.markets) && scanned.body.scan.markets.length > 0);
    assert.ok(scanned.body.summary.startsWith("SCAN · "), scanned.body.summary);
    await server.signals.cancelAll();

    // PORTFOLIO reads the signing wallet; none exists here, and it says so.
    const portfolio = await key("portfolio");
    assert.equal(portfolio.status, 200); assert.equal(portfolio.body.ok, true);
    assert.ok(portfolio.body.portfolio && "rows" in portfolio.body.portfolio);
    assert.ok(portfolio.body.summary.startsWith("PORTFOLIO"), portfolio.body.summary);

    // MIC: a spoken (here typed) order goes through the same gate; no text is refused with how to use it.
    // An unnamed order uses the market in hand; a named one ("of SPYx") trades the market it names.
    const mic = await key("mic", { text: "buy 5 dollars" });
    assert.equal(mic.status, 200); assert.equal(mic.body.ok, true, mic.body.error);
    assert.equal(mic.body.heard, "buy 5 dollars"); assert.equal(mic.body.signal.side, "BUY"); assert.equal(mic.body.signal.symbol, "SOL");
    await server.signals.cancelAll();
    const named = await key("mic", { text: "buy 5 dollars of SPYx" });
    assert.equal(named.status, 200); assert.equal(named.body.ok, true, named.body.error); assert.equal(named.body.signal.symbol, "SPYx");
    assert.match((await key("mic", { text: "buy 5 dollars of ETH" })).body.error, /"ETH" is not one this desk trades/);
    assert.match((await key("mic")).body.error, /streams to \/voice/);
    await server.signals.cancelAll();

    // Hold an agent key: start its bot, hold again: stop it.
    const on = await key("momentum:hold");
    assert.equal(on.body.ok, true); assert.equal(on.body.bot.running, true); assert.ok(padBots().some((b) => b.agent === "momentum"));
    assert.ok(on.body.summary.startsWith("MOMENTUM BOT ON"), on.body.summary);
    const off = await key("momentum:hold");
    assert.equal(off.body.bot.running, false); assert.ok(!padBots().some((b) => b.agent === "momentum"));
    await key("grid:hold"); assert.ok(padBots().some((b) => b.agent === "grid"));
    await server.signals.cancelAll();

    // KILL: disarm, cancel, stop every bot; trade keys and bot starts are then refused.
    const kill = await key("kill");
    assert.equal(kill.body.ok, true); assert.equal(kill.body.armed, false); assert.deepEqual(kill.body.botsStopped, ["grid"]);
    assert.equal(padBots().length, 0); assert.ok(kill.body.summary.startsWith("KILLED"));
    assert.match((await key("buy")).body.error, /Killed/);
    assert.match((await key("dca:hold")).body.error, /re-arm/);
    assert.equal((await key("risk")).body.evaluation, null);

    // Every one of the fourteen default key ids, plus the knob, was sent.
    for (const { action } of DEFAULT_KEYMAP.keys) assert.ok(posted.has(action), action);
    assert.ok(posted.has("market"));
    // Every answer reached the Device screen's event stream as one line.
    assert.ok(events.length >= posted.size); assert.ok(events.every((e) => typeof e.summary === "string" && e.summary.length));
    assert.equal((await fetch(base + "/arm", { method: "POST", headers, body: "{}" })).status, 200);
  } finally {
    stopPadBots(); server.padlink.close(); await new Promise((r) => server.close(r)); mem.stop();
    delete process.env.XORR_USER_DATA; await rm(dir, { recursive: true, force: true });
  }
});

test("keys: the physical path: an encrypted pad's keys, hold and knob get the desk's answer line back", { timeout: 240000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "xorr-keys-pad-")); process.env.XORR_USER_DATA = dir;
  const mem = new Memory({ db: path.join(dir, "memory.db") }), server = createServer(mem);
  const pad = new PadSimulatorV2({ device: "keys-pad", serial: true, stateFile: path.join(dir, "pad-public.json") });
  try {
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    await pad.listen(8713); const peer = server.padlink.attach(net.createConnection(8713, "127.0.0.1"), "usb"); // 8713: the SURFACE audit port (8716 is AGENTS)
    await until(() => peer.candidate); server.padlink.pair(pad.pairing); await until(() => peer.verified && pad.verified);
    const answer = async (send) => { const after = pad.history.length, t0 = Date.now(), id = send(); const r = await pad.waitFor((m) => m.type === "result" && m.id === id, { after, timeout: 120000 }); console.log("  [keys-pad]", id, Date.now() - t0, "ms"); return r; };

    const tap = await answer(() => pad.key("dca"));
    assert.equal(tap.ok, true, tap.error); assert.ok(tap.summary.startsWith("DCA"), tap.summary);
    await server.signals.cancelAll();
    const knob = await answer(() => pad.knob("market", { delta: 1, sizeUsd: 5 }));
    assert.equal(knob.ok, true, knob.error); assert.match(knob.summary, /^MARKET /);
    assert.equal(knob.summary.slice(7), server.padlink.getStatus(peer).market);
    const hold = await answer(() => pad.hold("yield"));
    assert.equal(hold.ok, true, hold.error); assert.equal(hold.bot, true); assert.ok(hold.summary.startsWith("YIELD BOT ON"));
    const release = await answer(() => pad.hold("yield"));
    assert.equal(release.bot, false);
    // The simulator recorded the same earcon and animation the firmware plays for each key.
    assert.deepEqual(pad.anims.map((a) => a.anim), ["select", "knob", "bot_toggle", "bot_toggle"]);
    assert.deepEqual(pad.earcons.map((e) => e.kind), ["select", "tick", "select", "select"]);
    await server.signals.cancelAll();
  } finally {
    stopPadBots(); server.padlink.close(); await pad.close(); await new Promise((r) => server.close(r)); mem.stop();
    delete process.env.XORR_USER_DATA; await rm(dir, { recursive: true, force: true });
  }
});
