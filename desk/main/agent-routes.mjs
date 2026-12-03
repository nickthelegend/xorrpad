// MIT · Copyright (c) 2026 Nivesh Gajengi
/** HTTP routes for this desk module; server.mjs hands it every path listed in ROUTES (method-checked there).
 * The Autopilot's alerts, rules, bots and strategy market (agent-desk.mjs). */
let desk = null;
/** server.mjs binds the AgentDesk it created. */
export function bindAgentDesk(d) { desk = d; return d; }

export const ROUTES = {
  "/autopilot/desk": ["GET"],          // alerts, rules, bots, market, hires, payments, notes, scheduler
  "/autopilot/tool": ["POST"],         // {name, arguments}: the same tools the Autopilot calls
  "/autopilot/scheduler": ["POST"],    // {on: true|false}
  "/autopilot/pass": ["POST"],         // run one scheduler pass now
  "/autopilot/market/list": ["POST"],  // any agent publishes {author, wallet, strategy, asset, priceUsd, title?}
  "/autopilot/settings": ["POST"],     // {dailyMaxUsd}
  "/autopilot/proposal/sign": ["POST"], // {id}: the owner signs a route_trade proposal on the pad
  "/autopilot/calls": ["GET"],         // agent calls: the recent calls and how each ended
  "/autopilot/call": ["POST"],         // agent calls: look now (rate-limited, gated; raises at most one)
};
export async function route(url, send, body) {
  if (!desk) throw new Error("Setup required: the agent desk is not running");
  const p = url.pathname;
  if (p === "/autopilot/desk") return send(200, { ...desk.status(), calls: desk.calls?.status() ?? null }), true;
  if (p === "/autopilot/calls" || p === "/autopilot/call") {
    if (!desk.calls) throw new Error("Setup required: agent calls are not running");
    return send(200, p === "/autopilot/calls" ? desk.calls.status() : await desk.calls.consider({ origin: "desk" })), true;
  }
  try {
    if (p === "/autopilot/tool") {
      const ap = desk.grants().autopilot, prev = ap.origin;
      ap.origin = "desk";
      try { return send(200, await desk.tool(String(body.name || ""), body.arguments || {}, `desk ${body.name}`)), true; }
      finally { ap.origin = prev; }
    }
    if (p === "/autopilot/scheduler") return send(200, body.on ? desk.start() : desk.stop()), true;
    if (p === "/autopilot/pass") { await desk.pass(); return send(200, desk.status()), true; }
    if (p === "/autopilot/market/list") return send(200, { ok: true, listing: desk.publishListing(body) }), true;
    if (p === "/autopilot/proposal/sign") return send(200, await desk.signProposal(String(body.id || ""))), true;
    if (p === "/autopilot/settings") return send(200, { ok: true, settings: desk.setDailyMax(Number(body.dailyMaxUsd)) }), true;
  } catch (e) {
    if (e.status === 400) return send(400, { error: e.message }), true;
    throw e;
  }
  return false;
}
