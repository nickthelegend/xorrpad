import React, { useEffect, useMemo, useState } from "react";
import { useDesk, useRead, State, Field } from "../core";

const GROUPS = ["All", "Crypto", "Stocks", "Commodities", "FX"];
const fmt = (n, d = 2) => (Number.isFinite(n) ? n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }) : "—");
const decimals = (p) => (p >= 1000 ? 1 : p >= 1 ? 2 : p >= 0.01 ? 4 : 6);

function Logo({ src, label }) {
  // Real logos only (Phoenix logoUri, Jupiter icon); a missing one stays an empty disc, never a letter.
  return src ? <img className="ob-logo" src={src} alt="" width="28" height="28" loading="lazy" /> : <span className="ob-logo" aria-hidden="true" data-label={label} />;
}

function Book({ symbol, onPrice, src }) {
  const { api } = useDesk();
  const [book, setBook] = useState(null), [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    const load = async () => {
      try { const b = await api(src || `/phoenix/book?symbol=${encodeURIComponent(symbol)}&depth=12`); if (live) { setBook(b); setError(""); } }
      catch (e) { if (live) setError(e.message); }
    };
    setBook(null); load();
    const t = setInterval(load, src && /venue=(orca|raydium|meteora)/.test(src) ? 6000 : 1500);
    return () => { live = false; clearInterval(t); };
  }, [symbol, api, src]);
  if (error && !book) return <p role="alert">{error}</p>;
  if (!book) return <div className="state" role="status"><span className="loading-orbit" />Reading the book…</div>;
  // Enough decimals that neighbouring levels never print the same price (Imperial ticks at 0.001 on SOL).
  const dp = Math.max(0, ...[...book.bids, ...book.asks].slice(0, 12).map((r) => (String(r[0]).split(".")[1] || "").length));
  const d = book.kind === "clmm" ? decimals(book.mid || 1) + 1 : Math.min(6, Math.max(decimals(book.mid || 1), dp)), max = Math.max(...book.bids.map((r) => r[1]), ...book.asks.map((r) => r[1]), 1);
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
      <div className="ob-mid"><b>{fmt(book.mid, d)}</b><small>{book.kind === "clmm" ? `Pool price · fee ${book.feeBps ?? book.binStepBps} bps` : `Spread ${fmt(book.spread, d)} · ${book.spreadBps} bps`}{book.mark ? ` · mark ${fmt(book.mark, d)}` : ""}{book.live === false ? " · feed paused" : ""}</small></div>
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

const VENUES = [["phoenix", "Phoenix"], ["imperial", "Imperial"], ["orca", "Orca"], ["raydium-clmm", "Raydium CLMM"], ["meteora-dlmm", "Meteora DLMM"]];

/** Every book in one place: Phoenix and Imperial order books, and three CLMM pools drawn as ladders. */
export function OrderBooks() {
  const [venue, setVenue] = useState("phoenix");
  return (
    <div className="ob-venues">
      <div className="ob-chips" role="group" aria-label="Venue">
        {VENUES.map(([id, label]) => <button type="button" key={id} aria-pressed={venue === id} onClick={() => setVenue(id)}>{label}</button>)}
      </div>
      <Compare />
      {venue === "phoenix" && <PhoenixBook />}
      {venue === "imperial" && <ImperialBook />}
      {!["phoenix", "imperial"].includes(venue) && <PoolLadder venue={venue} label={VENUES.find((v) => v[0] === venue)[1]} />}
    </div>
  );
}

