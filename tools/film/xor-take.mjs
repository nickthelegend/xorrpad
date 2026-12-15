// MIT · Copyright (c) 2026 Nivesh Gajengi
/** FILM TAKE: XOR Live's call, taken on the pad. The rig (tools/film/rig.mjs, local fork with the called pool dumped,
 * XOR_LIVE_URL set) runs XOR Desktop, which follows the hosted XOR agent. This take switches long-tail calls on, asks
 * the desk to take XOR Live's open call, and records the desk's Long tail tab (installed Chrome, 1440 × 900) while the
 * paired pad simulator waits for the call, shows it and holds ✓ (rig control :8797, part "xor"). The fill goes through
 * Jupiter v6 on the fork and the desk reports it back to XOR Live. Nothing is staged: the call, its reason and every
 * number are whatever CoinGecko, Claude, Solana and Jupiter returned.
 *
 *   node tools/film/xor-take.mjs <outDir>
 * Writes <outDir>/desk.webm, <outDir>/marks.json and <outDir>/pad/ (screen.mp4, earcons, manifest, stills). */
import path from "node:path";
import { mkdir, writeFile, readdir, rename } from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(new URL("../../desk/package.json", import.meta.url));
const { chromium } = require("playwright");

const [outDir] = process.argv.slice(2);
if (!outDir) { console.error("usage: xor-take.mjs <outDir>"); process.exit(2); }
const TOKEN = process.env.PAD_TOKEN || "xorr-film", DESK = `http://127.0.0.1:8710/?token=${TOKEN}`;
const H = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };
await mkdir(outDir, { recursive: true });
const api = async (p, body) => (await fetch("http://127.0.0.1:8710" + p, { method: body === undefined ? "GET" : "POST", headers: H, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })).json();

const st0 = await api("/longtail");
if (!st0.xorLive) { console.error("Setup required: start the rig with XOR_LIVE_URL (and XOR_FILL_TOKEN) so the desk follows XOR Live"); process.exit(1); }
await api("/longtail/enable", { maxUsd: 5 });

const browser = await chromium.launch({ channel: "chrome", args: ["--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessSendPreflights,PrivateNetworkAccessRespectPreflightResults,BlockInsecurePrivateNetworkRequests"] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, recordVideo: { dir: path.join(outDir, ".rec"), size: { width: 1440, height: 900 } }, colorScheme: "dark" });
const page = await ctx.newPage();
const t0 = Date.now(), marks = [];
const mark = (event, extra = {}) => { const m = { t: +((Date.now() - t0) / 1000).toFixed(2), at: new Date().toISOString(), event, ...extra }; marks.push(m); console.log(`${m.t.toFixed(1).padStart(6)}s ${event} ${JSON.stringify(extra).slice(0, 200)}`); };
const wait = ms => page.waitForTimeout(ms);
async function glide(selector, offset = 90, ms = 1100) {
  await page.evaluate(async ({ selector, offset, ms }) => {
    const el = document.querySelector(selector); if (!el) return;
    const from = scrollY, to = Math.max(0, el.getBoundingClientRect().top + scrollY - offset), s = performance.now();
    await new Promise(res => { const step = now => { const p = Math.min(1, (now - s) / ms), e = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2; scrollTo(0, from + (to - from) * e); p < 1 ? requestAnimationFrame(step) : res(); }; requestAnimationFrame(step); });
  }, { selector, offset, ms });
}
try {
  await page.goto(DESK + "#longtail"); await page.waitForSelector(".lt-run"); mark("desk: Long tail tab"); await wait(2500);
  const padDone = fetch("http://127.0.0.1:8797/pad", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ part: "xor", out: path.resolve(outDir, "pad") }) })
    .then(r => r.json()).then(j => { mark("pad: take finished", { steps: j.steps?.length ?? null, error: j.error ?? null }); return j; }, e => { mark("pad: take failed", { error: e.message }); return null; });
  await wait(3500);
  const took = await api("/longtail/xor", {}); mark("desk: take XOR Live's open call", took);
  let st;
  for (let i = 0; i < 60; i++) { st = await api("/longtail"); if (st.calls?.[0]?.xorLive) break; await wait(1000); }
  mark("desk: XOR Live's call on the pad", { call: st.calls?.[0] ?? null, xorLive: st.xorLive });
  await glide(".lt-pick", 160); await wait(5000);
  await glide(".lt-deep"); await wait(4500); mark("desk: the scan record XOR sent");
  await glide(".lt-calls", 120);
  const pad = await padDone;
  let call = null;
  for (let i = 0; i < 40; i++) { const s = await api("/longtail"); call = s.calls?.[0]; if (call && call.state !== "awaiting") break; await wait(1000); }
  mark("desk: call outcome", { call });
  await glide(".lt-calls", 120); await wait(5000);
  if (call?.explorer) {
    await page.click(".lt-calls a"); mark("desk: open the fill on Solana Explorer");
    const ex = await ctx.waitForEvent("page", { timeout: 15000 }).catch(() => null);
    if (ex) { await ex.waitForLoadState("domcontentloaded"); await ex.waitForTimeout(9000); mark("explorer: tx loaded"); await ex.mouse.wheel(0, 900); await ex.waitForTimeout(6000); await ex.mouse.wheel(0, 1400); await ex.waitForTimeout(6000); mark("explorer: done"); }
  }
  await wait(2000); mark("end", { xorLive: (await api("/longtail")).xorLive });
  await writeFile(path.join(outDir, "pad-result.json"), JSON.stringify(pad, null, 2));
} finally {
  await writeFile(path.join(outDir, "marks.json"), JSON.stringify({ startedAt: new Date(t0).toISOString(), marks }, null, 2));
  await ctx.close(); await browser.close();
  const rec = path.join(outDir, ".rec"), vids = (await readdir(rec)).filter(f => f.endsWith(".webm"));
  for (const [i, v] of vids.entries()) await rename(path.join(rec, v), path.join(outDir, i === 0 ? "desk.webm" : `page-${i}.webm`));
}
