// MIT · Copyright (c) 2026 Nivesh Gajengi
/** FILM TAKE: the hosted XOR Live page, toured live in installed Chrome at 1920 × 1080: XOR's call or last pass, the
 * pools it watches with their CoinGecko live tape, its decisions with every tool call, and one typed question to Ask
 * XOR. The answer's audio is the page's own: the same text through /api/speak (Deepgram Aura), saved next to the video
 * so the cut can lay it where the page played it.
 *
 *   node tools/film/xor-live-tour.mjs <outDir> ["question"]
 * Writes <outDir>/tour.webm, <outDir>/tour-marks.json and <outDir>/ask-answer.mp3. */
import path from "node:path";
import { mkdir, writeFile, readdir, rename } from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(new URL("../../desk/package.json", import.meta.url));
const { chromium } = require("playwright");

const [outDir, question = "What are you watching right now, and why haven't you bought anything?"] = process.argv.slice(2);
if (!outDir) { console.error("usage: xor-live-tour.mjs <outDir> [question]"); process.exit(2); }
const URL_ = process.env.XOR_LIVE_URL || "https://xor-live.201-18-198-162.sslip.io";
await mkdir(outDir, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", args: ["--autoplay-policy=no-user-gesture-required"] });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, recordVideo: { dir: path.join(outDir, ".rec-tour"), size: { width: 1920, height: 1080 } }, colorScheme: "dark" });
const page = await ctx.newPage();
const t0 = Date.now(), marks = [];
const mark = (event, extra = {}) => { const m = { t: +((Date.now() - t0) / 1000).toFixed(2), at: new Date().toISOString(), event, ...extra }; marks.push(m); console.log(`${m.t.toFixed(1).padStart(6)}s ${event} ${JSON.stringify(extra).slice(0, 200)}`); };
const wait = ms => page.waitForTimeout(ms);
// Capture the answer audio the page fetches from /api/speak.
page.on("response", async r => { if (r.url().endsWith("/api/speak") && r.ok()) { await writeFile(path.join(outDir, "ask-answer.mp3"), await r.body()); mark("audio: XOR's spoken answer starts", { bytes: (await r.body()).length }); } });
async function glide(selector, offset = 80, ms = 1400) {
  await page.evaluate(async ({ selector, offset, ms }) => {
    const el = document.querySelector(selector); if (!el) return;
    const from = scrollY, to = Math.max(0, el.getBoundingClientRect().top + scrollY - offset), s = performance.now();
    await new Promise(res => { const step = now => { const p = Math.min(1, (now - s) / ms), e = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2; scrollTo(0, from + (to - from) * e); p < 1 ? requestAnimationFrame(step) : res(); }; requestAnimationFrame(step); });
  }, { selector, offset, ms });
}
try {
  await page.goto(URL_); await wait(9000); mark("page: XOR's call and the live tape");
  await glide("#pools", 120); await wait(9000); mark("page: pools on CoinGecko's live stream");
  await glide("#runs", 120); await wait(9000); mark("page: decisions with tool calls");
  await page.mouse.wheel(0, 500); await wait(6000);
  await glide("#funnel", 160); await wait(6000); mark("page: positions and scan funnel");
  await glide("#callBox", 100); await wait(1500);
  await page.click("#q"); await page.keyboard.type(question, { delay: 45 }); mark("ask: typed", { question });
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelectorAll("#askTools li").length > 0, null, { timeout: 90_000 }).catch(() => {});
  mark("ask: tool calls shown", { tools: await page.$$eval("#askTools li", l => l.map(x => x.textContent.trim().slice(0, 60))) });
  await wait(16000);
  mark("ask: answer", { answer: (await page.textContent("#answer"))?.trim().slice(0, 400) });
  await wait(3000); mark("end");
} catch (e) { mark("error", { error: e.message }); process.exitCode = 1; }
finally {
  await writeFile(path.join(outDir, "tour-marks.json"), JSON.stringify({ startedAt: new Date(t0).toISOString(), marks }, null, 2));
  await ctx.close(); await browser.close();
  const rec = path.join(outDir, ".rec-tour"), vids = (await readdir(rec)).filter(f => f.endsWith(".webm"));
  if (vids[0]) await rename(path.join(rec, vids[0]), path.join(outDir, "tour.webm"));
}
