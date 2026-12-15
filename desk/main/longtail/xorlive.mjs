// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The desk follows XOR Live (apps/xor-live): the hosted XOR agent that reads CoinGecko's REST and live trade stream.
 * Each open call it makes lands on the pad as one spoken, gated decision (LongTail.adopt); a fill on the pad goes back
 * to XOR Live, which then grades the position from the live trade stream. Off unless XOR_LIVE_URL is set.
 *
 *   XOR_LIVE_URL     e.g. https://xor-live.201-18-198-162.sslip.io (or http://127.0.0.1:8790)
 *   XOR_FILL_TOKEN   bearer for POST /api/fills (without it fills stay on the desk and a note says so) */
export function followXorLive({ url = process.env.XOR_LIVE_URL, fillToken = process.env.XOR_FILL_TOKEN, longtail, publish = () => {}, log = () => {} } = {}) {
  if (!url) return null;
  const base = url.replace(/\/+$/, "");
  let stopped = false, ctrl = null, backoff = 2000;
  const status = { url: base, connected: false, lastEventAt: null, adopted: 0, error: null };

  longtail.onXorFill = async call => {
    if (!fillToken) { publish({ type: "xorlive", error: "Setup required: XOR_FILL_TOKEN (the fill stays on the desk)" }); return; }
    try {
      const r = await fetch(`${base}/api/fills`, { method: "POST", headers: { authorization: `Bearer ${fillToken}`, "content-type": "application/json" }, signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({ callId: call.xorLive, via: "pad", network: call.cluster === "mainnet-beta" || call.cluster === "mainnet" ? "mainnet" : "fork", signature: call.signature, usd: call.usd }) });
      if (!r.ok) throw new Error(`XOR Live answered ${r.status}`);
      publish({ type: "xorlive", fill: call.xorLive });
    } catch (e) { publish({ type: "xorlive", error: `fill report failed: ${e.message}` }); }
  };

  /** Take XOR Live's open call, if there is one (on connect, and when the owner switches long-tail calls on). */
  async function openNow() {
    const l = await (await fetch(`${base}/api/live`, { signal: AbortSignal.timeout(15_000) })).json();
    if (!l.openCall) return { ok: true, call: null };
    await onCall(l.openCall);
    return { ok: true, call: l.openCall.id };
  }

  /** What XOR Live sees right now, short enough for a spoken answer: the scan, the survivors' last minute on
   * CoinGecko's live stream, its last decisions, the open call and the positions it is grading. */
  async function live() {
    const r = await fetch(`${base}/api/live`, { signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error(`XOR Live answered ${r.status}`);
    const l = await r.json();
    return {
      at: l.at, attribution: l.attribution?.text || "Data by CoinGecko",
      scan: l.scan && { at: l.scan.at, poolsRead: l.scan.discovered, passedScreen: l.scan.passed, nextScanInSeconds: l.nextScanInSeconds },
      stream: l.stream && { live: !!l.stream.ready, pools: l.stream.pools, tradesHeard: l.stream.trades, error: l.stream.error },
      watching: (l.pools || []).slice(0, 8).map(p => ({ symbol: p.symbol, dex: p.dex, survivor: !!p.survivor,
        last60s: p.live60s && { trades: p.live60s.trades, buyUsd: p.live60s.buyUsd, sellUsd: p.live60s.sellUsd, buyers: p.live60s.buyers, sellers: p.live60s.sellers } })),
      decisions: (l.agent || []).slice(0, 3).map(a => ({ at: a.at, trigger: a.trigger, outcome: a.outcome })),
      openCall: l.openCall && { id: l.openCall.id, symbol: l.openCall.symbol, reason: l.openCall.reason, expiresAt: l.openCall.exp },
      positions: (l.positions || []).slice(0, 5),
    };
  }

  async function onCall(c) {
    if (c.state !== "open") return;
    const r = await fetch(`${base}/api/call/${encodeURIComponent(c.id)}?deep=1`, { signal: AbortSignal.timeout(15_000) });
    if (!r.ok) { publish({ type: "xorlive", error: `call ${c.id}: XOR Live answered ${r.status}` }); return; }
    const full = await r.json();
    const out = await longtail.adopt(full, full.deep);
    if (out.ok && out.raised) status.adopted++;
    publish({ type: "xorlive", call: c.id, adopted: !!out.raised, error: out.error || out.refused || null });
    log(`XOR Live call ${c.symbol}: ${out.raised ? "on the pad" : out.error || out.refused}`);
  }

  (async function loop() {
    while (!stopped) {
      ctrl = new AbortController();
      try {
        const r = await fetch(`${base}/api/stream`, { signal: ctrl.signal, headers: { accept: "text/event-stream" } });
        if (!r.ok || !r.body) throw new Error(`stream HTTP ${r.status}`);
        status.connected = true; status.error = null; backoff = 2000;
        // A call made before the desk connected is still the owner's to take while it is open.
        openNow().catch(() => {});
        const dec = new TextDecoder(); let buf = "";
        for await (const chunk of r.body) {
          buf += dec.decode(chunk, { stream: true });
          let i;
          while ((i = buf.indexOf("\n\n")) >= 0) {
            const block = buf.slice(0, i); buf = buf.slice(i + 2);
            const ev = /^event: (.+)$/m.exec(block)?.[1], data = /^data: (.+)$/m.exec(block)?.[1];
            if (!ev || !data) continue;
            status.lastEventAt = new Date().toISOString();
            if (ev === "call") onCall(JSON.parse(data)).catch(e => publish({ type: "xorlive", error: e.message }));
            else if (ev === "agent" || ev === "fill") publish({ type: `xorlive_${ev}`, ...JSON.parse(data) });
          }
        }
        throw new Error("stream ended");
      } catch (e) {
        status.connected = false; if (stopped) return;
        status.error = e.message; log(`XOR Live: ${e.message}; again in ${backoff / 1000}s`);
        await new Promise(r => setTimeout(r, backoff)); backoff = Math.min(60_000, backoff * 2);
      }
    }
  })();
  return { status: () => ({ ...status }), openNow, live, stop() { stopped = true; ctrl?.abort(); } };
}

/** XOR Live's public reads for the pad's voice agent: XOR's graded record and CoinGecko's trending Solana pools. */
function xorLiveBase(env) {
  const url = String(env.XOR_LIVE_URL || "").replace(/\/+$/, "");
  if (!url) throw new Error("Setup required: XOR_LIVE_URL (the hosted XOR Live agent)");
  return url;
}
async function xorLiveGet(path, env) {
  const base = xorLiveBase(env);
  let r;
  try { r = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(15_000) }); }
  catch (e) { throw new Error(`XOR Live did not answer ${path}: ${e.name === "TimeoutError" ? "timed out" : e.message}`); }
  const j = await r.json().catch(() => null);
  if (!r.ok || !j) throw new Error(`XOR Live answered ${r.status} on ${path}${j?.error ? `: ${j.error}` : ""}`);
  return j;
}
/** XOR's record from GET /api/badge: calls graded (wins + losses), total P&L %, the last few (open ones not graded yet). */
export async function xorRecord({ env = process.env } = {}) {
  const b = await xorLiveGet("/api/badge", env), rec = b.record;
  if (!rec || !Number.isFinite(rec.n)) throw new Error("XOR Live sent no record");
  return { graded: rec.n, wins: rec.wins, losses: rec.losses, openNow: (rec.last || []).filter(x => x.result === "open").length, pnlPct: rec.pnlPct,
    last: (rec.last || []).slice(0, 5).map(x => ({ symbol: x.sym, result: x.result, pnlPct: x.pnlPct, minutesAgo: Number.isFinite(x.ago) ? Math.round(x.ago / 60) : null })),
    now: { state: b.state, note: b.note, openCall: b.call ? { symbol: b.call.sym ?? b.call.symbol ?? null } : null, position: b.pos ?? null },
    attribution: b.src || "Data by CoinGecko" };
}
/** CoinGecko's trending Solana pools from GET /api/trending: symbol, mint, price, 24 h change, volume and liquidity. */
export async function xorTrending({ env = process.env } = {}) {
  const t = await xorLiveGet("/api/trending", env);
  if (!Array.isArray(t.pools)) throw new Error("XOR Live sent no trending pools");
  const r2 = v => Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
  return { at: t.at, attribution: t.source || "Data by CoinGecko",
    pools: t.pools.slice(0, 10).map(p => ({ symbol: p.sym, name: p.name, mint: p.mint, priceUsd: Number.isFinite(p.priceUsd) ? Number(p.priceUsd.toPrecision(3)) : null,
      change24hPct: r2(p.change24h), volume24hUsd: Number.isFinite(p.volume24h) ? Math.round(p.volume24h) : null, liquidityUsd: Number.isFinite(p.liquidityUsd) ? Math.round(p.liquidityUsd) : null, pool: p.pool })) };
}
/** One trending token by symbol (case-insensitive) or mint; throws a readable error when it is not trending now. */
export async function trendingToken(symbolOrMint, { env = process.env } = {}) {
  const want = String(symbolOrMint || "").trim().replace(/^\$/, ""), t = await xorTrending({ env });
  const hits = t.pools.filter(p => p.mint === want || String(p.symbol).toLowerCase() === want.toLowerCase());
  if (!hits.length) throw new Error(`${want} is not in CoinGecko's trending Solana pools right now (trending: ${t.pools.map(p => p.symbol).join(", ") || "none"})`);
  if (hits.length > 1 && !hits.every(h => h.mint === hits[0].mint)) throw new Error(`${want} names ${hits.length} different trending tokens: say which by its mint`);
  return { ...hits[0], attribution: t.attribution };
}
