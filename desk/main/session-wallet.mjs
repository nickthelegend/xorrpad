import { genesisOk, isLocalForkGenesis, localForkActive } from './localfork.mjs';
/** An optional signer. Secret material never appears in this module's results. */
import { constants } from 'node:fs';
import { open, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Keypair } from '@solana/web3.js';
import { appDataDir } from './permissions.mjs';
import { decide } from './decide.mjs';

export const MAINNET_ACK = 'XORR_ALLOW_MAINNET=I_ACKNOWLEDGE_REAL_FUNDS';
const GENESIS = {devnet:'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
  'mainnet-beta':'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'};
const permits = new WeakMap();
const digest = tx => createHash('sha256').update(tx.message.serialize()).digest('hex');
/** Mainnet signing needs the real-funds acknowledgement, except against the opted-in local fork:
 * before the RPC answers, a loopback fork endpoint may proceed; once it answers, only the local fork's
 * own genesis is exempt, so a loopback proxy to real mainnet still needs the acknowledgement. */
export function assertSigningCluster(cluster, {endpoint, genesisHash} = {}) {
  if (!(cluster in GENESIS)) throw new Error('signing requires devnet or mainnet-beta');
  const fork = genesisHash === undefined ? localForkActive(endpoint) : isLocalForkGenesis(genesisHash, endpoint);
  if (cluster === 'mainnet-beta' && !fork && process.env.XORR_ALLOW_MAINNET !== 'I_ACKNOWLEDGE_REAL_FUNDS')
    throw new Error(`Mainnet signing refused: ${MAINNET_ACK}`);
}
/** A single-use capability bound to the exact message and the gate's exact size. */
/** A permit for one owner-clicked transfer from the session wallet to the paired pad's own venue key (desk UI
 * "Move to pad", local only). Only System transfer, the receiver's USDC account and a USDC transfer may appear,
 * and every transfer must land on `to` or its USDC account: nothing else can be signed with it. */
