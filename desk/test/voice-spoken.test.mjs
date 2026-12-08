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

test('spoken text writes out bps and drops markdown before speech', async () => {
  const { spokenText } = await import('../main/voice.mjs');
  assert.equal(spokenText('**Imperial**: spread 0.33 bps, Phoenix 1.7bps'), 'Imperial: spread 0.33 basis points, Phoenix 1.7 basis points');
  assert.equal(spokenText('- Orca\n- Raydium'), 'Orca\nRaydium');
});
