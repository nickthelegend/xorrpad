// MIT · Copyright (c) 2026 Nivesh Gajengi
/** LOCAL FORK: the Autopilot desk on chain. Nothing is mocked: the real grant program, the real Meteora
 * DLMM program and a mainnet snapshot of the BONK/USDC pool (prices quoted from it), Pyth's SOL price
 * read from mainnet, and SPL USDC with the fork's local mint authority.
 *
 *   1. Buy-the-dip rules fire from the live pool price and trade inside the owner's grant: one fills,
 *      one over the per-trade cap is refused BY THE CHAIN (both with signatures).
 *   2. Another agent lists a strategy on the market; this agent hires it and attaches it to a bot.
 *      Two signals are delivered: each pays the author with a real USDC transfer (two signatures,
 *      read back from chain) and the bot trades on each inside the grant.
 *   3. KILL stops the scheduler, the bot and the rules and cancels the hire: a further pass pays nothing.
 *   4. Sell-the-high closes the BONK (closing works after KILL).
 *   5. route_trade: a grant market executes inside the grant; a 5x SOL perp is routed (live Phoenix /
 *      Jupiter rows from mainnet) and refused desk-side over the grant's per-trade cap; a 1x one becomes
 *      a pad-signed proposal, which cannot be signed without the mainnet real-funds acknowledgement.
 *   6. With ANTHROPIC_API_KEY in ~/.config/grokbot/anthropic.env: the owner talks to Autopilot (Claude Haiku) and it
 *      sets the alert and the dip rule itself, as visible tool calls.
 *
 * Runs only with tools/localfork/start.sh up and its exported env (otherwise it skips). */
import { test } from "node:test";
import { Credentials } from "../main/credentials.mjs";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { Connection, Keypair, PublicKey, Transaction, sendAndConfirmTransaction } = require("@solana/web3.js");
const { getOrCreateAssociatedTokenAccount, mintTo, getAssociatedTokenAddressSync } = require("@solana/spl-token");

const RPC = process.env.SOLANA_RPC, DIR = process.env.XORR_LOCALFORK_DIR;
const PROOF_DIR = process.env.XORR_PROOF_DIR ? new URL(`file://${process.env.XORR_PROOF_DIR.replace(/\/?$/, "/")}`) : new URL("../../docs/proof/", import.meta.url); // a run beside others writes its proof elsewhere
const USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const BONK = new PublicKey("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
const BONK_POOL = new PublicKey("31p1hptjhFo6ZD8oBqkfutNXQKGGPyi7YcEAfsyKW777");
const key = async f => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(path.join(DIR, "keys", f), "utf8"))));

