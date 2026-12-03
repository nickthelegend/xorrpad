// MIT · Copyright (c) 2026 Nivesh Gajengi
// Read the same scheduler, grant and confirmed receipts as the desktop.
export async function autopilotRecord(agentDesk, grants) {
  const desk = agentDesk.status(), meta = grants.meta();
  const chain = meta && !meta.revokedAt ? await (await grants.trader()).status() : null;
  const open = !!chain?.open && !chain.expired;
  const receipts = grants.receipts.filter(r => meta && r.grant === meta.grant);
  const describe = r => !r.ok ? "Trade refused" : r.label.split(/\s+/).slice(0, 3)
    .map(word => word.length > 15 ? "market" : word).join(" ");
  const latest = receipts[0];
  const headline = latest && (!desk.scheduler.lastPass || Date.parse(latest.at) >= Date.parse(desk.scheduler.lastPass))
    ? describe(latest) : desk.scheduler.lastPass ? "Checked desk rules" : "No recent action";
  return { type: "hardware", page: "autopilot", state: !open ? "Asleep: no grant" : desk.scheduler.running ? "On duty" : "Paused",
    open, running: desk.scheduler.running, headline, spent: desk.spentTodayUsd, cap: desk.dailyMaxUsd,
    trades: receipts.filter(r => r.ok && r.signature).slice(0, 2).map(r => describe(r) + (r.usd ? ' $' + r.usd : '')) };
}

export async function hardwareAction(action, agentDesk, grants) {
  if (action === "desk:pause") agentDesk.stop();
  else if (action !== "desk:autopilot") {
    const record = await autopilotRecord(agentDesk, grants);
    if (!record.open || !agentDesk.isArmed()) throw Error("Arm desk and sign grant");
    if (action === "desk:trade") await agentDesk.pass();
    else if (action === "desk:resume") agentDesk.start();
    else throw Error("Unknown desk action");
  }
  return autopilotRecord(agentDesk, grants);
}
