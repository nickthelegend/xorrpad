import React, { useEffect, useMemo, useRef, useState } from "react";
import { useDesk, useRead, State, Empty, Field } from "../core";
import { Icon } from "../brand/Icon";
import { BlurWords } from "../brand/BlurWords";
import { StrategyLibrary } from "../components/StrategyLibrary";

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

const READS = { grant_status: "Read grant", markets: "Read markets", list_alerts: "Read alerts", list_rules: "Read rules", list_bots: "Read bots", strategy_market_list: "Read market" };
const TOOL_ICON = { set_alert: "calendar", cancel_alert: "calendar", add_rule: "trendingUp", cancel_rule: "trendingUp", attach_strategy: "repeat", start_bot: "repeat",
  stop_bot: "repeat", list_strategy: "users", hire_strategy: "users", cancel_hire: "users", route_trade: "lock" };
function toolLabel(name, a, nameOf) {
  if (name === "open_trade") return `${a.side === "buy" ? "Buy" : `Buy ${String(a.side).toUpperCase()}`} ${nameOf(a.market)} · $${a.usd}`;
  if (name === "close_trade") return `Close ${a.side ? String(a.side).toUpperCase() + " " : ""}${nameOf(a.market)}`;
  if (name === "set_alert") return a.kind === "time" ? `Remind · ${a.asset} at ${String(a.at || "").slice(11, 16)} UTC` : `Alert · ${a.asset} ${a.direction} $${a.level}`;
  if (name === "add_rule") return `${a.mode === "dip" ? "Buy the dip" : "Sell the high"} · ${nameOf(a.market)} ${a.pct ? (a.mode === "dip" ? "−" : "+") + a.pct + "%" : "$" + a.level}`;
  if (name === "attach_strategy") return `Bot ${a.bot} · ${a.strategy}`;
  if (name === "start_bot" || name === "stop_bot") return `${name === "start_bot" ? "Start" : "Stop"} bot ${a.bot}`;
  if (name === "list_strategy") return `List ${a.strategy} · $${a.priceUsd}/signal`;
  if (name === "hire_strategy") return `Hire ${a.listing} · max $${a.maxSpendUsd}`;
  if (name === "route_trade") return `${String(a.side || "").replace(/^./, (c) => c.toUpperCase())} ${a.asset} · $${a.usd}${a.leverage > 1 ? ` · ${a.leverage}x` : ""}`;
  if (name.startsWith("cancel_")) return `Cancel ${name.slice(7)} ${a.id}`;
  return READS[name] || name;
}
function ToolChip({ call, result, names }) {
  const a = call.arguments || {};
  const nameOf = (m) => names.get(m) || names.get(String(m).toLowerCase()) || (String(m).length > 20 ? short(m) : m);
  const label = toolLabel(call.name, a, nameOf);
  let r = null;
  try { r = result ? JSON.parse(result.content) : null; } catch {}
  const trade = r && r.signature;
  return (
    <div className="ap-tool">
      <span className="ap-tool-name"><Icon name={TOOL_ICON[call.name] || (call.name.endsWith("trade") ? "bolt" : "receipt")} /> {label}</span>
      {trade ? (
        <a className={"ap-result " + (r.ok ? "ok" : "no")} href={r.explorer} target="_blank" rel="noreferrer">
          {r.ok ? "Filled" : "Refused on chain · " + (r.refused || r.error || "").split(":")[0]} · {r.signature.slice(0, 8)} <Icon name="arrowUpRight" />
        </a>
      ) : r?.error ? (
        <span className="ap-result no">{r.error}</span>
      ) : r?.proposal ? (
        <span className={"ap-result " + (r.proposal.status === "refused" ? "no" : "")}>{r.proposal.status === "refused" ? r.proposal.reason : `Pad-signed · ${r.proposal.venue}`}</span>
      ) : r?.ok ? (
        <span className="ap-result ok">{r.hire ? `Hired · ${r.hire.id}` : r.listing ? `Listed · ${r.listing.id}` : r.alert ? `Set · ${r.alert.id}` : r.rule ? `Set · ${r.rule.id}` : "Done"}</span>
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

const price = (n) => (!Number.isFinite(n) ? "—" : n >= 1 ? usd(n) : "$" + n.toPrecision(4));
const when = (iso) => (iso ? iso.slice(11, 16) + " UTC" : "");
function Sig({ sig, href }) {
  return sig ? <a href={href} target="_blank" rel="noreferrer">{sig.slice(0, 8)} <Icon name="arrowUpRight" /></a> : <span />;
}
function Act({ label, onClick }) {
  return <button onClick={onClick}>{label}</button>;
}
function ruleWhat(r, label) {
  const at = r.pct ? `${r.mode === "dip" ? "−" : "+"}${r.pct}%` : `${r.mode === "dip" ? "≤" : "≥"} ${price(r.level)}`;
  return `${r.mode === "dip" ? "Buy the dip" : "Sell the high"} · ${label(r.market)} ${at} · ${r.mode === "dip" ? usd(r.usd) : Math.round((r.fraction ?? 1) * 100) + "%"}`;
}
function rowState(x) {
  return x.status === "active" || x.running ? "" : x.status === "fired" || x.status === "done" ? "ok" : "no";
}

/** Alerts, rules, bots and the strategy market, from /autopilot/desk. */
function AgentBoard({ board, label, onChange }) {
  const d = useDesk();
  const b = board.data;
  const act = (name, args) => d.run(async () => { await d.api("/autopilot/tool", { name, arguments: args }); onChange(); });
  if (!b) return <section className="surface ap-trades"><State state={board} title="Alerts unavailable" /></section>;
  const sch = b.scheduler;
  return (
    <>
      <section className="surface ap-trades" aria-label="Alerts and rules">
        <div className="section-title">
          <h2>Alerts & rules</h2>
          <div className="ap-run">
            <span className={"badge " + (sch.running ? "new" : "")}>{sch.running ? `Watching · ${sch.tickSec}s` : sch.killed ? `Stopped · ${sch.killed.by}` : "Off"}</span>
            <button className={sch.running ? "" : "primary"} onClick={() => d.run(async () => { await d.api("/autopilot/scheduler", { on: !sch.running }); onChange(); })}>
              <Icon name={sch.running ? "lock" : "play"} /> {sch.running ? "Pause" : "Run"}
            </button>
          </div>
        </div>
        <h3 className="ap-sub">Alerts</h3>
        {b.alerts.length ? (
          <ul className="ap-feed">
            {b.alerts.map((a) => (
              <li key={a.id}>
                <span className={"ap-dot " + rowState(a)} aria-hidden="true" />
                <span className="ap-feed-what">{a.kind === "time" ? `${a.asset} at ${when(a.at)}` : `${a.asset} ${a.direction} ${price(a.level)}`}</span>
                <span className="ap-feed-why">{a.status === "fired" ? `Fired ${when(a.firedAt)}${a.firedPrice != null ? " · " + price(a.firedPrice) : ""}` : a.status === "active" ? `Watching · ${a.id}` : "Cancelled"}</span>
                {a.status === "active" ? <Act label="Cancel" onClick={() => act("cancel_alert", { id: a.id })} /> : <span />}
              </li>
            ))}
          </ul>
        ) : <p className="ap-none">No alerts.</p>}
        <h3 className="ap-sub">Rules</h3>
        {b.rules.length ? (
          <ul className="ap-feed">
            {b.rules.map((r) => {
              const f = r.fires.at(-1);
              return (
                <li key={r.id}>
                  <span className={"ap-dot " + (f ? (f.ok ? "ok" : "no") : rowState(r))} aria-hidden="true" />
                  <span className="ap-feed-what">{ruleWhat(r, label)}</span>
                  <span className="ap-feed-why">{f ? (f.ok ? "Filled" : (f.refused || f.error || "").split(":")[0]) : r.status === "active" ? `Watching · ${r.id}` : r.stoppedBy ? `Stopped · ${r.stoppedBy}` : r.status}</span>
                  {r.status === "active" ? <Act label="Cancel" onClick={() => act("cancel_rule", { id: r.id })} /> : <Sig sig={f?.signature} href={f?.explorer} />}
                </li>
              );
            })}
          </ul>
        ) : <p className="ap-none">No rules.</p>}
      </section>
      <section className="surface ap-trades" aria-label="Bots">
        <div className="section-title"><h2>Bots</h2></div>
        {b.bots.length ? (
          <ul className="ap-feed">
            {b.bots.map((x) => {
              const f = x.fires.at(-1);
              return (
                <li key={x.name}>
                  <span className={"ap-dot " + (x.running ? "ok" : "")} aria-hidden="true" />
                  <span className="ap-feed-what">{x.name} · {x.strategy} · {label(x.market)} {usd(x.usd)}</span>
                  <span className="ap-feed-why">
                    {f ? <a href={f.explorer} target="_blank" rel="noreferrer">{f.ok ? "Filled" : (f.refused || f.error || "").split(":")[0]} · {f.signature?.slice(0, 8)}</a> : x.running ? "Running" : x.stoppedBy ? `Stopped · ${x.stoppedBy}` : "Stopped"}
                  </span>
                  <Act label={x.running ? "Stop" : "Start"} onClick={() => act(x.running ? "stop_bot" : "start_bot", { bot: x.name })} />
                </li>
              );
            })}
          </ul>
        ) : <p className="ap-none">No bots.</p>}
      </section>
      {b.proposals?.length > 0 && (
        <section className="surface ap-trades" aria-label="Pad-signed trades">
          <div className="section-title"><h2>Pad-signed trades</h2></div>
          <ul className="ap-feed">
            {b.proposals.map((p) => (
              <li key={p.id}>
                <span className={"ap-dot " + (p.status === "sent" ? "ok" : ["refused", "expired", "cancelled"].includes(p.status) ? "no" : "")} aria-hidden="true" />
                <span className="ap-feed-what">{p.intent.side.toUpperCase()} {p.intent.asset.toUpperCase()} {usd(p.intent.usd)}{p.intent.leverage > 1 ? ` · ${p.intent.leverage}x` : ""} · {p.venue}</span>
                <span className="ap-feed-why">{p.status === "awaiting_pad" ? "Awaiting your pad" : p.reason || p.setupRequired || p.error || p.status}</span>
                {p.status === "awaiting_pad" ? (
                  <button onClick={() => d.run(async () => { await d.api("/autopilot/proposal/sign", { id: p.id }); onChange(); })}><Icon name="lock" /> Sign on pad</button>
                ) : <Sig sig={p.signature} href={p.signature ? `https://explorer.solana.com/tx/${p.signature}` : ""} />}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="surface ap-trades" aria-label="Strategy market">
        <div className="section-title">
          <h2>Strategy market</h2>
          <span className="badge">{usd(b.spentTodayUsd)} of {usd(b.dailyMaxUsd)} today</span>
        </div>
        <h3 className="ap-sub">Listings</h3>
        {b.listings.length ? (
          <ul className="ap-feed">
            {b.listings.map((l) => (
              <li key={l.id}>
                <span className="ap-dot" aria-hidden="true" />
                <span className="ap-feed-what">{l.title || l.strategy} · {l.asset} · {l.author}</span>
                <span className="ap-feed-why">{usd(l.priceUsd)}/signal · {l.uses} uses · {usd(l.earningsUsd)}</span>
                <span className="ap-feed-why">{short(l.wallet)}</span>
              </li>
            ))}
          </ul>
        ) : <p className="ap-none">No listings.</p>}
        <h3 className="ap-sub">Hires</h3>
        {b.hires.length ? (
          <ul className="ap-feed">
            {b.hires.map((h) => (
              <li key={h.id}>
                <span className={"ap-dot " + rowState(h)} aria-hidden="true" />
                <span className="ap-feed-what">{h.id} · {h.strategy} · {h.author}</span>
                <span className="ap-feed-why">{usd(h.spentUsd)} of {usd(h.maxSpendUsd)} · {h.status === "active" ? `${h.uses.length} uses` : h.cancelledBy ? `Cancelled · ${h.cancelledBy}` : h.status}</span>
                {h.status === "active" ? <Act label="Cancel" onClick={() => act("cancel_hire", { id: h.id })} /> : <span />}
              </li>
            ))}
          </ul>
        ) : <p className="ap-none">No hires.</p>}
        <h3 className="ap-sub">Payments</h3>
        {b.payments.length ? (
          <ul className="ap-feed">
            {b.payments.map((p) => (
              <li key={p.signature}>
                <span className={"ap-dot " + (p.ok ? "ok" : "no")} aria-hidden="true" />
                <span className="ap-feed-what">{p.hire} · use {p.n} · {p.signal.side.toUpperCase()}</span>
                <span className="ap-feed-why">{usd(p.usd)} USDC → {short(p.to)}{p.cluster === "localfork" ? " · Local fork" : ""}</span>
                <Sig sig={p.signature} href={p.explorer} />
              </li>
            ))}
          </ul>
        ) : <p className="ap-none">No payments.</p>}
      </section>
      {b.notes.length > 0 && (
        <section className="surface ap-trades" aria-label="Notifications">
          <div className="section-title"><h2>Notifications</h2></div>
          <ul className="ap-feed">
            {b.notes.map((n) => (
              <li key={n.id}>
                <span className={"ap-dot " + (n.voice ? "no" : "ok")} aria-hidden="true" />
                <span className="ap-feed-what">{n.text}</span>
                {n.source === "CoinGecko" && <span className="ap-feed-why">Data · CoinGecko</span>}
                <span className="ap-feed-why">{n.voice || "Spoken"}</span>
                <span className="ap-feed-why">{when(n.at)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

export function Autopilot() {
  const d = useDesk();
  const [tick, setTick] = useState(0);
  const grant = useRead("/grant?" + tick, 5000, true);
  const board = useRead("/autopilot/desk?" + tick, 10000, true);
  const [sending, setSending] = useState(false);
  const [interval, setIntervalSec] = useState(30);
  useEffect(() => {
    if (["grant_trade", "grant_state", "autopilot", "autopilot_state", "agent_note", "agent_scheduler", "agent_market", "agent_voice_error", "agent_proposal"].includes(d.event?.type)) setTick((n) => n + 1);
    if (d.event?.type === "agent_note") d.notify(d.event.note.text);
  }, [d.event]);
  const data = grant.data, open = data?.chain?.open;
  const names = useMemo(() => {
    const m = new Map();
    for (const x of data?.grant?.markets || []) m.set(x.address, x.venue === "meteora" ? x.token : x.name);
    return m;
  }, [data?.grant]);
  const label = (m) => names.get(m) || (String(m).length > 20 ? short(m) : m);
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
              <input name="message" autoComplete="off" placeholder={open ? "Buy $2 of BONK…" : "Tell me when SOL crosses 150…"} disabled={sending} aria-label="Message the agent" />
              <button className="primary" disabled={sending} aria-label="Send">{sending ? "…" : <Icon name="arrowUpRight" />}</button>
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
          <AgentBoard board={board} label={label} onChange={() => setTick((n) => n + 1)} />
        </div>
      )}
      <StrategyLibrary />
    </section>
  );
}
