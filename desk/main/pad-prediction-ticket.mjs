// MIT · Copyright (c) 2026 Nivesh Gajengi
import { readFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import * as pmamm from "./chains/pmamm.mjs";

async function forkKeeper() {
  const dir = process.env.XORR_LOCALFORK_DIR;
  if (dir) {
    try {
      const file = path.join(dir, "xorr-keeper", ".creator-devnet.json");
      const meta = JSON.parse(await readFile(file, "utf8"));
      if (meta.cluster !== "localfork") throw Error("Fork keeper metadata required");
      return meta.publicKey;
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
  }
  if (process.env.XORR_FORK_KEEPER_PUBLIC_KEY) return process.env.XORR_FORK_KEEPER_PUBLIC_KEY;
  throw Error("Publish the fork keeper identity");
}

export async function predictionTicket(peer, grants) {
  delete peer.predictionTicket;
  await grants.forkEndpoint();
  const creator = await forkKeeper();
  const [owned, markets] = await Promise.all([pmamm.ours(creator), pmamm.markets()]);
  const addresses = new Set(owned.map(market => market.market));
  const [market] = markets.filter(m => addresses.has(m.market) && m.endTs * 1000 > Date.now() + 5000 &&
    m.liquidity > 0 && m.yesPrice >= 0 && m.yesPrice <= 1)
    .sort((a, b) => a.endTs - b.endTs || a.market.localeCompare(b.market));
  if (!market) throw Error("Open and fund a keeper market");

  const yesPrice = await pmamm.price(market.market, { fresh: true });
  if (!Number.isFinite(yesPrice) || yesPrice < 0 || yesPrice > 1) throw Error("Market price unavailable");
  const id = randomUUID();
  const end = market.endTs * 1000;
  peer.predictionTicket = { id, market: market.market, expires: Math.min(Date.now() + 30000, end) };
  const headline = market.name.includes("no oracle") ? "Fork market, no oracle" :
    market.name.split(" at ")[0].split(/\s+/).slice(0, 6).join(" ");
  return {
    type: "hardware", page: "prediction", network: "local fork", id, creator, market: market.market,
    headline, detail: market.name, expires: new Date(end).toISOString(),
    yesCents: Math.round(100 * yesPrice), noCents: Math.round(100 * (1 - yesPrice)),
  };
}

export async function proposePrediction(peer, message, link, grants) {
  const ticket = peer.predictionTicket;
  delete peer.predictionTicket;
  await grants.forkEndpoint();
  if (!ticket || ticket.id !== message.ticket || ticket.expires <= Date.now() || !["yes", "no"].includes(message.side))
    throw Error("Refresh prediction ticket");

  await pmamm.quote({ market: ticket.market, side: message.side, usdc: 5 });
  if (ticket.expires <= Date.now()) throw Error("Refresh prediction ticket");
  if (link.killed.has(peer.device) || link.sessionPeer(peer.device) !== peer ||
      link.signals.list().some(entry => entry.state === "awaiting" && entry.expiresAt > Date.now()))
    throw Error("Finish pending decision");
  const proposal = await link.request("/signals", {
    kind: "predict", market: ticket.market, side: message.side, size: 5, source: "pad-predict",
  });
  if (proposal.verdict.ruleId === "memory.allowlist") throw Error("Allow this outcome in desk limits");
  if (proposal.verdict.action === "REJECT") throw Error(proposal.verdict.why.join(" "));
  return { type: "hardware", page: "" };
}
