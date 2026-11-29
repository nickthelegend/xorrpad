// MIT · Copyright (c) 2026 Nivesh Gajengi
/** HTTP routes for the venue router (venue-route.mjs); server.mjs hands it every path listed in ROUTES (method-checked
 * there; a thrown "Setup required: ..." answers 503).
 *   GET  /venues/markets   the live rows the router reads: Phoenix, Pacifica, Jupiter Perps, Up/Down rounds, spot count
 *   POST /venues/route     { intent } (or the intent itself) -> the route, or a refusal with its reason
 *   POST /venues/build     { intent, owner } -> the routed trade built unsigned for `owner` and simulated on mainnet
 * Nothing here signs or sends. */
import { routeIntent, liveContext, buildRouted } from "./venue-route.mjs";

export const ROUTES = { "/venues/markets": ["GET"], "/venues/route": ["POST"], "/venues/build": ["POST"] };

const intentOf = body => {
  const b = body && typeof body === "object" ? body : {};
  return b.intent && typeof b.intent === "object" ? b.intent : b;
};

export async function route(url, send, body) {
  if (url.pathname === "/venues/markets") {
    const ctx = await liveContext();
    return send(200, {
      observedAt: new Date(ctx.now).toISOString(), errors: ctx.errors,
      phoenix: ctx.phoenix.map(({ leverageTiers, ...m }) => m),
      pacifica: ctx.pacifica, jupiterPerps: ctx.jupiterPerps,
      rounds: ctx.rounds.map(r => ({ ...r, opensAt: new Date(r.opensAt).toISOString(), closesAt: new Date(r.closesAt).toISOString() })),
      spot: { verifiedTickers: Object.keys(ctx.spotMints).length, basis: "Jupiter-verified token list, deepest liquidity per ticker" },
      flightBuilder: process.env.XORR_PHOENIX_BUILDER ? "set" : "not set",
    }), true;
  }
  if (url.pathname === "/venues/route") {
    const ctx = await liveContext();
    return send(200, { route: routeIntent(intentOf(body), ctx), errors: ctx.errors }), true;
  }
  if (url.pathname === "/venues/build") {
    const ctx = await liveContext();
    const r = routeIntent(intentOf(body), ctx);
    if (r.venue === "refuse") return send(200, { route: r, build: null }), true;
    return send(200, { route: r, build: await buildRouted(r, { owner: body?.owner }) }), true;
  }
  return false;
}
