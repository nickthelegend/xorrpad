// MIT · Copyright (c) 2026 Nivesh Gajengi
/** COINGECKO audit R2 (Dec 16): the pad's hourly chart credits its data. GET /pad/chart?hours= answers with the feed's
 * full `source`, a short `credit` the pad draws ("HOURLY · DATA · GECKOTERMINAL") and `at`. Live part: public
 * GeckoTerminal reads only, no key, no trade; it skips on a rate limit. */
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, rm } from "node:fs/promises";

const dir = await mkdtemp(path.join(tmpdir(), "xorr-chart-credit-"));
process.env.XORR_USER_DATA = dir;
process.env.PAD_TOKEN = "chart-credit";
const { Memory } = await import("../main/memory.mjs");
const { createServer, chartCredit } = await import("../main/server.mjs");
const { Credentials } = await import("../main/credentials.mjs");

test("chartCredit names the feed in a few capitals, and nothing when there is no source", () => {
  assert.equal(chartCredit("GeckoTerminal · SOL / USDC · Orca (most-traded pool)"), "GECKOTERMINAL");
  assert.equal(chartCredit("CoinGecko market_chart"), "COINGECKO");
  assert.equal(chartCredit("pyth: hermes"), "PYTH");
  assert.equal(chartCredit(""), undefined);
  assert.equal(chartCredit(undefined), undefined);
});

test("GET /pad/chart?hours= carries source, credit and at for the pad's hourly chart", { timeout: 120000 }, async (t) => {
  const mem = new Memory({ db: path.join(dir, "memory.db") });
  await mem.ping();
  const server = createServer(mem, { credentials: new Credentials({ dir, configDir: dir }) });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/pad/chart?symbol=SOL&hours=24`, { headers: { authorization: "Bearer chart-credit" } });
    assert.equal(r.status, 200);
    const body = await r.json();
    if (!body.closes?.length) { t.skip(`hourly feed unavailable: ${body.error}`); return; }
    assert.match(body.source, /GeckoTerminal · SOL \/ USDC · Orca/);
    assert.equal(body.credit, "GECKOTERMINAL");
    assert.ok(Date.now() - Date.parse(body.at) < 60000, body.at);
  } finally {
    server.padlink.close();
    await new Promise((r) => server.close(r));
    mem.stop();
    await rm(dir, { recursive: true, force: true });
  }
});
