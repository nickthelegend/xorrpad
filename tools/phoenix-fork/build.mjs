// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Phoenix perps on a LOCAL mainnet fork, step 1 of 2 (run by tools/phoenix-fork/run.sh). Ported from Clashy's
 * chain/scripts/phoenix-fork/build.ts onto the desk's own builders (desk/main/chains/phoenix-trade.mjs).
 *
 * Reads the live mainnet accounts XORR's Phoenix flows touch (read-only, through XORR_MAINNET_RPC from the repo's
 * .env; never printed), builds every instruction with the desk code, and writes them for the fork:
 *   flows.json   the instructions of each step
 *   accounts/    --account-dir JSON files, plus each program's ELF for --bpf-program
 *   meta.json    keys' public addresses, PDAs, sizes, the mainnet slot
 * Two documented patches make Phoenix run on a local validator:
 *   - the global configuration's acknowledged restart slot (u64 at byte 1096) is set to 0: Phoenix counts the
 *     exchange as active only when it equals the LastRestartSlot sysvar, which is 0 on a local validator;
 *   - onboarding needs Phoenix's onboarder signature: its Permission account is copied to the address for a throwaway
 *     local onboarder key (the delegated key patched in the bytes) and the register instruction re-pointed at it.
 * The trader and the player are throwaway keys (files in the fork dir, outside the repo; never printed) with 50 USDC
 * written into their token accounts. Steps: register, deposit 50 USDC, open a SOL long, close it reduce-only,
 * withdraw 45 USDC; then the trader registers as a Flight builder and the player's orders route through Flight. */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(new URL("../../desk/package.json", import.meta.url));
const { Connection, Keypair, PublicKey, TransactionInstruction } = require("@solana/web3.js");
const R = await import(new URL("../../desk/node_modules/@ellipsis-labs/rise/dist/index.js", import.meta.url));
const px = await import("../../desk/main/chains/phoenix-trade.mjs");

try { process.loadEnvFile(new URL("../../.env", import.meta.url)); } catch {}
if (!process.env.XORR_MAINNET_RPC) throw new Error("Setup required: XORR_MAINNET_RPC (a Solana mainnet RPC in the repo's .env; read-only here)");
const DIR = process.env.XORR_PHOENIX_FORK_DIR;
if (!DIR || (path.resolve(DIR) + "/").startsWith(fileURLToPath(new URL("../../", import.meta.url)))) throw new Error("XORR_PHOENIX_FORK_DIR must be set, outside the repo");
fs.mkdirSync(DIR, { recursive: true });
process.chdir(DIR);
const c = new Connection(process.env.XORR_MAINNET_RPC, "confirmed");
if ((await c.getGenesisHash()) !== "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d") throw new Error("XORR_MAINNET_RPC is not Solana mainnet");

const kp = f => {
  if (!fs.existsSync(f)) fs.writeFileSync(f, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 });
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f, "utf8"))));
};
const trader = kp("trader.json"), onb = kp("onboarder.json"), player = kp("player.json");
const T = trader.publicKey.toBase58(), P = player.publicKey.toBase58();
const FLIGHT_BPS = Number(process.env.XORR_FLIGHT_BPS ?? 5);
const GLOBAL_CONFIG = "2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ";

