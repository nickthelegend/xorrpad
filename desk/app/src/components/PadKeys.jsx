// MIT · Copyright (c) 2026 Nivesh Gajengi
import React, { useEffect, useState } from "react";
import { useDesk } from "../core";

// Every key on the pad, its job (docs/KEYS.md) and the desk's last answer to it.
// Answers arrive as `pad_key` events from desk/main/pad-keys.mjs, whether the
// key was pressed on the pad or on screen; nothing here is a stored sample.
const KEYS = [
  ["momentum", "MOMENTUM", "Select and evaluate the market in hand. Hold: start or stop the bot."],
  ["grid", "GRID", "Select and evaluate the market in hand. Hold: start or stop the bot."],
  ["dca", "DCA", "Select and evaluate the market in hand. Hold: start or stop the bot."],
  ["risk", "RISK", "Select and evaluate the market in hand. Hold: start or stop the bot."],
  ["yield", "YIELD", "Select and evaluate the market in hand. Hold: start or stop the bot."],
  ["rebalance", "REBALANCE", "Select and evaluate the market in hand. Hold: start or stop the bot."],
  ["buy", "BUY", "Open a buy on the market in hand at the knob's size. Waits on ✓."],
  ["sell", "SELL", "Open a sell at the knob's size, never more than the wallet holds. Waits on ✓."],
  ["yes", "✓ CONFIRM", "Execute the pending decision. The only key that can cause a fill."],
  ["no", "✗ REFUSE", "Refuse the pending decision."],
  ["base", "SCAN", "Run the strategy book across every market."],
  ["portfolio", "PORTFOLIO", "Positions and P&L. Hold one second for the funding QR."],
  ["mic", "MIC", "Hold to talk to the agent."],
  ["kill", "KILL", "Hold two seconds: disarm, cancel, stop every bot, offer a flatten."],
  ["market", "KNOB", "Click: size, market, leverage, slippage. Turn: adjust or scroll markets."],
];

export function PadKeys() {
  const d = useDesk();
  const [last, setLast] = useState({});
  useEffect(() => {
    const e = d.event;
    if (e?.type !== "pad_key" || typeof e.key !== "string") return;
    const base = e.key.split(":")[0], id = base === "scan" ? "base" : base === "fund" ? "portfolio" : base;
    setLast((l) => ({ ...l, [id]: { summary: e.summary, ok: e.ok, at: e.at, hold: e.key.endsWith(":hold") } }));
  }, [d.event]);
  return (
    <section className="surface" aria-labelledby="pad-keys-title" style={{ marginTop: 24 }}>
      <h3 id="pad-keys-title" style={{ margin: "0 0 4px" }}>Every key</h3>
      <p style={{ margin: "0 0 16px", color: "var(--muted)", fontSize: 13 }}>
        What each key does, and the desk's last answer to it. Press a key on the pad to see it here.
      </p>
      <ul aria-label="Pad keys" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8,
        gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 240px), 1fr))" }}>
        {KEYS.map(([id, label, job]) => {
          const a = last[id];
          return (
            <li key={id} style={{ border: "1px solid var(--line-strong)", borderRadius: 12, padding: "10px 12px", minWidth: 0 }}>
              <b style={{ display: "block", fontWeight: 500, fontSize: 13 }}>{label}</b>
              <span style={{ display: "block", color: "var(--muted)", fontSize: 12, marginTop: 2 }}>{job}</span>
              <span role="status" style={{ display: "block", fontSize: 12, marginTop: 6, overflowWrap: "anywhere",
                color: a ? (a.ok ? "var(--ink)" : "var(--muted)") : "var(--muted)" }}>
                {a ? `${a.hold ? "Hold · " : ""}${a.ok ? "" : "Refused · "}${a.summary}` : "No press yet"}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
