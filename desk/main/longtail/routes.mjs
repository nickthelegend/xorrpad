// MIT · Copyright (c) 2026 Nivesh Gajengi
/** HTTP for the long-tail agent (calls.mjs). Owner routes, behind the desk's bearer token.
 *   GET  /longtail          the last scan (every pool's checks), the agent's pick, the calls and how each ended
 *   POST /longtail/look     scan + pick + raise one gated call now (the pad's TAIL key does the same)
 *   POST /longtail/take {pool}   the owner takes a survivor of the last scan (XOR passed): same gate, same ✓
 *   POST /longtail/enable {maxUsd}   remember the opt-in: LONGTAIL joins the allowlist with its own per-trade cap
 *   POST /longtail/xor               take XOR Live's open call now (when the desk follows XOR_LIVE_URL)
 *   GET  /longtail/xor/live          what XOR Live sees now: scan, survivors' last minute, its decisions, the open call */
import { DEFAULT_LIMITS } from "../memory.mjs";
export const LONGTAIL_ROUTES = { "/longtail": ["GET"], "/longtail/look": ["POST"], "/longtail/take": ["POST"], "/longtail/enable": ["POST"], "/longtail/xor": ["POST"], "/longtail/xor/live": ["GET"] };
export function longtailRoute({ longtail, mem, note = () => {} }) {
  return async function route(url, send, body) {
    if (url.pathname === "/longtail") { const l = (await mem.recallBrief()).limits; return send(200, { ...longtail.status(), enabled: !!l?.allow?.includes("LONGTAIL"), capUsd: l?.longtail_max_usd ?? null }), true; }
    if (url.pathname === "/longtail/look") return send(200, await longtail.look({ origin: "desk" })), true;
    if (url.pathname === "/longtail/take") return send(200, await longtail.take(String(body?.pool || ""))), true;
    if (url.pathname === "/longtail/xor/live") {
      if (!longtail.xorLive) return send(503, { error: "Setup required: XOR_LIVE_URL (the desk is not following XOR Live)", status: "Setup required" }), true;
      try { return send(200, await longtail.xorLive.live()), true; } catch (e) { return send(502, { error: `XOR Live: ${e.message}` }), true; }
    }
    if (url.pathname === "/longtail/xor") {
      if (!longtail.xorLive) return send(503, { error: "Setup required: XOR_LIVE_URL (the desk is not following XOR Live)", status: "Setup required" }), true;
      try { return send(200, await longtail.xorLive.openNow()), true; } catch (e) { return send(502, { error: `XOR Live: ${e.message}` }), true; }
    }
    if (url.pathname === "/longtail/enable") {
      const maxUsd = Number(body?.maxUsd ?? 5);
      if (!(maxUsd > 0 && maxUsd <= 25)) return send(400, { error: "maxUsd must be above 0 and at most 25" }), true;
      // A desk that remembers no limits starts from the normal operating envelope (memory.mjs DEFAULT_LIMITS).
      const limits = (await mem.recallBrief()).limits || DEFAULT_LIMITS;
      const next = { ...limits, allow: [...new Set([...(limits.allow || []), "LONGTAIL"])], longtail_max_usd: maxUsd };
      await mem.setReference("risk/limits", next);
      note(`long-tail calls on: up to $${maxUsd} a trade`);
      return send(200, { limits: next }), true;
    }
    return false;
  };
}
