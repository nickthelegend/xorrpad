// MIT · Copyright (c) 2026 Nivesh Gajengi
/** An agent call (pad-keys.mjs agentCall) names who raised it and why, so "Take this trade?" shows them: the signal's
 * `source` and `reason` are what padlink.signal() sends through signalSource()/signalReason() (padlink-repair covers
 * the frame). The agents' signals here come from agents.mjs evaluate() on the market numbers given. */
import test from "node:test";
import assert from "node:assert/strict";
import { callLabel, CALL_ORDER } from "../main/pad-keys.mjs";
import { evaluate } from "../main/agents.mjs";
import { signalSource, signalReason } from "../main/pad-headline.mjs";

test("agent calls carry a badge-sized source and the agent's own reason on one line", () => {
  const market = { prices: { SOL: 142.1 }, change24hPct: { SOL: 3.14 } };
  const sig = evaluate("momentum", market, { positions: [] }, { symbol: "SOL", sizeUsd: 10 });
  assert.equal(sig.agent, "momentum");
  const label = callLabel(sig), signal = { ...sig, manualConfirmation: true, ...label };
  assert.deepEqual(label, { source: "Momentum call", reason: "+3.1% over 24h" });
  // What the pad receives for this signal: the badge and the Why row.
  assert.equal(signalSource(signal), "Momentum call");
  assert.equal(signalReason(signal), "+3.1% over 24h");
  for (const agent of CALL_ORDER) assert.ok(callLabel({ agent, side: "BUY", symbol: "SOL" }).source.length <= 15, agent);
  assert.equal(callLabel({ agent: "dca", side: "BUY", symbol: "SOL", reason: "recurring buy\n every 24h " }).reason, "recurring buy every 24h");
  assert.deepEqual(callLabel({ agent: "risk", side: "SELL", symbol: "JUP@JUPyiw" }), { source: "Risk call", reason: "Risk sees a sell setup on JUP" });
  assert.equal(callLabel(sig, "XOR Live").source, "XOR Live", "a caller's display name is kept");
  assert.equal(callLabel(sig, "agent-call").source, "Momentum call", "an internal id is not shown");
  assert.equal(callLabel({ agent: "rebalance", side: "SELL", symbol: "SOL", reason: "x".repeat(300) }).reason.length, 160);
});
