// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Bring our own book across: the first XORR's walk-forward survivors and its agent kinds, as xorrpad.strategy/v1 files.
 *
 * Source: xorr-solana/server/src/strategies/library.json, the committed export of the first XORR's research book
 * (313 strategies through an in-sample/out-of-sample split, a five-point parameter sweep, a double-commission stress
 * test and a cross-asset check; 10 survived). Each survivor keeps its numbers exactly as recorded: both splits, the
 * single-asset and the portfolio judgement, double cost, sensitivity, cross-asset and what it failed on. null stays null.
 * Survivors are kind "reference" (their logic is the first XORR's Python engine); the six agent kinds are kind "spec"
 * (bot:<kind>), which this desk runs.
 *
 *   node tools/train/import-xorr-book.mjs <library.json> <outDir> */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { bodyHash, SCHEMA, exportStrategy } from "../../desk/main/strategy-files.mjs";
import { AGENT_KINDS } from "../../desk/main/agents.mjs";

const [libPath, outDir] = process.argv.slice(2);
if (!libPath || !outDir) { console.error("usage: import-xorr-book.mjs <library.json> <outDir>"); process.exit(2); }
await mkdir(outDir, { recursive: true });
const lib = JSON.parse(await readFile(libPath, "utf8"));
const survivors = lib.strategies.filter(s => s.survives);
const FILE = { b100: "backend/strategies/breadth100.py", b200: "backend/strategies/breadth100b.py", liq: "backend/strategies/liq_perf_v2.py" };
const written = [];
for (const s of survivors) {
  const engineFile = FILE[s.id.split("_")[0]] || "backend/strategies/";
  const body = { kind: "reference", title: `XORR book: ${s.name}`, author: "XORR (first engine, Python)", family: s.family, strategyId: s.id,
    engine: `the first XORR's Python engine (${engineFile}, strategy "${s.id}")`,
    about: String(s.about || "").slice(0, 600) || null,
    stats: { single: s.single, portfolio: s.portfolio, doubleCommission: s.doubleCommission, sensitivity: s.sensitivity, crossAsset: s.crossAsset, failedOn: s.failedOn,
      note: "Both splits as the gauntlet recorded them; judged on the portfolio (out-of-sample is the column that counts)." },
    window: { interval: lib.provenance.interval, bars: lib.provenance.bars, universe: lib.provenance.universe, sizeUsd: lib.provenance.sizeUsd },
    source: { kind: "xorr", name: "XORR research book (first engine)", url: "https://github.com/nickthelegend/xorr-solana/blob/main/server/src/strategies/library.json",
      attribution: lib.provenance.source, method: lib.provenance.method, caveat: lib.provenance.caveat, license: "MIT" },
    createdAt: new Date().toISOString() };
  const file = { schema: SCHEMA, body, sha256: bodyHash(body) };
  const name = `xorr-${s.id}.xorr-strategy.json`; await writeFile(path.join(outDir, name), JSON.stringify(file, null, 2)); written.push(name);
}
// The agent kinds: the same roster as the first XORR (dca, grid, momentum, rebalance, yield, risk), run by this desk.
for (const kind of AGENT_KINDS) {
  const f = exportStrategy({ spec: `bot:${kind}`, asset: "SOL", usd: 3, title: `XORR agent: ${kind}`, author: "XORR (agent roster)",
    notes: "One of the first XORR's six agent kinds, ported to the desk's agents.mjs. Deterministic: it reads the market and memory and returns a signal or nothing.",
    source: { kind: "xorr", name: "XORR agent roster", url: "https://github.com/nickthelegend/xorrpad/blob/main/desk/main/agents.mjs", attribution: "The first XORR's agent kinds", license: "MIT" } });
  const name = `xorr-agent-${kind}.xorr-strategy.json`; await writeFile(path.join(outDir, name), JSON.stringify(f, null, 2)); written.push(name);
}
console.log(`${survivors.length} survivors of ${lib.counts.total} + ${AGENT_KINDS.length} agent kinds -> ${outDir}`);
for (const s of survivors) console.log(`  ${s.id.padEnd(24)} ${String(s.family).padEnd(18)} portfolio OOS ${s.portfolio?.outOfSample?.returnPct ?? "null"}% · Sharpe ${s.portfolio?.outOfSample?.sharpe ?? "null"} · trades ${s.portfolio?.outOfSample?.trades ?? "null"} · 2x cost ${s.doubleCommission?.returnPct ?? "null"}%`);
