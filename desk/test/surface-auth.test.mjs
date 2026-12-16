// MIT · Copyright (c) 2026 Nivesh Gajengi
/** SURFACE (Dec 16): the two auth holes the route sweep found, closed.
 *  1. /setup answers without the pad token and its POST returns the token in force. A page that rebinds its DNS name to
 *     127.0.0.1 reached it from this machine with a matching Origin. It now needs a loopback Host as well.
 *  2. The Electron desk fell back to the well-known token "xorrpad-dev" on a backend bound to 0.0.0.0. It now saves a
 *     random token (padToken in credentials.mjs).
 * Real HTTP on an ephemeral loopback port; no external API. */
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, rm, readFile } from "node:fs/promises";

const dir = await mkdtemp(path.join(tmpdir(), "xorr-surface-auth-"));
process.env.XORR_USER_DATA = dir;
process.env.PAD_TOKEN = "surface-auth-token";
for (const k of ["XORR_BRAIN_URL", "XORR_CALLS"]) delete process.env[k];
const { Memory } = await import("../main/memory.mjs");
const { createServer } = await import("../main/server.mjs");
const { Credentials, padToken } = await import("../main/credentials.mjs");

// fetch() cannot set Host; a raw request can, exactly as a rebound browser page would send it.
function raw(port, { method = "GET", host, origin, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: "/setup", method,
      headers: { host, ...(origin ? { origin } : {}), ...(body ? { "content-type": "application/json" } : {}) } }, (res) => {
      let text = ""; res.on("data", (c) => (text += c)); res.on("end", () => resolve({ status: res.statusCode, text }));
    });
    req.on("error", reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

test("/setup refuses a DNS-rebound Host and never hands it the pad token", async () => {
  const mem = new Memory({ db: path.join(dir, "memory.db") });
  await mem.ping();
  const server = createServer(mem, { credentials: new Credentials({ dir, configDir: dir }) });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  try {
    for (const host of [`127.0.0.1:${port}`, `localhost:${port}`])
      assert.equal((await raw(port, { host })).status, 200, `GET /setup at ${host}`);
    for (const host of [`evil.example:${port}`, `127.0.0.1.evil.example:${port}`, `192.168.1.9:${port}`]) {
      const get = await raw(port, { host });
      assert.equal(get.status, 403, `GET /setup at ${host}`);
      const post = await raw(port, { method: "POST", host, origin: `http://${host}`, body: { token: "attacker-chosen" } });
      assert.equal(post.status, 403, `POST /setup at ${host}`);
      assert.ok(!post.text.includes("surface-auth-token"), "the pad token never reaches a rebound page");
    }
    // A page on another local origin is still refused by the Origin check.
    const cross = await raw(port, { method: "POST", host: `127.0.0.1:${port}`, origin: "http://localhost:3000", body: { token: "x" } });
    assert.equal(cross.status, 403);
    assert.ok(!cross.text.includes("surface-auth-token"));
  } finally {
    server.padlink.close();
    await new Promise((r) => server.close(r));
    mem.stop();
  }
});

test("the Electron desk never falls back to a shared default pad token", async () => {
  const creds = new Credentials({ dir, configDir: dir });
  assert.deepEqual(await padToken(creds, { PAD_TOKEN: "from-env" }), { token: "from-env", source: "env", persisted: false });
  const a = await padToken(creds, {}), b = await padToken(creds, {});
  assert.match(a.token, /^[0-9a-f]{32}$/);
  assert.notEqual(a.token, b.token, "a fresh random token, not a constant");
  // Outside Electron there is no safeStorage: the token lives for this run only, and says so.
  assert.equal(a.persisted, false);
  assert.equal(a.error, "Setup required: Electron safeStorage encryption");
  const electron = await readFile(new URL("../main/electron.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(electron, /xorrpad-dev/);
  assert.match(electron, /padToken\(credentials\)/);
});

test.after(() => rm(dir, { recursive: true, force: true }));
