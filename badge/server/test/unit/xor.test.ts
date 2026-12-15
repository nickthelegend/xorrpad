// The XOR routes when XOR Live can't be reached (a port nothing listens on: a real refusal, no stand-in),
// what the server refuses before asking XOR Live at all, and which network a fill is reported on.
import { expect, test } from 'bun:test';
import { createApp } from '../../src/app';
import { makeVerifier } from '../../src/badge';
import { network, reportFill } from '../../src/xor';
import { testBadge } from '../helpers';

const ORIGIN = 'https://xorr-badge.test';
const NOBODY = 'http://127.0.0.1:8829'; // nothing listens here

async function setup() {
  const b = await testBadge();
  const lines: string[] = [];
  const app = createApp({ origin: ORIGIN, verify: makeVerifier('xorr', b.keys), xorLive: NOBODY, log: (l) => lines.push(l) });
  const call = async (method: string, path: string, body = '') => {
    const res = await app(new Request(ORIGIN + path, { method, headers: await b.sign(method, ORIGIN + path, body), body: body || undefined }));
    return { status: res.status, body: (await res.json()) as any };
  };
  return { call, lines };
}

test('GET /b/xor with XOR Live down answers "XOR offline" (503) and logs why', async () => {
  const { call, lines } = await setup();
  expect(await call('GET', '/b/xor')).toEqual({ status: 503, body: { err: 'XOR offline' } });
  expect(lines.some((l) => l.includes('XOR Live unreachable at http://127.0.0.1:8829'))).toBe(true);
});

test('an order for an XOR call is buy only, from the amount menu, and needs XOR Live', async () => {
  const { call } = await setup();
  expect((await call('POST', '/b/order', JSON.stringify({ market: 'xor', callId: 'c7f3a1', side: 'sell', usd: 5 }))).body.err).toBe('XOR calls are buy only');
  expect((await call('POST', '/b/order', JSON.stringify({ market: 'xor', callId: 'c7f3a1', side: 'buy', usd: 2.5 }))).status).toBe(400);
  expect((await call('POST', '/b/order', JSON.stringify({ market: 'xor', callId: 'c7f3a1', side: 'buy', usd: 101 }))).status).toBe(400);
  // Any whole dollar is an amount now: $7 gets as far as asking XOR Live (offline in this test).
  expect(await call('POST', '/b/order', JSON.stringify({ market: 'xor', callId: 'c7f3a1', side: 'buy', usd: 7 }))).toEqual({ status: 503, body: { err: 'XOR offline' } });
  // Closing XOR's position needs its mint; a malformed mint is refused before anything is built.
  expect((await call('POST', '/b/order', JSON.stringify({ market: 'xor', callId: 'c7f3a1', side: 'sell', all: true }))).body.err).toBe('unknown market');
  expect((await call('POST', '/b/order', JSON.stringify({ market: 'xor', callId: 'c7f3a1', side: 'sell', all: true, mint: 'not-a-mint' }))).body.err).toBe('bad mint');
  expect((await call('POST', '/b/order', JSON.stringify({ mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', side: 'buy', usd: 0 }))).status).toBe(400);
  expect(await call('POST', '/b/order', JSON.stringify({ market: 'xor', callId: 'c7f3a1', side: 'buy', usd: 5 }))).toEqual({ status: 503, body: { err: 'XOR offline' } });
  expect((await call('POST', '/b/order', JSON.stringify({ market: 'xor', callId: '../x', side: 'buy', usd: 5 }))).body.err).toBe('bad call id');
});

test('fills are reported as "sim" on a local validator and "mainnet" otherwise', () => {
  expect(network('http://127.0.0.1:18899')).toBe('sim');
  expect(network('http://localhost:8899')).toBe('sim');
  expect(network('https://mainnet.helius-rpc.com/?api-key=x')).toBe('mainnet');
});

test('without XOR_FILL_TOKEN a fill is not reported, and says so', async () => {
  const r = await reportFill(NOBODY, undefined, { callId: 'c7f3a1', via: 'badge', network: 'sim', signature: 'x' });
  expect(r).toEqual({ ok: false, why: 'XOR_FILL_TOKEN is not set, fill not reported' });
  const down = await reportFill(NOBODY, 't', { callId: 'c7f3a1', via: 'badge', network: 'sim', signature: 'x' });
  expect(down.ok).toBe(false);
  expect(down.why).toContain('XOR Live unreachable');
});
