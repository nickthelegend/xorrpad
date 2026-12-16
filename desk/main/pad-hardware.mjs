// MIT · Copyright (c) 2026 Nivesh Gajengi
// Read the same scheduler, grant and confirmed receipts as the desktop.
export async function autopilotRecord(agentDesk, grants) {
  const desk = agentDesk.status(), meta = grants.meta();
  const chain = meta && !meta.revokedAt ? await (await grants.trader()).status() : null;
  const open = !!chain?.open && !chain.expired;
  const receipts = grants.receipts.filter(r => meta && r.grant === meta.grant);
  const describe = r => !r.ok ? "Trade refused" : r.label.split(/\s+/).slice(0, 3)
    .map(word => word.length > 15 ? "market" : word).join(" ");
  const running=desk.scheduler.running || grants.autopilot.state().running;
  const latest = receipts[0];
  const recent = latest && (!desk.scheduler.lastPass || Date.parse(latest.at) >= Date.parse(desk.scheduler.lastPass));
  const confirmed = receipt => receipt.ok && receipt.signature;
  const fill = receipt => describe(receipt).replace(/^buy\b/i,"Bought").replace(/^sell\b/i,"Sold")
    + (receipt.usd ? " $" + receipt.usd : "");
  const headline = recent ? confirmed(latest) ? fill(latest) : describe(latest)
    : desk.scheduler.lastPass ? "Checked desk rules" : "No recent action";
  const previous = receipts.filter(r => confirmed(r) && !(recent && r === latest));
  // No open grant, or the session Autopilot is the one running: the page is the session Autopilot's.
  if (agentDesk.session && (agentDesk.session.running() || !open)) return sessionRecord(agentDesk.session);
  return { type: "hardware", page: "autopilot", state: !open ? "Asleep: no grant" : running ? "On duty" : "Paused",
    open, running, headline, spent: chain?.daily ? (chain.daily.day===Math.floor(Date.now()/86400000)?chain.daily.spent:0) : desk.spentTodayUsd, cap: chain?.daily?.cap ?? desk.dailyMaxUsd,
    trades: previous.slice(0, 2).map(fill) };
}

/** The session Autopilot (autopilot-session.mjs: the session wallet trading inside the owner's policy, no grant):
 * on or off, today's spend against its daily cap, its last fills, its limits, and the exact setup it still needs. */
const dollars = n => "$" + Number(n).toFixed(2).replace(/\.00$/, "");
function sessionRecord(pilot, refused) {
  const s = pilot.status(), p = s.policy, setup = refused ? [refused] : s.running ? [] : pilot.preflight();
  const own = s.recent.filter(r => r.decision === "filled").map(r => `${r.side === "sell" ? "Sold" : "Bought"} ${r.asset} ${dollars(r.usd)}`);
  // Every confirmed fill from the desk wallet (one-press calls, the PERPS page, Autopilot), from the executor's ledger on disk.
  const verb = { LONG: "Long", SHORT: "Short", BUY: "Bought", SELL: "Sold" };
  const desk = (pilot.executor?.fills?.(6) || []).map(f => `${verb[f.side] || f.side} ${f.symbol} ${dollars(f.usd)} · ${new Date(f.at).toISOString().slice(11, 16)}Z`);
  const fills = own.length ? own : desk;
  const limits = `${dollars(p.perTradeUsd)} a trade, ${dollars(p.dailyUsd)} a day · ${p.markets.join(", ")} · ${p.venues.join(", ")}${p.maxLeverage > 1 ? ` · up to ${p.maxLeverage}x` : ""}`;
  const state = s.running ? "On duty" : !setup.length ? "Off" : /^Setup required/.test(setup[0]) ? "Setup required" : setup[0].split(":")[0];
  return { type: "hardware", page: "autopilot", mode: "session", state, open: true, running: s.running,
    headline: (fills[0] || (s.lastTradeAt ? `Last trade ${s.lastTradeAt.slice(11, 16)}Z` : "No trades yet")).slice(0, 48),
    detail: [...setup, ...(desk.length ? [`Desk wallet fills: ${desk.slice(0, 3).join(" | ")}`] : []), `Limits: ${limits}`, `Today: ${dollars(s.today.spentUsd)} of ${dollars(p.dailyUsd)}, ${s.today.trades} trade${s.today.trades === 1 ? "" : "s"}`].join("\n").slice(0, 1200), // the module's setup lines stay whole
    spent: s.today.spentUsd, cap: p.dailyUsd, trades: fills.slice(0, 2),
    limits: { perTradeUsd: p.perTradeUsd, dailyUsd: p.dailyUsd, markets: p.markets, venues: p.venues, maxLeverage: p.maxLeverage, cooldownSec: p.cooldownSec } };
}
/** Turn the session Autopilot on or off from the pad. Starting is the module's own start(): its preflight (wallet mode,
 * permissions auto-accept, armed) and its Anthropic key check; what it refuses with comes back word for word. */
