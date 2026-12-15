// MIT · Copyright (c) 2026 Nivesh Gajengi
/** FILM TAKES (Dec 15 film, BADGE segment): the Breakpoint badge's XORR app on the live simulator
 * (badge/server/test/sim/live.ts on :8824: the app's own main.lua against the real badge server code and the hosted
 * XOR Live), in installed Chrome at 1920 × 1080. One take per MODE, each its own short video:
 *   call   waits for XOR Live's next call, then records it arriving on the XOR tab (not taken), and the record;
 *   xor    the XOR tab (XOR's call or position, the CoinGecko tape, the LEDs), DOWN for XOR's graded record;
 *   chart  Crypto → SOL: live price and the 24 h chart (GeckoTerminal), then Stocks → TSLAx;
 *   buy    Trending → SYM → ticket → Solana Pay QR → the simulated phone wallet pays on a local validator holding
 *          copies of the route's mainnet accounts → "Filled" → the Solscan receipt QR → Wallet → Trades;
 *   calls  the Calls tab (the xorrpad's CoinGecko strategy calls), when that feed is live.
 * The buttons are clicked on screen. Every number is what XOR Live, CoinGecko, Jupiter and the local chain returned.
 *
 *   MODE=xor|chart|buy|calls [SYM=TWO] node tools/film/badge-dec15-take.mjs <outDir>
 * Writes <outDir>/badge-<mode>.webm and <outDir>/badge-<mode>-marks.json. */
import path from "node:path";
import { mkdir, writeFile, readdir, rename, rm } from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(new URL("../../desk/package.json", import.meta.url));
const { chromium } = require("playwright");

