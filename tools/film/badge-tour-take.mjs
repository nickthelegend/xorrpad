// MIT · Copyright (c) 2026 Nivesh Gajengi
/** FILM TAKE: the Breakpoint badge's XORR app, toured and trading. Records the live badge simulator
 * (badge/server/test/sim/live.ts on :8824: the app's own main.lua against the real badge server and XOR Live) in
 * installed Chrome at 1920 × 1080:
 *   1. the XOR tab: XOR's live signal (its call, or its latest pass and why), the CoinGecko trade tape, the LEDs;
 *   2. the other tabs: Stocks, Crypto, Memes (live Jupiter prices);
 *   3. a buy of $SIZE of SYM (default TSLAx) from Stocks: market, ticket, Solana Pay QR, the simulated phone wallet
 *      pays it on the local copy of the route's mainnet accounts (POST /prepare first), "Filled";
 *   4. the Wallet and Trades tabs with that fill.
 * The buttons are clicked on screen. Every number is what XOR Live, Jupiter and the local chain returned.
 *
 *   node tools/film/badge-tour-take.mjs <outDir>      (SYM=TSLAx SIZE=5)
 * Writes <outDir>/badge-tour.webm and <outDir>/badge-tour-marks.json. */
import path from "node:path";
import { mkdir, writeFile, readdir, rename } from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(new URL("../../desk/package.json", import.meta.url));
const { chromium } = require("playwright");

const [outDir] = process.argv.slice(2);
if (!outDir) { console.error("usage: badge-tour-take.mjs <outDir>"); process.exit(2); }
const SIM = process.env.BADGE_SIM || "http://127.0.0.1:8824", SYM = process.env.SYM || "TSLAx", SIZE = process.env.SIZE || "5";
const state = async () => (await fetch(`${SIM}/state`)).json();
const texts = s => s.screen.objs.filter(o => o.k === "label" && o.t).map(o => o.t);

// Copy the market's live Jupiter route to the local chain first (unrecorded, about a minute).
const prep = await (await fetch(`${SIM}/prepare?sym=${encodeURIComponent(SYM)}&usd=${SIZE}`, { method: "POST" })).json();
if (prep.error) { console.error(prep.error); process.exit(1); }
for (let i = 0; ; i++) {
  const c = (await state()).chain;
  if (c.state === "ready") break;
  if (c.state === "failed" || i > 120) { console.error(`chain copy: ${c.state} ${c.error || ""}`); process.exit(1); }
  await new Promise(r => setTimeout(r, 2000));
}

await mkdir(outDir, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, recordVideo: { dir: path.join(outDir, ".rec-tour"), size: { width: 1920, height: 1080 } }, colorScheme: "dark" });
const page = await ctx.newPage();
const t0 = Date.now(), marks = [];
const mark = (event, extra = {}) => { const m = { t: +((Date.now() - t0) / 1000).toFixed(2), at: new Date().toISOString(), event, ...extra }; marks.push(m); console.log(`${m.t.toFixed(1).padStart(6)}s ${event} ${JSON.stringify(extra).slice(0, 200)}`); };
const wait = ms => page.waitForTimeout(ms);
const press = async k => { await page.click(`[data-k="${k}"]`); mark(`press ${k}`); };
async function see(re, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const s = await state(); if (texts(s).some(t => re.test(t))) return s; await wait(400); }
  throw new Error(`badge never showed ${re}; screen: ${JSON.stringify(texts(await state()))}`);
}
async function toTab(re) { for (let i = 0; i < 7; i++) { const s = await state(); if (texts(s)[0] && re.test(texts(s)[0])) return; await press("right"); await wait(1200); } throw new Error(`no tab ${re}`); }
try {
  await page.goto(SIM); await wait(1500);
  await toTab(/^XOR$/);
  mark("badge: XOR's signal", { screen: texts(await state()).slice(0, 8) }); await wait(9000);
  await press("right"); await see(/^Stocks$/, 6000); mark("tab: Stocks"); await wait(3500);
  await press("right"); await see(/^Crypto$/, 6000); mark("tab: Crypto"); await wait(3000);
  await press("right"); await see(/^Memes$/, 6000); mark("tab: Memes"); await wait(3000);
  await press("left"); await wait(900); await press("left"); await see(/^Stocks$/, 6000); await wait(1500);
  for (let i = 0; i < 6; i++) { const s = await state(); if (texts(s)[1]?.startsWith(SYM)) break; await press("down"); await wait(700); }
  await press("select"); await see(/^LEFT buy|^Buy$/, 6000).catch(() => {}); mark("market", { screen: texts(await state()).slice(0, 8) }); await wait(3500);
  await press("left"); await see(new RegExp(`^Buy ${SYM}`), 6000); mark("ticket", { screen: texts(await state()).slice(0, 6) }); await wait(3500);
  await press("select");
  let s;
  for (let i = 0; i < 40 && !(s = await state()).qr; i++) await wait(500);
  if (!s.qr) throw new Error("no Solana Pay QR on the badge");
  mark("badge: Solana Pay QR", { link: s.link }); await wait(5000);
  await page.click("#pay"); mark("wallet: approve and sign");
  s = await see(/^Filled$/, 240_000); mark("badge: filled", { sig: (await state()).lastSig });
  await see(/^Confirmed/, 15_000).catch(() => {}); mark("badge: confirmed", { screen: texts(await state()).slice(0, 6) }); await wait(6000);
  await press("select"); await wait(1500);
  await toTab(/^Wallet$/); mark("tab: Wallet", { screen: texts(await state()).slice(0, 8) }); await wait(5000);
  await press("right"); await see(/^Trades$/, 6000); mark("tab: Trades", { screen: texts(await state()).slice(0, 8) }); await wait(6000);
  mark("end");
} catch (e) { mark("error", { error: e.message }); process.exitCode = 1; }
finally {
  await writeFile(path.join(outDir, "badge-tour-marks.json"), JSON.stringify({ startedAt: new Date(t0).toISOString(), sym: SYM, usd: SIZE, marks }, null, 2));
  await ctx.close(); await browser.close();
  const rec = path.join(outDir, ".rec-tour"), vids = (await readdir(rec)).filter(f => f.endsWith(".webm"));
  if (vids[0]) await rename(path.join(rec, vids[0]), path.join(outDir, "badge-tour.webm"));
}
