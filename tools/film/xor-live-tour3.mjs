// MIT · Copyright (c) 2026 Nivesh Gajengi
/** FILM TAKE (cut 3): the hosted XOR Live page in installed Chrome at 1920 × 1080, slower and centred on what XOR decides:
 *   1. the top: XOR's call box (its call, or its last pass and why) and "Hear XOR": the decision spoken by the page's own
 *      /api/voice (Deepgram Aura), saved next to the video so the cut can lay it where the page played it;
 *   2. the pools it watches, each with its CoinGecko WebSocket tape, the survivor marked;
 *   3. the ledger line ("Since … UTC: N decisions, P passes, C calls") and the newest decisions with every tool call;
 *   4. positions (sim / fork labels) and the scan funnel.
 *
 *   node tools/film/xor-live-tour3.mjs <outDir>
 * Writes <outDir>/tour.webm, <outDir>/tour-marks.json and <outDir>/voice-<id>.mp3 for each "Hear XOR" played. */
import path from "node:path";
import { mkdir, writeFile, readdir, rename } from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(new URL("../../desk/package.json", import.meta.url));
const { chromium } = require("playwright");

const [outDir] = process.argv.slice(2);
if (!outDir) { console.error("usage: xor-live-tour3.mjs <outDir>"); process.exit(2); }
const URL_ = (process.env.XOR_LIVE_URL || "https://xor-live.201-18-198-162.sslip.io").replace(/\/+$/, "");
await mkdir(outDir, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", args: ["--autoplay-policy=no-user-gesture-required"] });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, recordVideo: { dir: path.join(outDir, ".rec-tour"), size: { width: 1920, height: 1080 } }, colorScheme: "dark" });
const t0 = Date.now(), marks = [];
const page = await ctx.newPage();
const mark = (event, extra = {}) => { const m = { t: +((Date.now() - t0) / 1000).toFixed(2), at: new Date().toISOString(), event, ...extra }; marks.push(m); console.log(`${m.t.toFixed(1).padStart(6)}s ${event} ${JSON.stringify(extra).slice(0, 240)}`); };
const wait = ms => page.waitForTimeout(ms);
page.on("request", r => { if (r.url().includes("/api/voice/")) mark("audio: Hear XOR requested", { url: r.url().replace(URL_, "") }); });
async function glide(selector, offset = 80, ms = 1600) {
  await page.evaluate(async ({ selector, offset, ms }) => {
    const el = document.querySelector(selector); if (!el) return;
    const from = scrollY, to = Math.max(0, el.getBoundingClientRect().top + scrollY - offset), s = performance.now();
    await new Promise(res => { const step = now => { const p = Math.min(1, (now - s) / ms), e = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2; scrollTo(0, from + (to - from) * e); p < 1 ? requestAnimationFrame(step) : res(); }; requestAnimationFrame(step); });
  }, { selector, offset, ms });
}
const text = sel => page.evaluate(s => document.querySelector(s)?.innerText?.trim().replace(/\s+/g, " ").slice(0, 600) || "", sel);
try {
  await page.goto(URL_); await wait(1200); mark("page: top", { pill: await text("#streamText"), call: await text("#callBox") });
  await wait(9000);
  const hear = page.locator("button", { hasText: "Hear XOR" }).first();
  if (await hear.count()) {
    const onclick = (await hear.getAttribute("onclick")) || ""; const id = onclick.match(/play\('([^']+)'\)/)?.[1];
    await hear.click(); mark("click: Hear XOR", { id, label: (await hear.innerText()).trim() });
    if (id) { const r = await fetch(`${URL_}/api/voice/${encodeURIComponent(id)}`); if (r.ok) await writeFile(path.join(outDir, `voice-${id}.mp3`), Buffer.from(await r.arrayBuffer())); }
    await wait(13000);
  }
  await glide("#pools", 150); mark("page: pools on CoinGecko's live stream", { note: await text("#poolNote") }); await wait(11000);
  await glide("#ledger", 120); mark("page: ledger and decisions", { ledger: await text("#ledger"), first: await text("#runs > *:first-child") }); await wait(11000);
  await page.evaluate(() => window.scrollBy({ top: 420, behavior: "smooth" })); await wait(8000); mark("page: older decisions");
  await glide("#pos", 200); mark("page: positions and funnel", { pos: await text("#pos"), funnel: await text("#funnel"), rejects: await text("#rejects") }); await wait(9000);
  await glide("body", 0, 1800); await wait(4000); mark("end", { pill: await text("#streamText") });
} catch (e) { mark("error", { error: e.message }); process.exitCode = 1; }
finally {
  await writeFile(path.join(outDir, "tour-marks.json"), JSON.stringify({ startedAt: new Date(t0).toISOString(), marks }, null, 2));
  await ctx.close(); await browser.close();
  const rec = path.join(outDir, ".rec-tour"), vids = (await readdir(rec)).filter(f => f.endsWith(".webm"));
  if (vids[0]) await rename(path.join(rec, vids[0]), path.join(outDir, "tour.webm"));
}
