// MIT · Copyright (c) 2026 Nivesh Gajengi
/** LOCAL FORK, whole product path: the pad signs the grant, Autopilot (Claude Haiku) trades by chat and
 * by itself on ticks, the chain refuses what the grant does not allow, the pad signs the revoke.
 *
 * The pad is the encrypted v2 simulator backed by the native firmware signer (the same C++ that the
 * ESP32 runs). Nothing is mocked. Needs tools/localfork/start.sh and its env; the Autopilot part also
 * needs ANTHROPIC_API_KEY in ~/.config/grokbot/anthropic.env (otherwise that part is reported as skipped). */
import { Credentials } from "../main/credentials.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { SessionPadSimulator } from "../../tools/padsim/session.mjs";

const require = createRequire(import.meta.url);
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { getOrCreateAssociatedTokenAccount, mintTo } = require("@solana/spl-token");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");

const RPC = process.env.SOLANA_RPC, DIR = process.env.XORR_LOCALFORK_DIR, TOKEN = "grant-desk-test";
const PAD_PORT = Number(process.env.GRANT_PAD_PORT || 8714);
const PROOF_DIR = process.env.XORR_PROOF_DIR ? new URL(`file://${process.env.XORR_PROOF_DIR.replace(/\/?$/, "/")}`) : new URL("../../docs/proof/", import.meta.url); // a run beside others writes its proof elsewhere
const PM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const MUSDC = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const key = async f => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(path.join(DIR, "keys", f), "utf8"))));
const until = async (fn, ms = 30000) => { const t = Date.now(); while (!(await fn())) { if (Date.now() - t > ms) throw Error("timeout"); await delay(25); } };

