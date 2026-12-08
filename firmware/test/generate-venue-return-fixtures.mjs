// MIT · Copyright (c) 2026 Nivesh Gajengi
// The exact return transactions the desk builds (desk/main/pad-venue-funds.mjs buildReturn), from a
// public mainnet USDC holder, unsigned. The firmware test checks the venue owner accepts them.
import { writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { buildReturn } from '../../desk/main/pad-venue-funds.mjs';
const owner = 'AYcun6jaNoFAxaNjiyf1vyaWoFCxQVnoRnKQXHzHcjHT', to = 'DZzTzyFtWHYfwY7Njy6F47XgC2vBqfNf3wXc517QrBYi';
for (const [asset, amount] of [['USDC', '1'], ['SOL', '0.001']]) {
  const { tx } = await buildReturn({ owner, to, asset, amount });
  const name = 'venue-return-' + asset.toLowerCase();
  await writeFile(new URL(`./fixtures/${name}.json`, import.meta.url), JSON.stringify({ name, cluster: 'mainnet-beta',
    provenance: 'desk buildReturn on mainnet (live blockhash and balances), public owner, unsigned', capturedAt: new Date().toISOString(),
    unsignedTx: Buffer.from(tx.serialize()).toString('base64'), message: Buffer.from(tx.message.serialize()).toString('hex'),
    sha256: createHash('sha256').update(tx.message.serialize()).digest('hex'), tables: [] }, null, 2) + '\n');
  console.log(name);
}
