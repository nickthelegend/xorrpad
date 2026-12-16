// MIT · Copyright (c) 2026 Nivesh Gajengi
// The pad's main screen shows a key's answer in six words or fewer (the full line is its detail page).
import { test } from "node:test";
import assert from "node:assert/strict";
import { keyHeadline, keySummary, noSetupHeadline, errorHeadline, replyHeadline } from "../main/pad-keys.mjs";

import { declinedHeadline, hardwareErrorHeadline, signalSource, signalReason } from "../main/pad-headline.mjs";

test("NO identifies the declined proposal and preserves an expiry", () => {
  const proposal = {signal: {side: "SELL", symbol: "SOL"}};
  assert.equal(declinedHeadline({state: "refused", proposal}), "You declined sell SOL");
  assert.equal(declinedHeadline({state: "expired", proposal}), "Decision expired");
});

const words = (s) => s.split(" ").filter(Boolean).length;
const market = { prices: { SOL: 73.31 }, change24hPct: { SOL: 3.09 } };
const holding = { positions: { SOL: { qty: 0.08, avg_entry_usd: 73.1 } } };

test("every agent's no-setup answer has a headline of six words or fewer, from the same inputs", () => {
  for (const agent of ["momentum", "grid", "dca", "rebalance", "yield", "risk"])
    for (const brief of [{}, holding]) {
      const h = noSetupHeadline(agent, "SOL", market, brief);
      assert.ok(h && words(h) <= 6, `${agent}: ${h}`);
    }
  assert.equal(noSetupHeadline("grid", "SOL", market, holding), "SOL inside its grid");
  assert.equal(noSetupHeadline("grid", "SOL", market, {}), "No entry to ladder from");
  assert.equal(noSetupHeadline("risk", "SOL", market, holding), "No position past its stop");
  assert.equal(noSetupHeadline("momentum", "SOL", market, {}), "SOL +3.1% · no trigger");
  assert.equal(noSetupHeadline("rebalance", "SOL", market, holding), "Book inside its band");
  assert.equal(noSetupHeadline("momentum", "SOL", { prices: {} }, {}), "No quote for SOL");
});

test("key answers: evaluations, decisions, bots, SCAN, KILL, errors and replies", () => {
  const evaluation = { agent: "risk", market: "SOL", why: "no remembered position is past its 8% stop", signal: null, headline: "No position past its stop" };
  const cases = [
    ["risk", { ok: true, agent: "risk", evaluation }, "No position past its stop"],
    ["buy", { ok: true, signal: { side: "BUY", symbol: "SOL" }, verdict: { action: "EXECUTE", sizeUsd: 6 }, awaiting: "yes/no" }, "Buy SOL $6 · check"],
    ["sell", { ok: true, signal: { side: "SELL", symbol: "SOL" }, verdict: { action: "REJECT", sizeUsd: 0 } }, "Sell SOL refused"],
    ["momentum:hold", { ok: true, bot: { running: true }, evaluation }, "Momentum bot on"],
    ["base", { ok: true, scan: { markets: [{ symbol: "SOL" }, { symbol: "SPYx" }, { symbol: "QQQx", error: "x" }], signals: [] } }, "No setup in 2 markets"],
    ["base", { ok: true, scan: { markets: [], signals: [{ side: "BUY", symbol: "SOL" }] } }, "Top: Buy SOL"],
    ["kill", { ok: true, armed: false, botsStopped: ["momentum"] }, "Killed · 1 bot stopped"],
    ["market", { ok: true, market: "SPYx", class: "xstock" }, "Market SPYx"],
    ["no", { ok: true, rejected: true }, "Refused"],
    ["dca", { ok: true, agent: "dca", evaluation: { ...evaluation, signal: { side: "BUY", symbol: "SOL" } }, heldBack: "x" }, "A decision is waiting"],
    ["sell", { ok: false, error: "nothing to sell: the wallet holds no SOL" }, "Nothing to sell"],
  ];
  for (const [id, r, want] of cases) {
    const h = keyHeadline(id, r);
    assert.equal(h, want, id);
    assert.ok(words(h) <= 6, h);
    if (r.ok !== false) assert.ok(keySummary(id, r).length >= h.length - 8, "the full line stays the detail");
  }
});