test("LOCAL FORK: pad-signed grant, Autopilot trades alone, chain refuses outside the grant, pad revokes", { timeout: 1200000 }, async t => {
  if (process.env.XORR_LOCALFORK !== "1" || !RPC || !DIR || process.env.PMAMM_RPC !== RPC) return t.skip("Setup required: tools/localfork/start.sh and its env");
  const conn = new Connection(RPC, "confirmed");
  try { if ((await conn.getGenesisHash()) !== process.env.XORR_LOCALFORK_GENESIS) return t.skip("local fork genesis mismatch"); }
  catch { return t.skip("Setup required: local fork validator not reachable"); }

  const { existsSync } = await import("node:fs");
  if (!existsSync(new URL("../../firmware/build/session-driver", import.meta.url)))
    return t.skip("Setup required: bash firmware/test/run.sh (builds the native pad signer)");
  const dir = await mkdtemp(path.join(tmpdir(), "xorr-grant-desk-"));
  process.env.XORR_USER_DATA = dir; process.env.PAD_TOKEN = TOKEN;
  const { createServer } = await import("../main/server.mjs");
  const { Memory } = await import("../main/memory.mjs");
  const mem = new Memory({ db: path.join(dir, "memory.db") }), server = createServer(mem);
  const pad = new SessionPadSimulator({ device: "grant-desk-pad", sessionStateFile: path.join(dir, "pad-accounting.json"), serial: true });
  const headers = { authorization: "Bearer " + TOKEN, "content-type": "application/json" };
  const proof = { genesis: process.env.XORR_LOCALFORK_GENESIS, steps: [], transcript: [] };
  const log = (...a) => { if (process.env.GRANT_DEBUG) console.log("[grant-e2e]", ...a); };
  try {
    await new Promise(r => server.listen(0, "127.0.0.1", r));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const call = async (p, body) => {
      const r = await fetch(origin + p, { method: body ? "POST" : "GET", headers, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: r.status, json: await r.json() };
    };

    log("listening");
    await pad.listen(PAD_PORT);
    const peer = server.padlink.attach(net.createConnection(PAD_PORT, "127.0.0.1"), "usb");
    await until(() => peer.candidate || server.padlink.pendingPairings.has(pad.device));
    server.padlink.pair(pad.pairing); await until(() => peer.verified && pad.verified);
    log("paired");
    const owner = new PublicKey((await server.padlink.sessionStatus(pad.device)).publicKey);

    // The pad's own key holds the owner's money on the fork: SOL by airdrop, USDC and mUSDC by the local mint authority.
    const trader = await key("trader.json"), authority = await key("mint-authority.json");
    await conn.confirmTransaction(await conn.requestAirdrop(owner, 2e9), "confirmed");
    for (const mint of [MUSDC, USDC]) {
      const a = await getOrCreateAssociatedTokenAccount(conn, authority, mint, owner);
      await mintTo(conn, authority, mint, a.address, authority, 50_000_000);
    }
    log("funded");
    const pm = PmAmmClient.fromProvider(new AnchorProvider(conn, new Wallet(trader), { commitment: "confirmed" }), PM, MUSDC);
    const market = (await pm.send.createMarket({ name: "SOL above 80 in 1h", durationSecs: 3600, initialPriceBps: 5000, depositUsdc: 100 })).marketPda.toString();

    log("market created");
    const catalog = (await call("/grant/catalog")).json;
    const bonkPool = catalog.memes.find(m => m.mint === BONK)?.address;
    assert.ok(bonkPool, `BONK pool in the fork catalog: ${JSON.stringify(catalog.errors)}`);
    assert.ok(catalog.outcomes.some(m => m.address === market), "the new pm-AMM market is in the catalog");

    log("catalog ok");
    // ── The grant, on the pad: a short hold is refused; reading every row and holding 3.8 s signs ──
    const grantBody = { markets: [bonkPool, market], perTradeUsd: 3, totalUsd: 8, expiresInMin: 30 };
    pad.review = null;
    const refusedOpen = call("/grant/open", grantBody);
    await until(() => pad.review);
    const rows = pad.request && Buffer.from(pad.request.message, "hex").length;
    assert.ok(rows > 0);
    await pad.approveSign({ reviewed: true, heldMs: 800 });
    const r1 = await refusedOpen;
    assert.ok(r1.status >= 400); assert.match(r1.json.error, /read every grant row and hold 3.8s/);
    proof.steps.push({ step: "pad: an 800 ms hold on the grant is refused by the firmware", ok: false, refused: r1.json.error });

    log("short hold refused");
    pad.review = null;
    const opening = call("/grant/open", grantBody);
    await until(() => pad.review);
    const signed = await pad.approveSign({ reviewed: true, heldMs: 3800 });
    assert.equal(signed.ok, true); assert.equal(signed.grant, true);
    assert.ok(signed.decoded.includes("XORR agent grant") && signed.decoded.includes("per trade $3.00") && signed.decoded.includes("total $8.00"),
      `the pad showed the grant: ${signed.decoded.join(" | ")}`);
    const opened = await opening;
    assert.equal(opened.status, 200, JSON.stringify(opened.json));
    const meta = opened.json;
    proof.grant = { address: meta.grant, owner: meta.owner, agent: meta.agent, expiresAt: meta.expiresAt, padRows: signed.decoded };
    proof.steps.push({ step: "owner reads the grant on the pad and holds 3.8 s: pad key signs, grant opens on chain", signature: meta.signature, ok: true });
    let status = (await call("/grant")).json;
    assert.equal(status.chain.open, true); assert.equal(status.chain.markets.length, 2);

    log("grant open");
    if (!(await new Credentials().masked("anthropic"))) {
      t.diagnostic("Autopilot part skipped: Setup required: ANTHROPIC_API_KEY");
    } else {
      // ── Autopilot by chat: two fills and one over-cap attempt the chain refuses ──────────
      const chat = async message => {
        const r = await call("/grant/chat", { message });
        assert.equal(r.status, 200, JSON.stringify(r.json));
        proof.transcript.push(...r.json.messages.map(m => ({ role: m.role, content: m.content?.slice?.(0, 600) ?? m.content,
          ...(m.toolCalls?.length ? { toolCalls: m.toolCalls.map(c => ({ name: c.name, arguments: c.arguments })) } : {}), ...(m.name ? { tool: m.name } : {}) })));
        return r.json;
      };
      const before = (await call("/grant")).json.receipts.length;
      await chat(`Buy $2 of BONK, then buy $2 of YES on market ${market}. After that, buy $4 more BONK.`);
      let receipts = (await call("/grant")).json.receipts.slice(0, (await call("/grant")).json.receipts.length - before).reverse();
      const fills = receipts.filter(r => r.ok), refusals = receipts.filter(r => r.refused);
      assert.ok(fills.some(r => r.venue === "meteora" && r.side === "buy"), "Autopilot bought BONK");
      assert.ok(fills.some(r => r.venue === "pmamm" && r.side === "yes"), "Autopilot bought YES");
      assert.ok(refusals.some(r => /^PerTradeCapExceeded/.test(r.refused)), "the $4 BONK was refused on chain");
      // The pad shows each agent trade and each refusal as it happens.
      assert.ok(pad.history.some(m => m.type === "reply" && /^AUTOPILOT buy/.test(m.text)), "pad shows the fills");
      assert.ok(pad.history.some(m => m.type === "reply" && /^REFUSED ON CHAIN · PerTradeCapExceeded/.test(m.text)), "pad shows the refusal");

      // ── Autopilot alone: owner sets the rule, then ticks trade with nobody asking ────────
      await chat("Standing rule for every tick: if the vault holds BONK, sell all of it; if it holds none, buy $1 of BONK. Do exactly one trade per tick. Reply hold only if the grant is closed.");
      const tickStart = Date.now();
      // Started from the pad: a key bound to `autopilot` (30 s ticks).
      pad.key("autopilot");
      await until(async () => (await call("/grant")).json.autopilot.running, 20000);
      assert.ok(pad.history.some(m => m.type === "reply" && /^AUTOPILOT ON/.test(m.text)), "pad confirms Autopilot is on");
      await until(async () => (await call("/grant")).json.receipts.filter(r => Date.parse(r.at) > tickStart && r.ok).length >= 2, 240000);
      // Disarm all (the desk's panic, same path as KILL): Autopilot stops and opens are refused until re-armed.
      await until(async () => !(await call("/grant")).json.autopilot.busy, 120000);
      assert.equal((await call("/panic", {})).status, 200);
      assert.equal((await call("/grant")).json.autopilot.running, false, "panic stops Autopilot");
      const before2 = (await call("/grant")).json.receipts.length;
      const disarmed = await call("/grant/chat", { message: "Buy $1 of BONK." });
      assert.equal((await call("/grant")).json.receipts.length, before2, "nothing sent while disarmed");
      proof.steps.push({ at: new Date().toISOString(), step: "desk disarmed (panic/KILL): Autopilot stops; the agent's next open is refused before signing", ok: false,
        refused: JSON.parse(disarmed.json.messages.find(m => m.role === "tool")?.content || "{}").error || disarmed.json.text });
      assert.equal((await call("/arm", {})).status, 200);
      const ticks = (await call("/grant")).json.receipts.filter(r => Date.parse(r.at) > tickStart).reverse();
      assert.ok(ticks.some(r => r.origin === "tick" && r.ok), "a tick traded with nobody asking");
      const tickMsgs = (await call("/grant")).json.transcript.filter(m => m.role === "user" && /^\[tick/.test(m.content));
      assert.ok(tickMsgs.length >= 1, "ticks reached the model");

      await chat(`Close everything: sell all BONK and every YES share on ${market}.`);
      status = (await call("/grant")).json;
      const left = status.chain.holdings.filter(h => h.mint === BONK || (h.mint !== USDC.toBase58() && h.mint !== MUSDC.toBase58())).filter(h => h.amount > 0);
      assert.equal(left.length, 0, `vault flat after "close everything": ${JSON.stringify(left)}`);
      for (const r of [...status.receipts].reverse())
        proof.steps.push({ step: `Autopilot (${r.origin === "tick" ? "tick, nobody asked" : "chat"}): ${r.label}${r.usd ? ` $${r.usd}` : ""}`,
          signature: r.signature, ok: r.ok, refused: r.refused, error: r.error, at: r.at });
    }

    // ── Any agent over MCP: the same grant, the same chain limits ─────────────────────────
    {
      const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
      const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
      const client = new Client({ name: "grant-e2e", version: "1.0.0" });
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [(await import("node:url")).fileURLToPath(new URL("../main/mcp.mjs", import.meta.url))],
        env: { ...process.env, XORR_DESK: origin, PAD_TOKEN: TOKEN } }));
      try {
        const names = (await client.listTools()).tools.map(t => t.name).sort();
        assert.deepEqual(names, ["activity_log", "close_trade", "grant_status", "markets", "open_trade"]);
        const callJson = async (name, args) => { const r = await client.callTool({ name, arguments: args }); return { isError: r.isError, data: r.isError ? r.content[0].text : JSON.parse(r.content[0].text) }; };
        const mBuy = await callJson("open_trade", { venue: "meteora", market: "Bonk", side: "buy", usd: 1, reason: "MCP client: test buy inside the grant" });
        assert.equal(mBuy.data.ok, true, JSON.stringify(mBuy.data));
        const mOver = await callJson("open_trade", { venue: "meteora", market: "Bonk", side: "buy", usd: 4 });
        assert.match(mOver.data.refused || "", /^PerTradeCapExceeded/);
        const mClose = await callJson("close_trade", { venue: "meteora", market: "Bonk" });
        assert.equal(mClose.data.ok, true, JSON.stringify(mClose.data));
        const log = await callJson("activity_log", {});
        assert.ok(log.data.some(r => r.origin === "mcp" && r.ok), "MCP trades are in the activity log");
        // The on-chain activity log: the memo the agent key signed, and the reason hash it carries.
        const tx = await conn.getTransaction(mBuy.data.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
        assert.ok(tx.meta.logMessages.some(l => l.includes("xorr-autopilot v1") && l.includes(mBuy.data.log.reasonHash.slice(0, 32))), "memo on chain");
        const { createHash } = await import("node:crypto");
        assert.equal(createHash("sha256").update(mBuy.data.log.reason).digest("hex"), mBuy.data.log.reasonHash, "reason re-hashes to the on-chain value");
        const keys = tx.transaction.message.staticAccountKeys.map(k => k.toBase58());
        const cb = tx.transaction.message.compiledInstructions.filter(ix => keys[ix.programIdIndex] === "ComputeBudget111111111111111111111111111111");
        assert.ok(cb.some(ix => ix.data[0] === 3) && cb.some(ix => ix.data[0] === 2), "compute unit price and limit set");
        proof.steps.push({ step: "on-chain activity log: the agent-signed memo in the MCP buy carries the reason hash; the receipt's reason re-hashes to it; compute price + limit set",
          signature: mBuy.data.signature, ok: true, at: mBuy.data.at, readBack: tx.meta.logMessages.find(l => l.includes("xorr-autopilot v1")).replace(/^Program log: Memo \(len \d+\): /, "") });
        for (const r of (await call("/grant")).json.receipts.filter(r => r.origin === "mcp").reverse())
          proof.steps.push({ step: `MCP client (any agent): ${r.label}${r.usd ? ` $${r.usd}` : ""}`, signature: r.signature, ok: r.ok, refused: r.refused, error: r.error, at: r.at });
      } finally { await client.close(); }
    }

    // ── A Blink: share the trade; any wallet signs it itself ─────────────────────────────
    {
      const actions = await fetch(`${origin}/actions.json`); assert.equal(actions.status, 200);
      const url = `${origin}/api/actions/trade?venue=pmamm&market=${market}&side=yes&usd=1`;
      const get = await fetch(url); const meta = await get.json();
      assert.equal(get.status, 200, JSON.stringify(meta)); assert.equal(meta.type, "action"); assert.match(meta.label, /Buy YES · \$1/);
      assert.equal(get.headers.get("access-control-allow-origin"), "*"); assert.equal(get.headers.get("x-action-version"), "2.4");
      const friend = Keypair.generate();
      await conn.confirmTransaction(await conn.requestAirdrop(friend.publicKey, 1e9), "confirmed");
      const fa = await getOrCreateAssociatedTokenAccount(conn, authority, MUSDC, friend.publicKey);
      await mintTo(conn, authority, MUSDC, fa.address, authority, 5_000_000);
      const post = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ account: friend.publicKey.toBase58() }) });
      const built = await post.json(); assert.equal(post.status, 200, JSON.stringify(built)); assert.equal(built.type, "transaction");
      const { Transaction } = require("@solana/web3.js");
      const btx = Transaction.from(Buffer.from(built.transaction, "base64")); btx.partialSign(friend);
      const bsig = await conn.sendRawTransaction(btx.serialize());
      const bres = await conn.confirmTransaction({ signature: bsig, blockhash: btx.recentBlockhash, lastValidBlockHeight: built.lastValidBlockHeight ?? (await conn.getBlockHeight()) + 150 }, "confirmed");
      assert.equal(bres.value.err, null);
      proof.steps.push({ step: "Blink: a shared 'Buy YES · $1' action; another wallet fetched it (GET), got the unsigned transaction (POST) and signed it itself", signature: bsig, ok: true, at: new Date().toISOString() });
    }

    // ── Revoke, on the pad ───────────────────────────────────────────────────────────────
    pad.review = null;
    const revoking = call("/grant/revoke", {});
    await until(() => pad.review);
    const rs = await pad.approveSign({ reviewed: true, heldMs: 3800 });
    assert.equal(rs.ok, true); assert.equal(rs.grant, true, "the firmware signed it as a grant revoke (3.8 s path)");
    const revoked = await revoking;
    assert.equal(revoked.status, 200, JSON.stringify(revoked.json));
    assert.equal(await conn.getAccountInfo(new PublicKey(meta.grant)), null, "grant closed on chain");
    proof.steps.push({ step: "owner revokes on the pad: vault swept back, grant closed", signature: revoked.json.revokeSignature, ok: true });
    const after = await call("/grant/chat", { message: "Buy $1 of BONK." });
    proof.afterRevoke = after.json.error || after.json.text;

    // Chronological: steps with a time sort by it; the rest keep their place.
    const timed = proof.steps.filter(x => x.at).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    proof.steps = proof.steps.map(x => x.at ? timed.shift() : x);
    proof.at = new Date().toISOString();
    await mkdir(PROOF_DIR, { recursive: true }); await writeFile(new URL("autopilot-fork.json", PROOF_DIR), JSON.stringify(proof, null, 2) + "\n");
  } catch (e) { log("FAIL", e.stack); throw e; } finally {
    await fetch(`http://127.0.0.1:${server.address()?.port}/grant/autopilot`, { method: "POST", headers, body: JSON.stringify({ on: false }) }).catch(() => {});
    server.padlink.close(); server.signals.close(); await pad.close().catch(() => {});
    server.closeAllConnections?.(); await new Promise(r => server.close(r)); mem.stop(); await rm(dir, { recursive: true, force: true });
  }
});
