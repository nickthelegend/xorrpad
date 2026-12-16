// MIT · Copyright (c) 2026 Nivesh Gajengi
/** SURFACE (Dec 16): secure v2 pairing through the desk's own HTTP route (POST /pad/pair, what the Link page sends),
 * with the encrypted v2 pad simulator over real loopback TCP. The desk is the real createServer on 127.0.0.1:8712 and
 * the pad listens on 8713 (SURFACE's ports). No external API is called.
 *
 * What it proves, and what it does not claim:
 *  - pairing with the code the pad shows opens an encrypted, verified session; a wrong code never does;
 *  - a pad reboot that keeps its code (the bench build's fixed XORR_BENCH_PAIR_CODE) re-pairs in place in < 2 s;
 *  - a pad reboot with a NEW code (the normal build draws a new code every boot, firmware secure.h) stays unpaired
 *    until the desk is given the new code;
 *  - a desk restart forgets pairings (padlink keeps pads' secrets in memory only), so the pad waits on the Link
 *    page's code; given it, the pad is back in one round trip. */
import { test } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import path from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, rm } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { PadSimulatorV2 } from "../../tools/padsim/v2.mjs";

const dir = await mkdtemp(path.join(tmpdir(), "xorr-surface-pair-"));
process.env.XORR_USER_DATA = dir;
process.env.PAD_TOKEN = "surface-pairing";
for (const k of ["XORR_BRAIN_URL", "XORR_CALLS", "XORR_STT", "XORR_TTS"]) delete process.env[k];
const { Memory } = await import("../main/memory.mjs");
const { createServer } = await import("../main/server.mjs");
const { Credentials } = await import("../main/credentials.mjs");

const DESK = 8712, PAD = 8713, base = `http://127.0.0.1:${DESK}`;
const headers = { authorization: "Bearer surface-pairing", "content-type": "application/json" };
const until = async (fn, ms = 5000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) return false; await delay(5); } return true; };

