// MIT · Copyright (c) 2026 Nivesh Gajengi
/** SURFACE (Dec 16, from the AGENTS audit): GET /backtest/history, the abilities scan and the pad's MARKET key read
 * each asset's most-traded pool (backtest.mjs MostTradedHistory), the same pools the bots and backtests read, instead
 * of history.mjs's first pool (thin ETH/JUP/BTC pools). Live: public GeckoTerminal reads only, no key, no trade. */
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, rm, readFile } from "node:fs/promises";

const dir = await mkdtemp(path.join(tmpdir(), "xorr-surface-history-"));
process.env.XORR_USER_DATA = dir;
process.env.PAD_TOKEN = "surface-history";
const { Memory } = await import("../main/memory.mjs");
const { createServer } = await import("../main/server.mjs");
const { Credentials } = await import("../main/credentials.mjs");

test("GET /backtest/history answers from each asset's most-traded pool", { timeout: 180000 }, async (t) => {
  const mem = new Memory({ db: path.join(dir, "memory.db") });
  await mem.ping();
  const server = createServer(mem, { credentials: new Credentials({ dir, configDir: dir }) });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const to = Math.floor(Date.now() / 3600000) * 3600 - 3600, from = to - 12 * 3600;
    const expected = { ETH: /WETH \/ SOL · Orca/, BTC: /cbBTC \/ USDC · Orca/, JUP: /JUP \/ SOL · Orca/ };
    for (const [symbol, pool] of Object.entries(expected)) {
      const r = await fetch(`${base}/backtest/history?symbol=${symbol}&from=${from}&to=${to}&resolution=60`, { headers: { authorization: "Bearer surface-history" } });
      const body = await r.json();
      if (r.status === 429 || /rate|did not answer|timed out/i.test(body.error || "")) { t.skip(`GeckoTerminal unavailable: ${body.error}`); return; }
      assert.equal(r.status, 200, `${symbol}: ${body.error}`);
      assert.match(body.source, pool, `${symbol} reads its most-traded pool`);
      assert.match(body.source, /most-traded pool/);
      assert.ok(body.candles.length > 0);
    }
  } finally {
    server.padlink.close();
    await new Promise((r) => server.close(r));
    mem.stop();
    await rm(dir, { recursive: true, force: true });
  }
  // The other two readers use the same class (static check: they cannot drift back to the thin first pool).
  const src = (f) => readFile(new URL(`../main/${f}`, import.meta.url), "utf8");
  assert.doesNotMatch(await src("server.mjs"), /new History\(\)/);
  assert.doesNotMatch(await src("pad-keys.mjs"), /new History\(\)/);
  assert.match(await src("pad-keys.mjs"), /new MostTradedHistory\(\)\.get\(\{ symbol, from: to - 30 \* 3600/);
});
