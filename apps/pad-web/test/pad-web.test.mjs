// MIT · Copyright (c) 2026 Nivesh Gajengi
// The web pad's guards: rate limits, the audio cap, Setup required, and refusing to sign. The HTTP checks run the real
// server on a local port and are answered before anything external is called; the live checks (real Jupiter quotes,
// and with PAD_WEB_URL one real agent turn on the hosted pad) skip without the network or the URL. Nothing is mocked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPadServer, wavSeconds, MAX_AUDIO_BYTES, geckoViaCoinGecko } from "../server.mjs";
import { HostedPad, Limiter, WEB_SIGN } from "../../../desk/main/hosted-pad.mjs";

const wav = seconds => {
  const rate = 16000, data = Math.round(seconds * rate) * 2, b = Buffer.alloc(44 + data);
  b.write("RIFF", 0); b.writeUInt32LE(36 + data, 4); b.write("WAVE", 8); b.write("fmt ", 12); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(data, 40); return b;
};
async function serve(opts) {
  const server = createPadServer(opts);
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const sid = (await (await fetch(base + "/pad/api/session", { method: "POST" })).json()).sid;
  return { server, base, sid, close: () => new Promise(r => server.close(r)) };
}
const KEYS = { ANTHROPIC_API_KEY: "never-sent", DEEPGRAM_API_KEY: "never-sent" };

test("the limiter counts per visitor and for everyone, with a retry time", () => {
  const l = new Limiter({ perIp: [[60_000, 2]], global: [[60_000, 3]] }), t = 1_000_000;
  assert.equal(l.take("a", t), null); assert.equal(l.take("a", t + 1), null);
  assert.deepEqual(l.take("a", t + 2), { scope: "you", retryAfterS: 60 });
  assert.equal(l.take("b", t + 3), null);
  assert.equal(l.take("c", t + 4).scope, "everyone", "the global cap holds across visitors");
  assert.equal(l.take("a", t + 60_001), null, "the window slides");
});

test("WAV length is read from the header", () => {
  assert.equal(wavSeconds(wav(2)), 2);
  assert.equal(wavSeconds(Buffer.from("not audio")), null);
});

test("with a CoinGecko Analyst key, history reads go to CoinGecko's on-chain API; without one nothing changes", async () => {
  const seen = [], target = { fetch: async (url, init) => { seen.push([String(url), new Headers(init?.headers).get("x-cg-pro-api-key")]); return "sent"; } };
  assert.equal(geckoViaCoinGecko({}, target), false);
  assert.equal(geckoViaCoinGecko({ COINGECKO_API_KEY: "k", COINGECKO_PLAN: "pro" }, target), true);
  await target.fetch("https://api.geckoterminal.com/api/v2/networks/solana/pools/P/ohlcv/hour?limit=1", { signal: null });
  await target.fetch("https://lite-api.jup.ag/price/v3?ids=x");
  assert.deepEqual(seen, [["https://pro-api.coingecko.com/api/v3/onchain/networks/solana/pools/P/ohlcv/hour?limit=1", "k"], ["https://lite-api.jup.ag/price/v3?ids=x", null]]);
  assert.equal(geckoViaCoinGecko({ COINGECKO_API_KEY: "k", COINGECKO_PLAN: "pro" }, target), false, "wrapped once");
});

test("the CoinGecko plan is read like the scout reads it: an Analyst plan name counts as pro, Demo and unknown names do not", () => {
  const fresh = () => ({ fetch: async () => "sent" });
  assert.equal(geckoViaCoinGecko({ COINGECKO_API_KEY: "k", COINGECKO_PLAN: "analyst-hackathon-until-2026-12-31" }, fresh()), true);
  assert.equal(geckoViaCoinGecko({ COINGECKO_API_KEY: "k", COINGECKO_PLAN: "demo" }, fresh()), false);
  assert.equal(geckoViaCoinGecko({ COINGECKO_API_KEY: "k", COINGECKO_PLAN: "gold" }, fresh()), false);
  assert.equal(geckoViaCoinGecko({ COINGECKO_API_KEY: "k" }, fresh()), false, "no plan: the scout's default is Demo");
});