export function authorizeFundPad(transaction, {to, usdcAccount, cluster, ttlMs = 60000}) {
  const keys = transaction.message.staticAccountKeys.map(k => k.toBase58());
  const allowed = new Set(['11111111111111111111111111111111','ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
    'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA','ComputeBudget111111111111111111111111111111']);
  for (const ix of transaction.message.compiledInstructions) {
    const program = keys[ix.programIdIndex];
    if (!allowed.has(program)) throw new Error(`fund-pad transfer may not call ${program}`);
    if (program === '11111111111111111111111111111111' && keys[ix.accountKeyIndexes[1]] !== to) throw new Error('SOL must go to the pad venue owner');
    if (program === 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' && keys[ix.accountKeyIndexes[2]] !== usdcAccount) throw new Error('USDC must go to the pad venue owner');
  }
  const permit = Object.freeze({});
  permits.set(permit,{hash:digest(transaction),expiresAt:Date.now() + ttlMs,cluster});
  return permit;
}
export function authorizeSigning(transaction, entry, brief, policy, context = {}) {
  if (entry.state !== 'accepted' || Date.now() >= entry.expiresAt) throw new Error('signal is not accepted or has expired');
  const proposal = entry.proposal;
  const verdict = decide({...proposal.signal,sizeUsd:proposal.verdict.sizeUsd},brief,{policy,...context});
  if (proposal.verdict.action !== 'EXECUTE' || verdict.action !== 'EXECUTE' || verdict.sizeUsd !== proposal.verdict.sizeUsd ||
    (entry.automatic && !verdict.autoAccept)) throw new Error(`signing gate refused: ${verdict.ruleId}`);
  const permit = Object.freeze({});
  permits.set(permit,{hash:digest(transaction),expiresAt:entry.expiresAt,cluster:entry.cluster});
  return permit;
}
export class SessionWallet {
  #dir; #storage; #name;
  /** `name` keeps other local keys (the grant agent's) in their own files; the default is the session wallet. */
  constructor({dir = appDataDir(), name = 'session-wallet'} = {}) { this.#dir = dir; this.#name = name; }
  async #backend() {
    if (!this.#storage) this.#storage = (async () => {
      if (process.versions.electron) {
        const {safeStorage} = await import('electron');
        if (!safeStorage.isEncryptionAvailable() || safeStorage.getSelectedStorageBackend?.() === 'basic_text')
          throw new Error('Setup required: Electron safeStorage encryption');
        return safeStorage;
      }
      return null;
    })();
    return this.#storage;
  }
  async #file() { return path.join(this.#dir,this.#name+((await this.#backend()) ? '.encrypted' : '.node.key')); }
  async #load() {
    const file = await this.#file();
    let fd;
    try {
      fd = await open(file,constants.O_RDONLY | constants.O_NOFOLLOW);
      const stat = await fd.stat();
      if (!stat.isFile() || (stat.mode & 0o077) !== 0 || (process.getuid && stat.uid !== process.getuid()))
        throw new Error('session wallet file must be owned by this user with mode 0600; group/world-readable files are refused');
      const bytes = await fd.readFile();
      const storage = await this.#backend();
      const secret = storage ? Buffer.from(storage.decryptString(bytes),'base64') : bytes;
      try { return Keypair.fromSecretKey(Uint8Array.from(secret)); } finally { secret.fill(0); }
    } catch (e) {
      if (e.code === 'ENOENT') throw new Error('Setup required: create or import a session wallet');
      throw e;
    } finally { await fd?.close(); }
  }
  async create() { return this.#save(Keypair.generate()); }
  async import(secret) {
    let bytes;
    if (Array.isArray(secret) && secret.length === 64 && secret.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) bytes = Uint8Array.from(secret);
    else if (typeof secret === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(secret)) bytes = Uint8Array.from(Buffer.from(secret,'base64'));
    else throw new Error('import requires a 64-byte secret key as a JSON byte array or base64');
    try { if (bytes.length !== 64) throw new Error('import requires a 64-byte secret key'); return await this.#save(Keypair.fromSecretKey(bytes)); }
    finally { bytes.fill(0); }
  }
  async #save(keypair) {
    let secret;
    try {
      await mkdir(this.#dir,{recursive:true,mode:0o700});
      const storage = await this.#backend();
      secret = storage ? storage.encryptString(Buffer.from(keypair.secretKey).toString('base64')) : Buffer.from(keypair.secretKey);
      const fd = await open(await this.#file(),'wx',0o600);
      try { await fd.writeFile(secret); await fd.sync(); } finally { await fd.close(); }
      return {publicKey:keypair.publicKey.toBase58()};
    } finally { secret?.fill(0); keypair.secretKey.fill(0); }
  }
  async info() {
    const keypair = await this.#load();
    try { return {publicKey:keypair.publicKey.toBase58()}; } finally { keypair.secretKey.fill(0); }
  }
  /** Grant agent signing. No per-trade permit: the grant program enforces caps, markets and expiry
   * on chain. This only refuses anything that is not a grant trade: the agent must be the fee payer and
   * sole signer, and every instruction must be a compute limit, a token-account setup or `execute`. */
  async signGrantTrade(transaction, {cluster, connection, check}) {
    assertSigningCluster(cluster, {endpoint: connection?.rpcEndpoint});
    const genesisHash = connection && await connection.getGenesisHash();
    if (!connection || !genesisOk(cluster, genesisHash, connection.rpcEndpoint)) throw new Error('signing RPC genesis does not match the cluster');
    assertSigningCluster(cluster, {endpoint: connection.rpcEndpoint, genesisHash});
    const keypair = await this.#load();
    try {
      if (!transaction.feePayer?.equals(keypair.publicKey)) throw new Error('the agent must pay its own fees');
      check(transaction, keypair.publicKey);
      transaction.sign(keypair);
      return transaction;
    } finally { keypair.secretKey.fill(0); }
  }
  /** Strategy-market fees: a hired strategy's per-signal USDC payment to its author. No per-use
   * prompt; `check` (strategy-market.mjs) must accept the exact transfer, its size cap and recipient,
   * and only the local fork or devnet are ever signed for. */
  async signStrategyPayment(transaction, {cluster, connection, check}) {
    if (!['devnet','mainnet-beta'].includes(cluster)) throw new Error('signing requires devnet or the local fork');
    const genesisHash = connection && await connection.getGenesisHash();
    if (!connection || !genesisOk(cluster, genesisHash, connection.rpcEndpoint)) throw new Error('signing RPC genesis does not match the cluster');
    if (cluster === 'mainnet-beta' && !isLocalForkGenesis(genesisHash, connection.rpcEndpoint))
      throw new Error('Setup required: mainnet strategy payments are not enabled (real funds)');
    const keypair = await this.#load();
    try {
      if (!transaction.feePayer?.equals(keypair.publicKey)) throw new Error('the hiring agent must pay its own fees');
      check(transaction, keypair.publicKey);
      transaction.sign(keypair);
      return transaction;
    } finally { keypair.secretKey.fill(0); }
  }
  async sign(transaction, {permit,cluster,connection,recheck} = {}) {
    assertSigningCluster(cluster, {endpoint: connection?.rpcEndpoint});
    const grant = permits.get(permit);
    if (!grant || grant.hash !== digest(transaction) || grant.cluster !== cluster || Date.now() >= grant.expiresAt)
      throw new Error('session signing requires a fresh gate capability for this exact transaction');
    permits.delete(permit);
    const genesisHash = connection && await connection.getGenesisHash();
    if (!connection || !genesisOk(cluster, genesisHash, connection.rpcEndpoint)) throw new Error('signing RPC genesis does not match the permitted cluster');
    assertSigningCluster(cluster, {endpoint: connection.rpcEndpoint, genesisHash});
    const keypair = await this.#load();
    try {
      if (!transaction.message.staticAccountKeys[0].equals(keypair.publicKey)) throw new Error('session wallet must be the approved fee payer');
      if (recheck) await recheck();
      assertSigningCluster(cluster, {endpoint: connection.rpcEndpoint, genesisHash});
      if (Date.now() >= grant.expiresAt || grant.hash !== digest(transaction)) throw new Error('signing capability expired or transaction changed');
      transaction.sign([keypair]);
      return transaction;
    } finally { keypair.secretKey.fill(0); }
  }
}
