import React, { useEffect, useMemo, useState } from "react";
import { useDesk, useRead, State, Field } from "../core";

const GROUPS = ["All", "Crypto", "Stocks", "Commodities", "FX"];
const fmt = (n, d = 2) => (Number.isFinite(n) ? n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }) : "—");
const decimals = (p) => (p >= 1000 ? 1 : p >= 1 ? 2 : p >= 0.01 ? 4 : 6);

function Logo({ src, label }) {
  // Real logos only (Phoenix logoUri, Jupiter icon); a missing one stays an empty disc, never a letter.
  return src ? <img className="ob-logo" src={src} alt="" width="28" height="28" loading="lazy" /> : <span className="ob-logo" aria-hidden="true" data-label={label} />;
}

function Book({ symbol, onPrice }) {
  const { api } = useDesk();
  const [book, setBook] = useState(null), [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    const load = async () => {
      try { const b = await api(`/phoenix/book?symbol=${encodeURIComponent(symbol)}&depth=12`); if (live) { setBook(b); setError(""); } }
      catch (e) { if (live) setError(e.message); }
    };
    setBook(null); load();
    const t = setInterval(load, 1500);
    return () => { live = false; clearInterval(t); };
  }, [symbol, api]);
  if (error && !book) return <p role="alert">{error}</p>;
  if (!book) return <div className="state" role="status"><span className="loading-orbit" />Reading the book…</div>;
  const d = decimals(book.mid || 1), max = Math.max(...book.bids.map((r) => r[1]), ...book.asks.map((r) => r[1]), 1);
  const row = (side) => ([price, size]) => (
    <button type="button" key={side + price} className={"ob-row " + side} onClick={() => onPrice(price)}>
      <i style={{ width: `${(size / max) * 100}%` }} aria-hidden="true" />
      <span>{fmt(price, d)}</span><span>{fmt(size, 2)}</span>
    </button>
  );
  return (
    <div className="ob-book" aria-label={`${symbol} order book`}>
      <div className="ob-head"><span>Price</span><span>Size</span></div>
      <div className="ob-asks">{[...book.asks].reverse().map(row("ask"))}</div>
      <div className="ob-mid"><b>{fmt(book.mid, d)}</b><small>Spread {fmt(book.spread, d)} · {book.spreadBps} bps</small></div>
      <div className="ob-bids">{book.bids.map(row("bid"))}</div>
    </div>
  );
}

function Ticket({ market, price }) {
  const { api, notify } = useDesk();
  const [side, setSide] = useState("buy"), [type, setType] = useState("market"), [lev, setLev] = useState(2), [busy, setBusy] = useState(false);
  const [limit, setLimit] = useState(""), [order, setOrder] = useState(null);
  useEffect(() => { if (price) { setLimit(String(price)); if (type === "market") setType("limit"); } }, [price]);
  useEffect(() => { setLev((l) => Math.min(l, market.maxLeverage)); setOrder(null); }, [market.symbol]);
  return (
    <form className="ob-ticket" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setOrder(null);
      const f = new FormData(e.currentTarget);
      try { setOrder(await api("/phoenix/order", { symbol: market.symbol, side, type, usd: Number(f.get("usd")), leverage: lev, price: type === "market" ? null : Number(limit) })); }
      catch (err) { notify(err.message); } finally { setBusy(false); }
    }}>
      <div className="ob-sides" role="group" aria-label="Side">
        <button type="button" className="buy" aria-pressed={side === "buy"} onClick={() => setSide("buy")}>Buy</button>
        <button type="button" className="sell" aria-pressed={side === "sell"} onClick={() => setSide("sell")}>Sell</button>
      </div>
      <div className="ob-types" role="group" aria-label="Order type">
        {[["market", "Market"], ["limit", "Limit"], ["post", "Post-only"]].map(([id, label]) => (
          <button type="button" key={id} aria-pressed={type === id} onClick={() => setType(id)}>{label}</button>
        ))}
      </div>
      {type !== "market" && <Field label="Price"><input value={limit} onChange={(e) => setLimit(e.target.value)} inputMode="decimal" required /></Field>}
      <Field label="Size (USDC)"><input name="usd" type="number" min="1" step="1" defaultValue="10" inputMode="decimal" required /></Field>
      <Field label={`Leverage · ${lev}×`}>
        <input type="range" min="1" max={market.maxLeverage} step="1" value={lev} onChange={(e) => setLev(Number(e.target.value))} />
      </Field>
      <dl className="ob-facts">
        <div><dt>Fee</dt><dd>{market.takerFeeBps} bps taker · {market.makerFeeBps} maker</dd></div>
        <div><dt>Max</dt><dd>{market.maxLeverage}×{market.isolatedOnly ? " · isolated" : ""}</dd></div>
      </dl>
      <button className={"primary ob-submit " + side} disabled={busy}>{side === "buy" ? "Buy" : "Sell"} {market.symbol}</button>
      {order && (
        <div className="ob-order" role="status">
          <dl className="ob-facts">
            <div><dt>Size</dt><dd>{order.baseUnits} {order.market} · ${fmt(order.notionalUsd)}</dd></div>
            <div><dt>Limit</dt><dd>{fmt(order.limitPrice, decimals(order.limitPrice))}</dd></div>
            <div><dt>Simulated</dt><dd>{order.simulation.ok ? `OK · ${order.simulation.unitsConsumed.toLocaleString()} CU` : "Refused"}</dd></div>
          </dl>
          {!order.simulation.ok && <p role="alert">{order.simulation.log?.at(-1) || JSON.stringify(order.simulation.err)}</p>}
          {order.simulation.ok && (order.transaction.requestUrl
            ? <a className="button primary" href={order.transaction.requestUrl}>Sign in wallet</a>
            : <p>{order.transaction.setupRequired}</p>)}
          <details><summary>Unsigned transaction</summary><pre>{order.transaction.unsignedTx}</pre></details>
        </div>
      )}
    </form>
  );
}

