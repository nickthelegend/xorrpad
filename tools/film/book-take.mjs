// MIT · Copyright (c) 2026 Nivesh Gajengi
/** FILM TAKE: BOOK, live, on the film rig (tools/film/rig.mjs). Playwright (installed Chrome, 1440 × 900) records XOR
 * Desktop's Markets → Order book while the paired pad simulator presses BOOK (rig control :8797, part "book", filmed
 * through the firmware renderer). Every price is whatever Imperial's API and Phoenix returned from mainnet during the
 * take; the desk reads them read-only and nothing is signed.
 *
 *   node tools/film/book-take.mjs <outDir>
 * Writes <outDir>/desk.webm, <outDir>/marks.json (seconds from the video's start -> event, with the books read at each
 * mark) and <outDir>/pad/ (screen.mp4, earcons, manifest, stills). */
import path from "node:path";
import { mkdir, writeFile, readdir, rename } from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(new URL("../../desk/package.json", import.meta.url));
const { chromium } = require("playwright");

const [outDir] = process.argv.slice(2);
if (!outDir) { console.error("usage: book-take.mjs <outDir>"); process.exit(2); }
const TOKEN = process.env.PAD_TOKEN || "xorr-film", DESK = `http://127.0.0.1:8710/?token=${TOKEN}`;
const H = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };
await mkdir(outDir, { recursive: true });
const api = async p => (await fetch("http://127.0.0.1:8710" + p, { headers: H })).json();
const browser = await chromium.launch({ channel: "chrome", args: ["--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessSendPreflights,PrivateNetworkAccessRespectPreflightResults,BlockInsecurePrivateNetworkRequests"] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, recordVideo: { dir: path.join(outDir, ".rec"), size: { width: 1440, height: 900 } }, colorScheme: "dark" });
const page = await ctx.newPage();
const t0 = Date.now(), marks = [];
const mark = (event, extra = {}) => { const m = { t: +((Date.now() - t0) / 1000).toFixed(2), at: new Date().toISOString(), event, ...extra }; marks.push(m); console.log(`${m.t.toFixed(1).padStart(6)}s ${event} ${JSON.stringify(extra).slice(0, 220)}`); };
const wait = ms => page.waitForTimeout(ms);
async function glide(selector, offset = 24, ms = 1100) {
  await page.evaluate(async ({ selector, offset, ms }) => {
    const el = document.querySelector(selector); if (!el) return;
    const from = scrollY, to = Math.max(0, el.getBoundingClientRect().top + scrollY - offset), s = performance.now();
    await new Promise(res => { const step = now => { const p = Math.min(1, (now - s) / ms), e = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2; scrollTo(0, from + (to - from) * e); p < 1 ? requestAnimationFrame(step) : res(); }; requestAnimationFrame(step); });
  }, { selector, offset, ms });
}
const venue = async label => { await page.getByRole("group", { name: "Venue" }).getByRole("button", { name: label, exact: true }).click(); };
try {
  await page.goto(DESK + "#markets"); await page.waitForSelector(".product-pills"); await wait(1500);
  await page.getByRole("button", { name: "Order book", exact: true }).click();
  await page.waitForSelector(".ob-compare li"); await wait(2000); await glide(".ob-venues"); await wait(1500);
  mark("desk: Order book, every venue", { compare: await api("/books/compare?market=SOL").catch(e => ({ error: e.message })) });
  // The pad presses BOOK; the rig films its screen.
  const padDone = fetch("http://127.0.0.1:8797/pad", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ part: "book", out: path.resolve(outDir, "pad") }) })
    .then(r => r.json()).then(j => { mark("pad: take finished", { steps: j.steps?.map(s => ({ key: s.key, answer: s.answer })) ?? null }); return j; }, e => { mark("pad: take failed", { error: e.message }); return null; });
  mark("pad: BOOK pressed");
  await venue("Imperial"); await page.waitForSelector(".ob-book"); await wait(2500);
  mark("desk: Imperial SOL book", { book: await api("/books/l2?venue=imperial&market=SOL&depth=3").catch(e => ({ error: e.message })) });
  await wait(6000);
  // The ticket builds Imperial's documented order body from the live mark (placing is refused without the mainnet flag).
  await glide(".ob-trade", 24); await wait(4500); mark("desk: Imperial book and ticket");
  await glide(".ob-venues"); await wait(1500);
  await venue("Phoenix"); await page.waitForSelector(".ob-book"); await wait(6000);
  mark("desk: Phoenix SOL book", { book: await api("/books/l2?venue=phoenix&market=SOL&depth=3").catch(e => ({ error: e.message })) });
  for (const v of ["Orca", "Raydium CLMM", "Meteora DLMM"]) { await venue(v); await page.waitForSelector(".ob-book", { timeout: 20000 }).catch(() => {}); await wait(4000); mark(`desk: ${v} ladder`); }
  await venue("Imperial"); await wait(3000);
  const pad = await padDone;
  await writeFile(path.join(outDir, "pad-result.json"), JSON.stringify(pad, null, 2));
  await wait(1500); mark("end");
} finally {
  await writeFile(path.join(outDir, "marks.json"), JSON.stringify({ startedAt: new Date(t0).toISOString(), marks }, null, 2));
  await ctx.close(); await browser.close();
  const rec = path.join(outDir, ".rec"), vids = (await readdir(rec)).filter(f => f.endsWith(".webm"));
  for (const [i, v] of vids.entries()) await rename(path.join(rec, v), path.join(outDir, i === 0 ? "desk.webm" : `page-${i}.webm`));
}
