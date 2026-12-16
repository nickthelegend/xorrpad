// MIT · Copyright (c) 2026 Nivesh Gajengi
/** PADFLOWS (Dec 16): what the real pad did on Dec 15 over USB, replayed through real serial PTYs (CRC frames).
 *  - A pad that reboots or resets its link mid-session announces itself again on a session the desk still thinks is
 *    verified. The desk re-pairs it in place, on the same transport, within 2 s (was: a wrapper dropped the port and
 *    the pad waited for its next 5 s hello; every gap showed "Desk offline · Nothing will execute").
 *  - A replayed or foreign hello cannot tear a live session down.
 *  - A signing request in flight is refused, never left waiting on keys that no longer exist.
 *  - The CALL page's pad_view is accepted, and a telemetry refusal is never echoed onto the pad's screen.
 *  - ✓ / ✗ with no decision on screen: "nothing pending", or the trade held for a spoken yes.
 *  - A YES the desk refused (tilt guard) or that expired answers ok:false with the reason, never a silent ok. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { PadLink } from "../main/padlink.mjs";
import { wire, rawPublic, keypair } from "../main/pad-v2.mjs";
import { PadSimulatorV2 } from "../../tools/padsim/v2.mjs";

const until = async (fn, ms = 10000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw Error("condition timeout"); await delay(5); } };

async function lab(fn) {
  const dir = await mkdtemp(path.join(tmpdir(), "xorr-repair-"));
  const link = new PadLink({ dir });
  const { SerialPort } = await import("serialport");
  const bridge = spawn("python3", [fileURLToPath(new URL("../../tools/padsim/pty_bridge.py", import.meta.url))]);
  const [line] = await Promise.race([once(bridge.stdout, "data"), once(bridge, "close").then(([c]) => { throw Error("PTY helper exited " + c); })]);
  const [first, second] = JSON.parse(line.toString());
  const padPort = new SerialPort({ path: first, baudRate: 115200 }), deskPort = new SerialPort({ path: second, baudRate: 115200 });
  const pad = new PadSimulatorV2({ device: "repair-pad", serial: true, fragmentBytes: 61 });
  const errors = [];
  pad.on("protocol_error", (e) => errors.push(e.message));
  try {
    pad.attach(padPort);
    const peer = link.attach(deskPort, "usb");
    await until(() => link.pendingPairings.has(pad.device));
    link.pair(pad.pairing);
    await until(() => peer.verified && pad.verified && !peer.secure.pending.size);
    await fn({ link, pad, peer, errors });
  } finally {
    link.close();
    await pad.close().catch(() => {});
    if (deskPort.isOpen) await new Promise((r) => deskPort.close(r));
    if (bridge.exitCode === null) { const closed = once(bridge, "close"); bridge.kill("SIGTERM"); await closed; }
    await rm(dir, { recursive: true, force: true });
  }
}

test("a pad reboot mid-session re-pairs on the same USB transport within 2 s", { timeout: 30000 }, () => lab(async ({ link, pad, peer, errors }) => {
  const before = peer.secure, diagnostics = [];
  link.on("diagnostic", (d) => diagnostics.push(d));
  const n = pad.history.length, t0 = Date.now();
  pad.reboot();
  await until(() => peer.verified && pad.verified && peer.secure && peer.secure !== before, 2000);
  const ms = Date.now() - t0;
  assert.ok(ms < 2000, `re-paired in ${ms} ms`);
  assert.ok(link.peers.has(peer), "the same USB peer: the port was never dropped");
  assert.notDeepEqual(peer.secure.tx, before.tx, "fresh session keys");
  await pad.waitFor((m) => m.type === "status", { after: n, timeout: 6000 });
  for (const type of ["ready", "keymap", "config"]) assert.ok(pad.history.slice(n).some((m) => m.type === type), `${type} after re-pair`);
  assert.match(diagnostics.join("\n"), /restarted its usb session/);
  assert.deepEqual(errors, []);
  // The link is live again: a key goes through the new session and comes back answered.
  const id = pad.key("momentum");
  const answer = await pad.waitFor((m) => m.type === "result" && m.id === id, { timeout: 6000 });
  assert.equal(typeof answer.ok, "boolean");
}));

test("a replayed or foreign hello leaves the live session alone", { timeout: 30000 }, () => lab(async ({ link, pad, peer }) => {
  const live = peer.secure;
  const hello = (over) => peer.lines.feed(wire({ v: 2, type: "hello", device: pad.device, fw: "2.0.0", pk: rawPublic(pad.identity.publicKey),
    xpk: rawPublic(pad.exchange.publicKey), nonce: peer.candidate.nonce, ...over }, true));
  hello({});                                                      // the hello that opened this session, replayed
  hello({ pk: rawPublic(keypair("ed25519").publicKey), nonce: "ab".repeat(32) }); // another identity on the wire
  await delay(300);
  assert.equal(peer.secure, live);
  assert.equal(peer.verified, true);
  const id = pad.key("grid");
  assert.equal(typeof (await pad.waitFor((m) => m.type === "result" && m.id === id, { timeout: 6000 })).ok, "boolean");
}));

test("a signing request in flight is refused when the pad restarts", { timeout: 30000 }, () => lab(async ({ link, pad, peer }) => {
  const waiting = link.waitSession(peer, { type: "session_state", requestId: "dec15" }, () => {});
  pad.reboot();
  await assert.rejects(waiting, /pad restarted during signing/);
  await until(() => peer.verified && pad.verified, 2000);
  assert.equal(peer.sessionRequest, null);
}));

test("the CALL page's view is mirrored and a telemetry refusal never lands on the pad", { timeout: 30000 }, () => lab(async ({ link, pad, peer }) => {
  const diagnostics = [];
  link.on("diagnostic", (d) => diagnostics.push(d));
  pad.send({ type: "pad_view", screen: "call", selected: 0, millis: 1000 });
  await until(() => peer.view?.screen === "call");
  const n = pad.history.length;
  pad.send({ type: "pad_view", screen: "not-a-screen", selected: 0, millis: 1001 });
  await until(() => diagnostics.some((d) => /pad_view .*invalid pad view/.test(d)));
  await delay(200);
  assert.equal(pad.history.slice(n).filter((m) => m.type === "result").length, 0, "no error label on the pad");
  assert.equal(peer.view.screen, "call");
}));

test("YES and NO with no decision on screen: nothing pending, or the held voice trade", { timeout: 30000 }, () => lab(async ({ link, pad }) => {
  let id = pad.bareKey("yes");
  let r = await pad.waitFor((m) => m.type === "result" && m.id === id, { timeout: 6000 });
  assert.equal(r.ok, false);
  assert.equal(r.error, "nothing pending");
  assert.equal(r.headline, "Nothing waiting");
  const asked = [];
  link.answerHeld = async (action, device) => { asked.push([action, device]); return action === "yes" ? { ok: true, reply: "Confirmed. Buy $30 of SOL is on the pad. Hold YES to sign it.", headline: "Confirmed" } : null; };
  id = pad.bareKey("yes");
  r = await pad.waitFor((m) => m.type === "result" && m.id === id, { timeout: 6000 });
  assert.equal(r.ok, true);
  assert.equal(r.headline, "Confirmed");
  id = pad.bareKey("no");
  r = await pad.waitFor((m) => m.type === "result" && m.id === id, { timeout: 6000 });
  assert.equal(r.error, "nothing pending");
  assert.deepEqual(asked, [["yes", pad.device], ["no", pad.device]]);
  // A killed pad never reaches a held trade, and its refusal answers the key it pressed (id + headline).
  link.killed.add(pad.device);
  for (const action of ["yes", "no"]) {
    id = pad.bareKey(action);
    r = await pad.waitFor((m) => m.type === "result" && m.id === id, { timeout: 6000 });
    assert.equal(r.ok, false); assert.equal(r.error, "Killed: re-arm on the pad to trade"); assert.equal(r.headline, "Killed: re-arm first");
  }
  assert.equal(asked.length, 2);
  link.killed.delete(pad.device);
  // A press naming a decision the pad never displayed still needs the trusted display check.
  id = pad.device + ":" + ++pad.seq;
  pad.send({ type: "key", id, action: "yes", edge: "down", signalId: "never-shown", fingerprint: "x", heldMs: 900 });
  r = await pad.waitFor((m) => m.type === "result" && m.id === id, { timeout: 6000 });
  assert.match(r.error, /trusted display confirmation required/);
}));

test("a YES the desk did not take (tilt guard, expiry) never reads as done on the pad", { timeout: 30000 }, () => lab(async ({ link, pad, peer }) => {
  const answers = [{ state: "refused", proposal: { verdict: { why: ["Tilt guard: 1 trades in the last hour — 00:52 left on the pad"] } } },
    { state: "expired" }, { state: "accepted", execution: { ok: true } }];
  link.acceptOnPad = async () => answers.shift();
  const yes = async () => {
    peer.displayed = { id: "sig-1", fingerprint: "fp-1", size: 2 };
    const id = pad.device + ":" + ++pad.seq;
    pad.send({ type: "key", id, action: "yes", edge: "down", signalId: "sig-1", fingerprint: "fp-1", heldMs: 900 });
    return pad.waitFor((m) => m.type === "result" && m.id === id, { timeout: 6000 });
  };
  let r = await yes();
  assert.equal(r.ok, false); assert.match(r.error, /^Tilt guard: 1 trades/); assert.equal(r.headline, "Tilt guard: cooling down");
  r = await yes();
  assert.equal(r.ok, false); assert.equal(r.error, "Decision expired"); assert.equal(r.headline, "Decision expired");
  r = await yes();
  assert.equal(r.ok, true);
}));

test("a decision names who raised it and why; an automatic trade reaches the pad as a notice", { timeout: 30000 }, () => lab(async ({ link, pad, peer, errors }) => {
  const entry = (signal, id) => ({ id, state: "awaiting", expiresAt: Date.now() + 60000,
    proposal: { signal: { side: "BUY", symbol: "SOL", price: 80, feeUsd: 0.01, venue: "meteora", ...signal },
      verdict: { sizeUsd: 2, why: ["inside the $40 trade limit"], autoAccept: false },
      routing: { best: { venue: "meteora", effectivePrice: 80, fees: { usd: 0.01 } } } } });
  let n = pad.history.length;
  link.signal(peer, entry({ agent: "momentum", reason: "SOL +3.1% over 24h broke the +2% trigger" }, "sig-momentum"));
  let shown = await pad.waitFor((m) => m.type === "signal" && m.signalId === "sig-momentum", { after: n, timeout: 6000 });
  assert.equal(shown.source, "Momentum");
  assert.equal(shown.reason, "SOL +3.1% over 24h broke the +2% trigger");
  assert.equal(shown.why, "inside the $40 trade limit");          // the gate's line stays for older firmware
  n = pad.history.length;
  link.signal(peer, entry({ agent: "momentum", reason: "buy pressed on the pad" }, "sig-pad"));
  shown = await pad.waitFor((m) => m.type === "signal" && m.signalId === "sig-pad", { after: n, timeout: 6000 });
  assert.equal(shown.source, "You", "BUY on the pad carries the baton's agent but is the owner's own trade");
  n = pad.history.length;
  link.signal(peer, entry({ agent: "autopilot", source: "session-autopilot", reason: "rule: buy SOL under $78" }, "sig-auto"));
  shown = await pad.waitFor((m) => m.type === "signal" && m.signalId === "sig-auto", { after: n, timeout: 6000 });
  assert.equal(shown.source, "Autopilot");

  n = pad.history.length;
  assert.equal(link.autoTrade({ signalId: "auto-1", state: "executed", side: "buy", symbol: "SOL", sizeUsd: 5, venue: "meteora",
    source: "session-autopilot", reason: "rule: buy SOL under $78" }), 1);
  let note = await pad.waitFor((m) => m.type === "auto_trade", { after: n, timeout: 6000 });
  assert.deepEqual({ ...note }, { type: "auto_trade", signalId: "auto-1", state: "executed", side: "BUY", symbol: "SOL", sizeUsd: 5,
    venue: "meteora", source: "Autopilot", reason: "rule: buy SOL under $78" });
  n = pad.history.length;
  link.autoTrade({ ...entry({ agent: "dca", reason: "weekly DCA" }, "auto-2"), state: "executed", receipt: { venue: "meteora" } });
  note = await pad.waitFor((m) => m.type === "auto_trade", { after: n, timeout: 6000 });
  assert.equal(note.signalId, "auto-2"); assert.equal(note.source, "DCA"); assert.equal(note.sizeUsd, 2); assert.equal(note.reason, "weekly DCA");
  assert.throws(() => link.autoTrade({ side: "buy", symbol: "", sizeUsd: 5 }), /auto_trade needs/);
  assert.deepEqual(errors, []);
}));

test("a slow MIC answer (10 s) holds back neither pings nor key answers; a late answer after a re-pair is dropped", { timeout: 40000 }, () => lab(async ({ link, pad, peer }) => {
  const diagnostics = [];
  link.on("diagnostic", (d) => diagnostics.push(d));
  let finishing = 0, written = 0;
  const slow = (ms) => async () => ({ write: (c) => { written += c.length; }, abort: () => {}, finish: async () => { finishing++; await delay(ms); } });
  link.voiceInput = slow(10000);
  const speech = Buffer.alloc(16000, 1);                       // 0.5 s of 16 kHz PCM, Opus-encoded by the pad
  const t0 = Date.now();
  let n = pad.history.length;
  const asked = await pad.talkOpus(speech);
  await until(() => finishing === 1);
  // While the agent is still answering: the pad's ping gets the desk's status, a key gets its answer, and a second
  // question is told the desk is busy rather than queued behind the first.
  for (let i = 0; i < 3; i++) {
    const at = pad.history.length, sent = Date.now();
    pad.send({ type: "ping" });
    await pad.waitFor((m) => m.type === "status", { after: at, timeout: 1500 });
    const id = pad.bareKey("yes");
    const r = await pad.waitFor((m) => m.type === "result" && m.id === id, { after: at, timeout: 1500 });
    assert.equal(r.error, "nothing pending");
    assert.ok(Date.now() - sent < 1500, `answered in ${Date.now() - sent} ms during the voice turn`);
    await delay(1500);
  }
  const busyAt = pad.history.length, second = await pad.talkOpus(speech.subarray(0, 3200));
  const busy = await pad.waitFor((m) => m.type === "result" && m.ok === false && /still answering/.test(m.error || ""), { after: busyAt, timeout: 3000 });
  assert.equal(busy.headline, "Desk busy, try again");
  assert.notEqual(second.id, asked.id);
  assert.equal(pad.history.slice(n).some((m) => m.type === "result" && m.id === asked.id), false, "still answering");
  const done = await pad.waitFor((m) => m.type === "result" && m.id === asked.id, { after: n, timeout: 15000 });
  assert.equal(done.ok, true);
  assert.ok(Date.now() - t0 >= 10000);
  assert.ok(written > 0);
  assert.equal(peer.verified, true, "the session survived the turn");

  // The pad re-pairs while the agent is still answering: the late answer never lands on the new session.
  link.voiceInput = slow(1500);
  n = pad.history.length;
  const stale = await pad.talkOpus(speech);
  await until(() => finishing === 2);
  pad.reboot();
  await until(() => peer.verified && pad.verified && !peer.secure.pending.size);
  await delay(2000);
  assert.equal(pad.history.slice(n).some((m) => m.type === "result" && m.id === stale.id), false);
  assert.ok(diagnostics.some((d) => /late voice answer for repair-pad dropped/.test(d)), diagnostics.join(" | "));
  assert.equal(peer.voiceTurn, null);
}));
