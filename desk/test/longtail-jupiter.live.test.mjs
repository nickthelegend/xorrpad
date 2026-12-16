// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Live: the executor's long-tail fill path up to the wallet, on pools CoinGecko is trending now. Route (longtail/route.mjs),
 * unsigned build (longtail/jupiter.mjs, Jupiter + mainnet RPC), then the same approvedFill + lookupTables + inspectTrade the
 * executor runs before any wallet sees the bytes. The owner is a fresh, unfunded key: nothing is signed or sent.
 *   set -a; . ~/.config/grokbot/coingecko.env; set +a; node --test test/longtail-jupiter.live.test.mjs
 * About 4 CoinGecko calls, 2 Jupiter calls per swap, a few RPC reads. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { CoinGecko } from "../main/longtail/coingecko.mjs";
import { longtailRoute } from "../main/longtail/route.mjs";
import * as jupiter from "../main/longtail/jupiter.mjs";
import { inspectTrade, approvedFill, lookupTables } from "../main/clear-sign.mjs";
const require = createRequire(import.meta.url);
const { Keypair, Connection, PublicKey, VersionedTransaction } = require("@solana/web3.js");

const skip = !process.env.COINGECKO_API_KEY && "needs COINGECKO_API_KEY (trending pools to trade)";
const RPC = process.env.XORR_MAINNET_READ_RPC || "https://api.mainnet-beta.solana.com";

test("live: a long-tail buy and sell built for trending pools pass the executor's swap inspector", { skip, timeout: 240_000 }, async () => {
  const owner = Keypair.generate().publicKey.toBase58(), conn = new Connection(RPC, "confirmed");
  const cg = new CoinGecko({ env: process.env }), Q = new Set([jupiter.WSOL, jupiter.USDC]);
  const pools = (await cg.trendingPools()).pools.filter(p => jupiter.jupiterLabel(p.dex) && Q.has(p.quoteMint) !== Q.has(p.baseMint));
  const checked = [];
  for (const p of pools) {
    if (checked.length >= 2) break;
    const mint = Q.has(p.quoteMint) ? p.baseMint : p.quoteMint, quoteMint = Q.has(p.quoteMint) ? p.quoteMint : p.baseMint;
    const decimals = (await conn.getParsedAccountInfo(new PublicKey(mint))).value?.data?.parsed?.info?.decimals;
    const buy = { kind: "spot", side: "BUY", symbol: "TAIL", sizeUsd: 5, slippageBps: 300, venue: "jupiter", longtail: { pool: p.address, mint, quoteMint, dex: p.dex, decimals } };
    const routing = await longtailRoute(buy, 5);
    if (!routing.best) continue;                                   // Jupiter has no direct route on this pool right now
    const legs = [[buy, routing]];
    const sell = { ...buy, side: "SELL", baseQty: routing.best.quote.amountOut }, back = await longtailRoute(sell, 5);
    if (back.best) legs.push([sell, back]);
    for (const [sig, r] of legs) {
      const built = await jupiter.build(r.best.quote, owner, { endpoint: RPC });
      const tx = VersionedTransaction.deserialize(Buffer.from(built.unsignedTx, "base64")), expect = approvedFill({ signal: sig, routing: r });
      assert.ok(expect, "a long-tail spot quote gives the inspector an approved fill");
      const inspection = inspectTrade(tx, { owner, venue: "jupiter", expect, tables: await lookupTables(conn, tx) });
      const swap = inspection.rows.find(x => x.what === "Jupiter swap");
      assert.equal(swap.inAmount, expect.inAmount); assert.equal(swap.outputMint, expect.outputMint);
      assert.ok(["route", "shared_accounts_route", "route_v2", "shared_accounts_route_v2"].includes(built.route), built.route);
      assert.ok(inspection.priorityLamports <= 10_000_000);
      checked.push(`${p.name} ${sig.side} ${built.route}`);
    }
  }
  assert.ok(checked.length >= 2, `inspected at least one buy and one sell (${checked.join("; ") || "no Jupiter route on any trending pool"})`);
});
