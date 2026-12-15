import { expect, test } from 'bun:test';
import { makeVerifier } from '../../src/badge';
import { testBadge } from '../helpers';

const URL_ = 'https://xorr-badge.test/b/order';

test('a correctly signed request passes and names the badge', async () => {
  const b = await testBadge();
  const verify = makeVerifier('xorr', b.keys);
  const body = '{"m":"SOL","side":"buy","usd":5}';
  const r = await verify('POST', URL_, new Headers(await b.sign('POST', URL_, body)), body);
  expect(r).toEqual({ ok: true, caller: { badge: 'T3ST01', user: 'user-test' } });
});

test('a changed body, URL or method is refused', async () => {
  const b = await testBadge();
  const verify = makeVerifier('xorr', b.keys);
  const body = '{"usd":5}';
  const h = await b.sign('POST', URL_, body);
  expect((await verify('POST', URL_, new Headers(h), '{"usd":50}')).ok).toBe(false);
  expect((await verify('POST', URL_ + '?x=1', new Headers(h), body)).ok).toBe(false);
  expect((await verify('GET', URL_, new Headers(h), body)).ok).toBe(false);
});

test('a replayed request is refused the second time', async () => {
  const b = await testBadge();
  const verify = makeVerifier('xorr', b.keys);
  const h = await b.sign('GET', URL_);
  expect((await verify('GET', URL_, new Headers(h), '')).ok).toBe(true);
  expect(await verify('GET', URL_, new Headers(h), '')).toEqual({ ok: false, why: 'replay' });
});

test('another app, an old timestamp or an unknown key is refused', async () => {
  const b = await testBadge();
  const verify = makeVerifier('xorr', b.keys);
  expect(await verify('GET', URL_, new Headers(await b.sign('GET', URL_, '', { 'x-badge-app': 'snake' })), '')).toEqual({ ok: false, why: 'wrong app' });
  expect(await verify('GET', URL_, new Headers(await b.sign('GET', URL_, '', { 'x-badge-time': String(Date.now() - 120_000) })), '')).toEqual({ ok: false, why: 'stale' });
  expect(await verify('GET', URL_, new Headers(await b.sign('GET', URL_, '', { 'x-badge-key': 'nope' })), '')).toEqual({ ok: false, why: 'unknown key' });
});

test('a request signed by a different key is refused', async () => {
  const a = await testBadge();
  const b = await testBadge();
  const verify = makeVerifier('xorr', a.keys);
  expect(await verify('GET', URL_, new Headers(await b.sign('GET', URL_)), '')).toEqual({ ok: false, why: 'bad signature' });
});
