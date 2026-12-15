// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Hosted brain, local keys, end to end on local forks: the owner's spoken command (Chatterbox WAV -> 16 kHz PCM) goes
 * to this desk's POST /brain/voice, the desk sends it to the DEPLOYED brain (real Deepgram Nova-3 + real Claude Haiku),
 * runs the intents itself, the ticket appears on the paired pad simulator (native firmware signer), the pad holds YES,
 * and the fill lands on the fork. The VPS never sees a key.
 *
 *   XORR_BRAIN_E2E=phoenix  open long / close half / close all on a local Phoenix fork (SOLANA_RPC, XORR_PHOENIX_FORK_DIR)
 *   XORR_BRAIN_E2E=fork     predict up / preset / trending buy / kill on tools/localfork/start.sh
 * Run by tools/localfork/brain-e2e.sh (chain lock v2). Brain env: ~/.config/grokbot/xorrpad-cloud.env.
 * Evidence: docs/proof/xorrpad-brain-2026-12-15.json (each phase keeps the other's section). */
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile,writeFile,mkdtemp,rm,link,rename} from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import {randomUUID,createHash} from "node:crypto";
import {setTimeout as delay} from "node:timers/promises";
import {Connection,Keypair,PublicKey,Transaction,TransactionInstruction,ComputeBudgetProgram} from "@solana/web3.js";
import {isLocalForkGenesis} from "../main/localfork.mjs";
import {wavToPadPcm} from "../main/pad-pcm.mjs";

const PHRASES = new URL("../../apps/pad-cloud/test/fixtures/phrases/", import.meta.url);
const PROOF = new URL("../../docs/proof/xorrpad-brain-2026-12-15.json", import.meta.url);
const PAD_PORT = Number(process.env.XORR_BRAIN_PAD_PORT || 8745);
const mode = process.env.XORR_BRAIN_E2E;
const brainEnv = () => process.env.XORR_BRAIN_URL && process.env.XORR_BRAIN_TOKEN;
const wait = async (fn, ms = 90000, what = "pad") => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await delay(40); } throw Error(`Timed out waiting for ${what}`); };

async function saveSection(section, evidence) {
  const temp = new URL(PROOF.href + "." + randomUUID()), lock = new URL(PROOF.href + ".lock");
  await writeFile(temp, String(process.pid), {flag: "wx"});
  let held = false;
  try {
    for (let i = 0; i < 200 && !held; i++) { try { await link(temp, lock); held = true; } catch (e) { if (e.code !== "EEXIST") throw e; await delay(50); } }
    if (!held) throw Error("proof file busy");
    const prior = await readFile(PROOF, "utf8").then(JSON.parse).catch(e => { if (e.code === "ENOENT") return {}; throw e; });
    await rm(temp);
    const next = {what: "Hosted brain, local keys: spoken pad commands -> desk -> deployed brain (Deepgram Nova-3 + Claude Haiku intents) -> desk tickets on the paired pad simulator -> YES -> fills on local forks. The VPS never signs.",
      brain: process.env.XORR_BRAIN_URL, ...prior, [section]: evidence, updatedAt: new Date().toISOString()};
    await writeFile(temp, JSON.stringify(next, null, 2) + "\n", {flag: "wx"}); await rename(temp, PROOF);
  } finally { if (held) await rm(lock, {force: true}); await rm(temp, {force: true}); }
}

