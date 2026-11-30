// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The pad speaks a sentence or two: Haiku's longer answers ran past Chatterbox's 1,200-character limit (HTTP 413). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spokenAnswer } from "../main/voice.mjs";

test("spoken answers drop markdown, keep whole sentences and fit the pad", () => {
  const long = "**SOL** is at $71.30, up 0.9% today.\n\n- It held $70 overnight. " + "More detail follows here. ".repeat(60);
  const s = spokenAnswer(long);
  assert.ok(s.length <= 320, s.length);
  assert.ok(s.startsWith("SOL is at $71.30, up 0.9% today. It held $70 overnight."), s);
  assert.match(s, /[.!?]$/);
  assert.doesNotMatch(s, /\*\*|\n|^- /m);
  assert.equal(spokenAnswer("Short and fine."), "Short and fine.");
  assert.equal(spokenAnswer("SOL is at $71.24283119011149 and BONK at $0.0000020341."), "SOL is at $71.24 and BONK at $0.00000203.");
  const run = spokenAnswer("x".repeat(500));
  assert.ok(run.length <= 320 && run.endsWith("…"));
});
