// MIT · Copyright (c) 2026 Nivesh Gajengi
import React from "react";
import { useRead } from "../core";

/** Hosted brain, local keys (desk/main/brain.mjs): where the MIC audio is heard, and that signing stays on this Mac. */
const text = (b) =>
  b.on
    ? `${b.host} · ${b.state === "connected" ? "connected" : b.state}${b.rttMs != null ? ` · ${b.rttMs} ms` : ""} · ${b.keys}`
    : `Local voice on this desk · ${b.keys}`;

export function BrainLines() {
  const brain = useRead("/brain?ping=1", 15000, true);
  if (!brain.data) return null;
  const b = brain.data;
  return (
    <>
      <div className="connection-line">
        <span>Brain</span>
        <b className={b.on && b.state === "connected" ? "success" : ""}>{b.on ? `${b.host} · ${b.state}` : "Local (XORR_BRAIN_URL not set)"}</b>
      </div>
      {b.on && (
        <div className="connection-line">
          <span>Brain round trip</span>
          <b>{b.rttMs != null ? `${b.rttMs} ms` : "Not measured yet"}</b>
        </div>
      )}
      <div className="connection-line">
        <span>Signing</span>
        <b>Keys stay on this Mac · the brain never signs</b>
      </div>
    </>
  );
}

export function BrainHint() {
  const brain = useRead("/brain", 10000, true);
  if (!brain.data) return null;
  return <p className="hint brain-line">Brain: {text(brain.data)}</p>;
}
