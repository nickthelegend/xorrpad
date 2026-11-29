import { test } from "node:test";
import assert from "node:assert/strict";
import {
  keypair,
  rawPublic,
  transcript,
  sessionKeys,
  SecureSession,
  fingerprint,
  canonicalSignal,
  trustedSignal,
  crc32,
  wire,
  verifyManifest,
  manifestText,
  signHandshake,
  verifyHandshake,
  withinApproval,
  FEE_UNKNOWN,
} from "../main/pad-v2.mjs";
import { spotFees } from "../main/aggregate.mjs";
import { sign, randomBytes } from "node:crypto";
const signal = {
  fee: "0.25",
  market: "SOL",
  price: "150.5",
  side: "buy",
  signalId: "signal-1",
  size: "100",
  venue: "Jupiter",
};
test("CRC IEEE", () => assert.equal(crc32("123456789"), "cbf43926"));
test("canonical fingerprint independent of insertion order", () =>
  assert.equal(
    fingerprint(signal),
    fingerprint(Object.fromEntries(Object.entries(signal).reverse())),
  ));
test("fingerprint binds every field", () => {
  for (const k of Object.keys(signal))
    assert.notEqual(
      fingerprint(signal),
      fingerprint({
        ...signal,
        [k]:
          k === "side"
            ? "sell"
            : k === "fee"
              ? "0.5"
              : k === "price"
                ? "151"
                : k === "size"
                  ? "101"
                  : signal[k] + "x",
      }),
    );
});
test("invalid quote fails closed", () =>
  assert.throws(() => canonicalSignal({ ...signal, price: "" })));
