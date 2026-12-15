// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The live spoken matrix against the DEPLOYED brain: real Chatterbox audio -> 16 kHz PCM -> POST /v1/voice ->
 * real Deepgram Nova-3 + real Claude Haiku. No mocks. Writes docs/proof/xorrpad-brain-intents-2026-12-15.json.
 *
 * Needs ~/.config/grokbot/xorrpad-cloud.env (XORR_BRAIN_URL, XORR_BRAIN_TOKEN) or those two in the environment.
 * Phrase WAVs live in test/fixtures/phrases/<id>.wav (16 kHz mono); a missing one is synthesized with local Chatterbox
 * (CHATTERBOX_URL, default http://127.0.0.1:8004), which then has to be running. */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { wavToPadPcm } from "../../../desk/main/pad-pcm.mjs";
import { pcmToWav } from "../wav.mjs";
import { PHRASES, check } from "./phrases.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(HERE, "fixtures", "phrases");
const PROOF = path.join(HERE, "..", "..", "..", "docs", "proof", "xorrpad-brain-intents-2026-12-15.json");
const ENV_FILE = path.join(homedir(), ".config", "grokbot", "xorrpad-cloud.env");
const fileEnv = existsSync(ENV_FILE) ? Object.fromEntries(readFileSync(ENV_FILE, "utf8").split("\n").filter(l => l.includes("=")).map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()])) : {};
const URL_ = process.env.XORR_BRAIN_URL || fileEnv.XORR_BRAIN_URL, TOKEN = process.env.XORR_BRAIN_TOKEN || fileEnv.XORR_BRAIN_TOKEN;
const CHATTERBOX = process.env.CHATTERBOX_URL || "http://127.0.0.1:8004";
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
const skip = !URL_ || !TOKEN ? `Setup required: ${ENV_FILE} with XORR_BRAIN_URL and XORR_BRAIN_TOKEN` : false;

async function phrasePcm(p) {
  const file = path.join(FIX, `${p.id}.wav`);
  if (existsSync(file)) return wavToPadPcm(await readFile(file));
  let r;
  try { r = await fetch(new URL("/v1/audio/speech", CHATTERBOX), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ input: p.say, response_format: "wav" }), signal: AbortSignal.timeout(180_000) }); }
  catch (e) { throw new Error(`Setup required: Chatterbox at ${CHATTERBOX} (needed to synthesize ${p.id}): ${e.message}`); }
  if (!r.ok) throw new Error(`Chatterbox ${r.status} for ${p.id}`);
  const pcm = wavToPadPcm(Buffer.from(await r.arrayBuffer()));
  await mkdir(FIX, { recursive: true });
  await writeFile(file, pcmToWav(pcm));
  return pcm;
}

async function post(pcm) {
  for (;;) {
    const t0 = performance.now();
    const r = await fetch(`${URL_}/v1/voice`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/octet-stream" }, body: pcm, signal: AbortSignal.timeout(120_000) });
    const ms = Math.round(performance.now() - t0);
    if (r.status === 429) { const wait = Number(r.headers.get("retry-after") || 5); await new Promise(ok => setTimeout(ok, wait * 1000)); continue; }
    const body = await r.json();
    if (!r.ok) throw new Error(`brain /v1/voice HTTP ${r.status}: ${body.error}`);
    return { body, ms };
  }
}
const pct = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)] : null; };

test("brain is up and answers /health", { skip }, async () => {
  const r = await fetch(`${URL_}/health`, { signal: AbortSignal.timeout(15_000) });
  assert.equal(r.status, 200, "brain /health");
  const h = await r.json();
  assert.equal(h.service, "xorrpad-brain"); assert.equal(h.signs, false);
  const bad = await fetch(`${URL_}/v1/text`, { method: "POST", body: "{}", signal: AbortSignal.timeout(15_000) });
  assert.equal(bad.status, 401, "unauthenticated calls are refused");
});

test(`spoken matrix: ${PHRASES.length} phrasings, every intent type, through the deployed /v1/voice`, { skip, timeout: 1_800_000 }, async t => {
  const rows = [];
  for (const p of PHRASES.filter(x => !ONLY || ONLY.test(x.id))) {
    const pcm = await phrasePcm(p);
    const { body, ms } = await post(pcm);
    const problems = check(body.intents, p.expect);
    if (body.rejected?.length) problems.push(`rejected: ${JSON.stringify(body.rejected)}`);
    rows.push({ id: p.id, said: p.say, audioSeconds: +(pcm.length / 32000).toFixed(2), transcript: body.transcript, intents: body.intents, rejected: body.rejected, say: body.say,
      timings: body.timings, roundTripMs: ms, pass: !problems.length, problems });
    console.log(`${problems.length ? "FAIL" : "pass"} ${p.id.padEnd(22)} ${String(ms).padStart(6)} ms  "${body.transcript}"${problems.length ? "  -> " + problems.join("; ") : ""}`);
  }
  const passed = rows.filter(r => r.pass).length, rt = rows.map(r => r.roundTripMs);
  const nonAsk = rows.filter(r => !r.intents.some(i => i.type === "ask")).map(r => r.roundTripMs);
  const summary = {
    what: "Spoken xorrpad commands (local Chatterbox voice, 16 kHz mono PCM) sent to the deployed brain's POST /v1/voice: real Deepgram Nova-3 + real Claude Haiku structured outputs; ask intents answered by the hosted pad agent.",
    url: `${URL_}/v1/voice`, at: new Date().toISOString(), model: rows.find(r => r.intents)?.model ?? null,
    passed, total: rows.length, passRate: +(passed / rows.length).toFixed(3),
    roundTripMs: { median: pct(rt, 0.5), p90: pct(rt, 0.9), medianWithoutAsk: pct(nonAsk, 0.5), p90WithoutAsk: pct(nonAsk, 0.9) },
    medianSttMs: pct(rows.map(r => r.timings.sttMs), 0.5), medianLlmMs: pct(rows.map(r => r.timings.llmMs), 0.5),
    failing: rows.filter(r => !r.pass).map(r => ({ id: r.id, said: r.said, transcript: r.transcript, problems: r.problems })),
    cases: rows,
  };
  if (!ONLY) { await mkdir(path.dirname(PROOF), { recursive: true }); await writeFile(PROOF, JSON.stringify(summary, null, 2) + "\n"); }
  console.log(`\n${passed}/${rows.length} passed · round trip median ${summary.roundTripMs.median} ms, p90 ${summary.roundTripMs.p90} ms · stt median ${summary.medianSttMs} ms · llm median ${summary.medianLlmMs} ms`);
  assert.equal(passed, rows.length, `${rows.length - passed} phrasings failed: ${summary.failing.map(f => f.id).join(", ")}`);
});
