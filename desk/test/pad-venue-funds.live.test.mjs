import test from 'node:test';
import assert from 'node:assert/strict';
import { venueOwnerFunds, fundingGaps } from '../main/pad-venue-funds.mjs';

// Live mainnet read (no signing): the public USDC holder the Jupiter sim test also uses.
const HOLDER = process.env.XORR_TEST_USDC_HOLDER || 'AYcun6jaNoFAxaNjiyf1vyaWoFCxQVnoRnKQXHzHcjHT';
test('reads SOL and USDC of a mainnet address', { skip: process.env.XORR_LIVE !== '1' && 'set XORR_LIVE=1 for mainnet reads' }, async () => {
  const f = await venueOwnerFunds(HOLDER);
  assert.equal(f.owner, HOLDER); assert.equal(f.cluster, 'mainnet-beta');
  assert.ok(f.sol >= 0 && f.usdc > 0, JSON.stringify(f));
});
test('a bad owner fails loudly', async () => {
  await assert.rejects(venueOwnerFunds('not-a-key', {}), /did not report a venue owner/);
});
test('funding gaps name each missing piece', () => {
  assert.deepEqual(fundingGaps({ sol: 0.05, usdc: 20, mainnetSigning: true }), []);
  const g = fundingGaps({ sol: 0, usdc: 3, mainnetSigning: false }, 15);
  assert.equal(g.length, 3); assert.match(g[1], /15 USDC/);
});

test('a USDC and a SOL return simulate on mainnet from a funded owner', { skip: process.env.XORR_LIVE !== '1' && 'set XORR_LIVE=1 for mainnet reads' }, async () => {
  const { buildReturn } = await import('../main/pad-venue-funds.mjs');
  const { mainnetConnection, simulateOnMainnet } = await import('../main/venue-route.mjs');
  const c = await mainnetConnection(), to = 'DZzTzyFtWHYfwY7Njy6F47XgC2vBqfNf3wXc517QrBYi';
  for (const [asset, amount] of [['USDC', '1'], ['SOL', '0.001']]) {
    const b = await buildReturn({ owner: HOLDER, to, asset, amount, connection: c });
    const sim = await simulateOnMainnet(c, b.tx);
    assert.ok(sim.ok, asset + ' ' + JSON.stringify(sim));
  }
});
test('returns refuse bad input before touching the chain', async () => {
  const { buildReturn } = await import('../main/pad-venue-funds.mjs');
  await assert.rejects(buildReturn({ owner: HOLDER, to: 'nope', asset: 'SOL', amount: '1', connection: {} }), /valid Solana address/);
  await assert.rejects(buildReturn({ owner: HOLDER, to: HOLDER, asset: 'SOL', amount: '1', connection: {} }), /different address/);
  await assert.rejects(buildReturn({ owner: HOLDER, to: 'DZzTzyFtWHYfwY7Njy6F47XgC2vBqfNf3wXc517QrBYi', asset: 'BONK', amount: '1', connection: {} }), /SOL or USDC/);
});
