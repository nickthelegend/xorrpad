import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createApp } from './app';
import { makeVerifier, remoteKeys } from './badge';
import { Guard, guardConfigFromEnv } from './guard';
import { limitsFromEnv } from './execute';
import { HotWallet, WalletSetupError } from './wallet';

const origin = process.env.PUBLIC_ORIGIN;
if (!origin || !origin.startsWith('https://')) {
  console.error('Setup required: PUBLIC_ORIGIN (the https origin the badge and wallets reach, no trailing slash)');
  process.exit(1);
}
const appId = process.env.BADGE_APP_ID || 'xorr';
const iconPath = new URL('../public/icon.png', import.meta.url).pathname;

// Who signs: the server's built-in wallet (default), or a phone wallet over Solana Pay (XORR_BADGE_SIGNER=solana-pay).
const signer = process.env.XORR_BADGE_SIGNER === 'solana-pay' ? 'solana-pay' : 'wallet';
if (process.env.XORR_BADGE_SIGNER && !['wallet', 'solana-pay'].includes(process.env.XORR_BADGE_SIGNER)) {
  console.error('Setup required: XORR_BADGE_SIGNER is "wallet" (default) or "solana-pay"');
  process.exit(1);
}
let wallet: HotWallet | undefined;
let guard: Guard | undefined;
if (signer === 'wallet') {
  const keyPath = process.env.XORR_BADGE_WALLET_KEY ?? '';
  try {
    const r = HotWallet.loadOrCreate(keyPath);
    wallet = r.wallet;
    // Only the public address is ever printed.
    console.log(`wallet ${r.created ? 'created' : 'loaded'}: ${wallet.address} (key file ${keyPath}, mode 600)`);
  } catch (e) {
    console.error(e instanceof WalletSetupError ? e.message : `Setup required: XORR_BADGE_WALLET_KEY could not be read (${(e as Error).message})`);
    process.exit(1);
  }
  guard = new Guard(guardConfigFromEnv(process.env, join(dirname(keyPath), 'spend.json')));
  const g = guard.cfg;
  console.log(`wallet limits: $${g.maxTradeUsd} a trade, $${g.dailyUsd} a day ($${guard.left()} left), ${g.perMinute} trades a minute; owners: ${g.owners.length ? g.owners.join(', ') : 'NONE (Setup required: XORR_BADGE_OWNERS; every trade is refused)'}`);
}

const handle = createApp({
  origin: origin.replace(/\/$/, ''),
  verify: makeVerifier(appId, remoteKeys()),
  maxUsd: Number(process.env.MAX_USD || 100),
  icon: existsSync(iconPath) ? new Uint8Array(readFileSync(iconPath)) : undefined,
  appDir: process.env.APP_DIR && existsSync(process.env.APP_DIR) ? process.env.APP_DIR : undefined,
  signer,
  wallet,
  guard,
  limits: limitsFromEnv(),
  extraMints: String(process.env.XORR_BADGE_EXTRA_MINTS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
});

const port = Number(process.env.PORT || 8790);
Bun.serve({ port, fetch: handle });
console.log(`xorr-badge server on :${port} for app "${appId}" at ${origin}; trades signed by ${signer === 'wallet' ? `the server wallet ${wallet!.address}` : 'Solana Pay (the phone wallet)'}`);
console.log(`XOR Live at ${process.env.XOR_LIVE_URL || 'http://xor-live:8080 (default; set XOR_LIVE_URL)'}; fills ${process.env.XOR_FILL_TOKEN ? 'reported' : 'NOT reported (XOR_FILL_TOKEN unset)'}`);
