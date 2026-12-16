// MIT · Copyright (c) 2026 Nivesh Gajengi
// Live: CoinGecko's OnchainTrade stream stops a pool's trades after the unset_pools message poolMessages() sends for a
// pool a scan dropped, and keeps the pools still watched. Skips without COINGECKO_API_KEY on the Analyst plan:
//   set -a; . ~/.config/grokbot/coingecko.env; set +a; node --test test/coingecko-stream.live.test.mjs
// About 40 s and a few hundred messages (0.1 credit each).
import { test } from "node:test";
import assert from "node:assert/strict";
import { poolMessages } from "../agent.mjs";
import { cgPlan } from "../../../desk/main/longtail/coingecko.mjs";

const KEY = process.env.COINGECKO_API_KEY;
let pro = false; try { pro = cgPlan(process.env).plan === "pro"; } catch { /* skip */ }
const skip = !(KEY && pro) && "needs COINGECKO_API_KEY with COINGECKO_PLAN=pro (Analyst)";
const SOL_USDC_ORCA = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE", SOL_USDC_RAYDIUM = "3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv";

test("live: unset_pools stops a dropped pool's trades; the kept pool keeps streaming", { skip, timeout: 90_000 }, async () => {
  const ws = new WebSocket(`wss://stream.coingecko.com/v1?x_cg_pro_api_key=${encodeURIComponent(KEY)}`);
  const seen = [], notes = []; let subscribed = new Set();
  const ready = new Promise((ok, no) => {
    ws.onopen = () => ws.send(JSON.stringify({ command: "subscribe", identifier: JSON.stringify({ channel: "OnchainTrade" }) }));
    ws.onerror = () => no(new Error("CoinGecko stream connection error"));
    ws.onmessage = e => {
      const m = JSON.parse(String(e.data));
      if (m.type === "confirm_subscription") ok();
      else if (m.c === "G2") seen.push({ pa: m.pa, at: Date.now(), t: m.t });
      else if (m.code) notes.push(m.message);
    };
  });
  const send = next => { const r = poolMessages(subscribed, next); r.messages.forEach(x => ws.send(x)); subscribed = new Set(next); return r; };
  const wait = ms => new Promise(r => setTimeout(r, ms));
  try {
    await ready;
    send([SOL_USDC_ORCA, SOL_USDC_RAYDIUM]);
    const until = Date.now() + 30_000;
    while (Date.now() < until && !(seen.some(x => x.pa === SOL_USDC_ORCA) && seen.some(x => x.pa === SOL_USDC_RAYDIUM))) await wait(250);
    assert.ok(seen.some(x => x.pa === SOL_USDC_RAYDIUM), "the second pool streamed before it was dropped");
    assert.ok(seen.every(x => x.t > 1e12), "G2 t is in milliseconds");
    const r = send([SOL_USDC_ORCA]);
    assert.deepEqual(r.drop, [SOL_USDC_RAYDIUM]);
    const cut = Date.now() + 3000; await wait(20_000);
    const after = seen.filter(x => x.at > cut);
    assert.equal(after.filter(x => x.pa === SOL_USDC_RAYDIUM).length, 0, "no trades for the dropped pool after unset_pools");
    assert.ok(after.some(x => x.pa === SOL_USDC_ORCA), "the kept pool still streams");
    assert.ok(!notes.some(n => /already exist/i.test(n)), `no resubscription refused: ${notes.join(" | ")}`);
  } finally { try { ws.close(); } catch {} }
});
