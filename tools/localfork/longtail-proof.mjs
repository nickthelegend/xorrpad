// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Long-tail proof on the film rig (tools/film/rig.mjs on tools/localfork/start.sh with dump-longtail.mjs pools):
 * opt in, let XOR read the long tail (CoinGecko on-chain data, Solana RPC, Jupiter) and call or pass; when it passes, the
 * owner takes the first survivor; ✓ (the desk's accept with the displayed fingerprint) fills it through Jupiter v6 on
 * the local mainnet fork. Writes docs/proof/longtail-fork.json. Nothing here is mocked.
 *
 *   node tools/localfork/longtail-proof.mjs [out.json]   (with the rig running on :8710, PAD_TOKEN in the env) */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const base = "http://127.0.0.1:8710", H = { authorization: `Bearer ${process.env.PAD_TOKEN || "xorr-film"}`, "content-type": "application/json" };
// fileURLToPath, not .pathname: the repo lives under "/Volumes/Extreme SSD/…" and .pathname keeps the %20.
const out = process.argv[2] || fileURLToPath(new URL("../../docs/proof/longtail-fork.json", import.meta.url));
const steps = [], log = (name, r) => { steps.push({ name, at: new Date().toISOString(), ...r }); console.log(name, JSON.stringify(r).slice(0, 300)); };
const j = async (p, body) => { const r = await fetch(base + p, { method: body === undefined ? "GET" : "POST", headers: H, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(600000) });
  return { status: r.status, body: await r.json().catch(() => ({})) }; };
const wait = ms => new Promise(r => setTimeout(r, ms));

log("owner opts in (LONGTAIL, $5 cap)", { status: (await j("/longtail/enable", { maxUsd: 5 })).status });
const look = (await j("/longtail/look", {})).body;
const scan = look.scan || {};
log("XOR reads the long tail", { ok: look.ok, raised: look.raised, error: look.error || null, discovered: scan.discovered, passedScreen: scan.passed, survivors: scan.callable?.map(c => c.ticker),
  rejectedBy: scan.rejectedBy, pick: scan.pick, deep: scan.deep?.map(d => ({ name: d.name, dex: d.dex, pass: d.pass, failed: d.checks.filter(c => c.ok === false).map(c => `${c.rule}=${c.value}`), unchecked: d.checks.filter(c => c.ok === null).map(c => c.rule) })),
  sources: scan.source });
let call = look.raised ? look.call : null;
if (!call && scan.callable?.length) {
  const took = (await j("/longtail/take", { pool: scan.callable[0].pool })).body;
  log("XOR passed; the owner takes the first survivor", { ok: took.ok, error: took.error || null, call: took.call });
  call = took.ok ? took.call : null;
}
if (call) {
  const s = (await j("/signals")).body.signals.find(x => x.id === call.id);
  log("the decision the pad shows", { trusted: s.trusted, fingerprint: s.fingerprint, reason: s.proposal.signal.reason, longtail: s.proposal.signal.longtail,
    route: { label: s.proposal.routing.best.quote.label, pool: s.proposal.routing.best.quote.pool, impactPct: s.proposal.routing.best.impactPct, quotePriceUsd: s.proposal.routing.best.quote.quotePriceUsd } });
  const acc = await j(`/signals/${s.id}/accept`, { fingerprint: s.fingerprint });
  log("✓ (accept with the displayed fingerprint)", { status: acc.status, state: acc.body.state, execution: acc.body.execution || acc.body.error });
  for (let i = 0; i < 40; i++) {
    const lt = (await j("/longtail")).body, c = lt.calls.find(x => x.id === call.id);
    if (c && c.state !== "awaiting") { log("outcome", { call: c }); break; }
    await wait(1000);
  }
}
writeFileSync(out, JSON.stringify({ what: "Long-tail agent on the film rig: CoinGecko on-chain data -> scout -> Claude -> gated call -> Jupiter v6 fill on the local mainnet fork",
  at: new Date().toISOString(), steps }, null, 2));
console.log("wrote", out);
