import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AgentDesk } from "../main/agent-desk.mjs";
import { GrantDesk } from "../main/grant-desk.mjs";
import { hardwareAction } from "../main/pad-hardware.mjs";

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
