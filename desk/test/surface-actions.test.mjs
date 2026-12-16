// MIT · Copyright (c) 2026 Nivesh Gajengi
/** SURFACE (Dec 16): a Blink (POST /api/actions/trade) hands a stranger's wallet a transaction to sign. Before it leaves
 * the desk, actions.mjs now runs the SIGNING audit's venue allowlist on it (clear-sign.mjs assertVenuePrograms).
 * Real builder bytes from the firmware fixtures (pm-AMM devnet swap) and tampered copies. No network. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Keypair, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import { createApproveInstruction, createTransferInstruction } from "@solana/spl-token";
import { checkedTransaction } from "../main/actions.mjs";

const fixture = (name) => JSON.parse(readFileSync(new URL(`../../firmware/test/fixtures/${name}.json`, import.meta.url)));
const refused = (fn, re) => assert.throws(fn, (e) => /^transaction refused: /.test(e.message) && re.test(e.message));

test("a Blink passes only the venue's own programs, never an approval or a transfer to someone else", () => {
  for (const name of ["pmamm-yes", "pmamm-no"]) {
    const built = { unsignedTx: fixture(name).unsignedTx };
    assert.equal(checkedTransaction(built, "pmamm"), built.unsignedTx, `${name}: the real pm-AMM build goes out unchanged`);
    refused(() => checkedTransaction(built, "meteora"), /is not part of a meteora trade/);
  }
  // The same real build with one extra instruction slipped in, re-serialized as the builder would.
  const real = VersionedTransaction.deserialize(Buffer.from(fixture("pmamm-yes").unsignedTx, "base64"));
  const owner = real.message.staticAccountKeys[0], thief = Keypair.generate().publicKey;
  const mine = Keypair.generate().publicKey, theirs = Keypair.generate().publicKey;
  const tamper = (ix) => {
    const tx = new Transaction({ feePayer: owner, blockhash: real.message.recentBlockhash, lastValidBlockHeight: 1 });
    tx.add(ix);
    return { unsignedTx: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64") };
  };
  refused(() => checkedTransaction(tamper(createApproveInstruction(mine, thief, owner, 1n)), "pmamm"), /Approve is not allowed/);
  refused(() => checkedTransaction(tamper(createTransferInstruction(mine, theirs, owner, 1n)), "meteora"), /Transfer is not allowed/);
  assert.throws(() => checkedTransaction({ unsignedTx: "" }, "pmamm"));
  refused(() => checkedTransaction({ unsignedTx: fixture("pmamm-yes").unsignedTx }, "nowhere"), /unknown venue nowhere/);
});
