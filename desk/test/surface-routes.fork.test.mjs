// MIT · Copyright (c) 2026 Nivesh Gajengi
/** SURFACE (Dec 16) route sweep: every path the desk serves (ROUTE_METHODS, which merges every module's route table,
 * plus the pattern routes), on the real createServer at 127.0.0.1:8712 with the encrypted v2 pad simulator paired
 * over TCP from 127.0.0.1:8713. Run it beside a local mainnet fork (tools/localfork/start.sh, its export line in the
 * environment) so chain reads hit the fork; without one it still runs and chain reads answer as they would.
 *
 * Hermetic: its own data dir, and no saved keys unless SURFACE_REAL_KEYS=1 (then only GETs run; keys come from the
 * environment and are only compared against responses, never printed).
 *
 * For every route:
 *   - no token: 401, unless the path is one of the desk's open paths (which must not answer 401);
 *   - a verb the table does not list: 405 with an Allow header;
 *   - with the token, each listed verb (GET, or a POST of {}): no 500, no stack trace, a 503 says "Setup required",
 *     and no secret (pad token, a key from the environment, a secret-key-shaped value) in the body.
 * SURFACE_ROUTES_OUT=<file> writes every result for the audit table. */
import { test } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import path from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { randomBytes } from "node:crypto";
import { PadSimulatorV2 } from "../../tools/padsim/v2.mjs";

const REAL = process.env.SURFACE_REAL_KEYS === "1";
const dir = await mkdtemp(path.join(tmpdir(), "xorr-surface-routes-"));
const TOKEN = "surface-" + randomBytes(12).toString("hex");
process.env.XORR_USER_DATA = dir;
process.env.PAD_TOKEN = TOKEN;
for (const k of ["XORR_BRAIN_URL", "XORR_CALLS", "XORR_STT", "XORR_TTS"]) delete process.env[k];
if (!REAL) for (const k of ["ANTHROPIC_API_KEY", "DEEPGRAM_API_KEY", "COINGECKO_API_KEY", "COINGECKO_PRO_API_KEY", "XOR_LIVE_TOKEN"]) delete process.env[k];
const { Memory } = await import("../main/memory.mjs");
const { createServer, ROUTE_METHODS } = await import("../main/server.mjs");
const { Credentials } = await import("../main/credentials.mjs");

const DESK = 8712, PAD = 8713, base = `http://127.0.0.1:${DESK}`;
const auth = { authorization: `Bearer ${TOKEN}` };
const hex48 = "ab".repeat(24);
// Pattern routes the table cannot list, with one concrete sample each (verbs from server.mjs).
const PATTERNS = {
  "/abilities/surface-missing": ["POST"], "/abilities/surface-missing/run": ["POST"],
  "/chats/surface-missing": ["GET", "POST", "PATCH", "DELETE"],
  "/signals/surface-missing/accept": ["POST"], "/signals/surface-missing/refuse": ["POST"], "/signals/surface-missing/sign": ["POST"],
  [`/pm/request/${hex48}`]: ["GET"], [`/perps/request/${hex48}`]: ["GET"], [`/wallet/request/${hex48}`]: ["GET"],
};
// Paths the desk serves without the pad token (server.mjs `open`, plus /desktop/* which is served before the gate).
const OPEN = (p) => ["/v1", "/classic", "/setup", "/health", "/", "/index.html", "/favicon.ico", "/actions.json"].includes(p)
  || p.startsWith("/ui/") || p.startsWith("/fonts/") || p.startsWith("/api/actions/") || p.startsWith("/guest/api/")
  || p.startsWith("/desktop/") || /^\/(?:pm|perps|wallet)\/request\/[a-f0-9]{48}$/.test(p);
const EXTRA_OPEN = ["/", "/index.html", "/desktop/index.html", "/ui/app.mjs", "/v1", "/favicon.ico", "/fonts/missing.woff2", "/actions.json", "/api/actions/trade"];

