// Solana JSON-RPC over fetch. SOLANA_RPC_URL wins; the public mainnet endpoint is the fallback.
export const RPC_URL = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';

export class RpcError extends Error {
  /** A failed preflight's program logs (the node's simulation), for the server log. */
  constructor(message: string, readonly code?: number, readonly logs?: string[]) {
    super(message);
  }
}

let nextId = 1;

export async function rpc<T = any>(method: string, params: unknown[] = [], url = RPC_URL): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
        signal: AbortSignal.timeout(10_000),
      });
      if (res.status === 429 || res.status >= 500) throw new RpcError(`RPC ${method}: HTTP ${res.status}`, res.status);
      const body = (await res.json()) as { result?: T; error?: { code: number; message: string; data?: { logs?: string[] } } };
      if (body.error) throw new RpcError(`RPC ${method}: ${body.error.message}`, body.error.code, body.error.data?.logs ?? undefined);
      return body.result as T;
    } catch (e) {
      lastErr = e;
      // A node-level refusal (bad params) won't change on retry.
      if (e instanceof RpcError && e.code !== undefined && e.code < 0) throw e;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}
