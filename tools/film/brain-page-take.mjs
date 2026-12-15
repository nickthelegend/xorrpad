// MIT · Copyright (c) 2026 Nivesh Gajengi
/** FILM: the hosted XORR pad brain's public page (https://xorrpad.201-18-198-162.sslip.io), recorded live in Chrome at
 * 1920x1080: the brain's status and connected desks, then a command typed into "Try what the pad hears" and the real
 * intents and timings that come back. Nothing is staged; the page calls the deployed brain.
 *   node tools/film/brain-page-take.mjs <outDir> ["command text"] */
import path from "node:path";
import { mkdir, readdir, rename, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(new URL("../../desk/package.json", import.meta.url));
const { chromium } = require("playwright");
const outDir = path.resolve(process.argv[2] || "brain-page-take"), cmd = process.argv[3] || "Long SOL, twenty dollars, five x";
const URL_ = process.env.BRAIN_PAGE || "https://xorrpad.201-18-198-162.sslip.io/";
await mkdir(outDir, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, colorScheme: "dark",
  recordVideo: { dir: path.join(outDir, ".rec"), size: { width: 1920, height: 1080 } } });
const page = await ctx.newPage(); const t0 = Date.now(); const marks = []; const mark = m => marks.push({ t: (Date.now() - t0) / 1000, m });
await page.goto(URL_, { waitUntil: "load" });
await page.addStyleTag({ content: "html{zoom:1.5}" }); mark("page loaded");   // film legibility: the page at 150%
await page.waitForTimeout(3500);
await page.locator("#try").scrollIntoViewIfNeeded(); await page.evaluate(() => window.scrollBy({ top: -40, behavior: "instant" })); mark("try section");
await page.waitForTimeout(1200);
await page.locator("#q").click(); await page.locator("#q").fill("");
await page.locator("#q").pressSequentially(cmd, { delay: 55 }); mark("typed");
const resp = page.waitForResponse(r => r.url().endsWith("/v1/try"));
await page.waitForTimeout(400); await page.locator('#say button[type="submit"]').click(); mark("sent");
const r = await resp; const body = await r.json().catch(() => null); mark("intents back");
await page.waitForTimeout(4500);
await page.locator("#calls").scrollIntoViewIfNeeded(); mark("calls"); await page.waitForTimeout(4000);
const stats = await page.evaluate(() => ({ desks: document.getElementById("desks")?.textContent, health: document.getElementById("htxt")?.textContent }));
await ctx.close(); await browser.close();
const vid = (await readdir(path.join(outDir, ".rec"))).find(f => f.endsWith(".webm"));
await rename(path.join(outDir, ".rec", vid), path.join(outDir, "brain-page.webm"));
await writeFile(path.join(outDir, "brain-page.json"), JSON.stringify({ url: URL_, command: cmd, response: body, stats, marks, at: new Date(t0).toISOString() }, null, 2));
console.log(JSON.stringify({ stats, intents: body?.intents, timings: body?.timings, marks }));