const [outDir] = process.argv.slice(2);
const SIM = process.env.BADGE_SIM || "http://127.0.0.1:8824", SYM = process.env.SYM || "TWO", MODE = process.env.MODE || "xor";
if (!outDir || !["xor", "call", "chart", "buy", "calls"].includes(MODE)) { console.error("usage: MODE=xor|call|chart|buy|calls badge-dec15-take.mjs <outDir>"); process.exit(2); }
// MODE=calls waits (up to WAIT_MIN minutes) until the xorrpad brain has live strategy calls (XORR_BRAIN_URL + _TOKEN).
if (MODE === "calls") {
  const end = Date.now() + Number(process.env.WAIT_MIN || 60) * 60_000, base = process.env.XORR_BRAIN_URL, token = process.env.XORR_BRAIN_TOKEN;
  if (!base || !token) { console.error("Setup required: XORR_BRAIN_URL and XORR_BRAIN_TOKEN"); process.exit(2); }
  for (;;) {
    const b = await fetch(`${base}/v1/calls/latest`, { headers: { authorization: `Bearer ${token}` } }).then(r => r.json()).catch(() => null);
    const fresh = (b?.calls || []).filter(c => Date.parse(c.expiresAt) - Date.now() > 50_000);
    if (fresh.length) { console.log(`${fresh.length} live call(s): ${fresh.map(c => `${c.asset} ${c.direction} ${c.strategy}`).join(", ")}`); break; }
    if (Date.now() > end) { console.error("no live strategy calls in time"); process.exit(1); }
    await new Promise(r => setTimeout(r, 4000));
  }
}
// MODE=call waits (up to WAIT_MIN minutes) for XOR Live to open a new call, then records it arriving on the XOR tab.
if (MODE === "call") {
  const XOR = process.env.XOR_LIVE_URL || "https://xor-live.201-18-198-162.sslip.io", end = Date.now() + Number(process.env.WAIT_MIN || 120) * 60_000;
  for (;;) {
    const b = await fetch(`${XOR}/api/badge`).then(r => r.json()).catch(() => null);
    if (b?.call && b.call.age < 60) { console.log(`XOR call ${b.call.id} ${b.call.sym}, ${b.call.age}s old`); break; }
    if (Date.now() > end) { console.error("no new XOR call in time"); process.exit(1); }
    await new Promise(r => setTimeout(r, 5000));
  }
}
const TABS = ["XOR", "Calls", "Trending", "Stocks", "Crypto", "Memes", "Strategies", "Wallet", "Trades"];
const state = async () => (await fetch(`${SIM}/state`)).json();
const texts = s => s.screen.objs.filter(o => o.k === "label" && o.t).map(o => o.t);
if (MODE === "buy") for (let i = 0; ; i++) {
  const c = (await state()).chain;
  if (c.state === "ready") break;
  if (c.state === "failed" || c.state === "none" || i > 120) { console.error(`chain copy: ${c.state} ${c.error || ""} (POST ${SIM}/prepare?mint=… first)`); process.exit(1); }
  await new Promise(r => setTimeout(r, 2000));
}
// Start on a home tab, off camera: CANCEL out of any inner screen (never on a home tab, where it exits the app).
for (let i = 0; i < 6 && !TABS.includes(texts(await state())[0]); i++) {
  await fetch(`${SIM}/key?k=back`, { method: "POST" }); await new Promise(r => setTimeout(r, 900));
}
await mkdir(outDir, { recursive: true });
const rec = path.join(outDir, `.rec-${MODE}`);
const browser = await chromium.launch({ channel: "chrome" });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, recordVideo: { dir: rec, size: { width: 1920, height: 1080 } }, colorScheme: "dark" });
const t0 = Date.now(), marks = [];
const page = await ctx.newPage();
const mark = (event, extra = {}) => { const m = { t: +((Date.now() - t0) / 1000).toFixed(2), at: new Date().toISOString(), event, ...extra }; marks.push(m); console.log(`${m.t.toFixed(1).padStart(6)}s ${event} ${JSON.stringify(extra).slice(0, 260)}`); };
const wait = ms => page.waitForTimeout(ms);
const press = async k => { await page.click(`[data-k="${k}"]`); mark(`press ${k}`); };
async function see(re, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const s = await state(); if (texts(s).some(t => re.test(t))) return s; await wait(300); }
  throw new Error(`badge never showed ${re}; screen: ${JSON.stringify(texts(await state()))}`);
}
async function toTab(re) { for (let i = 0; i < 10; i++) { const s = await state(); if (texts(s)[0] && re.test(texts(s)[0])) return; await press("right"); await wait(700); } throw new Error(`no tab ${re}`); }
const screen = async () => texts(await state()).slice(0, 10);
try {
  await page.goto(SIM); await wait(1500);
  if (MODE === "xor") {
    await toTab(/^XOR$/); await wait(1000); mark("badge: XOR tab", { screen: await screen() }); await wait(9000);
    await press("down"); await see(/^XOR's record$/, 6000); mark("badge: XOR's record", { screen: await screen() }); await wait(7000);
    await press("back"); await wait(1500);
  } else if (MODE === "call") {
    await toTab(/^XOR$/); await see(/^BUY \$/, 8000); mark("badge: XOR's new call", { screen: await screen() }); await wait(14000);
    await press("down"); await see(/^XOR's record$/, 6000); mark("badge: XOR's record", { screen: await screen() }); await wait(5000);
    await press("back"); await wait(1200);
  } else if (MODE === "chart") {
    await toTab(/^Crypto$/); mark("tab: Crypto", { screen: await screen() }); await wait(2500);
    for (let i = 0; i < 4 && !(await screen()).some(t => /^SOL/.test(t)); i++) { await press("down"); await wait(700); }
    await press("select"); await see(/today$/, 8000); await wait(1500); mark("market: SOL", { screen: await screen() }); await wait(7000);
    await press("back"); await wait(1000);
    await press("left"); await see(/^Stocks$/, 4000); mark("tab: Stocks", { screen: await screen() }); await wait(2500);
    await press("select"); await see(/today$/, 8000); await wait(1500); mark("market: stock", { screen: await screen() }); await wait(6000);
    await press("back"); await wait(1000);
  } else if (MODE === "calls") {
    await toTab(/^Calls$/); await see(/ (UP|DOWN)$/, 15000); await wait(1000); mark("tab: Calls", { screen: await screen() }); await wait(6000);
    await press("down"); await wait(1000); mark("calls: next", { screen: await screen() }); await wait(4000);
    const c = (await screen()).find(t => / (UP|DOWN)$/.test(t)) || "";
    if (/^SOL /.test(c)) { await press("select"); await see(/today$/, 8000); mark("market: SOL", { screen: await screen() }); await wait(7000); await press("back"); await wait(1000); }
  } else {
    await toTab(/^Trending$/); await see(/  /, 15000).catch(() => {}); mark("tab: Trending", { screen: await screen() }); await wait(4000);
    for (let i = 0; i < 12; i++) { if ((await screen()).some(t => t.startsWith(`${SYM}  `))) break; await press("down"); await wait(900); }
    mark("trending: picked", { screen: await screen() }); await wait(2000);
    await press("select"); await see(new RegExp(`Buy ${SYM}`), 6000); mark("ticket", { screen: await screen() }); await wait(3500);
    await press("select");
    let s;
    for (let i = 0; i < 60 && !(s = await state()).qr; i++) await wait(500);
    if (!s.qr) throw new Error(`no Solana Pay QR on the badge; screen: ${JSON.stringify(await screen())}`);
    mark("badge: Solana Pay QR", { link: s.link }); await wait(4500);
    await page.click("#pay"); mark("wallet: approve and sign");
    await see(/^Filled$/, 240_000); mark("badge: filled", { sig: (await state()).lastSig, screen: await screen() });
    await see(/^Confirmed/, 15_000).catch(() => {}); mark("badge: confirmed", { screen: await screen() }); await wait(5000);
    await press("left"); await wait(1200); mark("badge: receipt", { screen: await screen() }); await wait(4500);
    await press("select"); await wait(1200); // the receipt's SELECT goes home
    await toTab(/^Wallet$/); await wait(1500); mark("tab: Wallet", { screen: await screen() }); await wait(4500);
    await press("right"); await see(/^Trades$/, 6000); mark("tab: Trades", { screen: await screen() }); await wait(5000);
    mark("end", { events: (await state()).events.map(e => e.m) });
  }
} catch (e) { mark("error", { error: e.message }); process.exitCode = 1; }
finally {
  await writeFile(path.join(outDir, `badge-${MODE}-marks.json`), JSON.stringify({ startedAt: new Date(t0).toISOString(), mode: MODE, sym: SYM, marks }, null, 2));
  await ctx.close(); await browser.close();
  const vids = (await readdir(rec)).filter(f => f.endsWith(".webm"));
  if (vids[0]) await rename(path.join(rec, vids[0]), path.join(outDir, `badge-${MODE}.webm`));
  await rm(rec, { recursive: true, force: true });
}
