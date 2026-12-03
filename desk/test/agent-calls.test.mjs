// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The spoken phrasing layer (spoken.mjs) and agent calls (agent-calls.mjs): every notify() call site speaks
 * plain words with no ids, signatures, base58 or "PAD-SIGNED"; a call is raised at most once per window,
 * spoken with its real reason, and follows the pad's ✓ / ✗ to a spoken fill or a journaled decline.
 * Real files and the real AgentDesk; the finder below hands in a fixed gate result so the rate limit and
 * the follow-up can be checked without a chain (the live run is docs/proof/agent-calls.json). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { words, sayUsd, sayPct, sayPrice, sayRefusal, plainSpeech, speechProblems, say } from "../main/spoken.mjs";
import { AgentCalls, callLines, callReason } from "../main/agent-calls.mjs";
import { AgentDesk } from "../main/agent-desk.mjs";

const SIG = "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYVCJjBRAsF2Zx1QnQYbJtA4X3Ev7Q9cPw1Fyz2PqNuqKc5aUrtg8m";
const MARKET = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";

test("numbers are said the way a person says them", () => {
  assert.equal(words(42), "forty two");
  assert.equal(words(115), "one hundred fifteen");
  assert.equal(sayUsd(2), "two dollars");
  assert.equal(sayUsd(1), "one dollar");
  assert.equal(sayUsd(0.05), "five cents");
  assert.equal(sayUsd(2.5), "two dollars fifty");
  assert.equal(sayUsd(0.001), "less than a cent");
  assert.equal(sayPct(2.43), "two point four percent");
  assert.equal(sayPct(-3), "three percent");
  assert.equal(sayPrice(63.87), "sixty four dollars");
  assert.equal(sayPrice(64250.4), "64,250 dollars");
  assert.equal(sayPrice(6.43), "six point four dollars");
  assert.equal(sayPrice(0.5258), "fifty three cents");
  assert.equal(sayRefusal("PerTradeCapExceeded: 4.00 > 3.00"), "per trade cap exceeded");
});

test("plainSpeech strips signatures, ids, PAD-SIGNED and URLs; the checker catches each", () => {
  const raw = `PAD-SIGNED proposal p3: BUY SOL $2 · phoenix. Filled · ${SIG} https://explorer.solana.com/tx/${SIG}`;
  for (const p of ["PAD-SIGNED", "proposal id", "base58 run", "url"]) assert.ok(speechProblems(raw).includes(p), p);
  const clean = plainSpeech(raw);
  assert.deepEqual(speechProblems(clean), [], clean);
  assert.doesNotMatch(clean, /5VERv8/);
  assert.deepEqual(speechProblems("Hire h3 stopped at its cap"), ["desk id"]);
  assert.deepEqual(speechProblems(plainSpeech("Hire h3 stopped at its cap")), []);
});

test("every spoken line from the desk passes the checker", () => {
  const lines = [
    say.filled({ buy: true, usd: 2, asset: "BONK" }),
    say.rule({ mode: "dip", market: "BONK", usd: 2 }, { ok: true, signature: SIG }),
    say.rule({ mode: "high", market: MARKET, usd: 2 }, { ok: false, signature: SIG, refused: "PerTradeCapExceeded: 4 > 3" }),
    say.rule({ mode: "dip", market: "BONK", usd: 2 }, { ok: false, error: "Setup required: XORR_LOCALFORK" }),
    say.bot({ name: "grid-1", market: "SOL", usd: 3 }, "buy", { ok: true, signature: SIG }),
    say.bot({ name: "grid-1", market: MARKET, usd: 3 }, "sell", { ok: true, signature: SIG }),
    say.hireSignal({ author: "Momo", side: "buy", asset: "SOL", priceUsd: 0.05 }),
    say.hireSignal({ author: "XORR Autopilot (this desk)", side: "sell", asset: "ETH", priceUsd: 1.25 }),
    say.hirePayFailed({ author: "Momo" }), say.hireCapped({ author: "Momo" }), say.hireSetup(),
    say.proposal({ side: "long", asset: "SOL", usd: 2, leverage: 5, venue: "phoenix", awaiting: true }),
    say.proposal({ side: "buy", asset: "BTC", usd: 1, venue: "jupiter-prediction", awaiting: false }),
    say.kill({ bots: 1, rules: 1, hires: 0 }), say.kill({ bots: 2, rules: 0, hires: 3 }),
    say.alertPrice({ asset: "SOL", direction: "above", level: 64, price: 64.12 }),
    say.alertPrice({ asset: MARKET, direction: "below", level: 0.4, price: 0.39 }),
    say.alertTime({ asset: "SOL", price: 63.8 }), say.alertTime({ asset: "SOL", price: null }),
    say.declined({ side: "BUY", asset: "SOL" }),
  ];
  for (const l of lines) assert.deepEqual(speechProblems(l), [], l);
  assert.equal(say.filled({ buy: true, usd: 2, asset: "BONK" }), "Filled. Bought two dollars of BONK.");
  assert.equal(say.hireSignal({ author: "Momo", side: "buy", asset: "SOL", priceUsd: 0.05 }), "Momo's strategy says buy SOL. Paid five cents.");
  assert.equal(say.kill({ bots: 1, rules: 1, hires: 0 }), "Everything stopped. One bot, one rule.");
});

