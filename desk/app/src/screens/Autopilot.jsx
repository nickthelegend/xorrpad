import React, { useEffect, useMemo, useRef, useState } from "react";
import { useDesk, useRead, State, Empty, Field } from "../core";
import { Icon } from "../brand/Icon";
import { BlurWords } from "../brand/BlurWords";

const usd = (n) => (Number.isFinite(n) ? "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—");
const short = (s) => (s ? s.slice(0, 4) + "…" + s.slice(-4) : "");
const left = (sec) => {
  if (!(sec > 0)) return "Expired";
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}:${String(s).padStart(2, "0")}`;
};
const EXPIRY = [
  ["15 min", 15],
  ["1 hour", 60],
  ["24 hours", 1440],
  ["7 days", 10080],
];

function Logo({ src, alt }) {
  return src ? <img className="ap-logo" src={src} alt={alt} width="32" height="32" loading="lazy" /> : <span className="ap-logo ap-logo-blank" aria-hidden="true" />;
}

function GrantForm({ onSigned }) {
  const d = useDesk();
  const catalog = useRead("/grant/catalog", 0);
  const [picked, setPicked] = useState([]);
  const [signing, setSigning] = useState(false);
  const [error, setError] = useState("");
  const markets = [...(catalog.data?.memes || []), ...(catalog.data?.outcomes || [])];
  async function sign(e) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setSigning(true);
    setError("");
    try {
      await d.api("/grant/open", {
        markets: picked,
        perTradeUsd: Number(f.get("per")),
        totalUsd: Number(f.get("total")),
        expiresInMin: Number(f.get("expiry")),
      });
      d.notify("Grant signed on your pad.");
      onSigned();
    } catch (err) {
      setError(err.message);
    } finally {
      setSigning(false);
    }
  }
  return (
    <form className="surface ap-grant" onSubmit={sign} aria-busy={signing}>
      <div className="section-title">
        <h2>New grant</h2>
        {catalog.data?.fork && <span className="badge">Local fork</span>}
      </div>
      <State state={catalog} title="Markets unavailable" />
      <div className="ap-markets" role="group" aria-label="Markets">
        {markets.map((m) => {
          const on = picked.includes(m.address);
          return (
            <button
              type="button"
              key={m.address}
              className="ap-market"
              aria-pressed={on}
              onClick={() => setPicked((p) => (p.includes(m.address) ? p.filter((x) => x !== m.address) : [...p, m.address].slice(0, 8)))}
            >
              <Logo src={m.icon} alt="" />
              <span className="ap-market-name">
                <b>{m.venue === "meteora" ? m.token : m.name}</b>
                <small>
                  <img src={m.venue === "meteora" ? "/desktop/media/logos/meteora.png" : "https://predict-pm-amm.dev/favicon.png"} alt="" width="14" height="14" />
                  {m.venue === "meteora" ? "Meteora" : `pm-AMM · YES ${m.yes != null ? Math.round(m.yes * 100) + "¢" : "—"}`}
                </small>
              </span>
              <span className="ap-check" aria-hidden="true">{on && <Icon name="check" />}</span>
            </button>
          );
        })}
      </div>
      <div className="ap-fields">
        <Field label="Per trade">
          <input name="per" type="number" min="1" step="1" defaultValue="3" required inputMode="decimal" />
        </Field>
        <Field label="Total">
          <input name="total" type="number" min="1" step="1" defaultValue="8" required inputMode="decimal" />
        </Field>
        <Field label="Expires in">
          <select name="expiry" defaultValue="60">
            {EXPIRY.map(([label, min]) => (
              <option key={min} value={min}>{label}</option>
            ))}
          </select>
        </Field>
      </div>
      {error && <p role="alert">{error}</p>}
      <button className="primary ap-wide" disabled={signing || !picked.length}>
        {signing ? "Hold YES on your pad…" : "Sign on pad"} <Icon name="lock" />
      </button>
    </form>
  );
}

function GrantCard({ data, onRevoked }) {
  const d = useDesk();
  const [busy, setBusy] = useState(false);
  const c = data.chain, g = data.grant;
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const secs = Math.max(0, g.expiresAt - Math.floor(now / 1000));
  return (
    <section className="surface ap-grant" aria-label="Grant">
      <div className="section-title">
        <h2>Grant</h2>
        <span className={"badge " + (secs ? "new" : "")}>{secs ? "Live on chain" : "Expired"}</span>
      </div>
      <dl className="ap-rows">
        <div><dt>Per trade</dt><dd>{usd(g.perTradeUsd)}</dd></div>
        {c.budgets.map((b) => (
          <div key={b.mint}>
            <dt>{b.mint.startsWith("3WQ8") ? "Spent · mUSDC" : "Spent · USDC"}</dt>
            <dd>
              {usd(b.spentUsd)} <small>of {usd(b.totalUsd)}</small>
              <span className="ap-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, (b.spentUsd / b.totalUsd) * 100)}%` }} /></span>
            </dd>
          </div>
        ))}
        <div><dt>Time left</dt><dd className="tabular-nums">{left(secs)}</dd></div>
        <div><dt>Trades</dt><dd>{c.trades}</dd></div>
      </dl>
      <h3 className="ap-sub">Markets</h3>
      <ul className="ap-list">
        {g.markets.map((m) => (
          <li key={m.address}>
            <Logo src={m.icon} alt="" />
            <span>{m.venue === "meteora" ? m.token : m.name}</span>
            <small>{m.venue === "meteora" ? "Meteora" : "pm-AMM"}</small>
          </li>
        ))}
      </ul>
      <h3 className="ap-sub">Vault</h3>
      <ul className="ap-list">
        {(c.tokens || []).filter((h) => h.amount > 0 || h.symbol.endsWith("USDC")).map((h) => (
          <li key={h.account}>
            <Logo src={h.icon} alt="" />
            <span>{h.symbol}</span>
            <small className="tabular-nums">{h.amount.toLocaleString("en-US", { maximumFractionDigits: h.symbol === "USDC" ? 2 : 0 })}</small>
          </li>
        ))}
        {(c.outcomes || []).filter((p) => p.yes || p.no).map((p) => (
          <li key={p.market}>
            <Logo src={p.icon} alt="" />
            <span>{p.name}</span>
            <small className="tabular-nums">{p.yes ? `${p.yes.toFixed(2)} YES` : `${p.no.toFixed(2)} NO`}</small>
          </li>
        ))}
      </ul>
      <a className="subtle-link" href={explorerAccount(g.grant, data.receipts[0]?.explorer)} target="_blank" rel="noreferrer">
        {short(g.grant)} <Icon name="arrowUpRight" />
      </a>
      <button
        className="ap-wide"
        disabled={busy}
        onClick={() =>
          d.run(async () => {
            setBusy(true);
            try {
              await d.api("/grant/revoke", {});
              d.notify("Grant revoked. The vault is back in your wallet.");
              onRevoked();
            } finally {
              setBusy(false);
            }
          })
        }
      >
        {busy ? "Hold YES on your pad…" : "Revoke on pad"}
      </button>
    </section>
  );
}
function explorerAccount(address, sample) {
  const custom = sample && sample.includes("cluster=custom") ? sample.slice(sample.indexOf("?")) : "";
  return `https://explorer.solana.com/address/${address}${custom}`;
}

