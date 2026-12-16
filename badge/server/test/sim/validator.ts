// A local Solana validator holding a copy of the mainnet accounts that live Jupiter routes touch:
// ask Jupiter for the routes a test will trade, clone every account and program in them (and the
// lookup tables) from mainnet into solana-test-validator, and give the test wallet SOL and a real-mint
// USDC account. The swap then runs the real mainnet programs against copies of real pool state.
// Jupiter's mainnet program is SBPF v3 as mainnet's Agave 4.4 builds it: Agave 3.1's verifier and
// surfpool 1.0's LiteSVM refuse it, so point SOLANA_TEST_VALIDATOR at an Agave 4.4+ test validator.
import { spawn } from 'bun';
import { AddressLookupTableAccount, PublicKey } from '@solana/web3.js';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { rpcAt } from './fork';

const NATIVE = new Set(['NativeLoader1111111111111111111111111111111', 'Sysvar1111111111111111111111111111111111111']);
// Programs every solana-test-validator already has (SPL token, token-2022, ATA, memo).
const BUILT_IN = new Set([
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
  'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL', 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr',
  'Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo', '11111111111111111111111111111111', 'ComputeBudget111111111111111111111111111111',
  // Core programs mainnet now runs as upgradeable BPF (their mainnet ProgramData isn't a plain ELF copy); the validator has its own.
  'Stake11111111111111111111111111111111111111', 'Config1111111111111111111111111111111111111', 'Vote111111111111111111111111111111111111111',
  'AddressLookupTab1e1111111111111111111111111',
]);

export interface RouteAccounts { accounts: Set<string>; tables: Set<string> }

/** Every account a set of Jupiter swap-instruction answers touches, lookup tables resolved. */
export async function routeAccounts(mainnet: string, answers: any[]): Promise<RouteAccounts> {
  const accounts = new Set<string>(), tables = new Set<string>();
  for (const a of answers) {
    const ixs = [...(a.computeBudgetInstructions ?? []), ...(a.setupInstructions ?? []), a.swapInstruction, a.cleanupInstruction].filter(Boolean);
    for (const ix of ixs) {
      accounts.add(ix.programId);
      for (const k of ix.accounts) accounts.add(k.pubkey);
    }
    for (const t of a.addressLookupTableAddresses ?? []) {
      tables.add(t);
      const info = await rpcAt<any>(mainnet, 'getAccountInfo', [t, { encoding: 'base64' }]);
      if (!info?.value) continue;
      const alt = AddressLookupTableAccount.deserialize(Buffer.from(info.value.data[0], 'base64'));
      for (const k of alt.addresses) accounts.add(k.toBase58());
    }
  }
  return { accounts, tables };
}

/** A token account (165 bytes, SPL layout) holding `amount` of `mint` for `owner`, as a validator account file. */
function tokenAccountFile(address: string, mint: string, owner: string, amount: bigint, program: string) {
  const d = Buffer.alloc(165);
  new PublicKey(mint).toBuffer().copy(d, 0);
  new PublicKey(owner).toBuffer().copy(d, 32);
  d.writeBigUInt64LE(amount, 64);
  d[108] = 1; // initialized
  return { pubkey: address, account: { lamports: 2_039_280, data: [d.toString('base64'), 'base64'], owner: program, executable: false, rentEpoch: 0, space: 165 } };
}

export interface Validator { url: string; stop: () => void }

/** The badge simulator's validator port: BADGE_SIM_PORT, else 20899 (its faucet, gossip and dynamic ports follow it). */
export const simPort = () => Number(process.env.BADGE_SIM_PORT || 20899);

