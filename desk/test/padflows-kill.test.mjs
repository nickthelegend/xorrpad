// MIT · Copyright (c) 2026 Nivesh Gajengi
/** PADFLOWS (Dec 16): KILL drops a trade held for a spoken yes. Before, the held call outlived KILL for up to 60 s,
 * so a fast re-arm and a YES could run a trade asked for before KILL. Real desk on loopback, real memory; the held
 * call's runner records whether it ever ran. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Memory } from "../main/memory.mjs";
import { Credentials } from "../main/credentials.mjs";

process.env.PAD_TOKEN = "padflows-kill";
const { createServer, state } = await import("../main/server.mjs");
const headers = { authorization: "Bearer padflows-kill", "content-type": "application/json" };

test("KILL drops a voice-held trade; YES after re-arm finds nothing waiting", { timeout: 30000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "xorr-padflows-kill-"));
  process.env.XORR_USER_DATA = dir;
  const mem = new Memory({ db: path.join(dir, "memory.db") });
  const server = createServer(mem, { credentials: new Credentials({ dir, configDir: dir }) });
  try {
    await new Promise((r, j) => { server.once("error", j); server.listen(8712, "127.0.0.1", r); });
    const key = async (id) => (await fetch("http://127.0.0.1:8712/key", { method: "POST", headers, body: JSON.stringify({ id }) })).json();
    state.armed = true; state.pending = null;
    let ran = 0;
    const held = await server.voiceConfirm.hold("propose_trade", { kind: "spot", market: "SOL", side: "buy", size: 30, reason: "padflows kill" },
      async () => { ran++; return { awaitingPadYes: true }; }, { device: "desk", priceUsd: 80 });
    assert.equal(held.held, true);
    assert.ok(server.voiceConfirm.pending());
    const killed = await key("kill");
    assert.equal(killed.armed, false);
    assert.equal(server.voiceConfirm.pending(), null, "KILL dropped the held trade");
    state.armed = true;                       // re-armed (the pad's held YES is covered in padflows.fork)
    const yes = await key("yes");
    assert.notEqual(yes.confirmed, held.confirmId);
    assert.equal(ran, 0, "the pre-KILL trade never ran");
  } finally {
    server.padlink.close(); server.signals.close();
    await new Promise((r) => server.close(r)); mem.stop();
    await rm(dir, { recursive: true, force: true });
    delete process.env.XORR_USER_DATA;
  }
});
