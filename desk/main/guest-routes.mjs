// MIT · Copyright (c) 2026 Nivesh Gajengi
/** HTTP for the XOR demo (guest.mjs). Guest paths authenticate with the pass token in `x-guest-token`, never with
 * the desk's PAD_TOKEN; owner paths (/guest/passes…) sit behind the desk's normal bearer token.
 *   POST /guest/passes {capUsd, totalUsd, minutes, label}  owner: create a link (token returned once)
 *   GET  /guest/passes                                    owner: list passes (no tokens)
 *   POST /guest/passes/revoke {id}                        owner: close a link
 *   GET  /guest/api/state                                 guest: limits, spend, the calls this pass made
 *   POST /guest/api/say {text}                            guest: talk to the agent (answer, or a gated call)
 *   POST /guest/api/voice  (16 kHz mono PCM16 body)       guest: the same, spoken; returns the transcript + reply audio
 *   POST /guest/api/confirm {id, fingerprint}             guest: confirm a call this pass made (same as ✓ on the pad)
 *   POST /guest/api/decline {id}                          guest: decline it */
import { guestRefusal } from "./guest.mjs";
import { parseIntent, pcmToWav } from "./voice.mjs";
import { strategyIntent } from "./strategy-voice.mjs";

export const GUEST_ROUTES = { "/guest/passes": ["GET", "POST"], "/guest/passes/revoke": ["POST"], "/guest/api/state": ["GET"], "/guest/api/say": ["POST"],
  "/guest/api/voice": ["POST"], "/guest/api/confirm": ["POST"], "/guest/api/decline": ["POST"] };

/** The call as a guest may see it: the trade terms the pad shows, its state and its receipt. */
function callView(s) {
  if (!s) return null;
  const p = s.proposal || {}, best = p.routing?.best || {};
  return { id: s.id, state: s.state, createdAt: s.createdAt, expiresAt: new Date(s.expiresAt).toISOString(), terms: s.trusted || null, fingerprint: s.fingerprint || null,
    side: p.signal?.side, symbol: p.signal?.symbol, usd: p.verdict?.sizeUsd, venue: best.venue || p.signal?.venue || null,
    why: (p.verdict?.why || []).slice(-2), receipt: s.receipt ? { signature: s.receipt.signature, explorer: s.receipt.explorer, cluster: s.receipt.cluster } : null, error: s.error || null };
}

export function guestDesk({ passes, state, onKey, signals, acceptTrade, transcribe, speak }) {
  // A filled guest call counts against its pass.
  signals.on("event", e => {
    if (e.type !== "receipt") return;
    const pass = passes.byCall(e.receipt?.signalId);
    if (pass) passes.spend(pass, Number(e.receipt.usd) || 0);
  });

  async function say(pass, text) {
    text = String(text || "").trim();
    if (!text || text.length > 400) throw Object.assign(new Error("Say something (up to 400 characters)"), { status: 400 });
    passes.pace(pass);
    const no = guestRefusal(text, strategyIntent(text)?.kind);
    if (no) return { heard: text, reply: no, call: null };
    if (!state.armed) return { heard: text, reply: "The desk is stopped (KILL on the pad). The owner has to re-arm it.", call: null };
    const intent = parseIntent(text, state.agent, state.market);
    if (intent?.sizeUsd) {
      const over = passes.room(pass, intent.sizeUsd);
      if (over) return { heard: text, reply: over, call: null };
    }
    const before = state.pending?.id || null;
    const r = await onKey("mic", { text, guest: true });
    if (r?.ok === false) return { heard: text, reply: r.error, call: null };
    const id = state.pending?.id && state.pending.id !== before ? state.pending.id : null;
    if (id) passes.own(pass, id);
    const call = id ? callView(signals.get(id)) : null;
    const reply = r.reply || (r.verdict ? (r.verdict.action === "EXECUTE"
      ? `Calling it: ${String(r.signal.side).toLowerCase()} $${r.verdict.sizeUsd} of ${r.signal.symbol}${r.routing?.best?.venue ? ` on ${r.routing.best.venue}` : ""}. Confirm here, or the owner holds YES on the pad.`
      : `The desk refused that: ${(r.verdict.why || []).at(-1) || r.verdict.ruleId}.`) : "Done.");
    return { heard: text, reply, call, brain: r.brain || null };
  }

  return async function route(url, req, send, body, token) {
    const p = url.pathname;
    // Owner routes: a bad pass or unknown id answers 400/404 (it used to throw past the server and leave the request hanging).
    try {
      if (p === "/guest/passes") return send(200, req.method === "GET" ? { passes: passes.list() } : passes.create(body || {})), true;
      if (p === "/guest/passes/revoke") return send(200, passes.revoke(String(body?.id || ""))), true;
    } catch (e) { return send(e.status || (/no such guest pass/.test(e.message) ? 404 : 400), { error: e.message }), true; }
    if (!p.startsWith("/guest/api/")) return false;
    let pass;
    try { pass = passes.check(token); } catch (e) { return send(e.status || 401, { error: e.message }), true; }
    try {
      if (p === "/guest/api/state") return send(200, { pass: passes.public(pass), armed: state.armed, market: state.market,
        calls: pass.signals.slice(-10).reverse().map(id => callView(signals.get(id))).filter(Boolean) }), true;
      if (p === "/guest/api/say") return send(200, await say(pass, body?.text)), true;
      if (p === "/guest/api/voice") {
        const transcript = await transcribe(body);
        if (!transcript.trim()) return send(200, { heard: "", reply: "I didn't catch that. Say it again?", call: null }), true;
        const r = await say(pass, transcript);
        const audio = await speak(r.reply);
        return send(200, { ...r, audio: audio.pcm?.length ? pcmToWav(audio.pcm).toString("base64") : null, voiceOff: audio.voiceOff || null }), true;
      }
      const id = String(body?.id || "");
      if (!passes.owns(pass, id)) return send(403, { error: "This demo link can only confirm the calls it made" }), true;
      if (p === "/guest/api/decline") return send(200, { call: callView(await signals.refuse(id, "signals.guest_declined")) }), true;
      if (p === "/guest/api/confirm") {
        const s = signals.get(id), over = passes.room(pass, Number(s?.proposal?.verdict?.sizeUsd));
        if (over) return send(409, { error: over }), true;
        const r = await acceptTrade(id, String(body?.fingerprint || ""));
        return send(200, { call: callView(signals.get(id)), execution: r.execution ? { ok: r.execution.ok !== false, error: r.execution.error || null } : null }), true;
      }
    } catch (e) { return send(e.status || 409, { error: String(e.message || e) }), true; }
    return send(404, { error: "no such guest route" }), true;
  };
}