async function desk() {
  const mem = new Memory({ db: path.join(dir, "memory.db") });
  await mem.ping();
  const server = createServer(mem, { credentials: new Credentials({ dir, configDir: dir }) });
  await new Promise((r, j) => { server.once("error", j); server.listen(DESK, "127.0.0.1", r); });
  return { server, mem, async stop() { server.padlink.close(); await new Promise((r) => server.close(r)); mem.stop(); } };
}
const peerOf = (server, device) => [...server.padlink.peers].find((p) => p.device === device || p.candidate?.device === device);
const verified = (server, pad) => !!peerOf(server, pad.device)?.verified && pad.verified;
const pairHttp = async (body, auth = headers) => {
  const r = await fetch(base + "/pad/pair", { method: "POST", headers: auth, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
function connect(server) {
  const socket = net.createConnection(PAD, "127.0.0.1");
  server.padlink.attach(socket, "tcp");
  return socket;
}

test("v2 pairing via POST /pad/pair: right code opens the session, wrong code never does; reboots and desk restarts", { timeout: 60000 }, async (t) => {
  const pad = new PadSimulatorV2({ device: "surface-pad", code: "482913", fragmentBytes: 53 });
  const errors = [];
  pad.on("protocol_error", (e) => errors.push(e.message));
  await pad.listen(PAD);
  let d = await desk();
  try {
    connect(d.server);
    assert.ok(await until(() => d.server.padlink.pendingPairings.has(pad.device)), "the pad's hello reaches the desk");
    // The Link page lists the pending pad by its public identity only: no code ever travels from the pad to the desk.
    const link = await (await fetch(base + "/desk/link", { headers })).json();
    const listed = link.pairing.find((p) => p.device === pad.device);
    assert.deepEqual(Object.keys(listed).sort(), ["device", "pk", "xpk"]);
    assert.ok(!JSON.stringify(link).includes(pad.code), "the pad's code is not in the desk's link snapshot");

    await t.test("auth: /pad/pair needs the pad token", async () => {
      assert.equal((await pairHttp(pad.pairing, { "content-type": "application/json" })).status, 401);
      assert.equal((await pairHttp(pad.pairing, { ...headers, authorization: "Bearer wrong" })).status, 401);
    });

    await t.test("a malformed or foreign pairing is refused with the reason", async () => {
      for (const bad of [{ ...pad.pairing, code: "12345" }, { ...pad.pairing, code: "abcdef" }, { ...pad.pairing, pk: "00".repeat(32) }, { ...pad.pairing, device: "not-here" }]) {
        const r = await pairHttp(bad);
        assert.equal(r.status, 400, JSON.stringify(bad));
        assert.equal(r.body.error, "scan device QR and enter its current code");
      }
    });

    await t.test("a wrong six-digit code never verifies the session", async () => {
      const r = await pairHttp({ ...pad.pairing, code: "000111" });
      assert.equal(r.status, 200); // the desk cannot know the code: it pins it and tries the handshake
      assert.equal(await until(() => verified(d.server, pad), 2500), false, "wrong code: no verified session");
      assert.equal(pad.verified, false);
      assert.ok(!(await (await fetch(base + "/desk/link", { headers })).json()).devices.some((x) => x.device === pad.device && x.secure));
    });

    await t.test("the code the pad shows pairs it, and the desk's first frames arrive encrypted", async () => {
      // The wrong-code handshake may still be inside its 10 s window: the pad's next hello starts over.
      const n = pad.history.length;
      assert.equal((await pairHttp(pad.pairing)).status, 200);
      // A pad still holding the wrong-code offer pairs on its next fresh hello (1 s on the firmware, 5 s on the simulator).
      if (!(await until(() => verified(d.server, pad), 1500))) pad.reboot();
      assert.ok(await until(() => verified(d.server, pad), 12000), "paired with the right code");
      await pad.waitFor((m) => m.type === "keymap", { after: n, timeout: 5000 });
      const snap = await (await fetch(base + "/desk/link", { headers })).json();
      const dev = snap.devices.find((x) => x.device === pad.device);
      assert.equal(dev.secure, true);
      assert.equal(dev.devicePublicKey, pad.pairing.pk);
    });

    await t.test("pad reboot, same code (bench build): re-pairs in place in < 2 s", async () => {
      const t0 = Date.now();
      pad.reboot();
      assert.ok(await until(() => verified(d.server, pad), 2000), "re-paired");
      t.diagnostic(`re-paired in ${Date.now() - t0} ms`);
    });

    await t.test("pad reboot with a NEW code (normal build): stays unpaired until the desk has the new code", async () => {
      pad.code = "771204";
      pad.reboot();
      assert.equal(await until(() => verified(d.server, pad), 3000), false, "the old pinned code cannot open the new session");
      const t0 = Date.now();
      assert.equal((await pairHttp(pad.pairing)).status, 200);
      if (!(await until(() => verified(d.server, pad), 1500))) pad.reboot();
      assert.ok(await until(() => verified(d.server, pad), 12000), "paired again with the new code");
      t.diagnostic(`re-paired ${Date.now() - t0} ms after the new code was entered`);
    });

    await t.test("desk restart: the pad waits for its code on the Link page, then pairs in one round trip", async () => {
      await d.stop();
      d = await desk();
      connect(d.server);
      assert.ok(await until(() => d.server.padlink.pendingPairings.has(pad.device), 7000), "the pad says hello to the new desk");
      assert.equal(await until(() => verified(d.server, pad), 1500), false, "a restarted desk has no pinned pairing");
      const t0 = Date.now();
      assert.equal((await pairHttp(pad.pairing)).status, 200);
      assert.ok(await until(() => verified(d.server, pad), 2000), "paired");
      t.diagnostic(`paired ${Date.now() - t0} ms after the code was entered`);
    });
    // The wrong-code sessions fail authentication on the pad (that is the refusal), an offer made before a reboot is
    // refused as stale, and a frame reaching an unpaired pad is refused with "pairing required" (the firmware answers
    // that with a fresh hello, secure.h), and stopping the desk resets the pad's socket; nothing else may go wrong.
    assert.deepEqual(errors.filter((e) => !/unable to authenticate data|^stale pairing offer$|^pairing required$|^(read ECONNRESET|write EPIPE)$/i.test(e)), [], "no unexpected pad protocol errors");
  } finally {
    await d.stop().catch(() => {});
    await pad.close().catch(() => {});
    await rm(dir, { recursive: true, force: true });
  }
});
