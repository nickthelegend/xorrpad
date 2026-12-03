// MIT · Copyright (c) 2026 Nivesh Gajengi
import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync, rmSync} from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

test("each agent answer draws a distinct mascot after the thinking animation", () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const dir = mkdtempSync(path.join(os.tmpdir(), "pad-frames-"));
  try {
    const portraits = new Set();
    for (const label of ["MOMENTUM", "GRID", "DCA", "RISK", "YIELD", "REBALANCE"]) {
      const out = path.join(dir, label + ".png");
      const commands = [
        {cmd: "clock", millis: 1000},
        {cmd: "record", record: {type: "status", armed: true, market: "SOL"}},
        {cmd: "anim", kind: "select", label, start: 1000},
        {cmd: "record", record: {type: "result", ok: true, summary: "No open position", headline: "No open position"}},
        {cmd: "clock", millis: 1800}, {cmd: "render", out, scale: 1}
      ];
      execFileSync(path.join(root, "tools/uipreview/keyframes"), [], {input: commands.map(c => JSON.stringify(c)).join("\n") + "\n"});
      // The crop ends before the key label. Text differences cannot satisfy this assertion.
      portraits.add(execFileSync("ffmpeg", ["-v", "error", "-i", out, "-vf", "crop=60:60:16:52", "-f", "hash", "-"], {encoding: "utf8"}).trim());
    }
    assert.equal(portraits.size, 6);
  } finally { rmSync(dir, {recursive: true, force: true}); }
});