export async function startValidator(opts: {
  mainnet: string;
  route: RouteAccounts;
  wallet: string;
  usdc: bigint;
  port?: number;
}): Promise<Validator> {
  // 20899 by default: the repo's own local fork (tools/localfork) uses 18899, and both can run.
  const port = opts.port ?? simPort();
  const taken = await rpcAt(`http://127.0.0.1:${port}`, 'getHealth').then(() => true, () => false);
  if (taken) throw new Error(`something already answers on port ${port}: stop it first`);
  const dir = mkdtempSync('/private/tmp/xorr-validator-');
  const ledger = join(dir, 'ledger');
  mkdirSync(join(dir, 'accounts'));

  // Sort what to clone: programs (by loader), plain accounts, and skip built-ins and sysvars.
  const keys = [...opts.route.accounts].filter((k) => !opts.route.tables.has(k)).filter((k) => !BUILT_IN.has(k) && !k.startsWith('Sysvar') && k !== opts.wallet);
  const infos: any[] = [];
  for (let i = 0; i < keys.length; i += 100) {
    const r = await rpcAt<any>(opts.mainnet, 'getMultipleAccounts', [keys.slice(i, i + 100), { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }]);
    infos.push(...r.value);
  }
  const args: string[] = [];
  const programs: string[] = [];
  keys.forEach((k, i) => {
    const v = infos[i];
    if (!v || NATIVE.has(v.owner)) return; // doesn't exist on mainnet (yet: created by the swap), or native
    // A program's ProgramData comes with --upgradeable-program; a mainnet copy (with its mainnet
    // deployment slot) would make the program "not deployed" again.
    if (!v.executable && v.owner === 'BPFLoaderUpgradeab1e11111111111111111111111') return;
    if (v.executable) {
      if (v.owner === 'BPFLoaderUpgradeab1e11111111111111111111111') programs.push(k);
      else args.push('--clone', k);
    } else args.push('--maybe-clone', k);
  });
  // Upgradeable programs are deployed at genesis from their mainnet ELF: a plain copy keeps the
  // mainnet deployment slot, and a chain at slot 20 treats a program "deployed" at slot 389M as
  // not deployed yet. ProgramData = u32 tag, u64 slot, Option<authority>, then the ELF.
  for (const prog of programs) {
    const pa = await rpcAt<any>(opts.mainnet, 'getAccountInfo', [prog, { encoding: 'base64' }]);
    const pdAddr = new PublicKey(Buffer.from(pa.value.data[0], 'base64').subarray(4, 36)).toBase58();
    const pd = await rpcAt<any>(opts.mainnet, 'getAccountInfo', [pdAddr, { encoding: 'base64' }]);
    const so = join(dir, 'accounts', `${prog}.so`);
    // The account is padded with zeros past the ELF; hand the validator only the ELF itself.
    // bincode: Option<Pubkey> is 1 byte (None, an immutable program) or 1 + 32 bytes.
    const raw = Buffer.from(pd.value.data[0], 'base64');
    const elf = raw.subarray(raw[12] === 1 ? 45 : 13);
    if (elf.readUInt32BE(0) !== 0x7f454c46) throw new Error(`${prog}: its ProgramData holds no ELF`);
    // The ELF ends at the furthest of its section headers and its segments (sBPF v3 puts the section headers before
    // the code); past that the account is zero padding, which is trimmed but never cut into.
    let end = Number(elf.readBigUInt64LE(0x28)) + elf.readUInt16LE(0x3a) * elf.readUInt16LE(0x3c);
    const phoff = Number(elf.readBigUInt64LE(0x20)), phent = elf.readUInt16LE(0x36), phnum = elf.readUInt16LE(0x38);
    for (let i = 0; i < phnum; i++) {
      const at = phoff + i * phent;
      end = Math.max(end, Number(elf.readBigUInt64LE(at + 8)) + Number(elf.readBigUInt64LE(at + 32)));
    }
    let last = elf.length; while (last > end && elf[last - 1] === 0) last--;
    writeFileSync(so, elf.subarray(0, Math.max(last, end, 64)));
    args.push('--upgradeable-program', prog, so, 'none');
  }

  // The wallet's USDC: a real-mint token account at its associated address.
  const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
  const [ata] = PublicKey.findProgramAddressSync(
    [new PublicKey(opts.wallet).toBuffer(), new PublicKey(TOKEN).toBuffer(), new PublicKey(USDC).toBuffer()],
    new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'),
  );
  const file = join(dir, 'accounts', 'usdc.json');
  writeFileSync(file, JSON.stringify(tokenAccountFile(ata.toBase58(), USDC, opts.wallet, opts.usdc, TOKEN)));
  if (!args.includes(USDC)) args.push('--clone', USDC);

  // Lookup tables are written as account files: a copy keeps mainnet's last_extended_slot (~389M), so
  // on a fresh chain its newest entries would look not yet active. Set it to 0 (offset 12, u64 LE).
  const tableArgs: string[] = [];
  for (const t of opts.route.tables) {
    const info = await rpcAt<any>(opts.mainnet, 'getAccountInfo', [t, { encoding: 'base64' }]);
    if (!info?.value) continue;
    const data = Buffer.from(info.value.data[0], 'base64');
    data.writeBigUInt64LE(0n, 12);
    const f = join(dir, 'accounts', `${t}.json`);
    writeFileSync(f, JSON.stringify({ pubkey: t, account: { lamports: info.value.lamports, data: [data.toString('base64'), 'base64'], owner: info.value.owner, executable: false, rentEpoch: 0, space: data.length } }));
    tableArgs.push('--account', t, f);
  }

  const proc = spawn({
    cmd: [process.env.SOLANA_TEST_VALIDATOR || 'solana-test-validator', '--url', opts.mainnet, '--ledger', ledger, '--reset', '--quiet', '--rpc-port', String(port),
      '--faucet-port', String(port + 2), '--gossip-port', String(port + 3), '--dynamic-port-range', `${port + 10}-${port + 40}`,
      '--limit-ledger-size', '10000000', '--account', ata.toBase58(), file, ...tableArgs, ...args],
    stdout: 'pipe', stderr: 'pipe',
  });
  const url = `http://127.0.0.1:${port}`;
  const stop = () => { proc.kill(); try { rmSync(dir, { recursive: true, force: true }); } catch {} };
  for (let i = 0; i < 180; i++) {
    try {
      if ((await rpcAt(url, 'getHealth')) === 'ok') {
        const sig = await rpcAt<string>(url, 'requestAirdrop', [opts.wallet, 2_000_000_000]);
        for (let j = 0; j < 30; j++) {
          const s = await rpcAt<any>(url, 'getSignatureStatuses', [[sig]]);
          if (s.value[0]?.confirmationStatus) break;
          await Bun.sleep(400);
        }
        const tables = [...opts.route.tables];
        const got = tables.length ? (await rpcAt<any>(url, 'getMultipleAccounts', [tables, { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }])).value : [];
        const missing = tables.filter((_, i) => !got[i]);
        if (missing.length) throw new Error(`lookup tables missing after start: ${missing.join(', ')}`);
        if (process.env.SIM_DEBUG) console.log(`validator: ${keys.length} accounts, ${programs.length} programs, tables ${tables.join(', ')}`);
        return { url, stop };
      }
    } catch {}
    if (proc.exitCode !== null) {
      const err = (await new Response(proc.stderr).text()) + (await new Response(proc.stdout).text());
      let log = '';
      try { log = (await Bun.file(join(ledger, 'validator.log')).text()).split('\n').filter((l) => /ERROR|panic|Error|error:/.test(l)).slice(-6).join('\n'); } catch {}
      stop();
      throw new Error(`solana-test-validator exited (${proc.exitCode}): ${err.slice(-400)}\n${log}`);
    }
    await Bun.sleep(1000);
  }
  stop();
  throw new Error('solana-test-validator did not start in 3 minutes');
}
