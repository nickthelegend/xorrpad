// MIT · Copyright (c) 2026 Nivesh Gajengi
/** XORR agent grant client: the on-chain program in programs/xorr-grant.
 *
 * The owner signs one grant (agent key, markets, expiry, per-trade and total caps per stable budget)
 * and funds its vault. The agent then trades by itself: each trade is a venue swap built for the
 * vault and forwarded through `execute`, which the program checks and measures on chain. Nothing here
 * pre-filters a trade the program would refuse; the refusal comes from the chain. */
import { readFileSync } from "node:fs";
import {
  PublicKey, SystemProgram, Transaction, TransactionInstruction, ComputeBudgetProgram,
} from "@solana/web3.js";
import {
  getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, TOKEN_PROGRAM_ID,
} from "@solana/spl-token";

const IDL = JSON.parse(readFileSync(new URL("./idl/xorr_grant.json", import.meta.url), "utf8"));
export const PROGRAM_ID = new PublicKey(IDL.address);
export const DLMM = new PublicKey("LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo");
export const PM_AMM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
export const VENUE = { meteora: 0, pmamm: 1 };
const VENUE_PROGRAM = [DLMM, PM_AMM];
const disc = name => Buffer.from(IDL.instructions.find(i => i.name === name).discriminator);
const GRANT_DISC = Buffer.from(IDL.accounts.find(a => a.name === "Grant").discriminator);
export const ERRORS = Object.fromEntries(IDL.errors.map(e => [e.code, { name: e.name, msg: e.msg }]));

const u8 = n => Buffer.from([n]);
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const i64 = n => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(n)); return b; };
const ata = (mint, owner) => getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(owner), true);

export function grantAddress(owner, agent) {
  return PublicKey.findProgramAddressSync([Buffer.from("grant"), new PublicKey(owner).toBuffer(), new PublicKey(agent).toBuffer()], PROGRAM_ID)[0];
}
export function vaultAddress(grant) {
  return PublicKey.findProgramAddressSync([Buffer.from("vault"), new PublicKey(grant).toBuffer()], PROGRAM_ID)[0];
}
export const vaultToken = (grant, mint) => ata(mint, vaultAddress(grant));

/** Raw integer amounts (6-decimal stable units) only; strings or bigints, never floats. */
function raw(value, label) {
  const text = String(value);
  if (!/^\d+$/.test(text) || BigInt(text) <= 0n || BigInt(text) > 2n ** 63n) throw new Error(`${label} must be a positive raw integer`);
  return BigInt(text);
}

/** One owner transaction: vault accounts, the grant, every budget's deposit and the agent's fee float. */
export function buildOpenGrant({ owner, agent, expiresAt, markets, budgets, agentLamports = 0 }) {
  owner = new PublicKey(owner); agent = new PublicKey(agent);
  if (!Number.isSafeInteger(expiresAt)) throw new Error("expiresAt must be a unix second");
  if (!Array.isArray(markets) || !markets.length || markets.length > 8) throw new Error("1 to 8 markets");
  if (!Array.isArray(budgets) || !budgets.length || budgets.length > 2) throw new Error("1 or 2 budgets");
  const grant = grantAddress(owner, agent), vault = vaultAddress(grant);
  const keys = markets.map(m => new PublicKey(m));
  const rows = budgets.map(b => ({ mint: new PublicKey(b.mint), perTrade: raw(b.perTrade, "perTrade"), total: raw(b.total, "total"),
    deposit: raw(b.deposit, "deposit") }));
  const open = new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: owner, isSigner: true, isWritable: true },
      { pubkey: agent, isSigner: false, isWritable: false },
      { pubkey: grant, isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([disc("open_grant"), i64(expiresAt), u32(keys.length), ...keys.map(k => k.toBuffer()),
      u32(rows.length), ...rows.map(r => Buffer.concat([r.mint.toBuffer(), u64(r.perTrade), u64(r.total)]))]),
  });
  const ixs = [];
  for (const r of rows) ixs.push(createAssociatedTokenAccountIdempotentInstruction(owner, ata(r.mint, vault), vault, r.mint));
  ixs.push(open);
  for (const r of rows) ixs.push(new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: owner, isSigner: true, isWritable: false },
      { pubkey: grant, isSigner: false, isWritable: false },
      { pubkey: ata(r.mint, owner), isSigner: false, isWritable: true },
      { pubkey: ata(r.mint, vault), isSigner: false, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([disc("fund"), u64(r.deposit)]),
  }));
  if (agentLamports > 0) ixs.push(SystemProgram.transfer({ fromPubkey: owner, toPubkey: agent, lamports: agentLamports }));
  return { grant, vault, instructions: ixs };
}

export function limitInstruction(owner, grant, perTrade, daily, expiresAt) {
  return new TransactionInstruction({ programId: PROGRAM_ID,
    keys: [{pubkey:new PublicKey(owner),isSigner:true,isWritable:true},
      {pubkey:new PublicKey(grant),isSigner:false,isWritable:true},
      {pubkey:SystemProgram.programId,isSigner:false,isWritable:false}],
    data:Buffer.concat([disc("set_limits"),u64(raw(perTrade,"per trade")),u64(raw(daily,"per day")),i64(expiresAt)]) });
}