async function toggleSession(pilot, on) {
  if (!on) { pilot.stop("paused on the pad"); return { record: sessionRecord(pilot) }; }
  try { await pilot.start(); return { record: sessionRecord(pilot) }; }
  catch (e) { return { record: sessionRecord(pilot, e.message), error: e.message }; }
}
/** The pad's AUTOPILOT key (the /key route): the session Autopilot when it runs or no grant is open; else the grant's. */
export async function autopilotKey(agentDesk, grants) {
  const record = await autopilotRecord(agentDesk, grants);
  if (record.mode !== "session") return grants.togglePad();
  const { record: after, error } = await toggleSession(agentDesk.session, !record.running);
  if (error) return { ok: false, error, running: false, autopilot: after };
  const headline = after.running ? "Autopilot on" : "Autopilot off";
  return { ok: true, running: after.running, headline, summary: `${headline} · ${after.detail.split("\n").at(-1)}`, autopilot: after };
}

export async function hardwareAction(action, agentDesk, grants, peer, m={}) {
  if (["desk:limits","desk:set","desk:revoke"].includes(action)) {
    await grants.forkEndpoint();
    if (action==="desk:set") await grants.setPadLimits({device:peer.device,perTradeUsd:m.per,dailyUsd:m.day,minutes:m.minutes,keepExpiry:m.keepExpiry});
    if (action==="desk:revoke") {
      const meta=grants.meta();
      if (!meta || meta.cluster!=="devnet" || meta.device!==peer.device) throw Error(!meta ? "No grant to revoke" : "Select grant owner pad");
      await grants.revoke({device:peer.device});
    }
    const meta=grants.meta(), chain=meta && !meta.revokedAt ? await (await grants.trader()).status() : null;
    return {type:"hardware",page:"limits",open:!!chain?.open,per:chain?.budgets[0]?.perTradeUsd ?? 1,
      day:chain?.daily?.cap ?? 5,minutes:chain?.open?Math.max(1,Math.ceil(chain.secondsLeft/60)):60,
      expiry:chain?.expiresAt?new Date(chain.expiresAt*1000).toISOString().slice(0,16).replace("T"," ")+"Z":null};
  }
  if (action === "desk:pause") { agentDesk.stop(); grants.autopilot.stop(); agentDesk.session?.stop("paused on the pad"); }
  else if (action !== "desk:autopilot") {
    const record = await autopilotRecord(agentDesk, grants);
    if (record.mode === "session") {
      if (action === "desk:resume") return (await toggleSession(agentDesk.session, true)).record;
      if (action === "desk:trade") { await agentDesk.session.tick("pad"); return autopilotRecord(agentDesk, grants); }
      throw Error("Unknown desk action");
    }
    if (!record.open || !agentDesk.isArmed()) throw Error("Arm desk and sign grant");
    if (action === "desk:trade") await agentDesk.pass();
    else if (action === "desk:resume") agentDesk.start();
    else throw Error("Unknown desk action");
  }
  return autopilotRecord(agentDesk, grants);
}