export function PhoenixBook() {
  const markets = useRead("/phoenix/markets", 60000, true);
  const [group, setGroup] = useState("All"), [q, setQ] = useState(""), [symbol, setSymbol] = useState("SOL"), [price, setPrice] = useState(null);
  const rows = useMemo(() => (markets.data?.markets || []).filter((m) => (group === "All" || m.group === group) &&
    (!q || m.symbol.toLowerCase().includes(q.toLowerCase()) || m.name.toLowerCase().includes(q.toLowerCase()))), [markets.data, group, q]);
  const market = markets.data?.markets.find((m) => m.symbol === symbol) || markets.data?.markets[0];
  return (
    <div className="ob-layout">
      <section className="surface ob-list" aria-label="Phoenix markets">
        <div className="section-title"><h2>Phoenix</h2><span className="badge">{markets.data?.count ?? "…"} markets</span></div>
        <div className="ob-chips" role="group" aria-label="Asset class">
          {GROUPS.map((g) => <button type="button" key={g} aria-pressed={group === g} onClick={() => setGroup(g)}>{g}</button>)}
        </div>
        <input className="ob-search" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search markets" />
        <State state={markets} title="Phoenix unavailable" />
        <ul>
          {rows.map((m) => (
            <li key={m.symbol}>
              <button type="button" aria-pressed={market?.symbol === m.symbol} onClick={() => { setSymbol(m.symbol); setPrice(null); }}>
                <Logo src={m.logo} label={m.symbol} />
                <span><b>{m.symbol}</b><small>{m.name}</small></span>
                <small>{m.maxLeverage}×</small>
              </button>
            </li>
          ))}
        </ul>
      </section>
      {market && (
        <section className="surface ob-trade" aria-label={`${market.symbol} trading`}>
          <div className="section-title">
            <h2 className="ob-title"><Logo src={market.logo} label={market.symbol} /> {market.symbol}-PERP</h2>
            <span className="badge">{market.group}</span>
          </div>
          <div className="ob-trade-grid">
            <Book symbol={market.symbol} onPrice={setPrice} />
            <Ticket market={market} price={price} />
          </div>
        </section>
      )}
    </div>
  );
}

export function XStocks() {
  const [q, setQ] = useState(""), [limit, setLimit] = useState(60);
  const list = useRead(`/xstocks?q=${encodeURIComponent(q)}&limit=${limit}`, 0, true);
  return (
    <section className="surface xs-list" aria-label="xStocks">
      <div className="section-title"><h2>xStocks</h2><span className="badge">{list.data ? `${list.data.matched} of ${list.data.total}` : "…"}</span></div>
      <input className="ob-search" placeholder="Search stocks" value={q} onChange={(e) => { setQ(e.target.value); setLimit(60); }} aria-label="Search xStocks" />
      <State state={list} title="xStocks unavailable" />
      <ul>
        {(list.data?.rows || []).map((t) => (
          <li key={t.mint}>
            <Logo src={t.icon} label={t.symbol} />
            <span><b>{t.symbol}</b><small>{t.name}</small></span>
            <span className="xs-num">{t.usdPrice != null ? `$${fmt(t.usdPrice)}` : "—"}</span>
            {t.phoenixPerp ? <span className="badge new">Perp on Phoenix</span> : <span />}
          </li>
        ))}
      </ul>
      {list.data && list.data.matched > list.data.rows.length && <button type="button" onClick={() => setLimit((l) => l + 60)}>Show more</button>}
    </section>
  );
}