function ToolChip({ call, result, names }) {
  const a = call.arguments || {};
  const nameOf = (m) => names.get(m) || names.get(String(m).toLowerCase()) || (String(m).length > 20 ? short(m) : m);
  const label = call.name === "open_trade"
    ? `${a.side === "buy" ? "Buy" : `Buy ${String(a.side).toUpperCase()}`} ${nameOf(a.market)} · $${a.usd}`
    : call.name === "close_trade"
      ? `Close ${a.side ? String(a.side).toUpperCase() + " " : ""}${nameOf(a.market)}`
      : call.name === "grant_status" ? "Read grant" : "Read markets";
  let r = null;
  try { r = result ? JSON.parse(result.content) : null; } catch {}
  const trade = r && r.signature;
  return (
    <div className="ap-tool">
      <span className="ap-tool-name"><Icon name={call.name.endsWith("trade") ? "bolt" : "receipt"} /> {label}</span>
      {trade ? (
        <a className={"ap-result " + (r.ok ? "ok" : "no")} href={r.explorer} target="_blank" rel="noreferrer">
          {r.ok ? "Filled" : "Refused on chain · " + (r.refused || r.error || "").split(":")[0]} · {r.signature.slice(0, 8)} <Icon name="arrowUpRight" />
        </a>
      ) : r?.error ? (
        <span className="ap-result no">{r.error}</span>
      ) : result ? (
        <span className="ap-result">Read</span>
      ) : (
        <span className="ap-result">Working…</span>
      )}
    </div>
  );
}