export function decodeGrant(data) {
  const b = Buffer.from(data);
  if (!b.subarray(0, 8).equals(GRANT_DISC)) throw new Error("not a grant account");
  let o = 8;
  const key = () => { const k = new PublicKey(b.subarray(o, o + 32)); o += 32; return k; };
  const owner = key(), agent = key(), bump = b[o++], vaultBump = b[o++];
  const createdAt = Number(b.readBigInt64LE(o)); o += 8;
  const expiresAt = Number(b.readBigInt64LE(o)); o += 8;
  const trades = b.readUInt32LE(o); o += 4;
  const markets = Array.from({ length: b.readUInt32LE((o += 4) - 4) }, key);
  const budgets = Array.from({ length: b.readUInt32LE((o += 4) - 4) }, () => {
    const mint = key(), vault = key();
    const perTrade = b.readBigUInt64LE(o), total = b.readBigUInt64LE(o + 8), spent = b.readBigUInt64LE(o + 16); o += 24;
    return { mint, vault, perTrade, total, spent };
  });
  // Discriminator, fixed fields, both vector lengths, eight markets and two budgets.
  const legacySize = 8 + 64 + 2 + 16 + 4 + 4 + 8*32 + 4 + 2*88;
  const daily = b.length === legacySize+24 ? {cap:Number(b.readBigUInt64LE(legacySize))/1e6,
    spent:Number(b.readBigUInt64LE(legacySize+8))/1e6, day:Number(b.readBigInt64LE(legacySize+16))} : null;
  return { owner, agent, bump, vaultBump, createdAt, expiresAt, trades, markets, budgets, daily };
}
export async function readGrant(connection, grant) {
  const info = await connection.getAccountInfo(new PublicKey(grant), "confirmed");
  if (!info) return null;
  if (!info.owner.equals(PROGRAM_ID)) throw new Error("grant account has the wrong owner");
  return { address: new PublicKey(grant), ...decodeGrant(info.data) };
}

/** Wrap a venue swap built for the vault. The vault is the venue's signer; the program signs for it. */
export function executeInstruction({ agent, grant, budgets, venue, swap }) {
  const v = VENUE[venue];
  if (v === undefined) throw new Error("venue not in the grant program");
  if (!swap.programId.equals(VENUE_PROGRAM[v])) throw new Error("swap instruction is for another program");
  const vault = vaultAddress(grant);
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: new PublicKey(agent), isSigner: true, isWritable: false },
      { pubkey: new PublicKey(grant), isSigner: false, isWritable: true },
      { pubkey: vault, isSigner: false, isWritable: true },
      { pubkey: VENUE_PROGRAM[v], isSigner: false, isWritable: false },
      ...swap.keys.map(k => ({ pubkey: k.pubkey, isSigner: false, isWritable: k.isWritable })),
      ...budgets.map(b => ({ pubkey: b.vault, isSigner: false, isWritable: false })),
    ],
    data: Buffer.concat([disc("execute"), u8(v), u32(swap.data.length), swap.data]),
  });
}

/** Re-point a swap built for a placeholder wallet at the vault: signer slot and user token slots. */
export function forVault(swap, { signer, tokens }, vault, mints) {
  const keys = swap.keys.map(k => ({ ...k }));
  keys[signer] = { pubkey: vault, isSigner: true, isWritable: keys[signer].isWritable };
  tokens.forEach((slot, i) => { keys[slot] = { ...keys[slot], pubkey: ata(mints[i], vault) }; });
  return new TransactionInstruction({ programId: swap.programId, keys, data: swap.data });
}

export function vaultAtaInstructions(payer, grant, mints) {
  const vault = vaultAddress(grant);
  return mints.map(m => createAssociatedTokenAccountIdempotentInstruction(new PublicKey(payer), ata(m, vault), vault, new PublicKey(m)));
}

export function buildRevoke({ owner, grant, mints }) {
  owner = new PublicKey(owner);
  const vault = vaultAddress(grant);
  const ixs = mints.map(m => createAssociatedTokenAccountIdempotentInstruction(owner, ata(m, owner), owner, new PublicKey(m)));
  ixs.push(new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: owner, isSigner: true, isWritable: true },
      { pubkey: new PublicKey(grant), isSigner: false, isWritable: true },
      { pubkey: vault, isSigner: false, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      ...mints.flatMap(m => [
        { pubkey: ata(m, vault), isSigner: false, isWritable: true },
        { pubkey: ata(m, owner), isSigner: false, isWritable: true },
      ]),
    ],
    data: disc("revoke"),
  }));
  return ixs;
}

export const computeLimit = units => ComputeBudgetProgram.setComputeUnitLimit({ units });

/** The program's named refusal from a transaction error or simulation logs; null if none. */
export function grantRefusal(err, logs = []) {
  const custom = err?.InstructionError?.[1]?.Custom;
  const index = err?.InstructionError?.[0];
  const fromLogs = logs.find(l => /Program 84A4WhY3FHciSoQ1k5cQEELEoD4j5RErr1itoofZvfDJ failed: custom program error: 0x/.test(l));
  const code = Number.isInteger(custom) ? custom : fromLogs ? parseInt(fromLogs.split("0x")[1], 16) : null;
  if (code == null || !ERRORS[code]) return null;
  return { code, index, ...ERRORS[code] };
}

/** A legacy transaction for the agent. The agent is the only signer and pays its own fees. */
export async function agentTransaction(connection, agent, instructions) {
  const latest = await connection.getLatestBlockhash("confirmed");
  return new Transaction({ feePayer: new PublicKey(agent), ...latest }).add(...instructions);
}
