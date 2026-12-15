// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The desk against the DEPLOYED hosted brain (no fork, no pad): GET /brain, POST /brain/text and the pad's POST /voice
 * with real Chatterbox audio, real Deepgram Nova-3 and real Claude Haiku on the VPS. Intents that need no pad run here
 * (preset, price); a trade without a paired pad is refused, not faked. Env: ~/.config/grokbot/xorrpad-cloud.env. */
import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm,readFile} from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {wavToPadPcm} from "../main/pad-pcm.mjs";

test("desk -> hosted brain: status line, typed and spoken turns run locally", {
  skip: !(process.env.XORR_BRAIN_URL && process.env.XORR_BRAIN_TOKEN) && "Setup required: set -a; . ~/.config/grokbot/xorrpad-cloud.env; set +a",
}, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "brain-live-"));
  process.env.XORR_USER_DATA = dir; process.env.PAD_TOKEN = "brain-live"; process.env.XORR_CALLS = "off";
  const {Memory} = await import("../main/memory.mjs"), {createServer} = await import("../main/server.mjs");
  const mem = new Memory({db: path.join(dir, "memory.db")}), server = createServer(mem);
  try {
    await new Promise(r => server.listen(Number(process.env.XORR_BRAIN_DESK_PORT || 8747), "127.0.0.1", r));
    const base = "http://127.0.0.1:" + server.address().port, H = {authorization: "Bearer brain-live"};
    const json = async (p, body) => { const r = await fetch(base + p, {method: body ? "POST" : "GET", headers: {...H, "content-type": "application/json"}, body: body && JSON.stringify(body)}); return {status: r.status, body: await r.json()}; };

    const status = (await json("/brain?ping=1")).body;
    assert.equal(status.on, true); assert.equal(status.state, "connected", status.error); assert.equal(status.signs, false);
    assert.match(status.line, /^Brain: .+ · connected · \d+ ms · keys stay on this Mac$/);

    const typed = await json("/brain/text", {text: "make my preset twelve dollars four x, and what's sol at"});
    assert.equal(typed.status, 200, typed.body.error);
    assert.deepEqual(typed.body.intents.map(i => i.type), ["preset", "price"]);
    assert.deepEqual((await json("/agent/settings")).body.callPreset, {usd: 12, leverage: 4});
    const price = typed.body.results[1];
    assert.ok(price.ok && price.price > 1, price.detail);

    // The pad's own /voice route, with real speech: answered as BRAIN, and the preset lands in the desk's settings.
    const pcm = wavToPadPcm(await readFile(new URL("../../apps/pad-cloud/test/fixtures/phrases/preset-10-3x.wav", import.meta.url)));
    const r = await fetch(base + "/voice", {method: "POST", headers: {...H, "content-type": "application/octet-stream"}, body: pcm});
    assert.equal(r.status, 200, await r.clone().text());
    assert.equal(r.headers.get("x-action"), "BRAIN");
    assert.match(decodeURIComponent(r.headers.get("x-transcript")), /preset/i);
    assert.deepEqual((await json("/agent/settings")).body.callPreset, {usd: 10, leverage: 3});

    // A trade with no paired pad is refused with the reason: nothing is ever filled without the pad's YES.
    const open = await json("/brain/text", {text: "go long sol twenty bucks five x"});
    assert.equal(open.status, 200, open.body.error);
    assert.equal(open.body.intents[0].type, "open");
    assert.equal(open.body.results[0].ok, false);
    assert.match(open.body.results[0].detail, /pad|refused/i);
  } finally {
    server.padlink?.close(); server.signals.close(); server.closeAllConnections(); await new Promise(r => server.close(r)); mem.stop();
    await rm(dir, {recursive: true, force: true});
  }
});