// register: re-point Phoenix's onboarder signer and its Permission PDA at our own throwaway onboarder
const reg = await px.buildRegister({ authority: T });
const onboardIx = reg.instructions.find(i => i.keys.some(k => k.isSigner && k.pubkey.toBase58() === reg.traderOnboarder));
if (!onboardIx) throw new Error("Phoenix's register build has no onboarder-signed instruction");
const realOnb = new PublicKey(reg.traderOnboarder);
const realPermKey = onboardIx.keys.find(k => k.isWritable && !k.pubkey.equals(new PublicKey(reg.traderPda)) && !k.isSigner).pubkey;
const permAcc = await c.getAccountInfo(realPermKey);
if (!permAcc) throw new Error("Phoenix onboarder Permission account not found on mainnet");
const perm = R.decodePermission(permAcc.data);
const myPerm = new PublicKey(await R.getPhoenixPermissionAddress(perm.permissionAuthority, onb.publicKey.toBase58()));
const permData = Buffer.from(permAcc.data);
const off = permData.indexOf(realOnb.toBuffer());
if (off < 0) throw new Error("delegated key not found in the Permission bytes");
onb.publicKey.toBuffer().copy(permData, off);
const swapOnb = ix => new TransactionInstruction({ programId: ix.programId, data: ix.data,
  keys: ix.keys.map(k => (k.pubkey.equals(realOnb) ? { ...k, pubkey: onb.publicKey } : k.pubkey.equals(realPermKey) ? { ...k, pubkey: myPerm } : k)) });

const register = reg.instructions.map(swapOnb);
const deposit = await px.depositInstructions({ authority: T, usd: 50 });
const { lots } = await px.lotsFor("SOL", Number(process.env.XORR_FORK_NOTIONAL ?? 50));
const open = await px.orderInstruction({ authority: T, market: "SOL", side: "buy", type: "market", lots, flight: null });
const close = await px.orderInstruction({ authority: T, market: "SOL", side: "sell", type: "market", lots, reduceOnly: true, flight: null });
const withdraw = await px.withdrawInstructions({ authority: T, usd: 45 });
// Flight: the trader registers as XORR's builder; a player trades through Flight and pays it the builder fee
const registerBuilder = [await px.registerBuilder(T, FLIGHT_BPS)];
const regP = await px.buildRegister({ authority: P });
const registerPlayer = regP.instructions.map(swapOnb);
const depositPlayer = await px.depositInstructions({ authority: P, usd: 50 });
const flight = { builderAuthority: T };
const pOpen = await px.orderInstruction({ authority: P, market: "SOL", side: "buy", type: "market", lots, flight });
const pClose = await px.orderInstruction({ authority: P, market: "SOL", side: "sell", type: "market", lots, reduceOnly: true, flight });
if (pOpen.instruction.programId.toBase58() !== px.FLIGHT_PROGRAM.toBase58()) throw new Error("the player's order is not wrapped by Flight");

const flows = { register, deposit, open: [open.instruction], close: [close.instruction], withdraw, registerBuilder, registerPlayer, depositPlayer,
  flightOpen: [pOpen.instruction], flightClose: [pClose.instruction] };
const ser = ixs => ixs.map(i => ({ programId: i.programId.toBase58(), data: Buffer.from(i.data).toString("base64"),
  keys: i.keys.map(k => ({ pubkey: k.pubkey.toBase58(), isSigner: k.isSigner, isWritable: k.isWritable })) }));
fs.writeFileSync("flows.json", JSON.stringify(Object.fromEntries(Object.entries(flows).map(([k, v]) => [k, ser(v)])), null, 1));