const secrets = () => {
  const out = [TOKEN];
  for (const [k, v] of Object.entries(process.env)) {
    if (/KEY|SECRET|TOKEN|PASSWORD/i.test(k) && v && v.length >= 16 && k !== "PAD_TOKEN") out.push(v);
    // A keyed RPC URL (SOLANA_URL, *_RPC): the URL itself and every long query or path secret in it.
    if (/(?:_URL|_RPC)$/.test(k) && /^https?:/.test(v || "") && !/127\.0\.0\.1|localhost/.test(v)) {
      try { const u = new URL(v); for (const x of [...u.searchParams.values(), ...u.pathname.split("/")]) if (x.length >= 16) out.push(x); if (u.search || u.pathname.length > 20) out.push(v); } catch {}
    }
  }
  return out;
};
const SECRET_SHAPES = [/sk-ant-[A-Za-z0-9_-]{8,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\[(?:\s*\d{1,3}\s*,){63}\s*\d{1,3}\s*\]/,
  /"(?:secretKey|privateKey|secret_key|mnemonic)"\s*:\s*"[^"]{20,}"/i];

async function call(p, method, { token = true, timeout = 45000 } = {}) {
  const t = Date.now();
  try {
    const r = await fetch(base + p, { method, headers: { ...(token ? auth : {}), ...(method === "GET" || method === "DELETE" ? {} : { "content-type": "application/json" }) },
      body: method === "GET" || method === "DELETE" ? undefined : "{}", signal: AbortSignal.timeout(timeout) });
    const text = await r.text();
    return { status: r.status, allow: r.headers.get("allow"), text, ms: Date.now() - t };
  } catch (e) { return { status: e.name === "TimeoutError" ? "timeout" : "error", text: String(e.message), ms: Date.now() - t }; }
}
const summary = (text) => { try { const j = JSON.parse(text); return String(j.error ?? j.message ?? j.setupRequired ?? (Array.isArray(j) ? `[${j.length} items]` : Object.keys(j).slice(0, 6).join(","))).slice(0, 110); } catch { return text.slice(0, 60).replace(/\s+/g, " "); } };

async function pool(items, n, fn) { const out = []; let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } })); return out; }

