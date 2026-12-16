// MIT · Copyright (c) 2026 Nivesh Gajengi
/** SURFACE audit follow-up (Dec 16): a caller's mistake is a 400 and a missing setting is a 503 "Setup required", never
 * a 502 or 409 that reads like an upstream failure. In process, no network, no keys. */
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, rm } from "node:fs/promises";

const dir = await mkdtemp(path.join(tmpdir(), "xorr-route-status-"));
process.env.XORR_USER_DATA = dir;
process.env.PAD_TOKEN = "route-status";
delete process.env.XOR_LIVE_URL;
const { Memory } = await import("../main/memory.mjs");
const { createServer } = await import("../main/server.mjs");
const { Credentials } = await import("../main/credentials.mjs");

test("bad requests answer 400 and a missing XOR Live answers 503 Setup required", { timeout: 60000 }, async () => {
  const mem = new Memory({ db: path.join(dir, "memory.db") });
  await mem.ping();
  const server = createServer(mem, { credentials: new Credentials({ dir, configDir: dir }) });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const call = async (method, route, body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}${route}`, { method,
      headers: { authorization: "Bearer route-status", "content-type": "application/json" }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  try {
    const tool = await call("POST", "/grant/tool", { name: "no_such_tool", arguments: {} });
    assert.equal(tool.status, 400, JSON.stringify(tool.body));
    for (const order of [{}, { wallet: "x", market: "SOL" }, { wallet: "x", market: "SOL", side: "up" }]) {
      const r = await call("POST", "/imperial/order", order);
      assert.equal(r.status, 400, JSON.stringify(r.body));
      assert.match(r.body.error, /^Imperial order: /);
    }
    for (const [method, route] of [["POST", "/longtail/xor"], ["GET", "/longtail/xor/live"]]) {
      const r = await call(method, route, method === "POST" ? {} : undefined);
      assert.equal(r.status, 503);
      assert.equal(r.body.status, "Setup required");
      assert.match(r.body.error, /^Setup required: XOR_LIVE_URL/);
    }
  } finally {
    server.padlink.close();
    await new Promise((r) => server.close(r));
    mem.stop();
    await rm(dir, { recursive: true, force: true });
  }
});
