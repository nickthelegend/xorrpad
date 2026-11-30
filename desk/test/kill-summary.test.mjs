// MIT · Copyright (c) 2026 Nivesh Gajengi
/** KILL's FLATTEN ALL screen leads with what KILL stopped on the desk; venue setup notes follow it. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { killSummary, PanicFlatten } from "../main/panic-flatten.mjs";

test("killSummary counts desk and pad bots, rules and hires, and fits the pad's field", () => {
  assert.equal(killSummary({ bots: 1, rules: 1, hires: 1 }, ["momentum"]), "STOPPED: SCHEDULER, AUTOPILOT, 2 BOTS, 1 RULE, 1 HIRE");
  assert.equal(killSummary({}, []), "STOPPED: SCHEDULER, AUTOPILOT, 0 BOTS, 0 RULES, 0 HIRES");
  assert.ok(killSummary({ bots: 999999, rules: 999999, hires: 999999 }).length <= 96);
});

test("the flatten plan record carries the summary beside the venue setup message", async () => {
  const published = [];
  const f = new PanicFlatten({
    inventory: async () => ({ legs: [], messages: ["Phoenix: Setup required: PHOENIX_AUTHORITY"] }),
    killed: () => true, publish: (_d, r) => published.push(r), stopped: () => "STOPPED: SCHEDULER, AUTOPILOT, 1 BOT, 1 RULE, 1 HIRE",
  });
  const record = await f.begin("pad-1");
  assert.equal(record.stopped, "STOPPED: SCHEDULER, AUTOPILOT, 1 BOT, 1 RULE, 1 HIRE");
  assert.match(record.message, /PHOENIX_AUTHORITY/);
  assert.ok(published.every(r => r.stopped === record.stopped), "every emitted state leads with it");
  const quiet = await new PanicFlatten({ inventory: async () => ({ legs: [], messages: [] }), killed: () => true }).begin("pad-2");
  assert.equal(quiet.stopped, undefined);
});
