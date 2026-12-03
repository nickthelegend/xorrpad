// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The pad link waits for a spoken answer at least as long as Chatterbox may take to render it. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { voiceDeadlineMs } from "../main/padlink.mjs";

test("the /voice deadline outlasts the Chatterbox deadline it waits on", () => {
  const before = process.env.CHATTERBOX_TIMEOUT_MS;
  try {
    delete process.env.CHATTERBOX_TIMEOUT_MS;
    assert.equal(voiceDeadlineMs(), 180_000);
    assert.ok(voiceDeadlineMs() > 65_000, "longer than the flat 65 s that cut answers off");
    process.env.CHATTERBOX_TIMEOUT_MS = "600000";
    assert.equal(voiceDeadlineMs(), 660_000);
  } finally {
    if (before === undefined) delete process.env.CHATTERBOX_TIMEOUT_MS; else process.env.CHATTERBOX_TIMEOUT_MS = before;
  }
});

test("a completed reply survives an unavailable speech service", async t => {
  const mode=process.env.XORR_TTS;
  process.env.XORR_TTS="chatterbox";
  t.after(() => {if (mode===undefined) delete process.env.XORR_TTS; else process.env.XORR_TTS=mode;});
  const {padSpeech} = await import("../main/voice.mjs");
  const previous = process.env.CHATTERBOX_URL;
  process.env.CHATTERBOX_URL = "http://127.0.0.1:1";
  try {
    const result = await padSpeech("No open position");
    assert.equal(result.voiceOff, "Chatterbox not running");
    assert.equal(result.pcm.length, 0);
  } finally {
    if (previous === undefined) delete process.env.CHATTERBOX_URL;
    else process.env.CHATTERBOX_URL = previous;
  }
});