test("refusals and spoken answers become six words or fewer", () => {
  assert.equal(errorHeadline("Setup required: CHATTERBOX_URL (Chatterbox did not answer)"), "Needs setup");
  assert.equal(errorHeadline("Killed: re-arm on the pad to trade"), "Killed: re-arm first");
  assert.equal(errorHeadline("something new and long that nobody planned for"), "Refused");
  assert.equal(errorHeadline("Tilt guard: 1 trades in the last hour — 00:52 left on the pad"), "Tilt guard: cooling down");
  assert.equal(errorHeadline("Decision expired"), "Decision expired");
  assert.equal(errorHeadline("nothing pending"), "Nothing waiting");
  assert.equal(replyHeadline("SOL is up 3%."), "SOL is up 3%");
  assert.equal(replyHeadline("Your bot is watching SOL, which is up 3% over the day. Nothing to do."), "Your bot is watching SOL");
  assert.equal(replyHeadline("The momentum strategy would wait for a two percent move before buying anything at all"), "The momentum strategy would wait…");
  for (const t of ["", "Hi.", "A very long answer with many words and no punctuation whatsoever in it at all"])
    assert.ok(words(replyHeadline(t)) <= 6);
});

test("MIC headlines start with the spoken answer after a greeting", () => {
  assert.equal(replyHeadline("Ser, no open positions on the desk right now."), "No open positions");
  assert.equal(replyHeadline("Sure. SOL is down today."), "SOL is down today");
  assert.equal(replyHeadline("Short answer: you don't have an open SOL position. Memory shows a fill."), "No open SOL position");
  assert.equal(replyHeadline("There are no open positions in SOL right now."), "No open SOL position");
  assert.equal(replyHeadline("Ser, no open positions on the desk right now, so there's no SOL position to grade."), "No open positions");
  assert.equal(replyHeadline("You've got no open SOL position, but you do hold ETH."), "No open SOL position");
  assert.equal(replyHeadline("SOL is up."), "SOL is up");
});

test("hardware errors put known recovery on screen and keep raw diagnostics in detail", () => {
  for(const reason of ["No grant to revoke","Select grant owner pad","Clear review refused"])
    assert.equal(hardwareErrorHeadline(reason),reason);
  for(const reason of ["Refresh prediction ticket","Refresh perp ticket","Refresh ticket"])
    assert.equal(hardwareErrorHeadline(reason),"Refresh ticket");
  assert.equal(hardwareErrorHeadline("request failed at https://provider.invalid/data"),"Action unavailable");
});

test("a refused voice trade shows its actual gate result in the headline", () => {
  const spoken = "Ser. SELL SOL. Venue unavailable. The gate refused it.";
  assert.equal(replyHeadline(spoken, "REJECT"), "Sell SOL refused");
  assert.equal(replyHeadline("Ser. BUY SPYx. Venue unavailable.", "REJECT"), "Buy SPYx refused");
  assert.equal(replyHeadline("Limits prevent this trade.", "REJECT"), "Trade refused");
  assert.equal(replyHeadline(spoken, "EXECUTE"), "SELL SOL");
});

test("the decision's source badge: SIGNALS' display name, else a known source id, else the agent", () => {
  // SIGNALS sends display-ready sources; a strategy call named Momentum must not read "Strategy call".
  assert.equal(signalSource({ source: "Momentum", agent: "calls" }), "Momentum");
  assert.equal(signalSource({ source: "Bot dca-sol", agent: "dca" }), "Bot dca-sol");
  assert.equal(signalSource({ source: "Rule r3" }), "Rule r3");
  assert.equal(signalSource({ source: "XOR  Live " }), "XOR Live");
  assert.equal(signalSource({ source: "A strategy file title that runs long" }), "A strategy file title th");
  // Internal ids stay lowercase and map, or fall through to the agent.
  assert.equal(signalSource({ source: "session-autopilot", agent: "autopilot" }), "Autopilot");
  assert.equal(signalSource({ source: "agent-proposal", agent: "agent" }), "Agent");
  assert.equal(signalSource({ source: "desk", agent: "momentum" }), "Momentum");
  assert.equal(signalSource({ agent: "breakout" }), "Breakout");
  assert.equal(signalSource({}), "Desk");
  // BUY/SELL pressed on the pad are the owner's own trade, whatever the baton says.
  assert.equal(signalSource({ source: "Momentum", agent: "momentum", reason: "buy pressed on the pad" }), "You");
  assert.equal(signalReason({ reason: "SOL  +3.1%\nover 24h" }), "SOL +3.1% over 24h");
});
