// MIT · Copyright (c) 2026 Nivesh Gajengi
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {captureResultTimeout} from "../../tools/film/pad-take-lib.mjs";

test("a CPU microphone take waits for the configured local speech deadline", () => {
  assert.equal(captureResultTimeout("mic", 300000), 330000);
  assert.equal(captureResultTimeout("mic", NaN), 150000);
  assert.equal(captureResultTimeout("mic", 20000), 150000);
  assert.equal(captureResultTimeout("fork-keys", 300000), 150000);
});

test("the funded screen corpus includes actual disconnected, empty, filled and spoken states", async () => {
  const manifest = new URL("../../docs/screens/keys/manifest.json", import.meta.url);
  const {steps} = JSON.parse(await readFile(manifest, "utf8"));
  const states = new Map(steps.map(step => [step.still.replace(/^\d+-|\.png$/g, ""), step]));
  const labels = name => {
    const frame = states.get(name);
    assert.ok(frame?.labels?.length, "Missing rendered labels for " + name);
    return frame.labels;
  };
  assert.ok(labels("pairing").some(label => /^\d{6}$/.test(label)));
  assert.match(states.get("pairing").qrHash, /^[a-f0-9]{64}$/);
  assert.ok(labels("journal-empty").includes("No decisions yet"));
  assert.ok(labels("positions-empty").includes("No positions"));
  assert.ok(labels("journal-filled").includes("Filled"));
  assert.ok(labels("offline").includes("Desk offline"));
  for (const [suffix, silent] of [["", false], ["-voice-off", true]]) {
    const answer = states.get("mic-detail" + suffix);
    assert.equal(answer?.brain, "haiku");
    assert.ok(answer.replyText.length);
    assert.equal(Boolean(answer.voiceOff), silent);
    assert.equal(labels("mic-close" + suffix).includes("Voice off"), silent);
  }
});
