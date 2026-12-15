// Checks the X-Badge-* headers the Solana badge server signs onto every request an app makes
// (docs/LUA_API.md, "What your server receives"). Only a request that really came through the
// badge server, for this app, within a minute and not seen before, gets through.
export const BADGE_SERVER = process.env.BADGE_SERVER || 'https://badge-api.solana.com';

export interface KeySource {
  get(id: string): Promise<CryptoKey | null>;
}

/** Fetches the badge server's Ed25519 key, at most once a minute, all callers sharing one fetch. */
export function remoteKeys(server = BADGE_SERVER): KeySource {
  const keys = new Map<string, CryptoKey>();
  let fetching: Promise<void> | null = null;
  let fetchedAt = 0;
  return {
    async get(id) {
      if (!keys.has(id) && !fetching && Date.now() - fetchedAt > 60_000) {
        fetchedAt = Date.now();
        fetching = (async () => {
          const res = await fetch(`${server}/api/http/key`, { signal: AbortSignal.timeout(8_000) });
          const k = (await res.json()) as { id: string; key: string };
          const raw = Uint8Array.from(atob(k.key), (c) => c.charCodeAt(0));
          keys.set(k.id, await crypto.subtle.importKey('raw', raw, 'Ed25519', false, ['verify']));
        })()
          .catch(() => {
            fetchedAt = 0;
          })
          .finally(() => {
            fetching = null;
          });
      }
      if (!keys.has(id) && fetching) await fetching;
      return keys.get(id) ?? null;
    },
  };
}

export interface BadgeCaller {
  badge: string;
  user: string;
}

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

export function makeVerifier(app: string, keys: KeySource, now = () => Date.now()) {
  const seen = new Map<string, number>();
  function once(id: string): boolean {
    const t = now();
    for (const [k, at] of seen) if (t - at > 120_000) seen.delete(k);
    if (seen.has(id)) return false;
    seen.set(id, t);
    return true;
  }
  /** The badge behind a request, or a reason it isn't trusted. `url` is the public URL the badge asked for. */
  return async function verify(
    method: string,
    url: string,
    headers: Headers,
    body: string,
  ): Promise<{ ok: true; caller: BadgeCaller } | { ok: false; why: string }> {
    const h = (n: string) => headers.get(n) ?? '';
    if (h('x-badge-app') !== app) return { ok: false, why: 'wrong app' };
    const time = Number(h('x-badge-time'));
    if (!(Math.abs(now() - time) < 60_000)) return { ok: false, why: 'stale' };
    const reqId = h('x-badge-request');
    if (!reqId) return { ok: false, why: 'no request id' };
    const key = await keys.get(h('x-badge-key'));
    if (!key) return { ok: false, why: 'unknown key' };
    const hash = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body)));
    const signed = [
      'badge-http-v1',
      method,
      url,
      hash,
      app,
      h('x-badge-id'),
      h('x-badge-user'),
      h('x-badge-time'),
      reqId,
    ].join('\n');
    let sig: Uint8Array<ArrayBuffer>;
    try {
      sig = Uint8Array.from(atob(h('x-badge-signature')), (c) => c.charCodeAt(0));
    } catch {
      return { ok: false, why: 'bad signature' };
    }
    const good = await crypto.subtle.verify('Ed25519', key, sig, new TextEncoder().encode(signed));
    if (!good) return { ok: false, why: 'bad signature' };
    if (!once(reqId)) return { ok: false, why: 'replay' };
    return { ok: true, caller: { badge: h('x-badge-id'), user: h('x-badge-user') } };
  };
}
