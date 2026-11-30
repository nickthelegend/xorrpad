// MIT · Copyright (c) 2026 Nivesh Gajengi
/** FILM TAKES: one live take per beat, recorded by Playwright (headless Chromium, 1440 × 900 video) against
 * the film rig's desk (tools/film/rig.mjs) on the local fork, with Claude Haiku answering in the Autopilot.
 * Every message is typed on screen; every result is whatever the desk, the chain and Haiku returned.
 * Explorer pages are Solana Explorer on the fork's custom RPC (http://127.0.0.1:8930, no credentials).
 *
 *   node --env-file=.env tools/film/takes.mjs <take> <outDir>
 *   takes: chat | venues | rules | hire | pmamm | killed | landing
 *
 * Writes <outDir>/<take>-<n>.webm and <take>-<n>.json (marks: seconds from the video's start -> event). */
import path from "node:path";
import { mkdir, writeFile, rename, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(new URL("../../desk/package.json", import.meta.url));
const { chromium } = require("playwright");

const [take, outDir] = process.argv.slice(2);
if (!take || !outDir) { console.error("usage: takes.mjs <take> <outDir>"); process.exit(2); }
const DESK = `http://127.0.0.1:8710/?token=${process.env.PAD_TOKEN || "xorr-film"}`;
const CTL = "http://127.0.0.1:8797";
await mkdir(outDir, { recursive: true });
const n = (await readdir(outDir)).filter(f => f.startsWith(take + "-") && f.endsWith(".webm")).length + 1;
const tmp = path.join(outDir, `.rec-${take}-${n}`);

const browser = await chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessSendPreflights,PrivateNetworkAccessRespectPreflightResults,BlockInsecurePrivateNetworkRequests"] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, recordVideo: { dir: tmp, size: { width: 1440, height: 900 } }, colorScheme: "dark" });
const page = await ctx.newPage();
const t0 = Date.now(), marks = [], log = { take, n, startedAt: new Date(t0).toISOString(), marks };
const mark = (event, extra = {}) => { const m = { t: +((Date.now() - t0) / 1000).toFixed(2), event, ...extra }; marks.push(m); console.log(`  ${m.t.toFixed(1).padStart(6)}s ${event}${Object.keys(extra).length ? " " + JSON.stringify(extra).slice(0, 300) : ""}`); };
const wait = ms => page.waitForTimeout(ms);
const H = { authorization: `Bearer ${process.env.PAD_TOKEN || "xorr-film"}`, "content-type": "application/json" };
const desk = async p => (await fetch("http://127.0.0.1:8710" + p, { headers: H })).json();

/** Scroll smoothly so a selector's box sits near the top (no jump cuts inside a take). */
async function glide(selector, offset = 110, ms = 900) {
  await page.evaluate(async ({ selector, offset, ms }) => {
    const el = document.querySelector(selector); if (!el) return;
    const from = scrollY, to = Math.max(0, el.getBoundingClientRect().top + scrollY - offset), t0 = performance.now();
    await new Promise(res => { const step = now => { const p = Math.min(1, (now - t0) / ms), e = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2; scrollTo(0, from + (to - from) * e); p < 1 ? requestAnimationFrame(step) : res(); }; requestAnimationFrame(step); });
  }, { selector, offset, ms });
}
async function glideBy(dy, ms = 1200) {
  await page.evaluate(async ({ dy, ms }) => {
    const from = scrollY, to = Math.max(0, Math.min(document.documentElement.scrollHeight - innerHeight, from + dy)), t0 = performance.now();
    await new Promise(res => { const step = now => { const p = Math.min(1, (now - t0) / ms), e = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2; scrollTo(0, from + (to - from) * e); p < 1 ? requestAnimationFrame(step) : res(); }; requestAnimationFrame(step); });
  }, { dy, ms });
}
/** Type a message into the Autopilot on screen, send it, and wait for Haiku's answer to land in the thread. */
async function say(text) {
  const input = page.locator(".ap-input input");
  await input.click(); mark("type", { text });
  await input.pressSequentially(text, { delay: 38 });
  await wait(350);
  await page.keyboard.press("Enter"); mark("send");
  await page.waitForFunction(text => {
    const msgs = [...document.querySelectorAll(".ap-msg")], i = msgs.findLastIndex(m => m.classList.contains("owner") && m.innerText.trim() === text);
    return i >= 0 && msgs.slice(i + 1).some(m => m.classList.contains("agent") && m.querySelector("p")) && !document.querySelector(".ap-input input")?.disabled;
  }, text, { timeout: 120000 });
  mark("answer", await page.evaluate(text => {
    const msgs = [...document.querySelectorAll(".ap-msg")], after = msgs.slice(msgs.findLastIndex(m => m.classList.contains("owner") && m.innerText.trim() === text) + 1);
    return { chips: after.flatMap(m => [...m.querySelectorAll(".ap-tool")].map(c => c.innerText)), text: after.flatMap(m => [...m.querySelectorAll("p")].map(p => p.innerText)).join(" ") };
  }, text));
}
async function explorer(url, { logs = false, label, logRe = "AnchorError" } = {}) {
  mark("explorer", { label, url });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("text=Summary", { timeout: 60000 }).catch(() => {});
  await page.waitForFunction(() => /Finalized|Confirmed|Error|Success|Token Account|Mint/.test(document.body.innerText), null, { timeout: 60000 }).catch(() => {});
  await wait(2500); mark("explorer-loaded", { label });
  if (logs) {
    // The program's own log line (Programs & Logs), glided to the middle of the screen.
    await page.waitForFunction(re => [...document.querySelectorAll("span")].some(e => new RegExp(re).test(e.textContent)), logRe, { timeout: 30000 }).catch(() => {});
    const y = await page.evaluate(re => { const e = [...document.querySelectorAll("span")].find(e => e.children.length === 0 && new RegExp(re).test(e.textContent)); return e ? e.getBoundingClientRect().top + scrollY : null; }, logRe);
    if (y != null) { await glideBy(y - 560, 2600); mark("explorer-logs", { label }); await wait(5000); } else mark("no-logs", { label });
  }
}

try {
  if (take === "landing") {
    await page.goto("http://127.0.0.1:8717/", { waitUntil: "networkidle" }).catch(() => {});
    await wait(1500); mark("landing");
    await wait(3500); mark("landing-scroll");
    for (let i = 0; i < 3; i++) { await glideBy(620, 2200); await wait(500); }
    mark("landing-end"); await wait(800);
  }

  if (take === "chat") {
    await page.goto(DESK + "#autopilot", { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".ap-market", { timeout: 60000 }); await wait(1500); mark("autopilot");
    // The grant: BONK on Meteora and the pm-AMM "SOL above 80 in 1h" market, $3 a trade, $12 in all, 1 hour.
    await page.locator(".ap-market", { hasText: "Bonk" }).click(); await wait(500);
    await page.locator(".ap-market", { hasText: "SOL above 80" }).click(); await wait(500);
    await page.locator("input[name=total]").fill(""); await page.locator("input[name=total]").pressSequentially("12", { delay: 90 }); await wait(500);
    await page.getByRole("button", { name: /Sign on pad/ }).click(); mark("sign-on-pad");
    await page.waitForSelector("text=Live on chain", { timeout: 90000 }); mark("grant-live"); await wait(1200);
    const { pythPrice } = await import("../../desk/main/pyth.mjs");
    const sol = (await pythPrice("SOL")).price, level = (Math.ceil(sol * 1.01 * 100) / 100).toFixed(2);
    mark("sol", { price: sol, level });
    await say(`Buy $2 of BONK, and tell me when SOL goes above ${level}.`);
    await wait(3500);
    const href = await page.locator(".ap-thread a.ap-result.ok").last().getAttribute("href").catch(() => null);
    if (href) await explorer(href, { label: "bonk buy" }); else mark("no-fill-link");
    await glideBy(500, 1800); await wait(1500);
  }

  if (take === "venues") {
    await page.goto(DESK + "#markets", { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".venue-strip .status-dot", { timeout: 90000 }).catch(() => {});
    await wait(2500); mark("markets", { venues: await page.locator(".venue-strip span").allInnerTexts() });
    await page.getByRole("button", { name: "Perpetuals" }).click(); await wait(3500); mark("perps");
    await page.getByRole("button", { name: "Order book" }).click(); await wait(1500);
    await glide(".markets-page section.surface:nth-of-type(2), .phoenix-book, [aria-label*=book i]", 120, 1000); await wait(4000); mark("book");
    await page.goto(DESK + "#autopilot", { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".ap-input input", { timeout: 60000 }); await wait(1500); mark("autopilot");
    // A 1x perp on the fork becomes a Phoenix proposal that first needs a registered Phoenix trader (a real, but
    // setup-only, answer); the film asks for the over-cap 5x, which the grant refuses before anything is signed.
    if (process.env.FILM_ASK_1X) { await say("Long SOL $2 at 1x."); await wait(3000); }
    await say("Long SOL $2 at 5x.");
    await wait(4000);
  }

  if (take === "rules") {
    await page.goto(DESK + "#autopilot", { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".ap-input input", { timeout: 60000 }); await wait(1500); mark("autopilot");
    await say("Buy the dip on BONK: at or below $0.0000025, buy $2, once. Sell the high above $0.000004.");
    await wait(2000);
    await say("Add a second dip rule at the same level that buys $4 worth, once.");
    await wait(1500);
    await glide("[aria-label='Alerts and rules']", 100, 1400); mark("board");
    await page.waitForFunction(() => { const t = document.querySelector("[aria-label='Alerts and rules']")?.innerText || ""; return /PerTradeCapExceeded/.test(t) && /Filled/.test(t); }, null, { timeout: 90000 });
    mark("fired", { rows: await page.locator("[aria-label='Alerts and rules'] li").allInnerTexts() });
    await wait(4000);
    const b = await desk("/autopilot/desk"), refused = b.rules.flatMap(r => r.fires).find(f => !f.ok && /PerTradeCapExceeded/.test(f.refused || ""));
    if (refused) await explorer(refused.explorer, { logs: true, label: "refused $4 dip" });
  }

  if (take === "hire") {
    await page.goto(DESK + "#autopilot", { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".ap-input input", { timeout: 60000 }); await wait(1200);
    await glide("[aria-label='Strategy market']", 100, 10); await wait(2500); mark("market");
    await glide(".ap-chat", 100, 1200); await wait(500);
    await say("Hire Momo's SOL accumulate strategy, max $0.10, no cooldown. Put the hire on a bot called follower that buys $1 of BONK per paid signal.");
    await wait(2500);
    await glide("[aria-label='Bots']", 100, 1400); mark("board");
    await page.waitForFunction(() => (document.querySelector("[aria-label='Strategy market']")?.innerText.match(/Local fork/g) || []).length >= 2, null, { timeout: 120000 });
    mark("paid", { market: await page.locator("[aria-label='Strategy market']").innerText(), bots: await page.locator("[aria-label='Bots']").innerText() });
    await wait(4500);
    const info = await (await fetch(CTL + "/info")).json(), b = await desk("/autopilot/desk");
    const pay = b.payments.find(p => p.ok);
    if (pay) await explorer(pay.explorer, { label: "payment to Momo" });
    // Momo's USDC token account itself: its balance is the number to read.
    const { getAssociatedTokenAddressSync } = require("@solana/spl-token"), { PublicKey } = require("@solana/web3.js");
    const ata = getAssociatedTokenAddressSync(new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"), new PublicKey(info.momo), true).toBase58();
    await explorer(`https://explorer.solana.com/address/${ata}?cluster=custom&customUrl=${encodeURIComponent(info.rpc)}`, { label: "Momo's USDC account" });
    await wait(3000);
  }

  if (take === "pmamm") {
    await page.goto(DESK + "#autopilot", { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".ap-input input", { timeout: 60000 }); await wait(1500); mark("autopilot");
    await say("Buy $2 of YES on SOL above 80 in 1h.");
    await wait(3000);
    const href = await page.locator(".ap-thread a.ap-result.ok").last().getAttribute("href").catch(() => null);
    if (href) await explorer(href, { label: "pm-AMM YES" }); else mark("no-fill-link");
    await glideBy(500, 1800); await wait(1500);
  }

  if (take === "phoenix") {
    // The Phoenix fork (tools/film/phoenix-take.sh): the Flight (builder code) open, as its explorer page on :8970.
    const { readFile } = await import("node:fs/promises");
    const proof = JSON.parse(await readFile(new URL("../../docs/proof/phoenix-fork.json", import.meta.url), "utf8"));
    const open = proof.steps.find(s => /opens SOL long through Flight/.test(s.step));
    mark("proof", { step: open.step, signature: open.signature, builderFees: proof.flight?.builderFees });
    await explorer(`https://explorer.solana.com/tx/${open.signature}?cluster=custom&customUrl=${encodeURIComponent("http://127.0.0.1:8970")}`, { logs: true, label: "phoenix flight open", logRe: process.env.FILM_LOG_RE || "[Bb]uilder|[Ff]ee" });
  }

  if (take === "momo") {
    // Momo's USDC token account on its own (a retake when the hire take's explorer step timed out).
    const info = await (await fetch(CTL + "/info")).json();
    const { getAssociatedTokenAddressSync } = require("@solana/spl-token"), { PublicKey } = require("@solana/web3.js");
    const ata = getAssociatedTokenAddressSync(new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"), new PublicKey(info.momo), true).toBase58();
    await explorer(`https://explorer.solana.com/address/${ata}?cluster=custom&customUrl=${encodeURIComponent(info.rpc)}`, { label: "Momo's USDC account" });
    await wait(3000);
  }

  if (take === "device") {
    await page.goto(DESK + "#device", { waitUntil: "domcontentloaded" });
    await wait(9000); mark("device");
    await glideBy(400, 2500); await wait(2500); await glideBy(-400, 2500); await wait(2000);
  }

  if (take === "killed") {
    await page.goto(DESK + "#autopilot", { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".ap-input input", { timeout: 60000 }); await wait(2500); mark("autopilot");
    await glide("[aria-label='Alerts and rules']", 100, 1600); await wait(3500); mark("rules", { text: await page.locator("[aria-label='Alerts and rules']").innerText() });
    await glide("[aria-label='Bots']", 100, 1400); await wait(3000); mark("bots", { text: await page.locator("[aria-label='Bots']").innerText() });
    await glide("[aria-label='Strategy market']", 100, 1400); await wait(3500); mark("market", { text: await page.locator("[aria-label='Strategy market']").innerText() });
  }
  mark("end");
} catch (e) {
  mark("error", { error: String(e.message || e).slice(0, 400) });
  await page.screenshot({ path: path.join(outDir, `${take}-${n}-error.png`) }).catch(() => {});
  process.exitCode = 1;
} finally {
  const video = page.video();
  await ctx.close(); await browser.close();
  if (video) await rename(await video.path(), path.join(outDir, `${take}-${n}.webm`));
  await writeFile(path.join(outDir, `${take}-${n}.json`), JSON.stringify(log, null, 2) + "\n");
  console.log(`take ${take}-${n} -> ${outDir}`);
}