test("every desk route: auth, verbs, honest status, no 500, no stack, no secret", { timeout: 900000 }, async () => {
  const mem = new Memory({ db: path.join(dir, "memory.db") });
  await mem.ping();
  const server = createServer(mem, { credentials: REAL ? new Credentials({ dir }) : new Credentials({ dir, configDir: dir }) });
  await new Promise((r, j) => { server.once("error", j); server.listen(DESK, "127.0.0.1", r); });
  const pad = new PadSimulatorV2({ device: "surface-routes-pad", code: "604218" });
  await pad.listen(PAD);
  const results = [], problems = [];
  try {
    server.padlink.attach(net.createConnection(PAD, "127.0.0.1"), "tcp");
    for (let i = 0; i < 500 && !server.padlink.pendingPairings.has(pad.device); i++) await delay(10);
    assert.ok(server.padlink.pendingPairings.has(pad.device), "the pad's hello reached the desk");
    const pr = await fetch(base + "/pad/pair", { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify(pad.pairing) });
    assert.equal(pr.status, 200);
    const paired = () => pad.verified && [...server.padlink.peers].some((p) => p.device === pad.device && p.verified);
    for (let i = 0; i < 1200 && !paired(); i++) await delay(10);
    assert.ok(paired(), "the pad is paired and verified");

    const routes = { ...ROUTE_METHODS, ...PATTERNS };
    const paths = Object.keys(routes);
    const rows = await pool(paths, 6, async (p) => {
      const verbs = routes[p], row = { path: p, verbs: verbs.join(" "), open: OPEN(p) };
      // 1. no token
      const anon = await call(p, verbs.includes("GET") ? "GET" : verbs[0], { token: false, timeout: 45000 });
      row.anon = anon.status;
      if (!row.open && anon.status !== 401) problems.push(`${p}: no token answered ${anon.status}, not 401`);
      // /guest/api/* skips the pad token but checks the guest pass (guest-routes.mjs): 401 from that gate is right.
      if (row.open && anon.status === 401 && !(p.startsWith("/guest/api/") && /demo link/i.test(anon.text))) problems.push(`${p}: open path answered 401`);
      if (p.startsWith("/guest/api/")) row.anonWhy = summary(anon.text);
      // 2. wrong verb
      const wrong = ["PUT", "DELETE", "PATCH", "POST", "GET"].find((v) => !verbs.includes(v));
      const w = await call(p, wrong, { timeout: 15000 });
      row.wrongVerb = `${wrong} ${w.status}`;
      if (w.status !== 405 || !w.allow) problems.push(`${p}: ${wrong} answered ${w.status}${w.allow ? "" : " without Allow"}`);
      // 3. each listed verb, authenticated
      row.calls = [];
      for (const v of verbs) {
        if (REAL && v !== "GET") continue;
        const r = await call(p, v);
        row.calls.push({ verb: v, status: r.status, ms: r.ms, what: summary(r.text) });
        if (r.status === 500) problems.push(`${p} ${v}: 500 ${summary(r.text)}`);
        if (r.status === "timeout" || r.status === "error") problems.push(`${p} ${v}: ${r.status} after ${r.ms} ms`);
        if (/\n\s+at [^\n]+:\d+:\d+/.test(r.text) || /\bat (?:async )?[\w.<>]+ \((?:file|node):/.test(r.text)) problems.push(`${p} ${v}: stack trace in the body`);
        // The agent wallet's missing state is the app's own exact string (AgentWallet.jsx, the pad's portfolio page).
        if (r.status === 503 && !/Setup required/i.test(r.text) && !(p === "/agent-wallet" && /Create your agent wallet in XOR Desktop/.test(r.text))) problems.push(`${p} ${v}: 503 without "Setup required": ${summary(r.text)}`);
        // /padqr is the pairing QR: it gives the token to a caller that already sent it (authenticated GET), by design.
        for (const s of secrets()) if (r.text.includes(s) && !(p === "/padqr" && s === TOKEN)) problems.push(`${p} ${v}: a secret value is in the body (${s === TOKEN ? "the pad token" : "an environment key"})`);
        for (const re of SECRET_SHAPES) if (re.test(r.text)) problems.push(`${p} ${v}: a secret-shaped value (${re.source.slice(0, 24)}) is in the body`);
      }
      return row;
    });
    results.push(...rows);
    for (const p of EXTRA_OPEN) {
      const r = await call(p, p === "/api/actions/trade" ? "GET" : "GET", { token: false });
      results.push({ path: p, verbs: "GET", open: true, anon: r.status, calls: [{ verb: "GET", status: r.status, ms: r.ms, what: summary(r.text) }] });
      if (r.status === 401 || r.status === 500) problems.push(`${p}: open path answered ${r.status}`);
      for (const s of secrets()) if (r.text.includes(s)) problems.push(`${p}: a secret value is in the body`);
    }
    // /padlink: a token-less v1 client is refused; only the v2 (encrypted) protocol may open without the token.
    const v1 = await call("/padlink", "POST", { token: false });
    if (v1.status !== 401) problems.push(`/padlink v1 without token answered ${v1.status}`);
    results.push({ path: "/padlink", verbs: "POST", open: false, anon: v1.status, calls: [] });
    // /events WebSocket: refused without the token, accepted with the pad-token subprotocol.
    const ws = (protocols) => new Promise((resolve) => {
      const s = new WebSocket(`ws://127.0.0.1:${DESK}/events`, protocols);
      const done = (v) => { try { s.close(); } catch {} resolve(v); };
      s.onopen = () => done("open"); s.onerror = () => done("refused"); setTimeout(() => done("timeout"), 5000);
    });
    const wsAnon = await ws(["xorrpad"]), wsAuth = await ws(["xorrpad", `pad-token.${TOKEN}`]);
    results.push({ path: "/events (WebSocket)", verbs: "GET upgrade", open: false, anon: wsAnon, calls: [{ verb: "upgrade", status: wsAuth }] });
    if (wsAnon !== "refused") problems.push(`/events without token: ${wsAnon}`);
    if (wsAuth !== "open") problems.push(`/events with token: ${wsAuth}`);
  } finally {
    if (process.env.SURFACE_ROUTES_OUT) await writeFile(process.env.SURFACE_ROUTES_OUT, JSON.stringify({ real: REAL, fork: process.env.XORR_LOCALFORK === "1", genesis: process.env.XORR_LOCALFORK_GENESIS || null, results, problems }, null, 1));
    server.padlink.close();
    await new Promise((r) => server.close(r));
    await pad.close?.();
    mem.stop();
    await rm(dir, { recursive: true, force: true });
  }
  assert.deepEqual(problems, [], problems.join("\n"));
});
