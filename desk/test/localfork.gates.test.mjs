// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The local-fork exemptions are narrow: they never reach a real cluster, and on the fork the router
 * refuses venues that cannot fill there. Chain-verified sells pass the memory gate; others don't. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { genesisOk, isLocalForkGenesis, clusterLabel, DEVNET_GENESIS, MAINNET_GENESIS } from "../main/localfork.mjs";
import { assertSigningCluster } from "../main/session-wallet.mjs";
import { route } from "../main/aggregate.mjs";
import { decide } from "../main/decide.mjs";

const LOCAL = "9UJFwy3THKh7iuGYkfA4P1ToZXzFWzcnPLyLVBd5bqFS", LOOP = "http://127.0.0.1:8930";
const withEnv = async (env, fn) => {
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  try { return await fn(); } finally { for (const [k, v] of Object.entries(saved)) v === undefined ? delete process.env[k] : (process.env[k] = v); }
};

test("fork genesis is accepted only opted in, on loopback, and never in place of a real cluster", async () => {
  assert.equal(genesisOk("mainnet-beta", MAINNET_GENESIS, "https://api.mainnet-beta.solana.com"), true);
  assert.equal(genesisOk("mainnet-beta", LOCAL, LOOP), false, "not opted in");
  await withEnv({ XORR_LOCALFORK: "1", XORR_LOCALFORK_GENESIS: LOCAL }, () => {
    assert.equal(genesisOk("mainnet-beta", LOCAL, LOOP), true);
    assert.equal(genesisOk("devnet", LOCAL, LOOP), true);
    assert.equal(genesisOk("mainnet-beta", LOCAL, "https://rpc.example.com"), false, "non-loopback RPC");
    assert.equal(genesisOk("mainnet-beta", DEVNET_GENESIS, LOOP), false, "devnet is not mainnet");
    assert.equal(clusterLabel("mainnet-beta", LOOP, LOCAL), "localfork");
    assert.equal(clusterLabel("mainnet-beta", LOOP, MAINNET_GENESIS), "mainnet-beta");
  });
  await withEnv({ XORR_LOCALFORK: "1", XORR_LOCALFORK_GENESIS: MAINNET_GENESIS }, () =>
    assert.equal(isLocalForkGenesis(MAINNET_GENESIS, LOOP), false, "a real genesis can never be declared the fork"));
});

test("mainnet signing without the real-funds acknowledgement is allowed only against the fork's own genesis", async () => {
  await withEnv({ XORR_ALLOW_MAINNET: "", XORR_LOCALFORK: "1", XORR_LOCALFORK_GENESIS: LOCAL }, () => {
    assert.throws(() => assertSigningCluster("mainnet-beta"), /Mainnet signing refused/);
    assert.doesNotThrow(() => assertSigningCluster("mainnet-beta", { endpoint: LOOP }));
    assert.doesNotThrow(() => assertSigningCluster("mainnet-beta", { endpoint: LOOP, genesisHash: LOCAL }));
    assert.throws(() => assertSigningCluster("mainnet-beta", { endpoint: LOOP, genesisHash: MAINNET_GENESIS }), /Mainnet signing refused/,
      "a loopback proxy to real mainnet still needs the acknowledgement");
  });
  await withEnv({ XORR_ALLOW_MAINNET: "", XORR_LOCALFORK: "" }, () =>
    assert.throws(() => assertSigningCluster("mainnet-beta", { endpoint: LOOP, genesisHash: LOCAL }), /Mainnet signing refused/));
});

test("on the fork the router refuses hosted-API venues with the reason instead of quoting them", async () => {
  await withEnv({ XORR_LOCALFORK: "1", XORR_LOCALFORK_GENESIS: LOCAL, SOLANA_RPC: "http://127.0.0.1:9" }, async () => {
    const perp = await route({ kind: "perp", market: "SOL", side: "long", size: 2, leverage: 2 });
    assert.equal(perp.best, null);
    assert.match(perp.alternatives.find((a) => a.venue === "phoenix").error, /^local fork: Phoenix perps need a trader onboarded/);
    assert.match(perp.alternatives.find((a) => a.venue === "jupperps").error, /^local fork: Jupiter Perps positions are filled by Jupiter's keeper network/);
    const spot = await route({ kind: "spot", market: "Bonk", side: "buy", size: 1 });
    assert.match(spot.alternatives.find((a) => a.venue === "jupiter").error, /^local fork: Jupiter's hosted swap API/);
  });
});

test("a sell passes the memory gate only when the desk sized it from a live on-chain balance", () => {
  const brief = { limits: { allow: ["Bonk", "pmamm:M:yes"], max_trade_usd: 10, max_day_usd: 20 }, positions: {}, rules: [], spent_today: 0 };
  const sell = { kind: "spot", side: "SELL", symbol: "Bonk", sizeUsd: 2 };
  assert.equal(decide(sell, brief).ruleId, "memory.no_position");
  assert.equal(decide({ ...sell, maxBaseQty: 0 }, brief).ruleId, "memory.no_position");
  assert.notEqual(decide({ ...sell, maxBaseQty: 944753.54127 }, brief).ruleId, "memory.no_position");
  const close = { kind: "predict", side: "SELL", symbol: "pmamm:M:yes", outcomeSide: "yes", reduceOnly: true, sizeUsd: 3.9 };
  assert.equal(decide(close, brief).ruleId, "memory.no_position", "no live share count, no exemption");
  assert.notEqual(decide({ ...close, sharesRaw: "3895841" }, brief).ruleId, "memory.no_position");
});
