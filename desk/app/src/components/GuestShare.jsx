// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Share the XOR demo: the owner makes a guest link with a per-trade cap, a total and an expiry (guest.mjs). */
import React, { useState } from "react";
import { useDesk, useRead, State, Field } from "../core";
import { Card } from "../brand/Card";

export function GuestShare() {
  const { api, run } = useDesk();
  const passes = useRead("/guest/passes", 15000, true);
  const [link, setLink] = useState(null);
  return (
    <Card className="surface guest-share">
      <div className="section-title"><h2>Share the XOR demo</h2><span className="badge">guest link</span></div>
      <p>Anyone with the link can talk to your agent and take its calls, inside the caps below and your desk's own limits. You can still hold YES or NO on the pad. A link can't reach wallets, keys or settings.</p>
      <form className="guest-share-form" onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        run(async () => {
          const p = await api("/guest/passes", { capUsd: Number(f.get("cap")), totalUsd: Number(f.get("total")), minutes: Number(f.get("minutes")), label: f.get("label") });
          setLink({ ...p, url: `${location.origin}/#guest?g=${p.token}` }); passes.reload?.();
        });
      }}>
        <Field label="Per trade (USD)"><input name="cap" type="number" min="1" max="25" step="1" defaultValue="3" required /></Field>
        <Field label="Total (USD)"><input name="total" type="number" min="1" max="100" step="1" defaultValue="15" required /></Field>
        <Field label="Minutes"><input name="minutes" type="number" min="5" max="1440" step="5" defaultValue="120" required /></Field>
        <Field label="Label"><input name="label" maxLength={40} placeholder="Booth visitor" /></Field>
        <button className="primary">Create link</button>
      </form>
      {link && (
        <div className="guest-share-link" role="status">
          <input readOnly value={link.url} aria-label="Guest link" onFocus={(e) => e.currentTarget.select()} />
          <button type="button" onClick={() => navigator.clipboard?.writeText(link.url)}>Copy</button>
          <small>Shown once. Expires {new Date(link.expiresAt).toLocaleString()}.</small>
        </div>
      )}
      <State state={passes} title="Guest links unavailable" />
      <ul className="guest-share-list">
        {(passes.data?.passes || []).filter((p) => !p.revoked && Date.parse(p.expiresAt) > Date.now()).map((p) => (
          <li key={p.id}>
            <span><b>{p.label || p.id}</b><small>${p.capUsd} a trade · ${p.spentUsd} of ${p.totalUsd} used · {p.calls} calls</small></span>
            <button type="button" onClick={() => run(async () => { await api("/guest/passes/revoke", { id: p.id }); passes.reload?.(); })}>Close</button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
