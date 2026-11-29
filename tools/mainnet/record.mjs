// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Proof bookkeeping for the mainnet scripts.
 *   node tools/mainnet/record.mjs set <file> <key> '<json>'   merge {key: json} into docs/proof/<file>
 *   node tools/mainnet/record.mjs table                       fill the README mainnet table from docs/proof/mainnet.json
 * The table is generated between <!-- MAINNET:table --> and <!-- /MAINNET:table --> in README.md. */
import { readFile, writeFile, mkdir } from "node:fs/promises";
const root = new URL("../../", import.meta.url);
const [cmd, ...rest] = process.argv.slice(2);

async function readJson(url) { try { return JSON.parse(await readFile(url, "utf8")); } catch (e) { if (e.code === "ENOENT") return {}; throw e; } }

export async function setKey(file, key, value) {
  if (!/^[a-z0-9-]+\.json$/.test(file)) throw new Error("file must be a docs/proof/*.json name");
  await mkdir(new URL("docs/proof/", root), { recursive: true });
  const url = new URL(`docs/proof/${file}`, root), doc = await readJson(url);
  doc[key] = value; doc.updated = new Date().toISOString();
  await writeFile(url, JSON.stringify(doc, null, 2) + "\n");
}

const sx = (sig, cluster) => cluster === "mainnet-beta" ? `[${sig.slice(0, 8)}…](https://solscan.io/tx/${sig})` : `\`${sig.slice(0, 8)}…\``;
const ax = (addr, cluster) => cluster === "mainnet-beta" ? `[\`${addr}\`](https://solscan.io/account/${addr})` : `\`${addr}\``;
export async function table() {
  const doc = await readJson(new URL("docs/proof/mainnet.json", root));
  const rows = [];
  if (doc.deploy) {
    const d = doc.deploy, c = d.cluster;
    rows.push(`| Grant program | ${ax(d.programId, c)} | deployed ${d.deployedAt?.slice(0, 10)}; programdata ${ax(d.programData, c)}; upgrade authority ${ax(d.upgradeAuthority, c)}; .so sha256 \`${d.soSha256?.slice(0, 16)}…\` | ${d.signature ? sx(d.signature, c) : "—"} |`);
  }
  for (const s of doc.prove?.steps || []) if (s.signature) rows.push(`| ${s.step} | ${s.readBack || s.position || ""} | ${s.notionalUsd != null ? `$${Number(s.notionalUsd).toFixed(2)}` : ""} | ${sx(s.signature, doc.prove.cluster)} |`);
  const body = rows.length
    ? ["| What | Address / read back | Detail | Transaction |", "|---|---|---|---|", ...rows].join("\n")
    : "Not on mainnet yet. Nick runs the commands in [docs/NICK.md](docs/NICK.md); this table fills itself from `docs/proof/mainnet.json`.";
  const readme = await readFile(new URL("README.md", root), "utf8");
  const a = "<!-- MAINNET:table -->", b = "<!-- /MAINNET:table -->";
  if (!readme.includes(a) || !readme.includes(b)) throw new Error("README has no MAINNET:table markers");
  const next = readme.slice(0, readme.indexOf(a) + a.length) + "\n" + body + "\n" + readme.slice(readme.indexOf(b));
  await writeFile(new URL("README.md", root), next);
  return rows.length;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("record.mjs")) {
  if (cmd === "set") { const [file, key, json] = rest; await setKey(file, key, JSON.parse(json)); }
  else if (cmd === "table") console.log(`README mainnet table: ${await table()} rows`);
  else { console.error("usage: record.mjs set <file> <key> '<json>' | record.mjs table"); process.exit(2); }
}