/** One desk + paired pad on the fork in this process. */
async function deskOnFork(Pad, padOptions, run) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "brain-e2e-"));
  process.env.XORR_USER_DATA = dir; process.env.PAD_TOKEN = "brain-e2e"; process.env.XORR_CALLS ??= "off";
  const {Memory} = await import("../main/memory.mjs"), {createServer} = await import("../main/server.mjs");
  const mem = new Memory({db: path.join(dir, "memory.db")}), server = createServer(mem);
  const pad = new Pad({device: "brain-pad", serial: true, ...padOptions(dir)});
  try {
    await new Promise(r => server.listen(Number(process.env.XORR_BRAIN_DESK_PORT || 8744), "127.0.0.1", r));
    const address = await pad.listen(PAD_PORT);
    const peer = server.padlink.attach(net.createConnection(address.port, "127.0.0.1"), "usb");
    await wait(() => peer.candidate || server.padlink.pendingPairings.has(pad.device), 30000, "pairing");
    server.padlink.pair(pad.pairing);
    await wait(() => peer.verified && pad.verified, 30000, "verified pairing");
    const base = "http://127.0.0.1:" + server.address().port, H = {authorization: "Bearer brain-e2e"};
    const call = async (p, body) => {
      const r = await fetch(base + p, {method: body ? "POST" : "GET", headers: {...H, "content-type": "application/json"}, body: body ? JSON.stringify(body) : undefined});
      const j = await r.json(); assert.ok(r.ok, `${p}: ${j.error}`); return j;
    };
    /** The owner holds MIC and says the phrase: its PCM goes to the desk exactly as the pad's stream would. */
    const say = async id => {
      const pcm = wavToPadPcm(await readFile(new URL(id + ".wav", PHRASES)));
      const t0 = Date.now(), r = await fetch(base + "/brain/voice", {method: "POST", headers: {...H, "content-type": "application/octet-stream"}, body: pcm});
      const j = await r.json(); assert.ok(r.ok, `brain voice ${id}: ${j.error}`);
      return {...j, deskMs: Date.now() - t0, audioSeconds: +(pcm.length / 32000).toFixed(2)};
    };
    await run({server, pad, peer, call, say, mem, dir});
  } finally {
    server.padlink.close(); server.signals.close(); await pad.close().catch(() => {}); server.closeAllConnections();
    await new Promise(r => server.close(r)); mem.stop(); await rm(dir, {recursive: true, force: true});
  }
}
const turn = (phrase, out) => ({phrase, transcript: out.transcript, intents: out.intents, say: out.say, reply: out.reply,
  results: out.results.map(({intent, ...r}) => r), timings: {...out.timings, deskRoundTripMs: out.deskMs}, audioSeconds: out.audioSeconds, brain: out.brain?.line});

