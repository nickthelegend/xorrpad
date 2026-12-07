// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Strategy library: download any desk strategy as a file, import files (hash-checked), run one through the gate, and
 * browse trader.dev's public leaderboard over its MCP source (reading a strategy's source needs the owner's key). */
import React, { useState } from "react";
import { useDesk, useRead, State } from "../core";
import { Card } from "../brand/Card";

const download = (file) => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: `${file.body.title.replace(/[^\w.-]+/g, "-").toLowerCase()}.xorr-strategy.json` });
  a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
};
const pct = (v) => (Number.isFinite(v) ? `${v >= 0 ? "+" : ""}${v.toFixed(1)}%` : "—");
const num = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : "null");
/** The out-of-sample line a strategy was judged on (null stays null). */
function oosLine(f) {
  const s = f.stats; if (!s) return null;
  const o = s.outOfSample || s.portfolio?.outOfSample; if (!o) return null;
  const label = s.mode === "portfolio" ? `out of sample, ${s.universe?.length}-asset portfolio` : s.portfolio ? "out of sample, XORR portfolio" : "out of sample";
  return `${label}: ${pct(o.returnPct)} · Sharpe ${num(o.sharpe)} · ${o.trades ?? "null"} trades · max DD ${num(o.maxDdPct ?? o.maxDdPct, 1)}%`;
}

export function StrategyLibrary() {
  const { api, run, notify } = useDesk();
  const [rev, setRev] = useState(0);
  const lib = useRead(`/strategies/library?r=${rev}`, 0, true);
  const [ran, setRan] = useState({});
  const d = lib.data;
  return (
    <Card className="surface strategy-library">
      <div className="section-title"><h2>Strategy library</h2><span className="badge">xorrpad.strategy/v1</span></div>
      <p>Every strategy is a file you can download, share and import. Each file carries a SHA-256 of its body and where it came from, and running one raises a single decision that waits for ✓ on the pad.</p>
      <State state={lib} title="Library unavailable" />
      {d && <>
        <h3>On this desk</h3>
        <ul className="sl-list">
          {d.builtins.map((b) => (
            <li key={b.spec}><span><b>{b.title}</b><small>{b.spec} · {b.asset}</small></span>
              <button type="button" onClick={() => run(async () => download(await api("/strategies/export", { spec: b.spec, asset: b.asset, usd: 3 })))}>Download</button></li>
          ))}
        </ul>
        <h3>Imported</h3>
        <label className="sl-import">
          <input type="file" accept="application/json,.json" onChange={(e) => {
            const f = e.target.files?.[0]; if (!f) return;
            run(async () => { const file = JSON.parse(await f.text()); await api("/strategies/import", { file }); notify("Strategy imported"); setRev((r) => r + 1); });
            e.target.value = "";
          }} />
          <span>Import a strategy file</span>
        </label>
        {d.files.length === 0 ? <p className="sl-empty">No imported strategies yet.</p> : (
          <ul className="sl-list">
            {d.files.map((f) => (
              <li key={f.id}>
                <span><b>{f.title}</b><small>{f.kind === "spec" ? `${f.spec} · ${f.asset} · $${f.usdPerTrade} a trade` : f.kind === "reference" ? "XORR Python engine (not run here)" : `Pine · ${f.asset || ""}`} · by {f.author} · <a href={f.source?.url} target="_blank" rel="noreferrer">{f.source?.name}</a></small>
                  {oosLine(f) && <small className="sl-oos">{oosLine(f)}</small>}
                  {ran[f.id] && <small className="sl-ran">{ran[f.id]}</small>}</span>
                {f.runnable ? <button type="button" onClick={() => run(async () => {
                  const r = await api("/strategies/run", { id: f.id });
                  setRan((x) => ({ ...x, [f.id]: r.fired ? `${r.side} · ${r.reason} → ${r.signal.verdict === "EXECUTE" ? "waiting for ✓ on the pad" : `refused: ${r.signal.why}`}` : r.why }));
                })}>Run once</button> : <small title={f.why}>stored, not run</small>}
              </li>
            ))}
          </ul>
        )}
        <h3>trader.dev · public leaderboard · SOLUSDT</h3>
        {d.sources.map((s) => s.setup && <p key={s.url} className="sl-setup">{s.setup}</p>)}
        {d.traderdev.error ? <p role="alert">{d.traderdev.error}</p> : (
          <ul className="sl-list">
            {(d.traderdev.leaderboard || []).map((x) => (
              <li key={x.id}><span><b>{x.name}</b><small>{x.symbol} · {x.timeframe}m · net {pct(x.netProfitPct)} · Sharpe {x.sharpe?.toFixed(2)} · max DD {pct(-x.maxDrawdownPct)} · {x.trades} trades · {x.from} → {x.to}</small></span>
                {x.link && <a className="button" href={x.link} target="_blank" rel="noreferrer">Backtest</a>}</li>
            ))}
          </ul>
        )}
        <p className="sl-note"><small>{d.traderdev.note} Backtest numbers are trader.dev's, on Bybit data; they are not this desk's results.</small></p>
      </>}
    </Card>
  );
}