function Transcript({ messages, markets }) {
  const names = useMemo(() => {
    const m = new Map();
    for (const x of markets || []) {
      const label = x.venue === "meteora" ? x.token : x.name;
      m.set(x.address, label);
      if (x.mint) m.set(x.mint, label);
      if (x.token) m.set(x.token.toLowerCase(), label);
    }
    return m;
  }, [markets]);
  const end = useRef(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [messages.length]);
  const results = useMemo(() => new Map(messages.filter((m) => m.role === "tool").map((m) => [m.toolCallId, m])), [messages]);
  return (
    <div className="ap-thread" aria-live="polite">
      {messages.filter((m) => m.role !== "tool").map((m, i) => {
        if (m.role === "user") {
          const tick = /^\[tick/.test(m.content);
          return (
            <div key={i} className={"ap-msg " + (tick ? "tick" : "owner")}>
              <p>{tick ? "Tick · " + (m.content.match(/\[tick ([^\]]+)\]/)?.[1] || "") : m.content}</p>
            </div>
          );
        }
        return (
          <div key={i} className="ap-msg agent">
            {m.toolCalls?.map((c) => <ToolChip key={c.id} call={c} result={results.get(c.id)} names={names} />)}
            {m.content && <p>{m.content}</p>}
          </div>
        );
      })}
      <span ref={end} />
    </div>
  );
}

export function Autopilot() {
  const d = useDesk();
  const [tick, setTick] = useState(0);
  const grant = useRead("/grant?" + tick, 5000, true);
  const [sending, setSending] = useState(false);
  const [interval, setIntervalSec] = useState(30);
  useEffect(() => {
    if (["grant_trade", "grant_state", "autopilot", "autopilot_state"].includes(d.event?.type)) setTick((n) => n + 1);
  }, [d.event]);
  const data = grant.data, open = data?.chain?.open;
  const running = data?.autopilot?.running;
  async function send(e) {
    e.preventDefault();
    const form = e.currentTarget, message = new FormData(form).get("message");
    if (!message.trim()) return;
    setSending(true);
    try {
      await d.api("/grant/chat", { message });
      form.reset();
    } catch (err) {
      d.notify(err.message);
    } finally {
      setSending(false);
      setTick((n) => n + 1);
    }
  }
  return (
    <section className="page autopilot-page">
      <div className="page-heading">
        <div>
          <h1><BlurWords text={"Autopilot"} immediate /></h1>
        </div>
        <span className={"badge " + (running ? "new" : "")}>
          {running ? `Trading · every ${data.autopilot.intervalSec}s` : open ? "Paused" : "No grant"}
        </span>
      </div>
      {!data && <State state={grant} />}
      {data && (
        <div className="ap-layout">
          <div className="ap-side">
            {open ? <GrantCard data={data} onRevoked={() => setTick((n) => n + 1)} /> : <GrantForm onSigned={() => setTick((n) => n + 1)} />}
          </div>
          <section className="chat-panel ap-chat" aria-label="Autopilot">
            <div className="section-title">
              <h2>Agent</h2>
              <div className="ap-run">
                <select aria-label="Interval" value={interval} onChange={(e) => setIntervalSec(Number(e.target.value))} disabled={running}>
                  {[15, 30, 60, 300].map((s) => <option key={s} value={s}>{s < 60 ? `${s}s` : `${s / 60}m`}</option>)}
                </select>
                <button
                  className={running ? "" : "primary"}
                  disabled={!open}
                  onClick={() => d.run(async () => {
                    await d.api("/grant/autopilot", running ? { on: false } : { on: true, intervalSec: interval });
                    setTick((n) => n + 1);
                  })}
                >
                  <Icon name={running ? "lock" : "play"} /> {running ? "Pause" : "Run"}
                </button>
              </div>
            </div>
            {data.transcript.length ? <Transcript messages={data.transcript} markets={data.grant?.markets} /> : (
              <Empty art="auto" title="Your agent, inside your grant.">{open ? "Tell it what to trade." : "Sign a grant on your pad."}</Empty>
            )}
            <form className="ap-input" onSubmit={send}>
              <input name="message" autoComplete="off" placeholder={open ? "Buy $2 of BONK…" : "Sign a grant first"} disabled={!open || sending} aria-label="Message the agent" />
              <button className="primary" disabled={!open || sending} aria-label="Send">{sending ? "…" : <Icon name="arrowUpRight" />}</button>
            </form>
          </section>
          <section className="surface ap-trades" aria-label="Trades">
            <div className="section-title"><h2>Trades</h2></div>
            {data.receipts.length ? (
              <ul className="ap-feed">
                {data.receipts.map((r) => (
                  <li key={r.signature}>
                    <span className={"ap-dot " + (r.ok ? "ok" : "no")} aria-hidden="true" />
                    <span className="ap-feed-what">{r.label}{r.usd ? ` · ${usd(r.usd)}` : ""}</span>
                    <span className="ap-feed-why">{r.ok ? "Filled" : (r.refused || r.error || "").split(":")[0]}</span>
                    <a href={r.explorer} target="_blank" rel="noreferrer">{r.signature.slice(0, 8)} <Icon name="arrowUpRight" /></a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="ap-none">No trades yet.</p>
            )}
          </section>
        </div>
      )}
    </section>
  );
}