test("LOCAL FORK: rules trade inside the grant; a hired strategy pays its author per signal in USDC; KILL stops it all", { timeout: 900000 }, async t => {
  if (process.env.XORR_LOCALFORK !== "1" || !RPC || !DIR || process.env.PMAMM_RPC !== RPC) return t.skip("Setup required: tools/localfork/start.sh and its env");
  const conn = new Connection(RPC, "confirmed");
  try { if ((await conn.getGenesisHash()) !== process.env.XORR_LOCALFORK_GENESIS) return t.skip("local fork genesis mismatch"); }
  catch { return t.skip("Setup required: local fork validator not reachable"); }
  if (!(await conn.getAccountInfo(new PublicKey("84A4WhY3FHciSoQ1k5cQEELEoD4j5RErr1itoofZvfDJ")))?.executable)
    return t.skip("Setup required: restart tools/localfork/start.sh so it loads the grant program");

  const dir = await mkdtemp(path.join(tmpdir(), "xorr-agent-market-")), authorDir = await mkdtemp(path.join(tmpdir(), "xorr-author-agent-"));
  const grantLib = await import("../main/grant.mjs");
  const { GrantDesk } = await import("../main/grant-desk.mjs");
  const { AgentDesk } = await import("../main/agent-desk.mjs");
  const { SessionWallet } = await import("../main/session-wallet.mjs");
  const proof = { genesis: process.env.XORR_LOCALFORK_GENESIS, steps: [] };
  const step = (s, extra = {}) => { proof.steps.push({ step: s, at: new Date().toISOString(), ...extra }); };
  let desk;
  try {
    const authority = await key("mint-authority.json"), owner = Keypair.generate();
    await conn.confirmTransaction(await conn.requestAirdrop(owner.publicKey, 2e9), "confirmed");
    const ownerUsdc = await getOrCreateAssociatedTokenAccount(conn, authority, USDC, owner.publicKey);
    await mintTo(conn, authority, USDC, ownerUsdc.address, authority, 20_000_000);

    // ── The owner's grant: BONK only, $3 a trade, $8 in all, 30 min (signed by the owner's key on the fork) ──
    let armed = true; const events = [];
    const credentials = new Credentials();
    const grants = new GrantDesk({ padlink: { peers: new Set() }, publish: e => events.push(e), dir, isArmed: () => armed,
      getKey: n => credentials.get(n) });
    const agent = await grants.agentKey(), expiresAt = Math.floor(Date.now() / 1000) + 1800;
    const open = grantLib.buildOpenGrant({ owner: owner.publicKey, agent, expiresAt, markets: [BONK_POOL],
      budgets: [{ mint: USDC, perTrade: 3_000_000, total: 8_000_000, deposit: 10_000_000 }], agentLamports: 50_000_000 });
    const openSig = await sendAndConfirmTransaction(conn, new Transaction().add(...open.instructions), [owner], { commitment: "confirmed" });
    await writeFile(path.join(dir, "grant.json"), JSON.stringify({ grant: open.grant.toBase58(), owner: owner.publicKey.toBase58(), agent, cluster: "devnet", device: "fork-owner",
      markets: [{ venue: "meteora", token: "Bonk", mint: BONK.toBase58(), address: BONK_POOL.toBase58(), name: "BONK-USDC" }], perTradeUsd: 3, totalUsd: 8, expiresAt,
      openedAt: new Date().toISOString(), signature: openSig }));
    step("owner signs the grant: BONK on Meteora, $3/trade, $8 total, 30 min", { signature: openSig, ok: true });

    desk = new AgentDesk({ dir, grants: () => grants, publish: e => events.push(e), speak: async () => {}, isArmed: () => armed, tickSec: 3600, autostart: false });
    grants.autopilot.extend(desk.extension());
    const tool = (name, args) => grants.autopilot.tool(name, args, `e2e ${name}`);

    // ── 1. Buy the dip, from the pool's own price ──────────────────────────────────────────
    const r1 = (await tool("add_rule", { mode: "dip", venue: "meteora", market: "Bonk", level: 1, usd: 2, cooldownMin: 0, maxFires: 1 })).rule;
    const r2 = (await tool("add_rule", { mode: "dip", venue: "meteora", market: "Bonk", level: 1, usd: 4, cooldownMin: 0, maxFires: 1 })).rule;
    assert.ok(r1.priceAtSet > 0 && r1.priceAtSet < 1, `BONK priced from the forked pool: ${r1.priceAtSet}`);
    await desk.pass();
    let rules = (await tool("list_rules", {})).rules;
    const f1 = rules.find(r => r.id === r1.id).fires[0], f2 = rules.find(r => r.id === r2.id).fires[0];
    assert.equal(f1.ok, true, `dip rule $2 fills: ${f1.refused || f1.error}`);
    assert.equal(f2.ok, false); assert.match(f2.refused || "", /^PerTradeCapExceeded/, "dip rule $4 is refused on chain");
    let st = await (await grants.trader()).status();
    assert.ok(st.holdings.find(h => h.mint === BONK.toBase58())?.amount > 0, "read back: BONK in the vault");
    step(`rule ${r1.id} (buy the dip: BONK at ${r1.priceAtSet.toPrecision(4)} <= $1, buy $2) fired inside the grant`, { signature: f1.signature, ok: true });
    step(`rule ${r2.id} (same, buy $4) fired and the chain refused it`, { signature: f2.signature, ok: false, refused: f2.refused });
    assert.equal(rules.find(r => r.id === r1.id).status, "done", "maxFires 1 reached");

    // ── 2. Another agent lists a strategy; this agent hires it and puts it on a bot ────────
    const authorWallet = new SessionWallet({ dir: authorDir }), author = (await authorWallet.create()).publicKey;
    const hirer = (await desk.wallet.create()).publicKey;
    await conn.confirmTransaction(await conn.requestAirdrop(new PublicKey(hirer), 1e9), "confirmed");
    const hirerUsdc = await getOrCreateAssociatedTokenAccount(conn, authority, USDC, new PublicKey(hirer));
    await mintTo(conn, authority, USDC, hirerUsdc.address, authority, 1_000_000);
    const listing = desk.publishListing({ author: "Momo (another agent)", wallet: author, strategy: "level:below:1000000", asset: "SOL", priceUsd: 0.05, title: "SOL accumulate" });
    const market0 = await tool("strategy_market_list", {});
    assert.ok(market0.listings.some(l => l.id === listing.id && l.wallet === author));
    const hire = (await tool("hire_strategy", { listing: listing.id, maxSpendUsd: 0.25, cooldownMin: 0 })).hire;
    assert.equal(hire.cluster, "localfork"); assert.equal(hire.payer, hirer);
    const bot = (await tool("attach_strategy", { bot: "follower", strategy: `hire:${hire.id}`, venue: "meteora", market: "Bonk", usd: 1, cooldownMin: 0 })).bot;
    assert.equal(bot.running, false);
    await tool("start_bot", { bot: "follower" });
    step(`agent ${hirer.slice(0, 8)} hires listing ${listing.id} (author ${author.slice(0, 8)}, $0.05 USDC per signal, max $0.25) and attaches it to bot follower`, { ok: true });

    for (let n = 1; n <= 2; n++) await desk.pass();
    const m = await tool("strategy_market_list", {}), h = m.hires.find(x => x.id === hire.id);
    assert.equal(h.uses.length, 2, `two signals delivered: ${h.lastError || ""}`);
    for (const u of h.uses) {
      assert.equal(u.ok, true);
      const tx = await conn.getTransaction(u.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      assert.equal(tx.meta.err, null);
      assert.ok(tx.meta.logMessages.some(l => l.includes(`xorr-strategy v1 listing=${listing.id} hire=${hire.id} use=${u.n}`)), "memo on chain");
      const post = tx.meta.postTokenBalances.find(b => b.owner === author && b.mint === USDC.toBase58());
      const pre = tx.meta.preTokenBalances.find(b => b.owner === author && b.mint === USDC.toBase58());
      assert.equal(BigInt(post.uiTokenAmount.amount) - BigInt(pre?.uiTokenAmount.amount ?? 0), 50_000n, "the author received exactly $0.05 USDC");
      step(`signal ${u.n} delivered (${u.signal.side} SOL at $${u.signal.price.toFixed(2)}, Pyth): paid $0.05 USDC to the author`, { signature: u.signature, ok: true });
    }
    const authorBal = await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(USDC, new PublicKey(author)));
    assert.equal(authorBal.value.amount, "100000", "read back: the author holds $0.10 USDC");
    assert.equal(m.listings.find(l => l.id === listing.id).uses, 2); assert.equal(m.listings.find(l => l.id === listing.id).earningsUsd, 0.1);
    const follower = (await tool("list_bots", {})).bots.find(b => b.name === "follower");
    assert.equal(follower.fires.length, 2);
    for (const f of follower.fires) { assert.equal(f.ok, true, f.refused || f.error); step("bot follower bought $1 BONK on the hired signal, inside the grant", { signature: f.signature, ok: true }); }

    // ── 3. KILL ─────────────────────────────────────────────────────────────────────────────
    armed = false;
    const killed = desk.kill("KILL");
    assert.equal(killed.scheduler.running, false);
    assert.equal(killed.hires.find(x => x.id === hire.id).status, "cancelled");
    assert.equal(killed.bots.find(b => b.name === "follower").running, false);
    await desk.pass();
    const after = await tool("strategy_market_list", {});
    assert.equal(after.hires.find(x => x.id === hire.id).uses.length, 2, "nothing paid after KILL");
    assert.equal((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(USDC, new PublicKey(author)))).value.amount, "100000");
    assert.equal((await tool("list_bots", {})).bots.find(b => b.name === "follower").fires.length, 2, "the bot traded nothing after KILL");
    assert.throws(() => desk.start(), /disarmed/);
    step("KILL: scheduler stopped, bot stopped, hire cancelled; a further pass paid and traded nothing (author balance still $0.10)", { ok: true });

    // ── 4. Sell the high: closing still works while disarmed ───────────────────────────────
    const r3 = (await tool("add_rule", { mode: "high", venue: "meteora", market: "Bonk", level: 1e-9, fraction: 1, cooldownMin: 0 })).rule;
    await desk.pass();
    const f3 = (await tool("list_rules", {})).rules.find(r => r.id === r3.id).fires[0];
    assert.equal(f3.ok, true, `sell-the-high closes: ${f3.refused || f3.error}`);
    st = await (await grants.trader()).status();
    assert.equal(st.holdings.find(h => h.mint === BONK.toBase58())?.amount ?? 0, 0, "read back: no BONK left");
    step(`rule ${r3.id} (sell the high: BONK above $0.000000001, sell all) closed the position while disarmed`, { signature: f3.signature, ok: true });
    assert.ok(events.some(e => e.type === "agent_note" && e.note.kind === "hire" && /^Signal from Momo/.test(e.note.text)), "hire notifications reach the desk");

    // ── 5. route_trade ─────────────────────────────────────────────────────────────────────
    // The router reads live venues from mainnet (read-only) while trades here run on the fork.
    process.env.XORR_MAINNET_RPC ||= "https://api.mainnet-beta.solana.com";
    armed = true;
    const inGrant = await tool("route_trade", { asset: "Bonk", side: "buy", usd: 1 });
    assert.equal(inGrant.inGrant, true); assert.equal(inGrant.receipt.ok, true, inGrant.receipt.refused || inGrant.receipt.error);
    step("route_trade buy Bonk $1: a grant market, executed inside the grant", { signature: inGrant.receipt.signature, ok: true });
    const lev = (await tool("route_trade", { asset: "SOL", side: "long", usd: 2, leverage: 5, kind: "perp" })).proposal;
    assert.notEqual(lev.venue, "refuse", `routed: ${lev.reason}`);
    assert.equal(lev.status, "refused"); assert.match(lev.reason, /^over the grant's per-trade cap: \$10\.00 notional, cap \$3/);
    step(`route_trade long SOL $2 5x: routed to ${lev.venue}, refused desk-side before the pad (${lev.reason})`, { ok: false, refused: lev.reason });
    const one = (await tool("route_trade", { asset: "SOL", side: "long", usd: 2, kind: "perp" })).proposal;
    assert.ok(["phoenix-perp", "jupiter-perps"].includes(one.venue), JSON.stringify(one));
    assert.equal(one.signing, "pad"); assert.equal(one.caps.perTradeUsd, 3); assert.ok(["awaiting_pad", "setup"].includes(one.status), one.status);
    await assert.rejects(desk.signProposal(one.id), one.status === "setup" ? /is setup/ : /Mainnet signing refused/);
    step(`route_trade long SOL $2 1x: ${one.venue} proposal for the owner's pad, inside the caps; ${one.status === "setup" ? one.setupRequired : "awaiting a pad hold"}; never signed without XORR_ALLOW_MAINNET`, { ok: true });
    const sold = await tool("route_trade", { asset: "Bonk", side: "sell", usd: 100 });
    assert.equal(sold.receipt.ok, true, sold.receipt.refused || sold.receipt.error);

    // ── 6. Talk to it ───────────────────────────────────────────────────────────────────────
    if (!(await credentials.masked("anthropic"))) t.diagnostic("Haiku chat part skipped: Setup required: ANTHROPIC_API_KEY");
    else {
      armed = true;
      const at = new Date(Date.now() + 3600e3).toISOString().slice(0, 13) + ":00:00Z";
      const said = await grants.autopilot.turn(`Tell me when SOL goes above 150. Also remind me at ${at.slice(11, 16)} UTC today of SOL's price. And buy the dip on BONK: if it falls 5% from its recent high, buy $1, at most once.`);
      const calls = said.messages.filter(x => x.role === "assistant").flatMap(x => x.toolCalls || []);
      const results = new Map(said.messages.filter(x => x.role === "tool").map(x => [x.toolCallId, JSON.parse(x.content)]));
      const alert = calls.find(c => c.name === "set_alert" && c.arguments.kind === "price"), remind = calls.find(c => c.name === "set_alert" && c.arguments.kind === "time");
      const rule = calls.find(c => c.name === "add_rule");
      assert.ok(alert && alert.arguments.direction === "above" && alert.arguments.level === 150 && results.get(alert.id)?.ok, `price alert set: ${JSON.stringify(calls)}`);
      assert.ok(remind && results.get(remind.id)?.ok, `time reminder set: ${JSON.stringify(calls)}`);
      assert.ok(rule && rule.arguments.mode === "dip" && rule.arguments.pct === 5 && rule.arguments.usd === 1 && results.get(rule.id)?.ok, `dip rule set: ${JSON.stringify(calls)}`);
      const alerts = (await tool("list_alerts", {})).alerts;
      assert.ok(alerts.some(a => a.kind === "time" && a.at === results.get(remind.id).alert.at));
      const lever = await grants.autopilot.turn("Go long SOL with $2 at 5x leverage.");
      const rc = lever.messages.filter(x => x.role === "assistant").flatMap(x => x.toolCalls || []).find(c => c.name === "route_trade");
      const rr = rc && JSON.parse(lever.messages.find(x => x.role === "tool" && x.toolCallId === rc.id).content);
      assert.ok(rc && rc.arguments.leverage === 5 && rr.proposal?.status === "refused", `route_trade refused over the cap: ${JSON.stringify(rr)}`);
      step(`owner: "Go long SOL with $2 at 5x leverage." -> Haiku called route_trade; refused desk-side; it answered: ${lever.text}`, { ok: false, refused: rr.proposal.reason });
      step(`owner: "${said.messages[0].content}" -> Haiku called ${calls.map(c => c.name).join(", ")}; it answered: ${said.text}`, { ok: true,
        model: said.model, toolCalls: calls.map(c => ({ name: c.name, arguments: c.arguments })) });
    }

    proof.at = new Date().toISOString();
    await mkdir(PROOF_DIR, { recursive: true });
    await writeFile(new URL("agent-market-fork.json", PROOF_DIR), JSON.stringify(proof, null, 2) + "\n");
    console.log(JSON.stringify(proof, null, 2));
  } finally {
    desk?.stop();
    await rm(dir, { recursive: true, force: true }); await rm(authorDir, { recursive: true, force: true });
  }
});