function Compare() {
  const cmp = useRead("/books/compare?market=SOL", 10000, true);
  return (
    <section className="surface ob-compare" aria-label="SOL top of book on every venue">
      <div className="section-title"><h2>SOL · every venue</h2><span className="badge">live</span></div>
      <State state={cmp} title="Books unavailable" />
      <ul>
        {(cmp.data?.rows || []).map((r) => (
          <li key={r.venue}>
            <b>{r.name}</b>
            {r.error ? <small role="alert">{r.error}</small> : <>
              {r.kind === "clmm" ? <span>{fmt(r.mid, 3)}</span> : <><span className="bid">{fmt(r.bid?.[0], 3)}</span><span className="ask">{fmt(r.ask?.[0], 3)}</span></>}
              <small>{r.kind === "clmm" ? `pool · fee ${r.feeBps ?? "—"} bps` : `${r.spreadBps} bps`}</small>
            </>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ImperialBook() {
  const markets = useRead("/imperial/markets", 60000, true);
  const [group, setGroup] = useState("All"), [q, setQ] = useState(""), [symbol, setSymbol] = useState("SOL");
  const rows = useMemo(() => (markets.data?.markets || []).filter((m) => (group === "All" || m.group === group) &&
    (!q || m.symbol.toLowerCase().includes(q.toLowerCase()))), [markets.data, group, q]);
  const market = markets.data?.markets.find((m) => m.symbol === symbol) || markets.data?.markets[0];
  return (
    <div className="ob-layout">
      <section className="surface ob-list" aria-label="Imperial markets">
        <div className="section-title"><h2>Imperial</h2><span className="badge">{markets.data?.count ?? "…"} markets</span></div>
        <div className="ob-chips" role="group" aria-label="Asset class">
          {GROUPS.map((g) => <button type="button" key={g} aria-pressed={group === g} onClick={() => setGroup(g)}>{g}</button>)}
        </div>
        <input className="ob-search" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search Imperial markets" />
        <State state={markets} title="Imperial unavailable" />
        <ul>
          {rows.slice(0, 120).map((m) => (
            <li key={m.symbol}>
              <button type="button" aria-pressed={market?.symbol === m.symbol} onClick={() => setSymbol(m.symbol)}>
                <span><b>{m.symbol}</b><small>{m.mark != null ? `$${fmt(m.mark, decimals(m.mark))}` : "—"}</small></span>
                <small>{m.maxLeverage}×</small>
              </button>
            </li>
          ))}
        </ul>
      </section>
      {market && (
        <section className="surface ob-trade" aria-label={`${market.symbol} on Imperial`}>
          <div className="section-title">
            <h2 className="ob-title">{market.symbol}-PERP</h2>
            <span className="badge">Imperial · 1 bp fee</span>
          </div>
          <div className="ob-trade-grid">
            <Book symbol={market.symbol} src={`/books/l2?venue=imperial&market=${encodeURIComponent(market.symbol)}&depth=12`} onPrice={() => {}} />
            <ImperialTicket market={market} />
          </div>
        </section>
      )}
    </div>
  );
}

function ImperialTicket({ market }) {
  const { api, notify } = useDesk();
  const [side, setSide] = useState("long"), [lev, setLev] = useState(2), [busy, setBusy] = useState(false), [built, setBuilt] = useState(null);
  useEffect(() => { setBuilt(null); setLev((l) => Math.min(l, market.maxLeverage)); }, [market.symbol]);
  return (
    <form className="ob-ticket" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setBuilt(null);
      const f = new FormData(e.currentTarget);
      try { setBuilt(await api("/imperial/order", { market: market.symbol, side, usd: Number(f.get("usd")), leverage: lev, slippageBps: 50, wallet: f.get("wallet") })); }
      catch (err) { notify(err.message); } finally { setBusy(false); }
    }}>
      <div className="ob-sides" role="group" aria-label="Side">
        <button type="button" className="buy" aria-pressed={side === "long"} onClick={() => setSide("long")}>Long</button>
        <button type="button" className="sell" aria-pressed={side === "short"} onClick={() => setSide("short")}>Short</button>
      </div>
      <Field label="Collateral (USDC)"><input name="usd" type="number" min="1" step="1" defaultValue="10" inputMode="decimal" required /></Field>
      <Field label={`Leverage · ${lev}×`}><input type="range" min="1" max={Math.min(50, market.maxLeverage)} step="1" value={lev} onChange={(e) => setLev(Number(e.target.value))} /></Field>
      <Field label="Owner wallet"><input name="wallet" placeholder="Solana address" required /></Field>
      <dl className="ob-facts">
        <div><dt>Fee</dt><dd>1 bp open · 1 bp close</dd></div>
        <div><dt>Funding 1 h</dt><dd>{market.fundingRate1hPct != null ? `${fmt(market.fundingRate1hPct, 4)}%` : "—"}</dd></div>
        <div><dt>Network</dt><dd>Solana mainnet only</dd></div>
      </dl>
      <button className={"primary ob-submit " + (side === "long" ? "buy" : "sell")} disabled={busy}>Build {side} {market.symbol}</button>
      {built && (
        <div className="ob-order" role="status">
          <dl className="ob-facts">
            <div><dt>Size</dt><dd>${fmt(built.order.sizeUsd / 1e6)} at mark {fmt(built.mark, decimals(built.mark))}</dd></div>
            <div><dt>Slippage</dt><dd>{built.order.slippageBps} bps</dd></div>
          </dl>
          <p>{built.next}</p>
          <details><summary>Order body</summary><pre>{JSON.stringify(built.order, null, 2)}</pre></details>
        </div>
      )}
    </form>
  );
}

function PoolLadder({ venue, label }) {
  return (
    <section className="surface ob-trade" aria-label={`${label} SOL/USDC as an order book`}>
      <div className="section-title"><h2 className="ob-title">SOL / USDC · {label}</h2><span className="badge">pool liquidity · 10 bps levels</span></div>
      <div className="ob-trade-grid">
        <Book symbol={venue} src={`/books/l2?venue=${venue}&market=SOL&depth=12&step=10`} onPrice={() => {}} />
        <div className="ob-ticket">
          <p>A pool has no orders. Each level is the SOL its liquidity holds across 10 bps of price: what a taker can buy above, or sell below, before the price moves past that level.</p>
          <p><small>Read from {venue === "raydium-clmm" ? "Raydium's API v3 (liquidity by tick)" : venue === "orca" ? "Orca's Whirlpools SDK (tick arrays)" : "Meteora's DLMM SDK (bins)"} on Solana mainnet. Swaps route through Jupiter.</small></p>
        </div>
      </div>
    </section>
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
