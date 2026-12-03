// MIT · Copyright (c) 2026 Nivesh Gajengi
import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

test("the funded screen tour refreshed its real pool before the first trade", async () => {
  const url = new URL("../../docs/screens/keys/manifest.json", import.meta.url);
  const capture = JSON.parse(await readFile(url,"utf8"));
  const snapshot = capture.poolSnapshot;
  assert.ok(Number.isSafeInteger(snapshot.slot) && snapshot.slot > 0);
  assert.ok(Date.parse(snapshot.at) >= Date.parse(snapshot.runStartedAt));
  assert.ok(capture.genesis && !["5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d","EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG"].includes(capture.genesis));
  const home = capture.steps.find(s => s.resting === "market-pulse");
  assert.ok(Number.isFinite(home?.marketPrice) && home.marketPrice > 0);
  for (const key of ["buy","sell"]) {
    const decision = capture.steps.find(s => s.key === key);
    assert.ok(Date.parse(decision.at) >= Date.parse(snapshot.at));
    assert.equal(decision.view,"decision");
    assert.ok(Number(decision.quote.price) > 0);
  }
});

test("home renders the exact funded desk spend including cents", async t => {
  const url = new URL("../../docs/screens/keys/manifest.json", import.meta.url);
  const {steps} = JSON.parse(await readFile(url,"utf8"));
  const home = steps.find(s => s.resting === "home-spent");
  if (!home) return t.skip("Capture the funded home budget state");
  assert.ok(home.spentUsd > 0 && !Number.isInteger(home.spentUsd));
  assert.equal(home.renderedSpentUsd,home.spentUsd);
});

test("ambient shows its clock and UTC once on the idle screen", async () => {
  const {steps}=JSON.parse(await readFile(new URL("../../docs/screens/keys/manifest.json",import.meta.url)));
  const idle=steps.find(step=>step.resting==="ambient");
  const labels=idle.labels;
  const close=idle.solHourlyClose;
  const decimals=close>0 && close<1 ? Math.min(12,3-Math.floor(Math.log10(close))) : 2;
  const shown=Number.isFinite(close) ? "$"+close.toFixed(decimals) : "--";
  assert.ok(labels.some(label=>label.startsWith("SOL 1h close "+shown)));
  assert.ok(labels?.includes("Ambient") && labels.includes("Any key wakes"));
  assert.equal(labels.filter(label=>label.includes("UTC")).length,1);
  assert.ok(labels.some(label=>/^\d{2}:\d{2}$/.test(label)));
});
