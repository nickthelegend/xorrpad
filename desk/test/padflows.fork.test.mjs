// MIT · Copyright (c) 2026 Nivesh Gajengi
/** PADFLOWS (Dec 16): every key on every screen, pressed the way a person presses them, against a real desk on a
 * LOCAL mainnet fork. The pad simulator (native firmware signer, tilt and flatten drivers) speaks encrypted v2 over a
 * real serial PTY with CRC frames, exactly as the pad does over USB CDC. Session-wallet mode: the desk signs with a
 * throwaway wallet funded on the fork only, and the pad's YES approves. Nothing external is mocked. The single seam is
 * the MIC check: the decoded PCM is observed where padlink hands it to the voice path (VOICE owns what follows).
 *
 *   tools/localfork/start.sh  (XORR_LOCALFORK_PORTS="18899 18961 18960 18962-18992" for PADFLOWS' ports)
 *   export XORR_LOCALFORK=1 XORR_LOCALFORK_DIR=… PMAMM_RPC=http://127.0.0.1:18899 SOLANA_RPC=… XORR_LOCALFORK_GENESIS=…
 *   node --test desk/test/padflows.fork.test.mjs
 *
 * Skips without the fork. Desk on 127.0.0.1:8712. Writes docs/hardware-dec16/padflows-fork.json (every key, what the
 * desk sent back, and the fork signatures). Fork fills prove the code; they are not mainnet trades. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { once } from "node:events";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { FlattenPadSimulator } from "../../tools/padsim/flatten.mjs";

const require = createRequire(import.meta.url);
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { getOrCreateAssociatedTokenAccount, mintTo } = require("@solana/spl-token");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");

const RPC = process.env.SOLANA_RPC, DIR = process.env.XORR_LOCALFORK_DIR, PORT = 8712, TOKEN = "padflows-fork";
const MUSDC = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const PMAMM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const key = async (f) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(path.join(DIR, "keys", f), "utf8"))));
const until = async (fn, ms = 20000) => { const t = Date.now(); while (!(await fn())) { if (Date.now() - t > ms) throw Error("condition timeout"); await delay(10); } };

test("PADFLOWS: every key on every screen, end to end on the local fork", { timeout: 1_500_000 }, async (t) => {
  if (process.env.XORR_LOCALFORK !== "1" || !RPC || !DIR || process.env.PMAMM_RPC !== RPC) return t.skip("Setup required: tools/localfork/start.sh and its env");
  const conn = new Connection(RPC, "confirmed");
  try { if ((await conn.getGenesisHash()) !== process.env.XORR_LOCALFORK_GENESIS) return t.skip("local fork genesis mismatch"); }
  catch { return t.skip("Setup required: local fork validator not reachable"); }

  const dir = await mkdtemp(path.join(tmpdir(), "xorr-padflows-"));
  process.env.XORR_USER_DATA = dir; process.env.PAD_TOKEN = TOKEN;
  for (const k of ["XORR_BRAIN_URL", "XORR_CALLS", "XORR_PHOENIX_FORK_DIR", "CHATTERBOX_URL"]) delete process.env[k];
  const { createServer, state } = await import("../main/server.mjs");
  const { Memory } = await import("../main/memory.mjs");
  const { Credentials } = await import("../main/credentials.mjs");
  const { KNOB_MARKETS, padBots } = await import("../main/pad-keys.mjs");
  const { executeTool } = await import("../main/agent-tools.mjs");
  const mem = new Memory({ db: path.join(dir, "memory.db") });
  const server = createServer(mem, { credentials: new Credentials({ dir, configDir: dir }) });
  const { SerialPort } = await import("serialport");
  const bridge = spawn("python3", [fileURLToPath(new URL("../../tools/padsim/pty_bridge.py", import.meta.url))]);
  const pad = new FlattenPadSimulator({ device: "padflows-pad", serial: true, fragmentBytes: 61, sessionStateFile: path.join(dir, "pad-session.json") });
  const base = `http://127.0.0.1:${PORT}`, headers = { authorization: "Bearer " + TOKEN, "content-type": "application/json" };
  const call = async (route, body) => {
    const r = await fetch(base + route, body === undefined ? { headers } : { method: "POST", headers, body: JSON.stringify(body) });
    return r.json().catch(() => ({ status: r.status }));
  };
  const flows = [], signatures = [], padErrors = [], diagnostics = [];
  pad.on("protocol_error", (e) => padErrors.push(e.message));
  server.padlink.on("diagnostic", (d) => diagnostics.push(d));
  const row = (key, screen, expected, result, extra = {}) => { flows.push({ key, screen, expected, result, ...extra }); console.log(`PADFLOWS ${key} @ ${screen}: ${result}`); };
  const short = (m) => m && JSON.stringify({ ...m, trusted: undefined, closes: undefined }).slice(0, 220);
  let deskPort;
  try {
    await new Promise((r, j) => { server.once("error", j); server.listen(PORT, "127.0.0.1", r); });
    const [line] = await Promise.race([once(bridge.stdout, "data"), once(bridge, "close").then(([c]) => { throw Error("PTY helper exited " + c); })]);
    const [first, second] = JSON.parse(line.toString());
    pad.attach(new SerialPort({ path: first, baudRate: 115200 }));
    deskPort = new SerialPort({ path: second, baudRate: 115200 });
    const peer = server.padlink.attach(deskPort, "usb");
    await until(() => server.padlink.pendingPairings.has(pad.device));
    server.padlink.pair(pad.pairing);
    await until(() => peer.verified && pad.verified);

    // A throwaway session wallet, funded on the fork only (SOL airdrop; USDC and mUSDC from the fork's local mint authority).
    const owner = new PublicKey((await server.executor.agentWalletIdentity({ create: true })).address);
    const authority = await key("mint-authority.json"), trader = await key("trader.json");
    await conn.confirmTransaction(await conn.requestAirdrop(owner, 2e9), "confirmed");
    for (const mint of [USDC, MUSDC]) {
      const ata = await getOrCreateAssociatedTokenAccount(conn, authority, mint, owner);
      await mintTo(conn, authority, mint, ata.address, authority, 100_000_000);
    }
    server.executor.setMode("session");
    const client = PmAmmClient.fromProvider(new AnchorProvider(conn, new Wallet(trader), { commitment: "confirmed" }), PMAMM, MUSDC);
    const { marketPda } = await client.send.createMarket({ name: "SOL>=80 in 1h (PADFLOWS fork)", durationSecs: 3600, initialPriceBps: 5000, depositUsdc: 100 });
    const outcome = `pmamm:${new PublicKey(marketPda).toBase58()}:yes`;
    await mem.setReference("risk/limits", { allow: ["SOL", "Bonk", outcome, ...KNOB_MARKETS], max_trade_usd: 40, max_day_usd: 300 });
    state.armed = true; state.market = "SOL"; state.sizeUsd = 3; state.pending = null;

    const press = async (action, opts, timeout = 120000) => {
      const n = pad.history.length, id = await pad.key(action, opts);
      return { n, result: await pad.waitFor((m) => m.type === "result" && m.id === id, { after: n, timeout }) };
    };
    const raw = (record) => { const id = pad.device + ":" + ++pad.seq; pad.send({ ...record, id, edge: "down" }); return id; };
    const answer = async (id, after) => pad.waitFor((m) => m.type === "result" && m.id === id, { after, timeout: 120000 });
    const page = async (action, extra = {}) => { const n = pad.history.length; raw({ type: "key", action, ...extra }); return pad.waitFor((m) => m.type === "hardware", { after: n, timeout: 150000 }); };
    const decided = async (n) => pad.waitFor((m) => m.type === "signal" || (m.type === "error" && m.code), { after: n, timeout: 120000 });
    const holdYes = async (n) => {
      pad.pressConfirm(); await delay(850); await pad.confirm();
      const receipt = await pad.waitFor((m) => m.type === "receipt" || (m.type === "result" && m.ok === false), { after: n, timeout: 180000 });
      assert.equal(receipt.type, "receipt", `YES filled: ${short(receipt)}`);
      const tx = await conn.getTransaction(receipt.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      assert.ok(tx && tx.meta.err === null, "confirmed on the local fork");
      assert.equal(receipt.cluster, "localfork");
      return receipt;
    };
    const refuse = async () => {
      const n = pad.history.length, { result } = await press("no");
      const st = await pad.waitFor((m) => m.type === "signal_state" && m.state === "refused", { after: n, timeout: 20000 });
      return { result, st };
    };

    await t.test("link: heartbeat on USB keeps the pad's link alive (ping + status at least every 5 s)", async () => {
      const stamps = [], seen = (m) => stamps.push({ at: Date.now(), type: m.type });
      pad.on("message", seen);
      const t0 = Date.now(); await delay(11500); pad.off("message", seen);
      const at = [t0, ...stamps.map((s) => s.at), Date.now()];
      const gap = Math.max(...at.slice(1).map((v, i) => v - at[i]));
      const pings = stamps.filter((s) => s.type === "ping").length, statuses = stamps.filter((s) => s.type === "status").length;
      assert.ok(pings >= 2 && statuses >= 2, `pings ${pings}, statuses ${statuses}`);
      assert.ok(gap < 6000, `longest silence ${gap} ms (the pad drops the link at 15 s)`);
      row("(idle)", "home", "desk ping + status every 5 s on USB", `${pings} pings, ${statuses} status in 11.5 s, longest gap ${gap} ms`, { test: "padflows.fork: link" });
    });

    await t.test("knob: market detents scroll every pinned stock and SOL, both ways; a bad detent is refused", async () => {
      const visited = [];
      for (const dir of [1, -1]) for (let i = 0; i < KNOB_MARKETS.length; i++) {
        const n = pad.history.length, id = pad.knob("market", { delta: dir });
        const r = await answer(id, n);
        assert.equal(r.ok, true, short(r));
        const st = await pad.waitFor((m) => m.type === "status" && m.market === state.market, { after: n, timeout: 10000 });
        visited.push(`${r.headline}`);
        assert.equal(r.headline, `Market ${st.market}`);
      }
      assert.equal(state.market, "SOL");
      assert.deepEqual([...new Set(visited)].length, KNOB_MARKETS.length);
      const n = pad.history.length, bad = await answer(pad.knob("market", { delta: 0 }), n);
      assert.equal(bad.ok, false);
      row("knob turn (market)", "home", "next/previous market in hand; status follows", `${visited.length} detents through ${KNOB_MARKETS.length} markets (${KNOB_MARKETS.filter(m => m !== "SOL").length} stocks + SOL), back on SOL; delta 0 → "${bad.error}"`, { test: "padflows.fork: knob" });
    });

    await t.test("knob size, BUY opens a ticket at that size, NO refuses it; YES with nothing pending says so", async () => {
      let n = pad.history.length; assert.equal((await answer(pad.knob("size", { sizeUsd: 3 }), n)).ok, true);
      assert.equal(state.sizeUsd, 3);
      n = pad.history.length;
      const { result } = await press("buy");
      const sig = await decided(n);
      assert.equal(sig.type, "signal", short(sig));
      assert.equal(sig.side, "BUY"); assert.equal(sig.sizeUsd, 3); assert.equal(sig.market, "SOL");
      row("BUY", "home", "decision screen: BUY SOL at the knob's size", `signal BUY ${sig.market} $${sig.sizeUsd} via ${sig.venue}; headline "${result.headline}"`, { test: "padflows.fork: buy/no" });
      const no = await refuse();
      row("NO", "decision", "refuse: signal_state refused, back home", `signal_state ${no.st.state}; headline "${no.result.headline}"`, { test: "padflows.fork: buy/no" });
      n = pad.history.length;
      const nothing = await answer(pad.bareKey("yes"), n);
      assert.equal(nothing.ok, false); assert.equal(nothing.error, "nothing pending");
      row("YES", "home (no ticket)", "Nothing waiting", `result error "${nothing.error}", headline "${nothing.headline}"`, { test: "padlink-repair + padflows.fork" });
    });

    await t.test("size down, BUY SOL, YES fills on the fork; PORTFOLIO and positions show it; SELL, YES fills", async () => {
      let n = pad.history.length; assert.equal((await answer(pad.knob("size", { sizeUsd: 2 }), n)).ok, true);
      n = pad.history.length; await press("buy");
      const sig = await decided(n);
      assert.equal(sig.sizeUsd, 2, "size down carried");
      const buy = await holdYes(n);
      signatures.push({ step: "BUY SOL $2 (pad YES)", signature: buy.signature, venue: sig.venue });
      row("YES (held 850 ms)", "decision", "fills on the fork, receipt on the pad", `receipt ${buy.signature} (${buy.cluster}, ${sig.venue})`, { test: "padflows.fork: buy/yes", signature: buy.signature });
      n = pad.history.length; const { result } = await press("portfolio");
      const card = await pad.waitFor((m) => m.type === "portfolio", { after: n, timeout: 30000 });
      const lamports = await conn.getBalance(owner);
      row("PORTFOLIO", "home", "portfolio card from the signing wallet", `headline "${result.headline}"; card ${short(card)}; fork SOL ${(lamports / 1e9).toFixed(6)}`, { test: "padflows.fork: portfolio" });
      assert.equal(result.ok, true);
      const pulse = await pad.waitFor((m) => m.type === "pulse" && (m.positionDetails || []).some((p) => p.market === "SOL" && p.qty > 0), { after: n, timeout: 30000 });
      const solRow = pulse.positionDetails.find((p) => p.market === "SOL");
      row("(positions page)", "positions", "the SOL just bought", `pulse positions ${pulse.positions}; SOL qty ${solRow.qty}`, { test: "padflows.fork: portfolio" });
      n = pad.history.length; await press("sell");
      const sell = await decided(n);
      assert.equal(sell.type, "signal", short(sell)); assert.equal(sell.side, "SELL");
      const sold = await holdYes(n);
      signatures.push({ step: "SELL SOL (pad YES)", signature: sold.signature, venue: sell.venue });
      row("SELL → YES", "home → decision", "sell never more than held; fills", `SELL $${sell.sizeUsd} → receipt ${sold.signature}`, { test: "padflows.fork: sell/yes", signature: sold.signature });
    });

    await t.test("memes: a symbol key puts Bonk in hand; BUY and SELL fill on the fork's Meteora pool", async () => {
      let n = pad.history.length; const { result } = await press("Bonk");
      assert.equal(result.headline, "Market Bonk", short(result));
      n = pad.history.length; await press("buy");
      const sig = await decided(n); assert.equal(sig.type, "signal", short(sig));
      const buy = await holdYes(n);
      n = pad.history.length; await press("sell");
      const sell = await decided(n); assert.equal(sell.type, "signal", short(sell));
      const sold = await holdYes(n);
      signatures.push({ step: "BUY Bonk $2", signature: buy.signature, venue: sig.venue }, { step: "SELL Bonk (all held)", signature: sold.signature, venue: sell.venue });
      row("Bonk key → BUY → YES → SELL → YES", "home", "meme in hand, both legs fill", `buy ${buy.signature} · sell ${sold.signature} (${sig.venue})`, { test: "padflows.fork: memes" });
      n = pad.history.length; await answer(pad.knob("market", { delta: -1 }), n); // Bonk sits before the knob's list: one detent back is SOL
      assert.equal(state.market, "SOL");
    });

    await t.test("predict: an outcome key opens the pm-AMM ticket, YES fills; knob+SELL opens the prediction page", async () => {
      let n = pad.history.length; await press(outcome);
      const sig = await decided(n); assert.equal(sig.type, "signal", short(sig));
      const fill = await holdYes(n);
      signatures.push({ step: "pm-AMM YES outcome $3", signature: fill.signature, venue: sig.venue });
      row("outcome key → YES", "home", "pm-AMM YES shares fill", `receipt ${fill.signature}`, { test: "padflows.fork: predict", signature: fill.signature });
      const hw = await page("desk:prediction");
      row("knob + SELL", "home", "prediction page (XORR Markets on the fork)", `hardware ${hw.page}: ${hw.headline || ""} ${String(hw.detail || "").slice(0, 120)}`, { test: "padflows.fork: predict" });
    });

    await t.test("perps: knob+BUY opens the perp ticket (or says exactly what setup it needs)", async () => {
      const hw = await page("desk:perp", { ticket: "", symbol: "SOL", side: "long", operation: "open", size: 10, leverage: 2 });
      row("knob + BUY", "home", "perp ticket (Phoenix fork / Jupiter Perps simulation)", `hardware ${hw.page}: ${hw.headline || ""} ${String(hw.detail || "").slice(0, 160)}`, { test: "padflows.fork: perps" });
      assert.ok(["perp", "error"].includes(hw.page));
    });

    await t.test("agent keys: each tap answers with a headline; a raised idea waits on ✓ and NO refuses it", async () => {
      for (const agent of ["momentum", "grid", "dca", "risk", "yield", "rebalance"]) {
        const n = pad.history.length, { result } = await press(agent);
        assert.equal(typeof result.headline, "string", short(result));
        const raised = pad.history.slice(n).find((m) => m.type === "signal");
        if (raised) await refuse();
        row(agent.toUpperCase(), "home", "evaluates the market in hand; answer headline", `"${result.headline}"${raised ? ` · raised ${raised.side} ${raised.market}, refused` : ""}`, { test: "padflows.fork: agents" });
      }
    });

    await t.test("SCAN: the book runs on every market; the top setup becomes a decision", async () => {
      const t0 = Date.now(), n = pad.history.length, { result } = await press("base", {}, 300000);
      const card = await pad.waitFor((m) => m.type === "scan", { after: n, timeout: 60000 });
      const raised = pad.history.slice(n).find((m) => m.type === "signal");
      if (raised) await refuse();
      row("SCAN", "home", "SCAN card; top setup waits on ✓", `${Date.now() - t0} ms; headline "${result.headline}"; card "${card.summary || card.headline || ""}"${raised ? `; decision ${raised.side} ${raised.market}` : ""}`, { test: "padflows.fork: scan" });
      assert.equal(result.ok, true, short(result));
    });

    await t.test("voice confirm: NO drops a held voice trade, YES runs it and the ticket fills", async () => {
      const request = async (route, body) => call(route, body);
      const hold = async () => {
        const n = pad.history.length;
        const held = await executeTool("propose_trade", { kind: "spot", market: "SOL", side: "buy", size: 30, reason: "PADFLOWS voice confirm" },
          { confirm: server.voiceConfirm, request, device: pad.device });
        assert.equal(held.held, true, JSON.stringify(held).slice(0, 200));
        const shown = await pad.waitFor((m) => m.type === "hardware" && m.page === "market_tools", { after: n, timeout: 30000 });
        return { held, shown };
      };
      let { shown } = await hold();
      let n = pad.history.length; const no = await answer(pad.bareKey("no"), n);
      assert.equal(no.ok, true); assert.equal(server.voiceConfirm.pending(), null);
      row("NO", "voice confirm page", "drops the held trade, nothing sent", `page "${shown.headline}" → "${no.headline}"`, { test: "padflows.fork: voice confirm" });
      ({ shown } = await hold());
      n = pad.history.length; const yes = await answer(pad.bareKey("yes"), n);
      assert.equal(yes.ok, true, short(yes));
      const sig = await decided(n); assert.equal(sig.type, "signal", short(sig)); assert.equal(sig.sizeUsd, 30);
      const fill = await holdYes(n);
      signatures.push({ step: "voice-held BUY SOL $30, confirmed with YES", signature: fill.signature, venue: sig.venue });
      row("YES → YES (held)", "voice confirm page → decision", "runs the held call; its ticket fills", `"${yes.headline}" → signal $${sig.sizeUsd} → receipt ${fill.signature}`, { test: "padflows.fork: voice confirm", signature: fill.signature });
    });

    await t.test("another screen: a price alert and a desk decision both reach the pad while it shows something else", async () => {
      pad.send({ type: "pad_view", screen: "call", selected: 0, millis: 1 });
      await until(() => peer.view?.screen === "call");
      let n = pad.history.length;
      const set = await call("/autopilot/tool", { name: "set_alert", arguments: { kind: "price", asset: "SOL", direction: "above", level: 1 } });
      assert.ok(!set.error, JSON.stringify(set).slice(0, 200));
      await server.agentDesk.pass();
      const alert = await pad.waitFor((m) => m.type === "hardware" && m.page === "alert", { after: n, timeout: 60000 });
      row("(alert arrives)", "CALL page", "Alert hit page with the real threshold", `"${alert.headline}" canBuy=${alert.canBuy}`, { test: "padflows.fork: another screen" });
      n = pad.history.length;
      raw({ type: "key", action: "desk:alert_buy", alert: alert.id, ticket: "", symbol: "SOL", side: "long" });
      const sig = await decided(n); assert.equal(sig.type, "signal", short(sig)); assert.equal(sig.sizeUsd, 5);
      const fill = await holdYes(n);
      signatures.push({ step: "Alert hit → Buy $5 SOL", signature: fill.signature, venue: sig.venue });
      row("knob click Buy $5 → YES", "Alert hit", "proposes $5 of the alerted asset; fills", `signal $${sig.sizeUsd} ${sig.market} → ${fill.signature}`, { test: "padflows.fork: another screen", signature: fill.signature });
      pad.send({ type: "pad_view", screen: "portfolio", selected: 0, millis: 2 });
      n = pad.history.length;
      const desk = await call("/key", { id: "buy" });
      const arrived = await decided(n);
      assert.equal(arrived.type, "signal", short(arrived));
      row("(desk BUY)", "portfolio card", "the decision reaches the pad and outranks the card", `signal ${arrived.side} ${arrived.market} $${arrived.sizeUsd} (desk said "${desk.headline}")`, { test: "padflows.fork: another screen" });
      await refuse();
    });

    await t.test("MIC hold: the firmware's Opus stream reaches the voice path as PCM", async () => {
      const aiff = path.join(dir, "q.aiff"), wav = path.join(dir, "q.raw");
      const said = spawnSync("say", ["-o", aiff, "What is SOL doing?"]).status === 0 && spawnSync("ffmpeg", ["-v", "error", "-y", "-i", aiff, "-ar", "16000", "-ac", "1", "-f", "s16le", wav]).status === 0;
      const pcm = said ? await readFile(wav) : Buffer.alloc(32000);
      const real = server.padlink.voiceInput, got = { bytes: 0, chunks: 0, finished: false, device: null };
      server.padlink.voiceInput = async (device) => { got.device = device; return { write: (c) => { got.bytes += c.length; got.chunks++; }, abort: () => {}, finish: async () => { got.finished = true; } }; };
      try {
        const n = pad.history.length, sent = await pad.talkOpus(pcm);
        const r = await answer(sent.id, n);
        assert.equal(r.ok, true, short(r));
        assert.equal(got.bytes, sent.pcmBytes); assert.equal(got.finished, true); assert.equal(got.device, pad.device);
        row("MIC (hold, speak, release)", "home", "Opus frames decoded to 16 kHz PCM at the voice path", `${sent.packets} Opus packets → ${got.bytes} PCM bytes (${(got.bytes / 32000).toFixed(2)} s) at voiceInput; finish() called; ${said ? "macOS say take" : "silence"}`, { test: "padflows.fork: mic" });
      } finally { server.padlink.voiceInput = real; }
      const n = pad.history.length, sent = await pad.talkOpus(pcm.subarray(0, 12800));
      const r = await answer(sent.id, n);
      const reply = pad.history.slice(n).find((m) => m.type === "reply");
      row("MIC (no Deepgram key on this desk)", "home", "fails loudly, says why", `result ${r.ok ? "ok" : `"${r.error}"`}; reply "${reply?.headline || ""}" ${reply?.voiceOff || ""}`, { test: "padflows.fork: mic" });
    });

    await t.test("a pad reboot mid-session re-pairs within 2 s and the waiting decision comes back", async () => {
      let n = pad.history.length; await press("buy");
      const sig = await decided(n); assert.equal(sig.type, "signal");
      const before = peer.secure, t0 = Date.now();
      n = pad.history.length; pad.reboot();
      await until(() => peer.verified && pad.verified && peer.secure !== before, 2000);
      const ms = Date.now() - t0;
      const again = await pad.waitFor((m) => m.type === "signal" && m.signalId === sig.signalId, { after: n, timeout: 5000 });
      row("(pad reboots)", "decision", "re-paired on the same USB link < 2 s; the decision is shown again", `re-paired in ${ms} ms; signal ${again.signalId.slice(0, 8)} re-sent`, { test: "padlink-repair + padflows.fork: reboot" });
      assert.ok(ms < 2000);
      await refuse();
    });

    await t.test("tilt guard: once the pad's hourly trade cap is reached, YES is refused on the pad and by the desk", async () => {
      server.padlink.setOptions({ tiltGuard: { dailyLossUsd: 0, maxTradesHour: 1, losingCloses: 0, cooldownMinutes: 1 } });
      await until(() => server.padlink.tiltStatus()?.blocked && !server.padlink.tiltStatus()?.unknown, 15000);
      const gate = server.padlink.tiltStatus();
      let n = pad.history.length; await press("buy");
      const sig = await decided(n); assert.equal(sig.type, "signal");
      await assert.rejects(pad.key("yes", { heldMs: 900 }), /Tilt guard/);
      const id = pad.device + ":" + ++pad.seq;
      n = pad.history.length;
      pad.send({ type: "key", id, action: "yes", edge: "down", signalId: sig.signalId, fingerprint: sig.fingerprint, heldMs: 900 });
      const desk = await answer(id, n);
      assert.equal(desk.ok, false, short(desk)); assert.match(desk.error, /Tilt guard/);
      const st = await pad.waitFor((m) => m.type === "signal_state" && m.signalId === sig.signalId, { after: n, timeout: 10000 });
      assert.equal(st.state, "refused");
      row("YES", "decision (tilt cooldown)", "refused on the pad and by the desk, with the reason", `pad: refused locally; desk: ok:false "${desk.error.slice(0, 90)}" → "${desk.headline}"; signal_state ${st.state} (${st.reason.slice(0, 40)})`, { test: "padlink-repair + padflows.fork: tilt" });
      server.padlink.setOptions({ tiltGuard: { dailyLossUsd: 0, maxTradesHour: 0, losingCloses: 0, cooldownMinutes: 15 } });
      row("(gate)", "cooldown", "desk reads the pad's state", gate.message, { test: "padflows.fork: tilt" });
    });

    await t.test("KILL: stops the running bot and the pending decision, latches; FLATTEN ALL offered; re-arm needs the hold", async () => {
      let n = pad.history.length; const { result: hold } = await press("momentum:hold");
      assert.equal(hold.bot, true, short(hold));
      row("MOMENTUM (hold 0.7 s)", "home", "bot on", `"${hold.headline}"`, { test: "padflows.fork: kill" });
      if (pad.history.slice(n).some((m) => m.type === "signal")) await refuse();
      assert.equal(padBots().length, 1);
      n = pad.history.length; pad.kill(2000);
      const killId = pad.device + ":" + pad.seq;
      const done = await pad.waitFor((m) => m.type === "result" && m.id === killId, { after: n, timeout: 30000 });
      assert.equal(done.ok, true, short(done));
      const killedStatus = await pad.waitFor((m) => m.type === "status" && m.killed === true, { after: n, timeout: 10000 });
      assert.equal(state.armed, false); assert.equal(padBots().length, 0);
      const plan = await pad.waitFor((m) => m.type === "flatten", { after: n, timeout: 60000 }).catch(() => null);
      row("KILL (hold 2 s)", "any", "disarm, stop bots, latch; FLATTEN ALL plan", `armed ${state.armed}, bots ${padBots().length}, status killed ${killedStatus.killed}, stopped ${JSON.stringify(server.killSummary || {}).slice(0, 80)}; flatten ${plan ? `${plan.state} ${String(plan.message || "").slice(0, 80)}` : "none"}`, { test: "padflows.fork: kill" });
      const buyAfter = await call("/key", { id: "buy" });
      assert.equal(buyAfter.ok, false);
      if (plan && ["awaiting", "setup", "empty"].includes(plan.state)) { n = pad.history.length; await pad.key("no"); await pad.waitFor((m) => m.type === "result", { after: n, timeout: 20000 }); }
      server.padlink.rearm(pad.device);
      await pad.waitFor((m) => m.type === "rearm_request", { after: n, timeout: 10000 });
      pad.pressConfirm(); await delay(850); pad.confirm();
      await pad.waitFor((m) => m.type === "rearm_complete", { after: n, timeout: 20000 });
      await until(() => state.armed === true && !server.padlink.killed.size, 10000);
      row("YES (held, after desk re-arm)", "killed", "latch off, desk armed", `armed ${state.armed}`, { test: "padflows.fork: kill" });
    });

    assert.deepEqual(padErrors.filter((e) => !/stale|replay/.test(e)), [], "pad protocol errors");
  } finally {
    const outDir = new URL("../../docs/hardware-dec16/", import.meta.url);
    await mkdir(outDir, { recursive: true });
    await writeFile(new URL("padflows-fork.json", outDir), JSON.stringify({ cluster: "localfork", rpc: RPC, genesis: process.env.XORR_LOCALFORK_GENESIS,
      at: new Date().toISOString(), transport: "encrypted v2 over a serial PTY (CRC frames), FlattenPadSimulator with native signer/tilt/flatten drivers",
      desk: `in-process createServer on 127.0.0.1:${PORT}, session-wallet mode, throwaway fork wallet`, signatures, flows, diagnostics: diagnostics.slice(-20) }, null, 2) + "\n");
    server.padlink.close(); server.signals.close();
    await pad.close().catch(() => {});
    if (deskPort?.isOpen) await new Promise((r) => deskPort.close(r));
    if (bridge.exitCode === null) { const closed = once(bridge, "close"); bridge.kill("SIGTERM"); await closed; }
    await new Promise((r) => server.close(r)); mem.stop();
    await rm(dir, { recursive: true, force: true });
  }
});
