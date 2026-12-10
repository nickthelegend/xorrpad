// A test signing identity standing in for the badge server's key: requests are signed exactly as
// docs/LUA_API.md specifies, and the app's real verifier checks them.
import type { KeySource } from '../src/badge';

export async function testBadge(app = 'xorr') {
  const kp = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair;
  const keyId = 'test0000000000ab';
  const keys: KeySource = { get: async (id) => (id === keyId ? kp.publicKey : null) };
  async function sign(method: string, url: string, body = '', over: Partial<Record<string, string>> = {}) {
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body)))]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const h: Record<string, string> = {
      'x-badge-app': app,
      'x-badge-id': 'T3ST01',
      'x-badge-user': 'user-test',
      'x-badge-time': String(Date.now()),
      'x-badge-request': crypto.randomUUID().replace(/-/g, '').slice(0, 16),
      'x-badge-key': keyId,
      ...over,
    };
    const signed = ['badge-http-v1', method, url, hash, h['x-badge-app'], h['x-badge-id'], h['x-badge-user'], h['x-badge-time'], h['x-badge-request']].join('\n');
    const sig = new Uint8Array(await crypto.subtle.sign('Ed25519', kp.privateKey, new TextEncoder().encode(signed)));
    h['x-badge-signature'] = btoa(String.fromCharCode(...sig));
    return h;
  }
  return { keys, sign };
}
