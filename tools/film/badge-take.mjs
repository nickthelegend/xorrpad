// MIT · Copyright (c) 2026 Nivesh Gajengi
/** FILM TAKE: XOR Live's call, taken on the Breakpoint badge. Records the live badge simulator
 * (badge/server/test/sim/live.ts on :8824, which runs the badge app's own main.lua against the real badge server and
 * XOR Live) in installed Chrome at 1920 × 1080: it waits for XOR's call on the badge and for the local chain copy of
 * the call's live Jupiter route, presses SELECT (take the call) and SELECT (buy), lets the simulated phone wallet pay
 * the badge's Solana Pay QR, waits for "Filled", and goes back to the XOR tab to show the position. The buttons are
 * clicked on screen, so the presses are visible. Every number is whatever XOR Live, Jupiter and the chain returned.
 *
 *   node tools/film/badge-take.mjs <outDir> [maxWaitMin=180]
 * Writes <outDir>/badge.webm and <outDir>/badge-marks.json. */
import path from "node:path";
import { mkdir, writeFile, readdir, rename } from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(new URL("../../desk/package.json", import.meta.url));
const { chromium } = require("playwright");

const [outDir, maxWaitMin = "180"] = process.argv.slice(2);
if (!outDir) { console.error("usage: badge-take.mjs <outDir> [maxWaitMin]"); process.exit(2); }
const SIM = process.env.BADGE_SIM || "http://127.0.0.1:8824";
const state = async () => (await fetch(`${SIM}/state`)).json();
const texts = s => s.screen.objs.filter(o => o.k === "label" && o.t).map(o => o.t);
const has = (s, re) => texts(s).some(t => re.test(t));

// Wait (unrecorded) for a call on the badge and its chain copy; then record.
const until = Date.now() + Number(maxWaitMin) * 60_000;
for (;;) {
  const s = await state();
  if (has(s, /^BUY \$/) && s.chain.state === "ready") break;
  if (s.chain.state === "failed") { console.error(`chain copy failed: ${s.chain.error}`); process.exit(1); }
  if (Date.now() > until) { console.error("no XOR call reached the badge in time"); process.exit(1); }
  await new Promise(r => setTimeout(r, 3000));
}

await mkdir(outDir, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, recordVideo: { dir: path.join(outDir, ".rec-badge"), size: { width: 1920, height: 1080 } }, colorScheme: "dark" });
const page = await ctx.newPage();
const t0 = Date.now(), marks = [];
const mark = (event, extra = {}) => { const m = { t: +((Date.now() - t0) / 1000).toFixed(2), at: new Date().toISOString(), event, ...extra }; marks.push(m); console.log(`${m.t.toFixed(1).padStart(6)}s ${event} ${JSON.stringify(extra).slice(0, 200)}`); };
const wait = ms => page.waitForTimeout(ms);
const press = async k => { await page.click(`[data-k="${k}"]`); mark(`press ${k}`); };
async function see(re, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const s = await state(); if (texts(s).some(t => re.test(t))) return s; await wait(500); }
  throw new Error(`badge never showed ${re}; screen: ${JSON.stringify(texts(await state()))}`);
}
try {
  await page.goto(SIM); await wait(1500);
  let s = await state(); mark("badge: XOR's call", { screen: texts(s) });
  await wait(7000);
  await press("select"); await see(/^Buy /, 8000); await wait(3500);
  await press("select");
  for (let i = 0; i < 40 && !(s = await state()).qr; i++) await wait(500);
  if (!s.qr) throw new Error("no Solana Pay QR on the badge");
  mark("badge: Solana Pay QR", { link: s.link }); await wait(5000);
  await page.click("#pay"); mark("wallet: approve and sign");
  s = await see(/^Filled|^\+[\d.]+ /, 90_000); mark("badge: filled", { screen: texts(s), sig: (await state()).lastSig }); await wait(6000);
  await press("select");
  s = await see(/^HOLD \$\d+ |  pos [+-?]/, 30_000); mark("badge: position on the XOR tab", { screen: texts(s) }); await wait(8000);
  mark("end");
} catch (e) { mark("error", { error: e.message }); process.exitCode = 1; }
finally {
  await writeFile(path.join(outDir, "badge-marks.json"), JSON.stringify({ startedAt: new Date(t0).toISOString(), marks }, null, 2));
  await ctx.close(); await browser.close();
  const rec = path.join(outDir, ".rec-badge"), vids = (await readdir(rec)).filter(f => f.endsWith(".webm"));
  if (vids[0]) await rename(path.join(rec, vids[0]), path.join(outDir, "badge.webm"));
}
