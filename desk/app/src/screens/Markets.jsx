import React, { useState, useEffect, useRef } from "react";
import { PhoenixBook, XStocks } from "../components/PhoenixBook";
import { useDesk, useRead, State, Empty, Field, money } from "../core";
import { Icon } from "../brand/Icon";
import { mountChart } from "../../../renderer/ui/price-chart.mjs";
import { SignalCard } from "../signals";
import { PadPriceAlerts } from "../components/PadPriceAlerts";
function Chart({ market, kind, venue }) {
  const { api } = useDesk(),
    root = useRef(),
    instance = useRef(),
    selected = useRef();
  selected.current = { market, kind, venue };
  useEffect(() => {
    const c = new AbortController();
    instance.current = mountChart({
      root: root.current,
      api,
      signal: c.signal,
      selection: () => selected.current,
    });
    return () => {
      c.abort();
      instance.current.dispose();
    };
  }, [api]);
  useEffect(() => instance.current?.update(), [market, kind, venue]);
  return <div ref={root} className="market-chart" />;
}
export function Markets() {
  const d = useDesk(),
    venues = useRead("/venues?markets=1", 60000),
    pm = useRead("/pm/markets", 30000),
    queue = useRead("/signals"),
    scan = useRead("/scan/last", 3000),
    ours = useRead("/pm/ours", 30000);
  const [kind, setKind] = useState("spot"),
    [market, setMarket] = useState("SOL"),
    [side, setSide] = useState("buy"),
    [size, setSize] = useState("50"),
    [leverage, setLeverage] = useState("1"),
    [routing, setRouting] = useState(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [alert, setAlert] = useState(null);
  const seq = useRef(0);
  useEffect(() => {
    seq.current++;
    setRouting(null);
    setError("");
  }, [kind, market, side, size, leverage]);
  const input = () => ({
    kind,
    market,
    side,
    size: Number(size),
    leverage: Number(leverage),
  });
  function product(k) {
    setKind(k);
    setSide(k === "spot" ? "buy" : k === "perp" ? "long" : "yes");
    setMarket(k === "predict" ? pm.data?.markets?.[0]?.market || "" : "SOL");
    setSize(k === "predict" ? "1" : "50");
  }
  const suggestions = [
    ...new Set(
      (venues.data?.venues || [])
        .filter((v) => v.kind === kind)
        .flatMap((v) =>
          (v.markets || []).map((m) => (typeof m === "string" ? m : m.market)),
        ),
    ),
  ]
    .filter((s) => s.toLowerCase().includes(market.toLowerCase()))
    .slice(0, 60);
  async function quote(e) {
    e.preventDefault();
    const n = ++seq.current,
      o = input();
    setBusy(true);
    setError("");
    try {
      let amount = o.size;
      if (kind === "spot" && side === "sell") {
        const ref = await d.api(
          "/route?" + new URLSearchParams({ ...o, side: "buy" }),
        );
        if (!ref.best) throw Error("Setup required: live sell reference price");
        amount /= ref.best.price;
      }
      const r = await d.api(
        "/route?" + new URLSearchParams({ ...o, size: amount }),
      );
      if (n === seq.current) setRouting(r);
    } catch (e) {
      if (n === seq.current) setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={"page markets-page kind-" + kind}>
      <div className="page-heading">
        <div>
          <h1>Markets</h1>
          <p>Every venue. One deliberate decision.</p>
        </div>
        <div className="product-pills">
          {[
            ["spot", "Spot"],
            ["perp", "Perpetuals"],
            ["predict", "Predict · devnet"],
            ["book", "Order book"],
            ["xstocks", "xStocks"],
          ].map(([id, name]) => (
            <button
              key={id}
              aria-pressed={kind === id}
              onClick={() => product(id)}
            >
              {name}
            </button>
          ))}
        </div>
      </div>
      <div className="venue-strip">
        {venues.loading ? (
          <span>Reading venues…</span>
        ) : venues.error ? (
          <span className="setup-note">{venues.error}</span>
        ) : (
          venues.data.venues.map((v) => (
            <span key={v.venue} title={v.error || v.network}>
              <i className={"status-dot " + (v.ok ? "live" : "")} />
              {v.venue}
              <small>{v.ok ? v.marketCount + " markets" : v.error}</small>
            </span>
          ))
        )}
      </div>
      <section className="surface" aria-label="Last scan">
        <h2>Last scan</h2>
        <State state={scan} title="Could not read last scan" />
        {scan.data && (scan.data.summary ? <>
          <p>{scan.data.summary}</p>
          <p>Markets checked: {scan.data.markets?.filter(m => !m.error).length || 0} · Unavailable: {scan.data.markets?.filter(m => m.error).length || 0}</p>
          <details><summary>View markets reviewed ({scan.data.markets?.length || 0})</summary>
            <pre>{scan.data.markets?.map(m => `${m.symbol}: ${m.error || "Checked"}`).join("\n") || "Setup required: market feeds unavailable"}</pre>
          </details>
          <p>{scan.data.signals?.[0] ? `Top setup: ${scan.data.signals[0].side} ${scan.data.signals[0].symbol} · ${scan.data.signals[0].strategy}` : "Top setup: none"}</p>
          <small>{new Date(scan.data.at).toLocaleString()}</small>
        </> : <p>Setup required: press SCAN on the pad to read live markets.</p>)}
      </section>
      {kind === "book" && <PhoenixBook />}
      {kind === "xstocks" && <XStocks />}
      <div className="market-terminal">
        <div className="market-main">
          {kind !== "predict" ? (
            <Chart
              market={market || "SOL"}
              kind={kind}
              venue={kind === "spot" ? "jupiter" : "phoenix"}
            />
          ) : (
            <div className="outcome-focus">
              <img src="/desktop/media/coin-sol.webp" alt="" />
              <span className="badge">Real outcomes · devnet mUSDC</span>
              <h2>
                {pm.data?.markets?.find((m) => m.market === market)?.name ||
                  "Trade the outcome."}
              </h2>
              <p>
                Creator-resolved pm-AMM markets. Check the expiry and evidence
                before you decide.
              </p>
            </div>
          )}
          <section className="route-area">
            <div className="section-title">
              <h2>Execution, in the open.</h2>
              <span>Quotes are read-only</span>
            </div>
            {error && (
              <p className="setup-note" role="alert">
                {error}
              </p>
            )}
            {routing ? (
              <>
                <div className="route-results">
                  {[routing.best, ...routing.alternatives]
                    .filter(Boolean)
                    .map((q, i) => (
                      <div
                        key={q.venue}
                        className={i === 0 && routing.best ? "best-route" : ""}
                      >
                        <span>{q.venue}</span>
                        <b>
                          {q.status === "quoted"
                            ? money(
                                q.effectivePrice,
                                kind === "predict" ? "mUSDC/share" : "USD",
                              )
                            : q.status}
                        </b>
                        <small>
                          {q.status === "quoted"
                            ? "Fee " +
                              money(
                                q.fees?.usd,
                                kind === "predict" ? "mUSDC" : "USD",
                              ) +
                              " · Impact " +
                              money(q.impact, "%")
                            : q.error}
                        </small>
                        <small>{q.fees?.basis}</small>
                      </div>
                    ))}
                </div>
                <p className="hint">
                  Observed {routing.observedAt}.{" "}
                  {routing.best
                    ? "Best executable quote"
                    : "No executable route"}
                  . Signing still requires your gate and wallet.
                </p>
              </>
            ) : (
              <Empty
                title="See the route before the move."
                action={
                  <button
                    onClick={() =>
                      document.querySelector("#v2-ticket input")?.focus()
                    }
                  >
                    Choose a market <Icon name="arrowUpRight" />
                  </button>
                }
              >
                Setup required: compare a real quote with the order ticket.
              </Empty>
            )}
          </section>
        </div>
        <form id="v2-ticket" className="order-ticket" onSubmit={quote}>
          <div className="section-title">
            <h2>Your next move.</h2>
            <Icon name="shieldCheck" />
          </div>
          <Field label={kind === "predict" ? "Market public key" : "Market"}>
            <input
              value={market}
              onChange={(e) => setMarket(e.target.value)}
              list="market-options"
              required
              maxLength={100}
            />
          </Field>
          <datalist id="market-options">
            {suggestions.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </datalist>
          <button type="button" disabled={!market.trim()} onClick={() => setAlert({ market: market.trim(), kind })}>Alert on pad</button>
          <div className="direction-pills">
            {(kind === "spot"
              ? ["buy", "sell"]
              : kind === "perp"
                ? ["long", "short"]
                : ["yes", "no"]
            ).map((s) => (
              <button
                type="button"
                aria-pressed={side === s}
                key={s}
                onClick={() => setSide(s)}
              >
                {s}
              </button>
            ))}
          </div>
          <Field
            label={
              kind === "predict"
                ? "Collateral (devnet mUSDC)"
                : "Size (USD collateral / spot notional)"
            }
          >
            <input
              type="number"
              min="0.000001"
              step="any"
              value={size}
              onChange={(e) => setSize(e.target.value)}
              required
            />
          </Field>
          {kind === "perp" && (
            <Field label="Leverage (×)">
              <input
                type="number"
                min="1"
                step="any"
                value={leverage}
                onChange={(e) => setLeverage(e.target.value)}
                required
              />
            </Field>
          )}
          <button className="primary" disabled={busy}>
            {busy ? "Reading live routes…" : "Compare routes"}
            <Icon name="arrowUpRight" />
          </button>
          <button
            type="button"
            disabled={!routing?.best || busy}
            onClick={() =>
              d.run(async () => {
                const r = await d.api("/signals", {
                  ...input(),
                  reason: "XOR Desktop order ticket",
                });
                d.notify(
                  "Proposal " +
                    r.signalState +
                    " · " +
                    r.verdict.why.join(" · "),
                );
                d.refresh();
                window.dispatchEvent(new Event("open-signals"));
              })
            }
          >
            Create gated proposal
          </button>
          <p>
            Phone signing by default. A quote is not a fill. Mainnet signing
            requires the configured real-funds acknowledgement.
          </p>
        </form>
      </div>
      <div className="market-lower">
        <section>
          <div className="section-title">
            <h2>Outcome markets.</h2>
            <button onClick={async () => {
              try { await d.api("/desk/profiles", {name:"Predictor"}); d.refresh(); }
              catch(e) { setError(e.message); }
            }}>Predict on pad</button>
            <span className="badge">pm-AMM · devnet</span>
          </div>
          <State state={pm} />
          <div className="pm-market-list">
            {pm.data?.markets?.slice(0, 12).map((m) => (
              <button
                key={m.market}
                onClick={() => {
                  product("predict");
                  setMarket(m.market);
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
              >
                <div>
                  <b>{m.name}</b>
                  <small>
                    Expiry {new Date(m.endTs * 1000).toLocaleString()}
                  </small>
                </div>
                <span>
                  <b>
                    {money(m.yesPrice == null ? null : m.yesPrice * 100, "%")}{" "}
                    YES
                  </b>
                  <small>{money(m.liquidity, "mUSDC")} liquidity</small>
                </span>
                <Icon name="arrowUpRight" />
              </button>
            ))}
          </div>
          {pm.data && !pm.data.markets?.length && (
            <Empty
              art="empty-keeper"
              title="No open outcomes."
              action={<button onClick={d.refresh}>Check devnet again</button>}
            >
              Setup required: an open, funded devnet pm-AMM market.
            </Empty>
          )}
          <details>
            <summary>Our keeper markets & setup</summary>
            <State state={ours} />
            {ours.data?.markets?.length ? (
              ours.data.markets.map((m) => <p key={m.market}>{m.name}</p>)
            ) : (
              <p>
                <img
                  className="empty-inline-art"
                  src="/desktop/media/art/empty-keeper.png"
                  alt=""
                />
                Setup required: fund and run the devnet keeper. Its actual
                created markets will appear here.
              </p>
            )}
            <a
              href={
                "/v1" +
                (d.token ? "?token=" + encodeURIComponent(d.token) : "") +
                "#predict"
              }
            >
              Resolution evidence & creator stats <Icon name="arrowUpRight" />
            </a>
          </details>
        </section>
        <section>
          <div className="section-title">
            <h2>Decisions waiting.</h2>
            <button
              onClick={() => window.dispatchEvent(new Event("open-signals"))}
            >
              All signals
            </button>
          </div>
          <State state={queue} />
          {queue.data?.signals?.length ? (
            queue.data.signals
              .slice(-5)
              .reverse()
              .map((s) => (
                <SignalCard key={s.id} signal={s} onAnswer={d.refresh} />
              ))
          ) : (
            <Empty
              title="Your call, when it counts."
              action={
                <button
                  onClick={() =>
                    document.querySelector("#v2-ticket input")?.focus()
                  }
                >
                  Build a proposal
                </button>
              }
            >
              Setup required: create a quote-backed signal. Nothing is accepted
              by default.
            </Empty>
          )}
        </section>
      </div>
      {alert && <PadPriceAlerts {...alert} onClose={() => setAlert(null)} />}
    </section>
  );
}
