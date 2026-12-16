// MIT · Copyright (c) 2026 Nivesh Gajengi
// Dec 16 CoinGecko audit: the WebSocket watches exactly the pools of the latest scan (a pool dropped by a scan is
// unsubscribed, so its trades stop arriving and stop costing credits), and the agent's minute candles are the watched
// token's, from the last 30 minutes only. CoinGecko REST is a recorder answering in the shape read live on Dec 16;
// the model is a scripted stand-in that asks for one tool and then answers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { XorLive, poolMessages } from "../agent.mjs";
import { CoinGecko } from "../../../desk/main/longtail/coingecko.mjs";

const parse = m => { const o = JSON.parse(m); return { ...o, data: JSON.parse(o.data) }; };

test("a new scan unsubscribes the pools it dropped and subscribes only the new ones", () => {
  const first = poolMessages(new Set(), ["A", "B", "C"]);
  assert.deepEqual(first.messages.map(parse).map(m => [m.data.action, m.data["network_id:pool_addresses"]]), [["set_pools", ["solana:A", "solana:B", "solana:C"]]]);
  const next = poolMessages(new Set(["A", "B", "C"]), ["B", "C", "D"]);
  assert.deepEqual(next.messages.map(parse).map(m => [m.command, m.identifier, m.data.action, m.data["network_id:pool_addresses"]]),
    [["message", '{"channel":"OnchainTrade"}', "unset_pools", ["solana:A"]], ["message", '{"channel":"OnchainTrade"}', "set_pools", ["solana:D"]]]);
  assert.deepEqual([next.drop, next.add], [["A"], ["D"]]);
  assert.deepEqual(poolMessages(new Set(["B", "C"]), ["C", "B"]).messages, [], "the same pools: nothing is sent (CoinGecko answered 'already exist' to every resend)");
});

test("tapePools caps how many rejected trending pools are watched for the tape", async () => {
  const rejected = ["R1", "R2", "R3", "R4"].map(a => ({ address: a, name: `${a} / SOL`, dex: "pumpswap", list: "trending", failed: ["liquidity"] }));
  for (const [tapePools, watched] of [[8, 4], [2, 2], [0, 0]]) {
    const x = new XorLive({ llm: null, tapePools, log: () => {} });
    x.scout = { scan: async () => ({ at: new Date().toISOString(), plan: "pro", discovered: 4, passed: 0, deep: [], callable: [], rejected, source: {} }) };
    assert.equal((await x.runScan()).length, watched, `tapePools ${tapePools}`);
  }
});

test("minute_candles prices the watched token and keeps only bars from the last 30 minutes", async () => {
  const urls = [], now = Math.floor(Date.now() / 1000) - 30;
  // A quiet pool: 30 bars reach back an hour because minutes without a trade have no bar (30 s clear of the cutoff).
  const rows = Array.from({ length: 30 }, (_, i) => [now - i * 120, 1, 1.02, 0.99, 1 + (29 - i) / 100, 10]);
  const cg = new CoinGecko({ env: { COINGECKO_API_KEY: "k", COINGECKO_PLAN: "pro", COINGECKO_GAP_MS: "1" },
    fetchImpl: async url => { urls.push(String(url)); return Response.json({ data: { attributes: { ohlcv_list: rows } } }); } });
  let turn = 0;
  const llm = { config: { model: "claude-haiku-5-5" }, chat: async () => turn++ === 0
    ? { toolCalls: [{ id: "t1", name: "minute_candles", arguments: { pool: "POOL" } }], content: "", model: "claude-haiku-5-5" }
    : { toolCalls: [], content: "Done.", model: "claude-haiku-5-5" } };
  const x = new XorLive({ llm, log: () => {} });
  x.cg = cg;
  x.pools.set("POOL", { address: "POOL", sym: "TAIL", mint: "TaiLMint1111111111111111111111111111111111", survivor: true, trades: [] });
  const r = await x.ask("How did TAIL do in the last half hour?");
  assert.match(urls[0], /\/pools\/POOL\/ohlcv\/minute\?aggregate=1&limit=30&currency=usd&token=TaiLMint/);
  const out = r.steps[0].result;
  assert.equal(out.minutes, 15, "bars opened in the last 30 minutes only (one every 2 min)");
  assert.equal(out.change30minPct, Number(((rows[0][4] / rows[14][1] - 1) * 100).toFixed(1)));
});