// every account the flows touch, minus our fresh keys and the PDAs the flows create
const keys = new Set();
for (const ixs of Object.values(flows)) for (const ix of ixs) { keys.add(ix.programId.toBase58()); ix.keys.forEach(k => keys.add(k.pubkey.toBase58())); }
for (const s of ["SysvarLastRestartS1ot1111111111111111111111", T, P, onb.publicKey.toBase58(), myPerm.toBase58()]) keys.delete(s);
const list = [...keys].map(k => new PublicKey(k));
const infos = [];
for (let i = 0; i < list.length; i += 100) infos.push(...await c.getMultipleAccountsInfo(list.slice(i, i + 100)));
fs.rmSync("accounts", { recursive: true, force: true }); fs.mkdirSync("accounts");
const BUILTIN = new Set(["11111111111111111111111111111111", "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  "ComputeBudget111111111111111111111111111111", "Sysvar1nstructions1111111111111111111111111", "SysvarRent111111111111111111111111111111111", "SysvarC1ock11111111111111111111111111111111"]);
const programs = [], missing = [];
let bytes = 0, patchedAck = null;
const write = (pk, a) => {
  bytes += a.data.length;
  fs.writeFileSync(`accounts/${pk}.json`, JSON.stringify({ pubkey: pk, account: { lamports: a.lamports, data: [a.data.toString("base64"), "base64"],
    owner: a.owner, executable: a.executable, rentEpoch: 0, space: a.data.length } }));
};
for (let i = 0; i < list.length; i++) {
  const pk = list[i].toBase58(), a = infos[i];
  if (BUILTIN.has(pk)) continue;
  if (!a) { missing.push(pk); continue; }
  if (a.executable) { // upgradeable program: dump its ELF from the programdata account, load it with --bpf-program
    const pdata = await c.getAccountInfo(new PublicKey(a.data.subarray(4, 36)));
    fs.writeFileSync(`accounts/${pk}.so`, pdata.data.subarray(45)); programs.push(pk); continue;
  }
  const data = Buffer.from(a.data);
  if (pk === GLOBAL_CONFIG) { patchedAck = data.readBigUInt64LE(1096).toString(); data.writeBigUInt64LE(0n, 1096); }
  write(pk, { lamports: a.lamports, data, owner: a.owner.toBase58(), executable: false });
}
if (patchedAck === null) throw new Error("Phoenix global configuration was not among the flows' accounts");
write(myPerm.toBase58(), { lamports: permAcc.lamports, data: permData, owner: permAcc.owner.toBase58(), executable: false });
// 50 USDC in each wallet's USDC token account (an SPL token account written directly)
const USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"), TOK = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ATA_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const usdcAccount = owner => {
  const ata = PublicKey.findProgramAddressSync([owner.toBuffer(), TOK.toBuffer(), USDC.toBuffer()], ATA_PROGRAM)[0];
  const t = Buffer.alloc(165); USDC.toBuffer().copy(t, 0); owner.toBuffer().copy(t, 32); t.writeBigUInt64LE(50_000_000n, 64); t[108] = 1;
  write(ata.toBase58(), { lamports: 2039280, data: t, owner: TOK.toBase58(), executable: false });
  return ata.toBase58();
};
const ata = usdcAccount(trader.publicKey), playerAta = usdcAccount(player.publicKey);
const slot = await c.getSlot("confirmed");
const meta = { forkedFromSlot: slot, trader: T, traderPda: reg.traderPda, ata, player: P, playerTraderPda: regP.traderPda, playerAta, onboarder: onb.publicKey.toBase58(),
  order: { market: "SOL", lots: lots.toString(), baseUnits: open.baseUnits, mainnetEntryPrice: open.quote.entryPrice, notionalUsd: open.notionalUsd, limitPrice: open.limitPrice, closeLimitPrice: close.limitPrice },
  flight: { builderFeeBps: FLIGHT_BPS, playerOrderUsd: pOpen.notionalUsd, program: px.FLIGHT_PROGRAM.toBase58() },
  patches: { globalConfigAckRestartSlot: { account: GLOBAL_CONFIG, from: patchedAck, to: "0" }, onboarderPermission: { from: realPermKey.toBase58(), to: myPerm.toBase58() } },
  programs, missing, accounts: list.length, megabytes: +(bytes / 1e6).toFixed(1) };
fs.writeFileSync("meta.json", JSON.stringify(meta, null, 1));
console.log(`built ${Object.keys(flows).length} steps from mainnet slot ${slot}: ${list.length} accounts (${meta.megabytes} MB), programs ${programs.join(", ")}; created by the flows: ${missing.length}`);
console.log(`order: ${lots} lots SOL (${open.baseUnits} SOL, ~${open.notionalUsd.toFixed(2)} USD); Flight builder fee ${FLIGHT_BPS} bps`);
