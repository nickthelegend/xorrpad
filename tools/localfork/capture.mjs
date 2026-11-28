// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Captures XOR Desktop screens from the running local-fork demo desk (tools/localfork/demo.mjs) at
 * 1440 and 375 px: node tools/localfork/capture.mjs [hash ...]. Real application captures only. */
import { createRequire } from "node:module";
import { mkdir, unlink } from "node:fs/promises";
import { execFileSync } from "node:child_process";
const require = createRequire(new URL("../../desk/package.json", import.meta.url));
const { chromium } = require("playwright");
const token = process.env.PAD_TOKEN || "xorr-localfork-demo", origin = process.env.DESK || "http://127.0.0.1:8710";
const hashes = process.argv.slice(2).length ? process.argv.slice(2) : ["autopilot", "device", "markets", "agent", "activity"];
const out = new URL("../../docs/screens/autopilot/", import.meta.url);
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
try {
  for (const [w, h] of [[1440, 900], [375, 812]]) {
    const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: w < 500 ? 2 : 1 });
    for (const hash of hashes) {
      await page.goto(`${origin}/?token=${token}#${hash}`, { waitUntil: "networkidle" }).catch(() => {});
      await page.waitForTimeout(3500);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      const file = new URL(`${hash}-${w}.png`, out);
      await page.screenshot({ path: file.pathname.replaceAll("%20", " "), fullPage: true });
      console.log(`${hash} @${w}: ${overflow > 0 ? `OVERFLOW ${overflow}px` : "no horizontal overflow"}`);
    }
    await page.close();
  }
  // The landing's Autopilot figure: the 1440 viewport (not full page), as webp.
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(`${origin}/?token=${token}#autopilot`, { waitUntil: "networkidle" }).catch(() => {});
  await page.waitForTimeout(3500);
  const png = new URL("../../site/public/assets/desk-autopilot.png", import.meta.url).pathname.replaceAll("%20", " ");
  await page.screenshot({ path: png });
  execFileSync("cwebp", ["-quiet", "-q", "82", png, "-o", png.replace(/\.png$/, ".webp")]);
  await unlink(png);
  console.log("site/public/assets/desk-autopilot.webp written");
} finally { await browser.close(); }
