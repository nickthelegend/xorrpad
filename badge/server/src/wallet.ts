// The XORR server's built-in wallet: one Solana keypair in a key file, made on first start. The badge never holds a
// key (Solana OS gives apps no signing); this server signs the owner's badge trades with it, inside guard.ts's limits.
//
// The secret key lives only in a private field. Nothing here logs, prints, returns or serializes it: JSON.stringify,
// console.log and Bun.inspect of a HotWallet all show the public address alone.
import { Keypair, VersionedTransaction } from '@solana/web3.js';
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export class WalletSetupError extends Error {}

export class HotWallet {
  #kp: Keypair;
  readonly address: string;

  private constructor(kp: Keypair) {
    this.#kp = kp;
    this.address = kp.publicKey.toBase58();
  }

  get publicKey() {
    return this.#kp.publicKey;
  }

  /** Signs a transaction whose fee payer is this wallet. */
  sign(tx: VersionedTransaction) {
    tx.sign([this.#kp]);
  }

  toJSON() {
    return { address: this.address };
  }

  toString() {
    return `HotWallet(${this.address})`;
  }

  [Symbol.for('nodejs.util.inspect.custom')]() {
    return this.toString();
  }

  /**
   * The wallet in `path` (a solana-keygen style JSON array of 64 bytes), made there with mode 600 when the file
   * doesn't exist yet. A key file anyone else can read is refused, not used.
   */
  static loadOrCreate(path: string): { wallet: HotWallet; created: boolean } {
    if (!path) throw new WalletSetupError('Setup required: XORR_BADGE_WALLET_KEY (the path of the server wallet key file)');
    if (!existsSync(path)) {
      const dir = dirname(path);
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
      const kp = Keypair.generate();
      // wx: never overwrite a key that appeared in the meantime.
      writeFileSync(path, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600, flag: 'wx' });
      chmodSync(path, 0o600);
      return { wallet: new HotWallet(kp), created: true };
    }
    const mode = statSync(path).mode & 0o777;
    if (mode & 0o077) {
      throw new WalletSetupError(`Setup required: the wallet key file ${path} is readable by others (mode ${mode.toString(8)}); run chmod 600 on it`);
    }
    let bytes: number[];
    try {
      bytes = JSON.parse(readFileSync(path, 'utf8'));
    } catch {
      throw new WalletSetupError(`Setup required: the wallet key file ${path} is not a JSON array of 64 numbers`);
    }
    if (!Array.isArray(bytes) || bytes.length !== 64 || !bytes.every((b) => Number.isInteger(b) && b >= 0 && b <= 255)) {
      throw new WalletSetupError(`Setup required: the wallet key file ${path} is not a JSON array of 64 numbers`);
    }
    let kp: Keypair;
    try {
      kp = Keypair.fromSecretKey(Uint8Array.from(bytes));
    } catch {
      throw new WalletSetupError(`Setup required: the wallet key file ${path} holds no valid Solana key`);
    }
    return { wallet: new HotWallet(kp), created: false };
  }
}
