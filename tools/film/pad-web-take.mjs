// MIT · Copyright (c) 2026 Nivesh Gajengi
/** FILM TAKE: the web pad (XOR Live /pad, the xorrpad's own voice agent with no wallet) in installed Chrome at
 * 1920 × 1080. Each question is typed into the pad's ask box on screen; the page answers with the desk's tools, shows
 * every tool call, and plays the answer in Aura's voice. Questions (in order):
 *   "What's XOR's call right now, and why?" · "What's trending?" · "How has XOR been doing?" ·
 *   "Buy fifty dollars of <the top CoinGecko trending symbol>" (held for a spoken confirm) · "yes" (ends at "can't sign").
 * Every answer's audio is the page's own (/pad/api/speech/<id>), saved next to the video with the frame it started.
 * The hosted pad allows 5 questions a minute per visitor, so turns start at least 13 s apart.
 *
 *   node tools/film/pad-web-take.mjs <outDir> ["question" …]
 * Writes <outDir>/pad.webm, <outDir>/pad-marks.json and <outDir>/speech-<n>.mp3. */
import path from "node:path";
import { mkdir, writeFile, readdir, rename } from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(new URL("../../desk/package.json", import.meta.url));
const { chromium } = require("playwright");

const [outDir, ...given] = process.argv.slice(2);
if (!outDir) { console.error("usage: pad-web-take.mjs <outDir> [question …]"); process.exit(2); }
const BASE = (process.env.XOR_LIVE_URL || "https://xor-live.201-18-198-162.sslip.io").replace(/\/+$/, "");
let questions = given;
if (!questions.length) {
  const top = (await (await fetch(`${BASE}/api/trending`)).json()).pools?.[0];
  const sym = top?.name?.split(" / ")[0];
  if (!sym) { console.error("no trending pool from XOR Live"); process.exit(1); }
  questions = ["What's XOR's call right now, and why?", "What's trending?", "How has XOR been doing?", `Buy fifty dollars of ${sym}`, "yes"];
}
await mkdir(outDir, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", args: ["--autoplay-policy=no-user-gesture-required"] });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, recordVideo: { dir: path.join(outDir, ".rec-pad"), size: { width: 1920, height: 1080 } }, colorScheme: "dark" });
const t0 = Date.now(), marks = [];
const page = await ctx.newPage();
const mark = (event, extra = {}) => { const m = { t: +((Date.now() - t0) / 1000).toFixed(2), at: new Date().toISOString(), event, ...extra }; marks.push(m); console.log(`${m.t.toFixed(1).padStart(6)}s ${event} ${JSON.stringify(extra).slice(0, 300)}`); return m; };
const wait = ms => page.waitForTimeout(ms);
// When the page plays an answer, note the moment and its duration.
let playing = null;
await page.exposeFunction("__filmAudio", (kind, src, dur) => { if (kind === "play") playing = mark("audio: play", { src: src.replace(BASE, ""), dur }); else mark(`audio: ${kind}`, { src: src.replace(BASE, "") }); if (kind === "ended") playing = null; });
await page.addInitScript(() => {
  const p = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    const el = this;
    el.addEventListener("playing", () => window.__filmAudio("play", el.src, el.duration), { once: true });
    el.addEventListener("ended", () => window.__filmAudio("ended", el.src, el.duration), { once: true });
    return p.call(this);
  };
});
const answers = [];
page.on("response", async r => {
  const u = r.url();
  if (/\/pad\/api\/(ask|confirm)$/.test(u)) { try { const j = await r.json(); answers.push(j); mark("answer", { status: r.status(), text: j.text || j.error, tools: (j.tools || []).map(t => `${t.name} ${t.short}`), speechId: j.speechId, confirm: j.confirm || null }); } catch {} }
});
try {
  await page.goto(`${BASE}/pad`); await wait(4000); mark("page: web pad");
  let n = 0, lastAsk = 0;
  for (const q of questions) {
    const gap = Date.now() - lastAsk; if (lastAsk && gap < 13_000) await wait(13_000 - gap);
    await page.click("#askInput"); await page.keyboard.type(q, { delay: 55 }); await wait(400);
    const before = answers.length; lastAsk = Date.now();
    await page.keyboard.press("Enter"); mark("ask", { q });
    for (let i = 0; i < 400 && answers.length === before; i++) await wait(250);
    if (answers.length === before) throw new Error(`no answer to ${q}`);
    const a = answers.at(-1); n++;
    if (a.speechId) {
      for (let i = 0; i < 120 && !playing; i++) await wait(250); // Aura can take 10+ s to start a long answer
      for (let i = 0; i < 160 && playing; i++) await wait(250);
      const r = await fetch(`${BASE}/pad/api/speech/${encodeURIComponent(a.speechId)}`);
      if (r.ok) await writeFile(path.join(outDir, `speech-${n}.mp3`), Buffer.from(await r.arrayBuffer())); else mark("speech fetch failed", { status: r.status });
    }
    await wait(2500);
  }
  mark("end");
} catch (e) { mark("error", { error: e.message }); process.exitCode = 1; }
finally {
  await writeFile(path.join(outDir, "pad-marks.json"), JSON.stringify({ startedAt: new Date(t0).toISOString(), questions, marks }, null, 2));
  await ctx.close(); await browser.close();
  const rec = path.join(outDir, ".rec-pad"), vids = (await readdir(rec)).filter(f => f.endsWith(".webm"));
  if (vids[0]) await rename(path.join(rec, vids[0]), path.join(outDir, "pad.webm"));
}
