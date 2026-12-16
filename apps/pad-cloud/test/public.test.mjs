// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The public half of the brain, run as the real server process (no keys, so nothing reaches Deepgram or Claude):
 * the static page, /v1/stats, the desk heartbeat, and /v1/try's origin check, size caps and per-IP rate limit. */
import {test} from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdtemp, writeFile, mkdir, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {setTimeout as delay} from "node:timers/promises";

const PORT = Number(process.env.XORR_BRAIN_TEST_PORT || 8749), base = `http://127.0.0.1:${PORT}`, TOKEN = "public-test-token-0123456789";

test("public page, stats, heartbeat and /v1/try limits", {timeout: 60000}, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "brain-public-"));
  await mkdir(path.join(dir, "site")); await writeFile(path.join(dir, "site", "index.html"), "<!doctype html><title>t</title>");
  await writeFile(path.join(dir, "secret.txt"), "outside");
  const child = spawn(process.execPath, [fileURLToPath(new URL("../server.mjs", import.meta.url))], {stdio: ["ignore", "pipe", "inherit"],
    env: {PATH: process.env.PATH, PORT: String(PORT), XORR_BRAIN_TOKENS: TOKEN, XORR_BRAIN_PUBLIC_DIR: path.join(dir, "site"), XORR_CALLS: "off"}});
  try {
    for (let i = 0; i < 50; i++) { try { if ((await fetch(base + "/health")).ok) break; } catch {} await delay(200); }
    let r = await fetch(base + "/");
    assert.equal(r.status, 200); assert.match(r.headers.get("content-type"), /text\/html/); assert.equal(r.headers.get("access-control-allow-origin"), null);
    assert.equal((await fetch(base + "/..%2fsecret.txt")).status, 404);
    assert.equal((await fetch(base + "/nope.css")).status, 404);

    // Stats: public, the documented shape, no desks yet.
    let s = await (await fetch(base + "/v1/stats")).json();
    assert.deepEqual(Object.keys(s).sort(), ["attribution", "callsToday", "calls", "day", "desks", "lastIntents", "medianMs", "model", "service", "signs", "startedAt", "turnsToday", "uptimeS"].sort());
    assert.deepEqual(s.turnsToday, {voice: 0, text: 0, total: 0, public: 0}); assert.equal(s.desks, 0); assert.equal(s.attribution, "Data by CoinGecko");
    assert.deepEqual(s.medianMs, {stt: null, llm: null, ask: null, total: null, turns: 0});

    // The call feed is public market data; a 200 carries the CoinGecko attribution.
    r = await fetch(base + "/v1/calls/latest"); assert.notEqual(r.status, 401);
    if (r.status === 503) assert.match((await r.clone().json()).error, /^Setup required: COINGECKO_API_KEY/, "no key: the feed says which setup it needs");
    if (r.status === 200) { const j = await r.json(); assert.equal(j.attribution, "Data by CoinGecko"); assert.equal(typeof j.open, "number"); assert.ok(j.calls.length <= 20 && j.calls.every(c => typeof c.expired === "boolean" && c.expiresAt)); } else await r.body?.cancel();
    // Heartbeat: token only; then the desk counts.
    assert.equal((await fetch(base + "/v1/desk/heartbeat", {method: "POST"})).status, 401);
    r = await fetch(base + "/v1/desk/heartbeat", {method: "POST", headers: {authorization: "Bearer " + TOKEN}});
    assert.equal(r.status, 200); assert.equal((await r.json()).desks, 1);
    assert.equal((await (await fetch(base + "/v1/stats")).json()).desks, 1);

    // /v1/try: a foreign Origin is refused before anything else.
    const tryText = (text, headers = {}) => fetch(base + "/v1/try", {method: "POST", headers: {"content-type": "application/json", "x-forwarded-for": "203.0.113.7", ...headers}, body: JSON.stringify({text})});
    assert.equal((await tryText("hi", {origin: "https://evil.example"})).status, 403);
    // Caps: 300 characters, 8 s of audio.
    r = await tryText("x".repeat(301)); assert.equal(r.status, 400); assert.match((await r.json()).error, /300/);
    r = await fetch(base + "/v1/try", {method: "POST", headers: {"content-type": "application/octet-stream", "x-forwarded-for": "203.0.113.7"}, body: Buffer.alloc(256002)});
    assert.equal(r.status, 413);
    // 6 a minute per IP (2 used by the caps above; the 403 never counts): the next 4 get through to setup (no keys here), the 7th is limited.
    for (let i = 0; i < 4; i++) { r = await tryText("long sol"); assert.equal(r.status, 503); assert.match((await r.json()).error, /Setup required/); }
    r = await tryText("long sol"); assert.equal(r.status, 429); assert.ok(Number(r.headers.get("retry-after")) > 0);
    // Another visitor (Traefik's last hop) is not limited; a spoofed first hop does not change who you are.
    assert.equal((await tryText("long sol", {"x-forwarded-for": "203.0.113.7, 198.51.100.9"})).status, 503);
    assert.equal((await tryText("long sol", {"x-forwarded-for": "1.1.1.1, 203.0.113.7"})).status, 429);
    // Same-origin requests (Origin = Host) pass the origin check.
    assert.equal((await tryText("long sol", {origin: base, "x-forwarded-for": "198.51.100.10"})).status, 503);
  } finally {
    child.kill(); await new Promise(r => child.once("exit", r));
    await rm(dir, {recursive: true, force: true});
  }
});
