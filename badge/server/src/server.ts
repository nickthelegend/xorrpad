import { readFileSync, existsSync } from 'node:fs';
import { createApp } from './app';
import { makeVerifier, remoteKeys } from './badge';

const origin = process.env.PUBLIC_ORIGIN;
if (!origin || !origin.startsWith('https://')) {
  console.error('Setup required: PUBLIC_ORIGIN (the https origin the badge and wallets reach, no trailing slash)');
  process.exit(1);
}
const appId = process.env.BADGE_APP_ID || 'xorr';
const iconPath = new URL('../public/icon.png', import.meta.url).pathname;

const handle = createApp({
  origin: origin.replace(/\/$/, ''),
  verify: makeVerifier(appId, remoteKeys()),
  maxUsd: Number(process.env.MAX_USD || 100),
  icon: existsSync(iconPath) ? new Uint8Array(readFileSync(iconPath)) : undefined,
  appDir: process.env.APP_DIR && existsSync(process.env.APP_DIR) ? process.env.APP_DIR : undefined,
});

const port = Number(process.env.PORT || 8790);
Bun.serve({ port, fetch: handle });
console.log(`xorr-badge server on :${port} for app "${appId}" at ${origin}`);
console.log(`XOR Live at ${process.env.XOR_LIVE_URL || 'http://xor-live:8080 (default; set XOR_LIVE_URL)'}; fills ${process.env.XOR_FILL_TOKEN ? 'reported' : 'NOT reported (XOR_FILL_TOKEN unset)'}`);