test("every notify() call site in agent-desk.mjs hands in its own spoken line", async () => {
  const src = await readFile(new URL("../main/agent-desk.mjs", import.meta.url), "utf8");
  const sites = src.split("this.notify(").slice(1);
  assert.ok(sites.length >= 8);
  for (const s of sites) assert.match(s.slice(0, 900), /say\.\w+\(/, s.slice(0, 120));
});

test("AgentDesk.notify shows the screen text but speaks only plain words", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "xorr-speech-"));
  try {
    const spoken = [], events = [];
    const d = new AgentDesk({ dir, wallet: {}, grants: () => null, publish: e => events.push(e), speak: async t => { spoken.push(t); }, autostart: false });
    const n = d.notify("proposal", `PAD-SIGNED proposal p3: LONG SOL $2 5x · phoenix. Hold YES on the pad to sign.`, { proposal: "p3" },
      say.proposal({ side: "long", asset: "SOL", usd: 2, leverage: 5, venue: "phoenix", awaiting: true }));
    const fallback = d.notify("hire", `Signal from Momo: BUY SOL at $63.87. Paid $0.05 USDC · ${SIG.slice(0, 8)}.`, { hire: "h2", pad: false });
    await new Promise(r => setTimeout(r, 10));
    assert.match(n.text, /PAD-SIGNED proposal p3/, "the screen keeps its exact text");
    assert.equal(spoken[0], "Take this trade: long SOL, two dollars at five x, on Phoenix. Hold YES on the pad.");
    assert.equal(n.speech, spoken[0]);
    assert.equal(fallback.pad, undefined, "pad is a delivery flag, not part of the note");
    for (const s of spoken) assert.deepEqual(speechProblems(s), [], s);
    assert.equal(events.filter(e => e.type === "agent_note").length, 2);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

const raised = (over = {}) => ({ raised: true, agent: "momentum", id: "sig-1",
  signal: { agent: "momentum", side: "BUY", symbol: "SOL", sizeUsd: 3, reason: "+2.43% over 24h" },
  verdict: { action: "EXECUTE", sizeUsd: 3 }, routing: { best: { venue: "meteora" } },
  inputs: { market: "SOL", price: 63.87, change24hPct: 2.43, source: "meteora", at: "2026-12-04T10:00:00Z" }, ...over });

test("a call says the trade, the real reason and how to take it, in ≤ 25 plain words", () => {
  const l = callLines(raised());
  assert.equal(l.speech, "Take this trade: buy three dollars of SOL on Meteora. Momentum: SOL is up two point four percent today. Hold YES on the pad.");
  assert.deepEqual(speechProblems(l.speech), []);
  assert.ok(l.headline.split(/\s+/).length <= 6, l.headline);
  assert.match(l.text, /momentum: \+2\.43% over 24h/);
  assert.equal(callReason(raised({ agent: "grid", signal: { side: "BUY", symbol: "SOL", reason: "-6.2% below remembered entry 70" } })), "Grid: SOL is six point two percent below your entry.");
  assert.equal(callReason(raised({ agent: "risk", signal: { side: "SELL", symbol: "SOL", reason: "SOL 9.1% below remembered entry — stop at -8%" } })), "Risk: SOL is nine point one percent below your entry, past your stop.");
});

test("calls are rate limited, spoken once, and follow ✓ to a fill and ✗ to a journaled decline", async () => {
  let t = Date.parse("2026-12-04T10:00:00Z"), finds = 0, next = raised();
  const notes = [], signals = new EventEmitter();
  const calls = new AgentCalls({ minutes: 5, now: () => t, signals, notify: (kind, text, extra, speech) => notes.push({ kind, text, extra, speech }),
    find: async () => { finds++; return next; } });
  const first = await calls.consider();
  assert.equal(first.raised, true);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].extra.pad, false, "the decision is already on the pad; the note must not cover it");
  assert.match(notes[0].speech, /^Take this trade: buy three dollars of SOL/);
  t += 4 * 60000;
  const early = await calls.consider();
  assert.equal(early.raised, false);
  assert.match(early.why, /^next call in 60 s$/);
  assert.equal(finds, 1, "inside the window the desk does not even look");

  signals.emit("event", { type: "receipt", id: "sig-1", receipt: { signature: SIG } });
  assert.equal(notes.at(-1).speech, "Filled. Bought three dollars of SOL.");
  assert.equal(calls.status().calls[0].state, "filled");
  signals.emit("event", { type: "signal", signal: { id: "sig-1", state: "refused" } });
  assert.equal(notes.length, 2, "a finished call is not reported twice");

  t += 2 * 60000; next = raised({ id: "sig-2" });
  assert.equal((await calls.consider()).raised, true);
  signals.emit("event", { type: "signal", signal: { id: "sig-2", state: "refused" } });
  assert.equal(notes.at(-1).speech, "Declined. No buy of SOL.");
  assert.match(notes.at(-1).text, /Journaled/);

  t += 6 * 60000; next = { raised: false, why: "every idea was over the limits", skipped: [{ agent: "momentum", why: ["over the per-trade cap"] }] };
  const none = await calls.consider();
  assert.equal(none.raised, false);
  assert.equal(notes.length, 4, "an over-limit idea is never raised or spoken");
  for (const n of notes) assert.deepEqual(speechProblems(n.speech), [], n.speech);
});
