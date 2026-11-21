/**
 * Recolour the keycaps of both web GLBs to the blue family in desk/app/src/three/cap-palette.mjs.
 *
 * Only the glTF JSON chunk changes (each cap and legend material's baseColorFactor); the binary chunk with the CAD
 * geometry, baked AO and screen texture is copied byte for byte. Run: node tools/render3d/blue-caps.mjs
 */
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { capColor, linearFactor } from "../../desk/app/src/three/cap-palette.mjs";

const dir = fileURLToPath(new URL("../../desk/app/public/models/", import.meta.url));
const JSON_CHUNK = 0x4e4f534a;

for (const file of ["xorrpad.glb", "xorrpad-exploded.glb"]) {
  const glb = await readFile(path.join(dir, file));
  if (glb.readUInt32LE(0) !== 0x46546c67 || glb.readUInt32LE(4) !== 2) throw Error(`${file}: not a glTF 2 binary`);
  const jsonLength = glb.readUInt32LE(12);
  if (glb.readUInt32LE(16) !== JSON_CHUNK) throw Error(`${file}: first chunk is not JSON`);
  const gltf = JSON.parse(glb.subarray(20, 20 + jsonLength).toString("utf8"));
  const rest = glb.subarray(20 + jsonLength);
  let changed = 0;
  for (const material of gltf.materials) {
    const hex = capColor(material.name);
    if (!hex) continue;
    material.pbrMetallicRoughness = { ...material.pbrMetallicRoughness, baseColorFactor: linearFactor(hex) };
    changed++;
  }
  if (changed !== 28) throw Error(`${file}: expected 14 caps and 14 legends, recoloured ${changed}`);
  let json = Buffer.from(JSON.stringify(gltf), "utf8");
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const header = Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(20 + json.length + rest.length, 8);
  header.writeUInt32LE(json.length, 12);
  header.writeUInt32LE(JSON_CHUNK, 16);
  await writeFile(path.join(dir, file), Buffer.concat([header, json, rest]));
  console.log(`${file}: ${changed} cap and legend materials set to the blue family`);
}
