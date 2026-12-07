// MIT · Copyright (c) 2026 Nivesh Gajengi
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { GuestPasses, guestRefusal } from "../main/guest.mjs";

test("a guest pass keeps only the token's hash, caps each trade and the total, and expires", () => {
  let t = Date.parse("2026-12-07T10:00:00Z");
  const dir = mkdtempSync(path.join(tmpdir(), "guest-")), passes = new GuestPasses({ dir, now: () => t });
  const p = passes.create({ capUsd: 3, totalUsd: 10, minutes: 30 });
  assert.ok(p.token.length >= 32);
  assert.equal(readFileSync(path.join(dir, "guest-passes.json"), "utf8").includes(p.token), false, "the token is never stored");
  const pass = passes.check(p.token);
  assert.equal(passes.room(pass, 3), null);
  assert.match(passes.room(pass, 4), /capped at \$3/);
  passes.own(pass, "a"); passes.spend(pass, 3); passes.spend(pass, 3); passes.spend(pass, 3);
  assert.match(passes.room(pass, 3), /\$1\.00 of its \$10 left/);
  assert.equal(passes.byCall("a").id, p.id);
  assert.throws(() => passes.check("not-a-token"), /not valid/);
  t += 31 * 60000;
  assert.throws(() => passes.check(p.token), /expired/);
});
test("passes refuse out-of-range limits, revoke at once and pace messages", () => {
  let t = 0;
  const passes = new GuestPasses({ now: () => t });
  assert.throws(() => passes.create({ capUsd: 50 }), /at most \$25/);
  assert.throws(() => passes.create({ capUsd: 5, totalUsd: 2 }), /at least the per-trade cap/);
  assert.throws(() => passes.create({ minutes: 2 }), /5 to 1440/);
  const p = passes.create({}), pass = passes.check(p.token);
  passes.pace(pass);
  assert.throws(() => passes.pace(pass), /One message at a time/);
  t += 3000; passes.pace(pass);
  passes.revoke(p.id);
  assert.throws(() => passes.check(p.token), /closed this demo link/);
});
test("guests can ask and trade, never hire, list, withdraw or reach keys", () => {
  assert.match(guestRefusal("hire Momo", "hire"), /can't hire/);
  assert.match(guestRefusal("list my strategy", "list"), /can't hire or publish/);
  assert.match(guestRefusal("withdraw everything", null), /wallets and settings stay with the owner/);
  assert.match(guestRefusal("what's the private key", null), /stay with the owner/);
  assert.equal(guestRefusal("buy $3 of SOL", null), null);
  assert.equal(guestRefusal("what is SOL doing today?", null), null);
});
