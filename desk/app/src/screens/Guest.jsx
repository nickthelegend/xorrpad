// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The XOR demo: a guest talks to the desk's agent (typed, or hold to talk), sees the call it makes, and confirms it
 * here, or the owner holds YES on the pad. The pass token lives in the URL fragment (#guest?g=…) and is sent only in
 * the x-guest-token header. Same XORR tokens as the desk; no navigation to anything the owner keeps. */
import React, { useEffect, useRef, useState } from "react";
import { XorrWordmark } from "../brand/XorrMark";

const token = () => new URLSearchParams(location.hash.split("?")[1] || "").get("g") || "";
async function call(path, body, raw) {
  const r = await fetch(path, { method: body === undefined ? "GET" : "POST",
    headers: { "x-guest-token": token(), ...(raw ? { "content-type": "application/octet-stream" } : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: raw ? body : JSON.stringify(body) }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Error(j.error || `HTTP ${r.status}`);
  return j;
}
const money = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return "—";
  if (n > 0 && n < 0.01) return `$${n.toPrecision(2)}`;
  return `$${n.toFixed(2).replace(/\.00$/, "")}`;
};
const STATE = { awaiting: "Waiting for you", accepted: "Confirmed", signed: "Sending", executed: "Filled", refused: "Declined", expired: "Expired", failed: "Failed" };
const VENUE = { meteora: "Meteora", jupiter: "Jupiter", phoenix: "Phoenix", pmamm: "XORR Markets", jupperps: "Jupiter Perps", imperial: "Imperial" };

/** Microphone -> 16 kHz mono 16-bit PCM, the format the desk's /voice takes. */
async function recorder() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  const ctx = new AudioContext(), src = ctx.createMediaStreamSource(stream), node = ctx.createScriptProcessor(4096, 1, 1), parts = [];
  node.onaudioprocess = (e) => parts.push(new Float32Array(e.inputBuffer.getChannelData(0)));
  src.connect(node); node.connect(ctx.destination);
  return async () => {
    node.disconnect(); src.disconnect(); stream.getTracks().forEach((t) => t.stop());
    const rate = ctx.sampleRate; await ctx.close();
    const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
    const ratio = rate / 16000, out = new Int16Array(Math.floor(all.length / ratio));
    for (let i = 0; i < out.length; i++) { const v = Math.max(-1, Math.min(1, all[Math.floor(i * ratio)])); out[i] = v < 0 ? v * 0x8000 : v * 0x7fff; }
    return out.buffer.slice(0, Math.min(out.byteLength, 384000));
  };
}

function Call({ c, onDone }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const t = c.terms || {};
  const act = async (path, body) => { setBusy(true); setError(""); try { onDone((await call(path, body)).call); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  const open = c.state === "awaiting";
  return (
    <article className="guest-call surface" aria-label="The agent's call">
      <div className="section-title"><h2>{String(c.side || "").toLowerCase() === "buy" ? "Buy" : "Sell"} {c.symbol}</h2><span className={"badge " + (c.state === "executed" ? "new" : "")}>{STATE[c.state] || c.state}</span></div>
      <dl className="guest-terms">
        <div><dt>Size</dt><dd>{money(c.usd)}</dd></div>
        <div><dt>Venue</dt><dd>{VENUE[t.venue || c.venue] || t.venue || c.venue || "—"}</dd></div>
        <div><dt>Price</dt><dd>{t.price ? `$${Number(t.price).toPrecision(6).replace(/\.?0+$/, "")}` : "—"}</dd></div>
        <div><dt>Fee</dt><dd>{t.fee === "unknown" || t.fee === undefined ? "inside the quote" : money(t.fee)}</dd></div>
      </dl>
      {c.why?.length > 0 && !/manual acceptance/i.test(c.why.at(-1)) && <p className="guest-why">{c.why.at(-1)}</p>}
      {open && (
        <div className="guest-actions">
          <button className="primary" disabled={busy || !c.fingerprint} onClick={() => act("/guest/api/confirm", { id: c.id, fingerprint: c.fingerprint })}>Confirm</button>
          <button disabled={busy} onClick={() => act("/guest/api/decline", { id: c.id })}>Decline</button>
          <small>or the owner holds YES on the pad</small>
        </div>
      )}
      {c.receipt && <p className="guest-fill">Filled · <a href={c.receipt.explorer} target="_blank" rel="noreferrer">{c.receipt.signature.slice(0, 10)}… on {c.receipt.cluster === "localfork" ? "the local mainnet fork" : c.receipt.cluster}</a></p>}
      {c.error && <p role="alert">{c.error}</p>}
      {error && <p role="alert">{error}</p>}
    </article>
  );
}

export function Guest() {
  const [state, setState] = useState(null), [fatal, setFatal] = useState(""), [lines, setLines] = useState([]), [busy, setBusy] = useState(false);
  const [rec, setRec] = useState(null), stop = useRef(null), input = useRef(null);
  const refresh = () => call("/guest/api/state").then(setState).catch((e) => setFatal(e.message));
  useEffect(() => { refresh(); const t = setInterval(refresh, 3000); return () => clearInterval(t); }, []);
  const answer = (r) => {
    setLines((l) => [...l, ...(r.heard ? [{ who: "you", text: r.heard }] : []), { who: "xor", text: r.reply }]);
    if (r.audio) new Audio("data:audio/wav;base64," + r.audio).play().catch(() => {});
    refresh();
  };
  const say = async (text) => {
    setBusy(true);
    try { answer(await call("/guest/api/say", { text })); } catch (e) { setLines((l) => [...l, { who: "you", text }, { who: "error", text: e.message }]); } finally { setBusy(false); }
  };
  const talk = async (down) => {
    if (down) { try { stop.current = await recorder(); setRec(true); } catch { setLines((l) => [...l, { who: "error", text: "Microphone not available here: type instead." }]); } return; }
    if (!stop.current) return;
    const pcm = await stop.current(); stop.current = null; setRec(false); setBusy(true);
    try { answer(await call("/guest/api/voice", pcm, true)); } catch (e) { setLines((l) => [...l, { who: "error", text: e.message }]); } finally { setBusy(false); }
  };
  if (fatal && !state) return <main className="guest"><header className="guest-head"><span className="wordmark"><XorrWordmark /></span></header><section className="surface"><h1>XOR demo</h1><p role="alert">{fatal}</p></section></main>;
  const pass = state?.pass;
  return (
    <main className="guest" id="main">
      <header className="guest-head">
        <span className="wordmark"><XorrWordmark /></span><span>XOR demo</span>
        {pass && <span className="badge">{money(pass.capUsd)} a trade · {money(Math.max(0, pass.totalUsd - pass.spentUsd))} left</span>}
      </header>
      <section className="surface guest-chat" aria-label="Talk to XOR">
        <h1>Talk to XOR</h1>
        <p className="guest-sub">Ask about a market, or ask for a trade: "buy $3 of SOL". XOR checks the desk's limits, then calls it. You confirm, or the owner holds YES on the pad.{state && !state.armed ? " The desk is stopped right now." : ""}</p>
        <ol className="guest-lines" aria-live="polite">
          {lines.map((l, i) => <li key={i} className={l.who}><b>{l.who === "xor" ? "XOR" : l.who === "you" ? "You" : "!"}</b><span>{l.text}</span></li>)}
          {busy && <li className="xor"><b>XOR</b><span className="loading-orbit" aria-label="thinking" /></li>}
        </ol>
        <form className="guest-input" onSubmit={(e) => { e.preventDefault(); const v = input.current.value.trim(); if (v) { input.current.value = ""; say(v); } }}>
          <input ref={input} placeholder="Ask XOR…" maxLength={400} aria-label="Message" disabled={busy} />
          <button type="button" className={"guest-mic" + (rec ? " on" : "")} aria-pressed={!!rec} disabled={busy && !rec}
            onPointerDown={() => talk(true)} onPointerUp={() => talk(false)} onPointerLeave={() => rec && talk(false)}>{rec ? "Listening…" : "Hold to talk"}</button>
          <button className="primary" disabled={busy}>Send</button>
        </form>
      </section>
      <section className="guest-calls" aria-label="Calls">
        {(state?.calls || []).map((c) => <Call key={c.id} c={c} onDone={refresh} />)}
      </section>
      <footer className="guest-foot"><small>Trades run on the owner's desk inside the limits it remembers. A demo link can't reach wallets, keys or settings.</small></footer>
    </main>
  );
}
