// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The long-tail Jupiter swap stays one the desk's swap inspector (clear-sign.mjs inspectTrade) signs: the request pins an
 * exact-in quote and the plain route (no shared accounts, no token ledger, no dynamic slippage), and any other Jupiter
 * instruction is refused before a transaction is built. Jupiter's API is replaced by a recorder; the live build and
 * inspection are in longtail-jupiter.live.test.mjs. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { swapInstructions, quote, exactInRoute, JUPITER_PROGRAM } from "../main/longtail/jupiter.mjs";

const ix = (name, programId = JUPITER_PROGRAM) => ({ programId, accounts: [],
  data: Buffer.concat([createHash("sha256").update(`global:${name}`).digest().subarray(0, 8), Buffer.alloc(24)]).toString("base64") });

test("the swap request pins the plain exact-in route, and the quote asks for ExactIn", async () => {
  const real = globalThis.fetch, seen = [];
  globalThis.fetch = async (url, init) => { seen.push({ url: String(url), body: init?.body && JSON.parse(init.body) });
    return /quote/.test(url) ? Response.json({ inAmount: "1", outAmount: "2", otherAmountThreshold: "1", slippageBps: 300, priceImpactPct: "0",
      routePlan: [{ swapInfo: { ammKey: "POOL" } }] }) : Response.json({ swapInstruction: ix("route") }); };
  try {
    await quote({ pool: "POOL", dex: "pumpswap", inputMint: "A", outputMint: "B", amountRaw: 1 });
    assert.equal(new URL(seen[0].url).searchParams.get("swapMode"), "ExactIn");
    await swapInstructions({ q: 1 }, "Owner1111111111111111111111111111111111111");
    assert.deepEqual(seen[1].body, { quoteResponse: { q: 1 }, userPublicKey: "Owner1111111111111111111111111111111111111", wrapAndUnwrapSol: true,
      dynamicComputeUnitLimit: false, dynamicSlippage: false, useSharedAccounts: false, useTokenLedger: false });
  } finally { globalThis.fetch = real; }
});

test("only the four exact-in Jupiter routes pass; exact-out, token-ledger and other programs are refused", () => {
  for (const n of ["route", "shared_accounts_route", "route_v2", "shared_accounts_route_v2"]) assert.equal(exactInRoute(ix(n)), n);
  for (const n of ["exact_out_route", "shared_accounts_exact_out_route", "route_with_token_ledger", "shared_accounts_route_with_token_ledger"])
    assert.throws(() => exactInRoute(ix(n)), /will not sign \(instruction [0-9a-f]{16}\): only an exact-in route is signed/, n);
  assert.throws(() => exactInRoute(ix("route", "11111111111111111111111111111111")), /will not sign \(program 1{32}\)/);
  assert.throws(() => exactInRoute(undefined), /will not sign/);
});