test("trusted signal uses the executable route and prediction outcome", () => {
  const trusted = trustedSignal({
    id: signal.signalId,
    proposal: {
      signal: { symbol: "SOL", side: "BUY", outcomeSide: "yes", venue: "requested" },
      verdict: { sizeUsd: 100 },
      routing: { best: { venue: "executed", effectivePrice: 150.5, fees: { usd: 0.25 } } },
    },
  });
  assert.deepEqual(trusted, { ...signal, venue: "executed", side: "yes" });
  for (const side of ["long", "short"]) assert.doesNotThrow(() => canonicalSignal({ ...signal, side }));
  assert.equal(fingerprint(signal), "AgrJHn");
});
// A Jupiter /swap/v1/quote as the live API returns it today: no feeAmount/feeMint on any hop, platformFee null.
const jupiterQuote = (hop = {}) => ({ venue: "jupiter", sell: "USDC", buy: "SOL", amountIn: 5, amountOut: 0.070845351, price: 5 / 0.070845351,
  raw: { inputMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", inAmount: "5000000", outputMint: "So11111111111111111111111111111111111111112",
    outAmount: "70845351", swapMode: "ExactIn", platformFee: null,
    routePlan: [{ swapInfo: { label: "Manifest", inputMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", outputMint: "So11111111111111111111111111111111111111112", ...hop }, percent: 100 }] } });
const routed = (fees) => ({ id: signal.signalId, proposal: { signal: { symbol: "SOL", side: "BUY" }, verdict: { sizeUsd: 100 },
  routing: { best: { venue: "jupiter", effectivePrice: 150.5, fees } } } });
test("a quote with no separable fee is shown as unknown, never zero", () => {
  const fees = spotFees(jupiterQuote(), "SOL");
  assert.equal(fees.usd, null); assert.match(fees.basis, /fee unknown/);
  const trusted = trustedSignal(routed(fees));
  assert.equal(trusted.fee, FEE_UNKNOWN);
  assert.notEqual(fingerprint(trusted), fingerprint({ ...trusted, fee: "0" }));
  // No routing fee object at all is still a missing quote: it fails closed.
  assert.throws(() => trustedSignal(routed(undefined)));
  for (const fee of ["", "Unknown", "n/a", "-1"]) assert.throws(() => canonicalSignal({ ...signal, fee }));
});
test("per-hop and platform fees are converted at the quote's own price", () => {
  const sol = jupiterQuote({ feeAmount: "1000", feeMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" });
  assert.equal(spotFees(sol, "SOL").usd, 0.001);
  const q = jupiterQuote({ feeAmount: "70845", feeMint: "So11111111111111111111111111111111111111112" });
  q.raw.platformFee = { amount: "70845", feeBps: 10 };
  // 70845 lamports (0.000070845 SOL) at 5 USDC per 0.070845351 SOL, twice (hop fee plus platform fee).
  assert.ok(Math.abs(spotFees(q, "SOL").usd - 2 * 0.000070845 * q.price) < 1e-9);
  assert.equal(trustedSignal(routed(spotFees(sol, "SOL"))).fee, "0.001");
  const odd = jupiterQuote({ feeAmount: "5", feeMint: "USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB" });
  assert.equal(spotFees(odd, "SOL").usd, null);
  assert.equal(spotFees({ feeUsd: 0.0042 }, "SOL").usd, 0.0042);
});
test("an unknown fee only re-approves against an unknown fee", () => {
  const shown = { ...signal, fee: FEE_UNKNOWN };
  assert.equal(withinApproval(shown, { ...shown }), true);
  assert.equal(withinApproval(shown, { ...shown, fee: "0.01" }), false);
  assert.equal(withinApproval(signal, { ...signal, fee: FEE_UNKNOWN }), false);
  assert.equal(withinApproval(signal, { ...signal, fee: "0.2501" }), true);
});
function sessions(serial = false) {
  const d = keypair(),
    p = keypair(),
    t = transcript(
      "unit-1",
      rawPublic(p.publicKey),
      rawPublic(d.publicKey),
      "00".repeat(32),
      "11".repeat(32),
    );
  const dk = sessionKeys(d.privateKey, rawPublic(p.publicKey), "123456", t),
    pk = sessionKeys(p.privateKey, rawPublic(d.publicKey), "123456", t);
  assert.deepEqual(dk, pk);
  return [
    new SecureSession(dk.desk, dk.pad, { serial }),
    new SecureSession(pk.pad, pk.desk, { serial }),
  ];
}
test("X25519 encrypted bidirectional signal and ack", () => {
  const [a, b] = sessions();
  assert.deepEqual(b.open(JSON.parse(a.seal({ type: "signal", signal }))), {
    type: "signal",
    signal,
  });
  a.open(JSON.parse(b.seal({ type: "ack" })));
  assert.equal(a.pending.size, 0);
});
test("serial encrypted frame CRC", () => {
  const [a, b] = sessions(true);
  const m = JSON.parse(a.seal({ type: "signal", signal }));
  assert.equal(b.open(m).type, "signal");
  m.crc = "00000000";
  assert.throws(() => b.open(m), /CRC/);
});
test("replay rejected", () => {
  const [a, b] = sessions();
  const m = JSON.parse(a.seal({ type: "key", action: "yes" }));
  b.open(m);
  assert.throws(() => b.open(m), /replayed/);
});
test("ciphertext tamper rejected", () => {
  const [a, b] = sessions();
  const m = JSON.parse(a.seal({ type: "key" }));
  m.body = Buffer.from("tamper").toString("base64");
  assert.throws(() => b.open(m));
  assert.equal(b.received, 0);
});
test("ack tamper rejected", () => {
  const [a, b] = sessions();
  const m = JSON.parse(a.seal({ type: "key" }));
  m.ack = 1;
  assert.throws(() => b.open(m));
});
test("tag tamper rejected", () => {
  const [a, b] = sessions();
  const m = JSON.parse(a.seal({ type: "key" }));
  m.tag = "00".repeat(16);
  assert.throws(() => b.open(m));
});
test("wrong pairing code cannot decrypt", () => {
  const [a, b] = sessions();
  b.rx = randomBytes(32);
  assert.throws(() => b.open(JSON.parse(a.seal({ type: "ready" }))));
});
test("handshake signed by pinned identity", () => {
  const p = keypair("ed25519");
  const sig = signHandshake("transcript", p.privateKey);
  assert(verifyHandshake("transcript", sig, rawPublic(p.publicKey)));
  assert(!verifyHandshake("tampered", sig, rawPublic(p.publicKey)));
});
test("retry exponential and bounded", () => {
  const [a] = sessions();
  let now = 0;
  a.now = () => now;
  const line = a.seal({ type: "signal" });
  assert.deepEqual(a.retry(), []);
  now = 250;
  assert.deepEqual(a.retry(), [line]);
  now = 749;
  assert.deepEqual(a.retry(), []);
  now = 750;
  assert.deepEqual(a.retry(), [line]);
});
test("OTA real Ed25519 accepts correct image and rejects bad signature/hash", () => {
  const p = keypair("ed25519"),
    image = Buffer.from("firmware test image");
  const m = {
    version: "2.0.0",
    size: image.length,
    sha256: awaitHash(image),
    minDeskVersion: "1.0.0",
    notes: "test",
  };
  m.signature = sign(null, Buffer.from(manifestText(m)), p.privateKey).toString(
    "hex",
  );
  assert(verifyManifest(m, image, rawPublic(p.publicKey)));
  assert.throws(
    () =>
      verifyManifest(
        { ...m, signature: "00".repeat(64) },
        image,
        rawPublic(p.publicKey),
      ),
    /signature/,
  );
  assert.throws(
    () => verifyManifest(m, Buffer.from("bad"), rawPublic(p.publicKey)),
    /hash/,
  );
  assert.throws(
    () =>
      verifyManifest(
        { ...m, notes: "tampered" },
        image,
        rawPublic(p.publicKey),
      ),
    /signature/,
  );
});
import { sha } from "../main/pad-v2.mjs";
function awaitHash(b) {
  return sha(b).toString("hex");
}
test("pairing transcript requires and binds fresh device challenge", () => {
  const fields = ["unit-1", "11".repeat(32), "22".repeat(32), "33".repeat(32)];
  assert.throws(() => transcript(...fields));
  assert.notEqual(transcript(...fields, "44".repeat(32)), transcript(...fields, "55".repeat(32)));
  const a = keypair(), b = keypair();
  const first = sessionKeys(a.privateKey, rawPublic(b.publicKey), "123456", transcript(...fields, "44".repeat(32)));
  const second = sessionKeys(a.privateKey, rawPublic(b.publicKey), "123456", transcript(...fields, "55".repeat(32)));
  assert.notDeepEqual(first, second);
});
test("lost reliable data survives overtaking ack and heartbeat without premature acknowledgment", () => {
  const [a,b] = sessions();
  let now=0; a.now=()=>now;
  const data=a.seal({type:"key",id:"once"});
  b.open(JSON.parse(a.seal({type:"ack"})));
  b.open(JSON.parse(a.seal({type:"ping"})));
  assert.equal(b.received,0);
  a.open(JSON.parse(b.seal({type:"ack"})));
  assert.equal(a.pending.size,1);
  now=250; assert.deepEqual(a.retry(),[data]);
  assert.equal(b.open(JSON.parse(data)).id,"once");
  assert.throws(()=>b.open(JSON.parse(data)),/replayed/);
  a.open(JSON.parse(b.seal({type:"ack"})));
  assert.equal(a.pending.size,0);
});
test("lost acknowledgment recovers on duplicate data without replay execution", () => {
  const [a,b]=sessions(); const line=a.seal({type:"key"});
  b.open(JSON.parse(line)); b.seal({type:"ack"}); // lost ack
  assert.throws(()=>b.open(JSON.parse(line)),/replayed/);
  a.open(JSON.parse(b.seal({type:"ack"})));
  assert.equal(a.pending.size,0);
});
test("reliable window, canonical base64, and nonce exhaustion fail closed", () => {
  const [a,b]=sessions(); const line=a.seal({type:"key"});
  assert.throws(()=>a.seal({type:"key"}),/pending/);
  const bad=JSON.parse(line); bad.body+=" ";
  assert.throws(()=>b.open(bad),/invalid/); assert.equal(b.received,0);
  a.sent=0xffffffff; assert.throws(()=>a.seal({type:"ack"}),/rekey/);
});
import { ReconnectBackoff } from '../main/pad-v2.mjs';
test('reconnect backoff grows to 30 seconds and resets after a healthy connection',()=>{
  const retry=new ReconnectBackoff();
  assert(retry.ready(0));
  let now=0;
  for(const delay of [250,500,1000,2000,4000,8000,16000,30000,30000]) {
    assert.equal(retry.fail(now),delay);
    assert(!retry.ready(now+delay-1)); now+=delay; assert(retry.ready(now));
  }
  retry.reset(); assert.equal(retry.fail(0),250);
});
