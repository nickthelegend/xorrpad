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
  return { status: () => ({ ...status }), openNow, stop() { stopped = true; ctrl?.abort(); } };
}
