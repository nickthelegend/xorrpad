// JSON-RPC to the local chain, and a phone wallet that pays a Solana Pay transaction request there.
import { Keypair, VersionedTransaction } from '@solana/web3.js';

export async function rpcAt<T = any>(url: string, method: string, params: unknown[] = []): Promise<T> {
  // The public mainnet RPC rate-limits bursts (HTTP 429, "rate limits exceeded"): back off and retry, then fail loudly.
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    const text = await res.text();
    let body: any;
    try { body = JSON.parse(text); } catch { body = { error: { message: `HTTP ${res.status}: not JSON-RPC` } }; }
    const limited = res.status === 429 || /rate limit/i.test(body.error?.message ?? '');
    if (limited && attempt < 6) { await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt)); continue; }
    if (body.error) throw new Error(`${method}: ${body.error.message}`);
    return body.result as T;
  }
}

/**
 * A phone wallet doing a Solana Pay transaction request: GET the link (label, icon), POST its
 * account, check the transaction asks only this wallet to sign, sign it and send it.
 */
export class Wallet {
  constructor(private forkUrl: string, private route: (req: Request) => Promise<Response> | Response, public kp = Keypair.generate()) {}
  get address() { return this.kp.publicKey.toBase58(); }

  async request(link: string) {
    if (!link.startsWith('solana:')) throw new Error(`not a Solana Pay link: ${link}`);
    const url = decodeURIComponent(link.slice('solana:'.length));
    const head = (await (await this.route(new Request(url))).json()) as any;
    const res = await this.route(new Request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ account: this.address }) }));
    const body = (await res.json()) as any;
    return { label: head.label as string, icon: head.icon as string, status: res.status, ...body } as { label: string; icon: string; status: number; transaction?: string; message?: string; error?: string };
  }

  /** Scan, approve and send; returns the signature once the fork has confirmed it. */
  async pay(link: string) {
    const r = await this.request(link);
    if (!r.transaction) throw new Error(`wallet got no transaction: ${r.status} ${r.error}`);
    const tx = VersionedTransaction.deserialize(Buffer.from(r.transaction, 'base64'));
    const signers = tx.message.staticAccountKeys.slice(0, tx.message.header.numRequiredSignatures).map((k) => k.toBase58());
    if (signers.length !== 1 || signers[0] !== this.address) throw new Error(`transaction wants other signers: ${signers.join(', ')}`);
    tx.sign([this.kp]);
    const b64 = Buffer.from(tx.serialize()).toString('base64');
    const sig = await rpcAt<string>(this.forkUrl, 'sendTransaction', [b64, { encoding: 'base64', skipPreflight: false, preflightCommitment: 'confirmed' }]).catch(async (e) => {
      const sim = await rpcAt<any>(this.forkUrl, 'simulateTransaction', [b64, { encoding: 'base64', commitment: 'confirmed' }]).catch(() => null);
      throw new Error(`${(e as Error).message}\n${(sim?.value?.logs ?? []).slice(-15).join('\n')}`);
    });
    for (let i = 0; i < 60; i++) {
      const st = await rpcAt<any>(this.forkUrl, 'getSignatureStatuses', [[sig]]);
      const s = st.value[0];
      if (s && (s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized')) {
        if (s.err) throw new Error(`swap failed on chain: ${JSON.stringify(s.err)}`);
        return { sig, message: r.message, label: r.label };
      }
      await Bun.sleep(500);
    }
    throw new Error(`not confirmed: ${sig}`);
  }

  async tokenBalance(mint: string) {
    const r = await rpcAt<any>(this.forkUrl, 'getTokenAccountsByOwner', [this.address, { mint }, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
    return r.value.reduce((a: number, v: any) => a + Number(v.account.data.parsed.info.tokenAmount.uiAmountString), 0);
  }
}
