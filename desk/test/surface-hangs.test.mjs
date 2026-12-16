// MIT · Copyright (c) 2026 Nivesh Gajengi
/** SURFACE (Dec 16) route sweep findings, fixed:
 *  1. POST /guest/passes/revoke with an unknown id threw past the server: the request never answered (45 s+).
 *     It now answers 404; a bad new pass answers 400.
 *  2. GET /pad/price-alerts to a pad that does not answer held the pad's session slot, and with it every signature,
 *     for 120 s, then said "pad signing timed out". It now gives up after 15 s with an honest message and frees the slot.
 * Real createServer on an ephemeral loopback port; the encrypted v2 pad simulator (which has no price-alerts handler)
 * paired over TCP on 8713. No external API. */
import { test } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import path from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, rm } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { PadSimulatorV2 } from "../../tools/padsim/v2.mjs";

const dir = await mkdtemp(path.join(tmpdir(), "xorr-surface-hangs-"));
process.env.XORR_USER_DATA = dir;
process.env.PAD_TOKEN = "surface-hangs";
for (const k of ["XORR_BRAIN_URL", "XORR_CALLS", "XORR_STT", "XORR_TTS"]) delete process.env[k];
const { Memory } = await import("../main/memory.mjs");
const { createServer } = await import("../main/server.mjs");
const { Credentials } = await import("../main/credentials.mjs");
const headers = { authorization: "Bearer surface-hangs", "content-type": "application/json" };

test("guest pass owner routes and pad price alerts always answer", { timeout: 60000 }, async (t) => {
  const mem = new Memory({ db: path.join(dir, "memory.db") });
  await mem.ping();
  const server = createServer(mem, { credentials: new Credentials({ dir, configDir: dir }) });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (p, body, method = body === undefined ? "GET" : "POST") => {
    const r = await fetch(base + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000) });
    return { status: r.status, body: await r.json() };
  };
  const pad = new PadSimulatorV2({ device: "surface-hangs-pad", code: "771204" });
  await pad.listen(8713);
  try {
    await t.test("revoking an unknown guest pass is 404, a bad pass is 400, and both answer at once", async () => {
      const started = Date.now();
      assert.deepEqual(await call("/guest/passes/revoke", {}), { status: 404, body: { error: "no such guest pass" } });
      assert.deepEqual(await call("/guest/passes/revoke", { id: "nope" }), { status: 404, body: { error: "no such guest pass" } });
      const bad = await call("/guest/passes", { capUsd: -1 });
      assert.equal(bad.status, 400);
      assert.match(bad.body.error, /per-trade cap/);
      assert.ok(Date.now() - started < 3000);
      const made = await call("/guest/passes", { capUsd: 2, totalUsd: 4, minutes: 30 });
      assert.equal(made.status, 200);
      assert.equal((await call("/guest/passes/revoke", { id: made.body.id })).body.revoked, true);
    });

    await t.test("a pad that never answers price alerts frees its session slot after 15 s with an honest message", async () => {
      server.padlink.attach(net.createConnection(8713, "127.0.0.1"), "tcp");
      for (let i = 0; i < 500 && !server.padlink.pendingPairings.has(pad.device); i++) await delay(10);
      assert.equal((await call("/pad/pair", pad.pairing)).status, 200);
      const paired = () => pad.verified && [...server.padlink.peers].some((p) => p.device === pad.device && p.verified);
      for (let i = 0; i < 1200 && !paired(); i++) await delay(10);
      assert.ok(paired());
      const started = Date.now();
      const r = await call(`/pad/price-alerts?device=${pad.device}`);
      const took = Date.now() - started;
      assert.equal(r.status, 400);
      assert.equal(r.body.error, "the pad did not answer the price-alerts request in 15 s");
      assert.ok(took >= 14500 && took < 20000, `answered after ${took} ms`);
      const peer = [...server.padlink.peers].find((p) => p.device === pad.device);
      assert.equal(peer.sessionRequest, null, "the session slot is free again: signing is not blocked");
    });
  } finally {
    server.padlink.close();
    await new Promise((r) => server.close(r));
    await pad.close();
    mem.stop();
    await rm(dir, { recursive: true, force: true });
  }
});
