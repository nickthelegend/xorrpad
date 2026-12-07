// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Long tail: XOR reads CoinGecko's on-chain Solana pools, says no to almost all of them, and calls at most one to the
 * pad. Every check shows its value and its threshold; the pick shows whether its reason is the model's or rebuilt from
 * the numbers. Data by CoinGecko, attributed wherever it shows. */
import React, { useState } from "react";
import { useDesk, useRead, State } from "../core";
import { BlurWords } from "../brand/BlurWords";
import { Icon } from "../brand/Icon";

const usd = (v) => (!Number.isFinite(v) ? "—" : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(0)}k` : `$${v.toFixed(0)}`);
const PLAN = { keyless: "CoinGecko · keyless (GeckoTerminal public API)", demo: "CoinGecko · Demo key", pro: "CoinGecko · Analyst key" };

function Spark({ values }) {
  if (!values?.length) return null;
  const lo = Math.min(...values), hi = Math.max(...values), w = 120, h = 32;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - ((v - lo) / (hi - lo || 1)) * h}`).join(" ");
  return <svg className="lt-spark" viewBox={`0 0 ${w} ${h}`} aria-hidden="true"><polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>;
}
const Attribution = () => <a className="lt-attr" href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">Data by CoinGecko <Icon name="arrowUpRight" /></a>;

export function LongTail() {
  const { api, run } = useDesk();
  const st = useRead("/longtail", 3000, true);
  const [busy, setBusy] = useState(false);
  const d = st.data, last = d?.last;
  return (
    <section className="page longtail-page">
      <div className="page-heading">
        <div>
          <h1><BlurWords text={"The long tail, read for you."} immediate /></h1>
          <p>XOR reads every new and trending Solana pool on CoinGecko, says no to almost all of them, and calls one small trade to your pad. Nothing fills until you hold YES.</p>
        </div>
        <span className="badge">{d ? PLAN[d.plan] : "…"}</span>
      </div>
      <State state={st} title="Long tail unavailable" />
      {d && (
        <div className="lt-grid">
          <section className="surface lt-run">
            <div className="section-title"><h2>Look now</h2><Attribution /></div>
            <p>${d.usd} a call · {d.slippageBps / 100}% slippage · {d.fork ? "fills on the local mainnet fork" : "fills on Solana mainnet"} · the pad's TAIL key does the same.</p>
            {!d.enabled && (
              <p className="lt-optin">Long-tail calls are off on this desk.{" "}
                <button type="button" onClick={() => run(async () => { await api("/longtail/enable", { maxUsd: 5 }); })}>Turn them on · $5 cap a call</button>
              </p>
            )}
            <button className="primary" disabled={busy || d.busy} onClick={() => run(async () => { setBusy(true); try { await api("/longtail/look", {}); } finally { setBusy(false); } })}>
              {busy || d.busy ? "Reading the long tail…" : "Read the long tail"}
            </button>
            {last && (
              <dl className="lt-counts">
                <div><dt>Pools read</dt><dd>{last.discovered}</dd></div>
                <div><dt>Passed the screen</dt><dd>{last.passed}</dd></div>
                <div><dt>Survived every check</dt><dd>{last.callable.length}</dd></div>
              </dl>
            )}
            {last?.rejectedBy && Object.keys(last.rejectedBy).length > 0 && (
              <ul className="lt-rejected">{Object.entries(last.rejectedBy).sort((a, b) => b[1] - a[1]).map(([k, v]) => <li key={k}><b>{v}</b> failed {k}</li>)}</ul>
            )}
            {last?.pick && (
              <div className="lt-pick">
                <h3>{last.pick.pass ? "XOR passed" : `XOR calls ${last.pick.ticker}`}</h3>
                <p>{last.pick.reason}</p>
                {!last.pick.pass && <small>Reason: {last.pick.reasonFrom}{last.pick.model ? ` · ${last.pick.model}` : ""}</small>}
              </div>
            )}
          </section>
          <section className="surface lt-calls">
            <div className="section-title"><h2>Calls</h2><span className="badge">{d.calls.length}</span></div>
            {d.calls.length === 0 ? <p className="lt-empty">No calls yet. XOR calls at most one pool per look.</p> : (
              <ul>
                {d.calls.map((c) => (
                  <li key={c.id}>
                    <span><b>Buy ${c.usd} {c.ticker}</b><small>{c.venue} via Jupiter · {c.reason}</small>
                      {c.explorer && <a href={c.explorer} target="_blank" rel="noreferrer">{c.signature.slice(0, 10)}… on {c.cluster === "localfork" ? "the local mainnet fork" : c.cluster}</a>}
                      {c.error && <small role="alert">{c.error}</small>}</span>
                    <span className={"badge " + (c.state === "filled" ? "new" : "")}>{c.state === "awaiting" ? "Hold YES on the pad" : c.state}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {last?.deep?.length > 0 && (
            <section className="surface lt-deep">
              <div className="section-title"><h2>Deep reads</h2><Attribution /></div>
              <div className="lt-cards">
                {last.deep.map((p) => (
                  <article key={p.name + p.dex} className={"lt-card " + (p.pass ? "ok" : "no")}>
                    <header><b>{p.name}</b><small>{p.dex}</small>{p.candles && <Spark values={p.candles.spark} />}</header>
                    <ul>
                      {p.checks.map((c) => (
                        <li key={c.rule} className={c.ok === true ? "ok" : c.ok === false ? "no" : "un"}>
                          <i aria-hidden="true">{c.ok === true ? "✓" : c.ok === false ? "✗" : "–"}</i><span>{c.rule}</span><small>{typeof c.value === "number" ? c.value.toLocaleString("en-US", { maximumFractionDigits: 2 }) : String(c.value ?? "—")}{` · ${c.need}`}</small>
                        </li>
                      ))}
                    </ul>
                    {p.pass && p.route?.pool && (
                      <button type="button" onClick={() => run(async () => { const r = await api("/longtail/take", { pool: p.route.pool }); if (r.ok === false) throw Error(r.error); })}>
                        Take it yourself · ${d.usd}
                      </button>
                    )}
                    {p.page && <a href={p.page} target="_blank" rel="noreferrer">Pool on GeckoTerminal <Icon name="arrowUpRight" /></a>}
                  </article>
                ))}
              </div>
            </section>
          )}
          {last?.steps?.length > 0 && (
            <section className="surface lt-steps">
              <div className="section-title"><h2>What XOR read</h2><small>{new Date(last.at).toLocaleTimeString()}</small></div>
              <ol>{last.steps.map((s, i) => <li key={i}><code>{s.name}</code><small>{s.token || s.mint?.slice(0, 6) || s.pool?.slice(0, 6) || (s.got != null ? `${s.got} pools` : "") || (s.passed != null ? `${s.passed} passed` : "")}</small></li>)}</ol>
              <p><small>Sources: CoinGecko API ({last.source?.endpoints?.join(", ")}), Solana mainnet RPC (mint, holders), Jupiter quote API.</small></p>
            </section>
          )}
        </div>
      )}
    </section>
  );
}
