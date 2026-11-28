// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Rewrites the README proof tables from the JSON the fork tests write, so the table always matches
 * the last real run: node tools/localfork/proof-table.mjs */
import { readFile, writeFile } from "node:fs/promises";
const root = new URL("../../", import.meta.url);
const read = async f => JSON.parse(await readFile(new URL(f, root), "utf8"));
const sig = s => s ? `\`${s.slice(0, 20)}…\`` : "—";
const result = s => s.ok ? "filled / confirmed"
  : s.refused && !s.signature ? `**refused ${/^pad:/.test(s.step) ? "on the pad" : "before signing"}:** ${s.refused}`
  : s.refused ? `**refused on chain:** \`${s.refused.split(":")[0]}\`` : s.error || "refused";

function table(steps) {
  return ["| # | Step | Signature (local fork) | Result |", "|---|---|---|---|",
    ...steps.map((s, i) => `| ${i + 1} | ${s.step}${s.readBack ? ` · ${s.readBack}` : ""} | ${sig(s.signature)} | ${result(s)} |`)].join("\n");
}
const grant = await read("docs/proof/grant-fork.json"), auto = await read("docs/proof/autopilot-fork.json");
const blocks = {
  grant: `Run ${grant.at} · fork genesis \`${grant.genesis}\` · program \`${grant.program}\` · full signatures in [docs/proof/grant-fork.json](docs/proof/grant-fork.json)\n\n${table(grant.steps)}`,
  autopilot: `Run ${auto.at} · fork genesis \`${auto.genesis}\` · grant \`${auto.grant?.address}\` · full signatures and the agent's transcript in [docs/proof/autopilot-fork.json](docs/proof/autopilot-fork.json)\n\n${table(auto.steps)}`,
};
let readme = await readFile(new URL("README.md", root), "utf8");
for (const [name, body] of Object.entries(blocks)) {
  const re = new RegExp(`(<!-- PROOF:${name} -->)[\\s\\S]*?(<!-- /PROOF:${name} -->)`);
  if (!re.test(readme)) throw new Error(`README has no PROOF:${name} markers`);
  readme = readme.replace(re, (_m, open, close) => `${open}\n${body}\n${close}`);
}
await writeFile(new URL("README.md", root), readme);
console.log("README proof tables rewritten from docs/proof/*.json");
