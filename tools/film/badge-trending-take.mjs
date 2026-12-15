// MIT · Copyright (c) 2026 Nivesh Gajengi
/** FILM TAKE (cut 3): the Breakpoint badge's XORR app on the live simulator (badge/server/test/sim/live.ts on :8824, the
 * app's own main.lua against the real badge server and the hosted XOR Live), in installed Chrome at 1920 × 1080:
 *   1. the XOR tab (XOR's call or its latest pass, the CoinGecko tape, the LEDs), DOWN for XOR's graded record;
 *   2. the Trending tab (CoinGecko's trending Solana pools through XOR Live), SYM picked, SELECT: a buy by its exact
 *      mint, the ticket, the Solana Pay QR; the simulated phone wallet pays it on a local validator holding copies of
 *      the route's mainnet accounts (POST /prepare?mint= first, unrecorded), "Filled";
 *   3. the Wallet and Trades tabs with that fill.
 * The buttons are clicked on screen. Every number is what XOR Live, CoinGecko, Jupiter and the local chain returned.
 *
 * MODE=call instead takes XOR's open call from the XOR tab (SELECT → its locked ticket → QR → pay).
 *
 *   node tools/film/badge-trending-take.mjs <outDir>      (SYM=TWO MODE=trending|call; the route for SYM's mint must be prepared)
 * Writes <outDir>/badge.webm and <outDir>/badge-marks.json. */
import path from "node:path";
import { mkdir, writeFile, readdir, rename } from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(new URL("../../desk/package.json", import.meta.url));
const { chromium } = require("playwright");

const [outDir] = process.argv.slice(2);
if (!outDir) { console.error("usage: badge-trending-take.mjs <outDir>"); process.exit(2); }
const SIM = process.env.BADGE_SIM || "http://127.0.0.1:8824", SYM = process.env.SYM || "TWO", MODE = process.env.MODE || "trending";
const state = async () => (await fetch(`${SIM}/state`)).json();
const texts = s => s.screen.objs.filter(o => o.k === "label" && o.t).map(o => o.t);
for (let i = 0; ; i++) {
  const c = (await state()).chain;
  if (c.state === "ready") break;
  if (c.state === "failed" || c.state === "none" || i > 120) { console.error(`chain copy: ${c.state} ${c.error || ""} (POST ${SIM}/prepare?mint=… first)`); process.exit(1); }
  await new Promise(r => setTimeout(r, 2000));
}
await mkdir(outDir, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, recordVideo: { dir: path.join(outDir, ".rec-badge"), size: { width: 1920, height: 1080 } }, colorScheme: "dark" });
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
async function toTab(re) { for (let i = 0; i < 9; i++) { const s = await state(); if (texts(s)[0] && re.test(texts(s)[0])) return; await press("right"); await wait(1100); } throw new Error(`no tab ${re}`); }
const screen = async () => texts(await state()).slice(0, 10);
try {
  await page.goto(SIM); await wait(1500);
  await toTab(/^XOR$/); mark("badge: XOR tab", { screen: await screen() }); await wait(8000);
  if (MODE === "call") {
    // XOR has an open call: SELECT takes it (the ticket is locked to XOR's token and size).
    await press("select"); await see(new RegExp(`${SYM}`), 6000); mark("ticket: XOR's call", { screen: await screen() }); await wait(4000);
  } else {
    await press("down"); await see(/^XOR's record$/, 6000); mark("badge: XOR's record", { screen: await screen() }); await wait(7000);
    await press("back"); await wait(1200);
    await press("right"); await see(/^Trending$/, 6000); await see(/  /, 15000).catch(() => {}); mark("tab: Trending", { screen: await screen() }); await wait(5000);
    for (let i = 0; i < 12; i++) { if ((await screen()).some(t => t.startsWith(`${SYM}  `))) break; await press("down"); await wait(900); }
    mark("trending: picked", { screen: await screen() }); await wait(2500);
    await press("select"); await see(new RegExp(`${SYM}`), 6000); mark("ticket", { screen: await screen() }); await wait(4000);
  }
  await press("select");
  let s;
  for (let i = 0; i < 60 && !(s = await state()).qr; i++) await wait(500);
  if (!s.qr) throw new Error(`no Solana Pay QR on the badge; screen: ${JSON.stringify(await screen())}`);
  mark("badge: Solana Pay QR", { link: s.link }); await wait(5000);
  await page.click("#pay"); mark("wallet: approve and sign");
  s = await see(/^Filled$/, 240_000); mark("badge: filled", { sig: (await state()).lastSig, screen: await screen() });
  await see(/^Confirmed/, 15_000).catch(() => {}); mark("badge: confirmed", { screen: await screen() }); await wait(6000);
  await press("select"); await wait(1500);
  await toTab(/^Wallet$/); mark("tab: Wallet", { screen: await screen() }); await wait(5000);
  await press("right"); await see(/^Trades$/, 6000); mark("tab: Trades", { screen: await screen() }); await wait(6000);
  mark("end", { events: (await state()).events.map(e => e.m) });
} catch (e) { mark("error", { error: e.message }); process.exitCode = 1; }
finally {
  await writeFile(path.join(outDir, "badge-marks.json"), JSON.stringify({ startedAt: new Date(t0).toISOString(), sym: SYM, marks }, null, 2));
  await ctx.close(); await browser.close();
  const rec = path.join(outDir, ".rec-badge"), vids = (await readdir(rec)).filter(f => f.endsWith(".webm"));
  if (vids[0]) await rename(path.join(rec, vids[0]), path.join(outDir, "badge.webm"));
}
