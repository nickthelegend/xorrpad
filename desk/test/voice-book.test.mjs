import test from 'node:test';
import assert from 'node:assert/strict';
import { bookQuestion, bookLine } from '../main/voice.mjs';

test('book questions name their market, SOL by default', () => {
  assert.equal(bookQuestion("what is the SOL book looking like?"), "SOL");
  assert.equal(bookQuestion("BTC spread right now"), "BTC");
  assert.equal(bookQuestion("how tight is the bid ask"), "SOL");
  assert.equal(bookQuestion("what are my limits"), null);
});

test('bookLine says each venue, and an unavailable venue plainly', () => {
  const line = bookLine({ market: "SOL", at: "2026-12-08T08:00:00Z", rows: [
    { venue: "imperial", bid: 59.27, ask: 59.28, spreadBps: 0.67 },
    { venue: "phoenix", error: "timeout" }] });
  assert.match(line, /Imperial bid 59.27 ask 59.28, spread 0.67 bps/);
  assert.match(line, /phoenix unavailable \(timeout\)/);
});
