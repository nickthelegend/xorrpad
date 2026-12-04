// MIT · Copyright (c) 2026 Nivesh Gajengi
/** PROOF: agent calls, the spoken phrasing layer and strategies by voice, live on the local fork.
 * Needs the film rig up (tools/film/rig.mjs on tools/localfork/start.sh; desk :8710, control :8797), started
 * with XORR_AGENT_CALL_MINUTES=0.1 so two calls fit in one run. Every step goes through the desk's own HTTP
 * routes, the same ones the pad keys and desk UI use; nothing is substituted.
 *
 *   node tools/localfork/agent-calls-proof.mjs [out.json]   (default docs/proof/agent-calls.json)
 *
 * Steps: a call (✓ → fork fill), a call inside the window (rate limited), a $1000 knob (capped at the
 * per-trade limit), a second call (✗ → journaled decline), the strategy market read, "hire Momo", "which strategies am I
 * running", one scheduler pass (Momo's paid signal), and every spoken line checked by speechProblems(). */
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { speechProblems } from "../../desk/main/spoken.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const out = process.argv[2] || `${root}docs/proof/agent-calls.json`;
const base = "http://127.0.0.1:8710", H = { authorization: `Bearer ${process.env.PAD_TOKEN || "xorr-film"}`, "content-type": "application/json" };
const api = async (p, body) => {
  const r = await fetch(base + p, body === undefined ? { headers: H } : { method: "POST", headers: H, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, ...j };
};
const info = await (await fetch("http://127.0.0.1:8797/info")).json().catch(() => null);
if (!info) { console.error("Setup required: the film rig (tools/film/rig.mjs) on :8797"); process.exit(1); }
const log = (...a) => console.log(" ", ...a);
const brief = c => c && ({ raised: c.raised, why: c.why, agent: c.agent, id: c.id, speech: c.speech, text: c.text, headline: c.headline,
  side: c.signal?.side, symbol: c.signal?.symbol, usd: c.verdict?.sizeUsd, venue: c.routing?.best?.venue ?? null, inputs: c.inputs, skipped: c.skipped });
const settle = async id => {
  for (let i = 0; i < 90; i++) {
    const c = (await api("/autopilot/calls")).calls?.find(x => x.id === id);
    if (c && c.state !== "awaiting") return c;
    await delay(1000);
  }
  return (await api("/autopilot/calls")).calls?.find(x => x.id === id);
};
const proof = { what: "Agent calls, spoken phrasing and strategies by voice on the local mainnet fork", at: new Date().toISOString(),
  rpc: info.rpc, snapshotSlot: info.snapshotSlot, owner: info.owner, agentWallet: info.agentWallet, listing: info.listing?.id, steps: [] };
const step = (name, data) => { proof.steps.push({ name, at: new Date().toISOString(), ...data }); log(name, JSON.stringify(data).slice(0, 220)); };

await api("/key", { id: "SOL" });
await api("/size", { usd: 5 });

// 1. A call, taken with ✓.
const c1 = await api("/autopilot/call", {});
step("call 1", brief(c1));
if (c1.raised) {
  const yes = await api("/key", { id: "yes" });
  step("call 1: ✓ on the pad", { ok: yes.ok !== false, error: yes.error ?? null, execution: yes.execution?.receipt ? { signature: yes.execution.receipt.signature, explorer: yes.execution.receipt.explorer } : yes.execution?.error ?? null });
  const s1 = await settle(c1.id);
  step("call 1: outcome", { state: s1?.state, signature: s1?.signature ?? null });
}

// 2. Inside the window: the desk does not look.
const early = await api("/autopilot/call", {});
step("call inside the window", { raised: early.raised, why: early.why });

// 3. Ask for a $1000 knob: the desk caps the knob at the remembered per-trade limit, so a call sized from it is
//    inside that limit by construction (a call the gate would still trim, e.g. on the daily budget, is skipped).
await delay(6500);
const sized = await api("/size", { usd: 1000 });
step("knob asked $1000", { sizeUsd: sized.sizeUsd ?? sized.size ?? null, note: sized.note ?? sized.capped ?? null });

// 4. A call, declined with ✗.
const c2 = await api("/autopilot/call", {});
step("call 2", brief(c2));
if (c2.raised) {
  const no = await api("/key", { id: "no" });
  step("call 2: ✗ on the pad", { ok: no.ok !== false, state: no.state ?? null });
  const s2 = await settle(c2.id);
  step("call 2: outcome", { state: s2?.state });
}
await api("/size", { usd: 5 });

// 5. Strategies by voice (the MIC's typed path; the pad's spoken path uses the same answer).
for (const q of ["What strategies are there?", "Hire Momo", "Which strategies am I running?"]) {
  const r = await api("/key", { id: "mic", text: q });
  step(`MIC: ${q}`, { reply: r.reply, detail: r.detail, strategy: r.strategy, error: r.error ?? null });
}

// 6. One scheduler pass: Momo's hired strategy delivers a signal, paid in USDC on the fork.
await api("/autopilot/pass", {});
const desk = await api("/autopilot/desk");
const hire = desk.hires?.[0];
step("hire after one pass", hire ? { id: hire.id, author: hire.author, spentUsd: hire.spentUsd, maxSpendUsd: hire.maxSpendUsd,
  uses: hire.uses?.map(u => ({ n: u.n, signal: u.signal?.side, usd: u.usd, ok: u.ok, signature: u.signature })) } : { none: true });

// 7. Every spoken line this run produced, checked.
const notes = (desk.notes || []).slice().reverse();
proof.speech = notes.map(n => ({ kind: n.kind, text: n.text, speech: n.speech, problems: speechProblems(n.speech) }));
proof.speechClean = proof.speech.every(s => !s.problems.length);
const mics = proof.steps.filter(s => s.name.startsWith("MIC:")).map(s => s.reply).filter(Boolean);
proof.micSpeechClean = mics.every(m => !speechProblems(m).filter(p => p !== "over 25 words").length);
await writeFile(out, JSON.stringify(proof, null, 2) + "\n");
console.log(`wrote ${out}: ${proof.steps.length} steps, ${proof.speech.length} spoken notes, clean=${proof.speechClean}`);
