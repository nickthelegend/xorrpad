#!/usr/bin/env node
// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Secret scan of the FULL git history (every commit on every ref) and the working tree. It never prints a matched
 * value, only the rule, the commit, the file and a short fingerprint (first 4 chars + length).
 *
 * Solana keys: 64-byte keypairs are recognised by the ed25519 relation (the last 32 bytes are the public key of
 * the first 32), so transaction signatures, which are also 64 bytes of base58, are not reported as keys.
 *
 *   node tools/secret-scan.mjs [report.md]
 * Exit 0 = nothing found, 1 = findings (see the report). */
import { spawn, execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(new URL("../desk/package.json", import.meta.url));
const { Keypair } = require("@solana/web3.js");
const bs58 = (() => { try { return require("bs58"); } catch { return require("@solana/web3.js").utils?.bs58; } })();
const decode58 = s => { try { return Uint8Array.from((bs58.default || bs58).decode(s)); } catch { return null; } };
const isKeypair = bytes => {
  if (!bytes || bytes.length !== 64 || bytes.every(b => b === 0)) return false;
  try { return Buffer.from(Keypair.fromSeed(bytes.slice(0, 32)).publicKey.toBytes()).equals(Buffer.from(bytes.slice(32))); } catch { return false; }
};
const RULES = [
  ["anthropic-key", /sk-ant-[A-Za-z0-9_-]{20,}/g],
  ["openai-key", /\bsk-(?:proj-)?[A-Za-z0-9]{32,}/g],
  ["coingecko-key", /\bCG-[A-Za-z0-9]{20,}\b/g],
  ["github-token", /\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{30,}/g],
  ["aws-access-key", /\bAKIA[0-9A-Z]{16}\b/g],
  ["private-key-block", /-----BEGIN [A-Z ]*PRIVATE KEY-----/g],
  ["deepgram/elevenlabs/generic api key assignment", /\b(?:[A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD))\s*[=:]\s*["']?(?!\$|process\.env|<|\.\.\.|…|your|xxx|changeme|example|placeholder|xorr-film|pad-film)[A-Za-z0-9_\-+/=]{24,}/g],
];
const KEYPAIR_JSON = /\[\s*(?:\d{1,3}\s*,\s*){63}\d{1,3}\s*\]/g;
const BASE58_64 = /\b[1-9A-HJ-NP-Za-km-z]{86,88}\b/g;
const SENSITIVE_FILE = /(^|\/)(\.env(\.[^/]*)?|id\.json|[^/]*keypair[^/]*\.json|[^/]*\.pem|[^/]*seed[^/]*\.txt|mnemonic[^/]*)$/i;
const ALLOWED_ENV = /(^|\/)\.env\.(example|sample|template)$/i;

const findings = [], seen = new Set();
const fp = v => `${v.slice(0, 4)}…(${v.length})`;
const add = (rule, where, file, v) => { const k = `${rule}|${file}|${v}`; if (seen.has(k)) return; seen.add(k); findings.push({ rule, where, file, fingerprint: fp(v) }); };
function scanLine(line, where, file) {
  for (const [rule, re] of RULES) for (const m of line.matchAll(re)) add(rule, where, file, m[0]);
  for (const m of line.matchAll(KEYPAIR_JSON)) if (isKeypair(Uint8Array.from(JSON.parse(m[0])))) add("solana-keypair-json", where, file, m[0]);
  for (const m of line.matchAll(BASE58_64)) if (isKeypair(decode58(m[0]))) add("solana-keypair-base58", where, file, m[0]);
}

// 1. Every file name ever committed.
const names = execFileSync("git", ["log", "--all", "--name-only", "--format="], { cwd: root, maxBuffer: 1 << 28 }).toString().split("\n").filter(Boolean);
for (const n of new Set(names)) if (SENSITIVE_FILE.test(n) && !ALLOWED_ENV.test(n)) findings.push({ rule: "sensitive-file-committed", where: "history", file: n, fingerprint: "-" });

// 2. Every added line in every commit on every ref.
let commit = "", file = "", lines = 0;
const git = spawn("git", ["log", "--all", "-p", "--no-color", "--no-ext-diff", "--format=@@COMMIT %H", "-U0"], { cwd: root });
for await (const line of createInterface({ input: git.stdout, crlfDelay: Infinity })) {
  lines++;
  if (line.startsWith("@@COMMIT ")) { commit = line.slice(9, 21); continue; }
  if (line.startsWith("+++ ")) { file = line.slice(6); continue; }
  if (line.startsWith("+") && line.length < 20000) scanLine(line, commit, file);
}

// 3. The working tree as it is (tracked and untracked, not ignored).
const tree = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { cwd: root, maxBuffer: 1 << 26 }).toString().split("\n").filter(Boolean);
const { readFileSync, statSync } = await import("node:fs");
for (const f of tree) {
  let st; try { st = statSync(root + f); } catch { continue; }
  if (!st.isFile() || st.size > 4 << 20) continue;
  const buf = readFileSync(root + f);
  if (buf.includes(0)) continue;
  for (const l of buf.toString("utf8").split("\n")) scanLine(l, "worktree", f);
  if (SENSITIVE_FILE.test(f) && !ALLOWED_ENV.test(f)) findings.push({ rule: "sensitive-file-in-tree", where: "worktree", file: f, fingerprint: "-" });
}

const head = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root }).toString().trim();
const refs = execFileSync("git", ["for-each-ref", "--format=%(refname:short)"], { cwd: root }).toString().trim().split("\n");
const report = [`# Secret scan`, ``, `- HEAD: \`${head}\`; refs scanned: ${refs.length} (every branch and tag); diff lines read: ${lines}; worktree files: ${tree.length}`,
  `- Rules: Anthropic/OpenAI/GitHub/AWS keys, private key blocks, API_KEY/SECRET/TOKEN/PASSWORD assignments, Solana keypairs (JSON or base58, checked by the ed25519 relation), sensitive file names ever committed.`,
  `- Values are never printed: fingerprint = first 4 characters and length.`, ``,
  findings.length ? `## Findings (${findings.length})\n\n| rule | where | file | fingerprint |\n|---|---|---|---|\n` + findings.map(f => `| ${f.rule} | ${f.where} | ${f.file} | ${f.fingerprint} |`).join("\n") : `## Findings\n\nNone.`].join("\n") + "\n";
if (process.argv[2]) writeFileSync(process.argv[2], report);
console.log(report);
process.exit(findings.length ? 1 : 0);