test("hosted brain -> Phoenix fork: voice open long, close half, close all, each signed by the pad's YES", {
  skip: mode !== "phoenix" ? "XORR_BRAIN_E2E=phoenix (tools/localfork/brain-e2e.sh)" : !brainEnv() && "Setup required: ~/.config/grokbot/xorrpad-cloud.env",
}, async () => {
  const rpc = process.env.SOLANA_RPC, c = new Connection(rpc, "confirmed"), genesis = await c.getGenesisHash();
  assert.ok(isLocalForkGenesis(genesis, rpc), "SOLANA_RPC must be a local fork");
  const data = async name => JSON.parse(await readFile(path.join(process.env.XORR_PHOENIX_FORK_DIR, name + ".json"), "utf8"));
  const meta = await data("meta"), flows = await data("flows"), trader = Keypair.fromSecretKey(Uint8Array.from(await data("trader"))),
    onboarder = Keypair.fromSecretKey(Uint8Array.from(await data("onboarder")));
  for (const who of [trader, onboarder]) await c.confirmTransaction(await c.requestAirdrop(who.publicKey, 2e9), "confirmed");
  // Register the fork trader and deposit 45 of the snapshot's 50 USDC (as pad-perp-fork.test.mjs does).
  for (const ix of flows.deposit) {
    const d = Buffer.from(ix.data, "base64");
    if (d.length === 16) { assert.equal(d.readBigUInt64LE(8), 50000000n); d.writeBigUInt64LE(45000000n, 8); ix.data = d.toString("base64"); }
  }
  for (const [flow, signers] of [[flows.register, [trader, onboarder]], [flows.deposit, [trader]]]) {
    const tx = new Transaction({feePayer: trader.publicKey, ...await c.getLatestBlockhash()}).add(ComputeBudgetProgram.setComputeUnitLimit({units: 1000000}),
      ...flow.map(i => new TransactionInstruction({programId: new PublicKey(i.programId), data: Buffer.from(i.data, "base64"), keys: i.keys.map(k => ({...k, pubkey: new PublicKey(k.pubkey)}))})));
    tx.sign(...signers);
    const sig = await c.sendRawTransaction(tx.serialize()); assert.equal((await c.confirmTransaction(sig, "confirmed")).value.err, null);
  }
  const {CrewPadSimulator} = await import("../../tools/padsim/crew.mjs");
  await deskOnFork(CrewPadSimulator, () => ({}), async ({pad, call, say, server}) => {
    // The owner allows up to 10x (a fresh desk remembers 1x): the spoken order is 5x.
    await call("/memory/seed", {limits: {allow: ["SOL", "ETH", "BTC", "USDC"], max_trade_usd: 100, max_day_usd: 300, max_leverage: 10}});
    const brain = await call("/brain?ping=1");
    assert.equal(brain.state, "connected", brain.error);
    const steps = [];
    for (const [phrase, type, check] of [["open-sol-messy", "open", i => i.side === "long" && i.usd === 20 && i.leverage === 5],
      ["close-half", "close", i => i.fraction === 0.5], ["close-everything", "close_all", () => true]]) {
      const start = pad.history.length;
      const out = await say(phrase);
      assert.equal(out.intents[0]?.type, type, `heard "${out.transcript}" as ${JSON.stringify(out.intents)}`);
      assert.ok(check(out.intents[0]), JSON.stringify(out.intents[0]));
      const r = out.results[0];
      assert.ok(r.ok && r.ticket, `desk ran ${type}: ${r.detail}`);
      const ticket = await wait(() => pad.history.slice(start).find(m => m.type === "hardware" && m.page === "perp" && m.id === r.ticket), 30000, "ticket on the pad");
      // YES on the pad: the pad reviews the exact transaction and the owner holds YES for 3.8 s.
      pad.review = null; const t0 = Date.now();
      const after = pad.history.length;
      pad.send({type: "key", edge: "down", id: "yes-" + phrase, action: "desk:perp_sign", ticket: ticket.id});
      const review = await wait(() => pad.review, 60000, "pad review"); assert.ok(review.ok, JSON.stringify(review));
      const approval = await pad.approveCrew({reviewed: true, heldMs: 3800}); assert.ok(approval.ok, approval.error);
      const fill = await wait(() => pad.history.slice(after).find(m => m.type === "hardware" && ["perp_fill", "error"].includes(m.page)), 60000, "fill");
      assert.equal(fill.page, "perp_fill", fill.detail);
      const tx = await c.getTransaction(fill.signature, {maxSupportedTransactionVersion: 0});
      assert.ok(tx); assert.equal(tx.meta.err, null);
      assert.equal(createHash("sha256").update(tx.transaction.message.serialize()).digest("hex"), approval.messageHash);
      steps.push({...turn(phrase, out), ticket: {id: ticket.id, headline: ticket.headline, network: ticket.network, side: ticket.side, size: ticket.size, leverage: ticket.leverage, detail: ticket.detail},
        yes: {reviewRows: review.reviewRows, heldMs: 3800, padMessageHash: approval.messageHash}, fill: {signature: fill.signature, slot: tx.slot, network: "local Phoenix fork", yesToFillMs: Date.now() - t0}});
      console.log(`${phrase}: "${out.transcript}" -> ${type} -> ${fill.signature}`);
    }
    await saveSection("phoenix", {network: "local fork of Solana mainnet (Phoenix perps accounts, mainnet slot " + meta.forkedFromSlot + ")", genesis, rpc,
      pad: "paired native firmware simulator (CrewPadSimulator), YES held 3.8 s", at: new Date().toISOString(), steps});
  });
});

test("hosted brain -> local fork: predict up, preset, trending buy, kill", {
  skip: mode !== "fork" ? "XORR_BRAIN_E2E=fork (tools/localfork/brain-e2e.sh)" : !brainEnv() && "Setup required: ~/.config/grokbot/xorrpad-cloud.env",
}, async () => {
  const {fork} = await import("./brain.fork.phase-b.mjs");
  await fork({deskOnFork, saveSection, turn, wait});
});
