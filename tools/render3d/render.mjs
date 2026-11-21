/** Deterministic true renders of the supplied parametric CAD, never generated product geometry. */
import { createServer } from "node:http";
import { readFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { resolve, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { captureScreen } from "./capture-screen.mjs";
import { chromium } from "playwright";
const here = fileURLToPath(new URL(".", import.meta.url)),
  repo = resolve(here, "../.."),
  out = resolve(repo, "desk/app/public/media/pad");
await mkdir(out, { recursive: true });
const frames = await mkdtemp(resolve(repo, "exports/turntable-"));
let browser;
// --keep-screen re-renders the model around the committed screen snapshot instead of capturing a new quote.
const snapshot = process.argv.includes("--keep-screen")
  ? JSON.parse(await readFile(resolve(out, "SCREEN-SNAPSHOT.json"), "utf8"))
  : await captureScreen();
await writeFile(
  resolve(out, "SCREEN-SNAPSHOT.json"),
  JSON.stringify(snapshot, null, 2) + "\n",
);
const server = createServer(async (req, res) => {
  try {
    const p = new URL(req.url, "http://localhost").pathname;
    if (p === "/screen-snapshot.json") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify(snapshot));
    }
    let base = resolve(here),
      name = p.slice(1) || "index.html";
    if (p.startsWith("/vendor/")) {
      base = resolve(here, "node_modules");
      name = p.slice(8);
    } else if (p.startsWith("/shared/")) {
      base = resolve(repo, "desk/app/src/three");
      name = p.slice(8);
    } else if (p.startsWith("/models/") || p.startsWith("/firmware-screen"))
      base = resolve(repo, "desk/app/public");
    const file = resolve(base, name);
    if (!file.startsWith(base + "/")) throw Error("path");
    const b = await readFile(file);
    res.writeHead(200, {
      "content-type":
        {
          ".mjs": "text/javascript",
          ".js": "text/javascript",
          ".html": "text/html",
          ".glb": "model/gltf-binary",
          ".wasm": "application/wasm",
        }[extname(file)] || "application/octet-stream",
    });
    res.end(b);
  } catch (e) {
    res.writeHead(404);
    res.end("Not found");
  }
});
try {
  await new Promise((r, j) => {
    server.once("error", j);
    server.listen(8724, "127.0.0.1", r);
  });
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({
    viewport: { width: 2400, height: 1800 },
    reducedMotion: "reduce",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("http://127.0.0.1:8724");
  await page.waitForFunction(() => !!window.ready);
  const info = await page.evaluate(() => window.ready);
  const framing = [];
  for (const [file, view, dark, offline = false] of [
    ["hero-34.png", "hero", false],
    ["hero-34-dark.png", "hero", true],
    ["top.png", "top", false],
    ["side.png", "side", false],
    ["exploded.png", "exploded", false],
    ["offline.png", "hero", true, true],
  ]) {
    const frame = await page.evaluate((o) => window.renderFrame(o), {
      view,
      dark,
      offline,
    });
    framing.push({ file, ...frame });
    if (file === "hero-34.png") {
      const file = resolve(repo, "desk/app/public/models/xorrpad-layout.json"),
        layout = JSON.parse(await readFile(file, "utf8"));
      layout.camera = frame.camera;
      layout.target = frame.target;
      layout.posterAspect = 4 / 3;
      layout.keys.forEach((k) => (k.posterUV = frame.hotspots[k.name]));
      layout.knobUV = frame.hotspots.knob;
      await writeFile(file, JSON.stringify(layout, null, 2) + "\n");
    }
    await page.screenshot({ path: resolve(out, file), omitBackground: !dark });
    console.log("Rendered " + file);
  }
  // --stills-only stops after the six stills (a quick look while tuning materials); the full run writes everything.
  if (process.argv.includes("--stills-only")) {
    await browser.close();
    await rm(frames, { recursive: true, force: true });
    server.close();
    process.exit(0);
  }
  await page.setViewportSize({ width: 1920, height: 1080 });
  for (let i = 0; i < 180; i++) {
    await page.evaluate(
      (angle) => window.renderFrame({ angle, dark: true, view: "turntable" }),
      (i * Math.PI * 2) / 180,
    );
    await page.screenshot({
      path: resolve(frames, String(i).padStart(4, "0") + ".png"),
    });
    if (i % 30 === 0) console.log("Turntable " + i + "/180");
  }
  for (const [file, args] of [
    [
      "turntable.mp4",
      [
        "-c:v",
        "libx264",
        "-crf",
        "18",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
      ],
    ],
    ["turntable.webm", ["-c:v", "libvpx-vp9", "-crf", "30", "-b:v", "0"]],
  ]) {
    const r = spawnSync(
      "ffmpeg",
      [
        "-y",
        "-framerate",
        "30",
        "-i",
        resolve(frames, "%04d.png"),
        ...args,
        "-an",
        resolve(out, file),
      ],
      { encoding: "utf8" },
    );
    if (r.status !== 0) throw Error(r.stderr);
  }
  const turntableFraming = await page.evaluate(() =>
    window.renderFrame({ dark: true, view: "turntable" }),
  );
  await page.screenshot({ path: resolve(out, "turntable-poster.png") });
  if (errors.length) throw Error(errors.join("\n"));
  await writeFile(
    resolve(out, "RENDERS.json"),
    JSON.stringify(
      {
        source:
          "True three.js renders of cad/assembly.py + 2.8-inch CAD display pod. Not photographs or generated device geometry.",
        info,
        screen: snapshot,
        framing,
        turntableFraming,
        lighting: {
          source: "shared studio-quality.mjs",
          environment: "offline PMREM RoomEnvironment",
          toneMapping: "ACES Filmic",
          output: "sRGB",
          ambientOcclusion: "CAD BVH-baked vertex AO + contact footprint",
          reflectiveFloor: "7.5% hero dark / turntable only",
        },
        stills: { width: 2400, height: 1800 },
        turntable: {
          width: 1920,
          height: 1080,
          fps: 30,
          frames: 180,
          seconds: 6,
          loop: "Periodic camera-relative model angle 2π*i/180, endpoint excluded",
        },
        errors,
      },
      null,
      2,
    ) + "\n",
  );
} finally {
  await browser?.close();
  await new Promise((r) => server.close(r));
  await rm(frames, { recursive: true, force: true });
}