test("the server rate-limits a visitor before any model call", async () => {
  const s = await serve({ env: KEYS, limiter: new Limiter({ perIp: [[60_000, 0]], global: [[60_000, 100]] }) });
  try {
    const r = await fetch(s.base + "/pad/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sid: s.sid, text: "Set my size to ten dollars" }) });
    assert.equal(r.status, 429); assert.ok(Number(r.headers.get("retry-after")) > 0);
    assert.match((await r.json()).error, /ask again in \d+ s/);
    const v = await fetch(`${s.base}/pad/api/voice?sid=${s.sid}`, { method: "POST", headers: { "content-type": "audio/wav" }, body: wav(2) });
    assert.equal(v.status, 429, "spoken questions share the same limit");
  } finally { await s.close(); }
});

test("audio over 15 seconds, too large, empty or not audio is refused before Deepgram", async () => {
  const s = await serve({ env: KEYS });
  try {
    const post = (body, type = "audio/wav") => fetch(`${s.base}/pad/api/voice?sid=${s.sid}`, { method: "POST", headers: { "content-type": type }, body });
    const long = await post(wav(16));
    assert.equal(long.status, 413); assert.match((await long.json()).error, /at most 15 seconds/);
    assert.equal((await post(Buffer.alloc(MAX_AUDIO_BYTES + 1), "audio/webm")).status, 413);
    assert.equal((await post(Buffer.alloc(100), "audio/webm")).status, 400);
    assert.equal((await post(Buffer.from("{}"), "application/json")).status, 415);
  } finally { await s.close(); }
});

test("a missing key says Setup required, and the page and health answer", async () => {
  const s = await serve({ env: {} });
  try {
    const h = await (await fetch(s.base + "/pad/api/health")).json();
    assert.equal(h.setup, "Setup required: ANTHROPIC_API_KEY, DEEPGRAM_API_KEY"); assert.equal(h.signing, false); assert.equal(h.wallet, null);
    const r = await fetch(s.base + "/pad/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sid: s.sid, text: "hi" }) });
    assert.equal(r.status, 503); assert.equal((await r.json()).error, "Setup required: ANTHROPIC_API_KEY");
    const page = await (await fetch(s.base + "/pad")).text();
    assert.match(page, /Hold MIC and talk to the pad/);
    for (const k of ["MIC", "YES", "NO", "KILL", "SCAN"]) assert.match(page, new RegExp(`"${k}"`));
    assert.match(page, /Data by <a href="https:\/\/www\.coingecko\.com\/en\/api"[^>]*>CoinGecko<\/a> \(on-chain candles; XOR&rsquo;s calls and trending through XOR Live\)/, "CoinGecko attribution names what comes from where");
    assert.equal((await fetch(s.base + "/pad/api/session/" + "0".repeat(32))).status, 404);
  } finally { await s.close(); }
});

test("the web pad refuses to sign: no badge handoff, no hire, no wallet", async () => {
  const pad = new HostedPad({ llm: null }), s = pad.create("t");
  try {
    const badge = await pad.tool(s, "send_to_badge", { side: "buy", symbol: "SOL", usd: 5 });
    assert.equal(badge.sent, false); assert.match(badge.error, /can't send to a badge/);
    await assert.rejects(pad.tool(s, "hire_strategy", { name: "Momo" }), /no wallet/);
    for (const t of ["pad_wallet", "pad_perp_positions"]) assert.match((await pad.tool(s, t, {})).note, /no wallet/);
    assert.match((await pad.tool(s, "positions", { venue: "spot" })).note, /no wallet/);
    assert.match((await pad.tool(s, "pad_perp", { market: "SOL", side: "long", operation: "full" })).detail, /can't sign/);
    await assert.rejects(pad.tool(s, "add_rule", { mode: "dip", venue: "meteora", market: "BONK", pct: 5, usd: 10 }), /no on-chain grant/);
    const size = await pad.tool(s, "set_size", { usd: 500 });
    assert.equal(size.sizeUsd, 100, "the size is capped by the per-trade limit"); assert.equal(s.sizeUsd, 100);
    const armed = await pad.tool(s, "pad_perp_when", { market: "SOL", side: "short", below: 1, usd: 10 });
    assert.match(armed.note, /can't sign/);
    assert.deepEqual(pad.kill(s), { alerts: 0, strategies: 1 });
  } finally { pad.stop(); }
});

test("a trade over the confirm threshold is held until yes, as on the pad; no drops it", { timeout: 60_000 }, async () => {
  const pad = new HostedPad({ llm: null }), s = pad.create("t");
  try {
    const args = { asset: "BONK", side: "buy", usd: 50, kind: "spot" };
    const held = await pad.tool(s, "route_trade", args);
    assert.equal(held.held, true); assert.match(held.say, /\$50 of BONK.*Say yes/);
    assert.equal(pad.view(s).confirm.trade.usd, 50);
    const no = await pad.turn(s, "no");          // answered by the confirm gate, no model call
    assert.match(no.text, /Cancelled\. Nothing was sent for BONK/); assert.equal(no.confirm, null);
    await pad.tool(s, "route_trade", args);
    const yes = await pad.answerHeld(s, true);   // the YES key
    assert.match(yes.text, /can't sign/); assert.equal(yes.tools[0].name, "route_trade");
    assert.equal(await pad.answerHeld(s, true), null, "nothing waits after a yes");
    assert.deepEqual(await pad.tool(s, "set_confirm_over", { usd: 100 }).then(r => r.confirmOverUsd), 100);
    assert.equal((await pad.tool(s, "route_trade", args)).held, undefined, "under the session's new threshold it is not held");
    assert.match((await pad.tool(s, "turn_on_backtest", {})).needs, /No backtest in this conversation/);
  } finally { pad.stop(); }
});

test("live: a proposed trade ends at a real quote and the words that it can't sign", { timeout: 60_000 }, async t => {
  const pad = new HostedPad({ llm: null }), s = pad.create("t");
  try {
    let out;
    try { out = await pad.tool(s, "propose_trade", { kind: "spot", market: "SOL", side: "buy", size: 10, reason: "test" }); }
    catch (e) { if (/fetch failed|ENOTFOUND|timeout/i.test(e.message)) return t.skip(`no network: ${e.message}`); throw e; }
    if (!out.routing?.best) return t.skip("no venue quoted SOL just now");
    assert.equal(out.signalState, `quote only: ${WEB_SIGN}`); assert.equal(out.awaitingPadYes, false);
    assert.ok(out.routing.best.price > 0); assert.ok(out.ticket.title.includes("SOL"));
    const routed = await pad.tool(s, "route_trade", { asset: "SOL", side: "long", usd: 10, leverage: 2, kind: "perp" });
    assert.equal(routed.proposal.status, "web-pad"); assert.match(routed.proposal.reason, /can't sign/);
  } finally { pad.stop(); }
});

test("live: the hosted web pad answers with the desk tools", { skip: !process.env.PAD_WEB_URL, timeout: 120_000 }, async () => {
  const base = process.env.PAD_WEB_URL.replace(/\/+$/, "");
  const { sid } = await (await fetch(base + "/pad/api/session", { method: "POST" })).json();
  const r = await fetch(base + "/pad/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sid, text: "Set my trade size to twelve dollars" }) });
  const j = await r.json();
  assert.equal(r.status, 200, j.error); assert.match(j.model, /haiku/);
  assert.ok(j.tools.some(x => x.name === "set_size" && x.ok)); assert.equal(j.session.sizeUsd, 12);
});
