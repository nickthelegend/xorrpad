// The pad (session simulator = the firmware's own signing code) signs a desk-built return of funds
// from its venue owner on mainnet after a 3.8 s hold, and refuses a message with two transfers.
// Signed only; nothing is sent (the simulator's key holds no funds).
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { randomUUID, verify, createPublicKey } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { PublicKey, SystemProgram, TransactionMessage, VersionedTransaction } from '@solana/web3.js';

test('pad signs one reviewed return transfer from its venue owner and refuses two', { skip: process.env.XORR_LIVE !== '1' && 'set XORR_LIVE=1 for mainnet reads' }, async () => {
  const data = await mkdtemp(path.join(tmpdir(), 'venue-return-'));
  Object.assign(process.env, { XORR_USER_DATA: data, PAD_TOKEN: 'venue-return-test', XORR_ALLOW_MAINNET: 'I_ACKNOWLEDGE_REAL_FUNDS' });
  for (const k of ['SOLANA_RPC', 'XORR_LOCALFORK', 'PMAMM_RPC']) delete process.env[k];
  const { createServer } = await import('../main/server.mjs');
  const { Memory } = await import('../main/memory.mjs');
  const { SessionPadSimulator } = await import('../../tools/padsim/session.mjs');
  const { signVenueOrder } = await import('../main/pad-venue-owner.mjs');
  const { mainnetConnection } = await import('../main/venue-route.mjs');
  const server = createServer(new Memory({ db: path.join(data, 'memory.db') }));
  await new Promise(r => server.listen(8724, '127.0.0.1', r));
  const pad = new SessionPadSimulator({ device: 'xorrpad-return', code: '246810', sessionStateFile: path.join(data, 'pad.json'), serial: true });
  pad.firmware = '4.0.0'; const { port } = await pad.listen(8725);
  let reviews = 0;
  pad.on('session_review', () => { reviews++; setTimeout(() => pad.approveSign({ reviewed: true, heldMs: 3800 }).catch(() => {}), 300); });
  try {
    const peer = server.padlink.attach(net.createConnection(port, '127.0.0.1'), 'usb');
    for (let i = 0; i < 400 && !(peer.candidate || server.padlink.pendingPairings.has(pad.device)); i++) await delay(25);
    server.padlink.pair(pad.pairing);
    for (let i = 0; i < 400 && !(peer.verified && pad.verified); i++) await delay(25);
    const owner = (await server.padlink.sessionStatus(pad.device)).venuePublicKey;
    assert.ok(owner, 'pad reports a venue owner');
    const c = await mainnetConnection(), from = new PublicKey(owner), to = new PublicKey('DZzTzyFtWHYfwY7Njy6F47XgC2vBqfNf3wXc517QrBYi');
    const build = async n => { const { blockhash } = await c.getLatestBlockhash('confirmed');
      const ixs = Array.from({ length: n }, () => SystemProgram.transfer({ fromPubkey: from, toPubkey: to, lamports: 1000 }));
      return new VersionedTransaction(new TransactionMessage({ payerKey: from, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message()); };
    const order = tx => ({ id: randomUUID(), owner, tx, cluster: 'mainnet-beta', summary: ['Return 0.000001 SOL', 'to ' + to.toBase58()], expires: Date.now() + 85000 });
    const live = server.padlink.sessionPeer(pad.device);
    const tx = await build(1);
    const raw = Buffer.from(await signVenueOrder(live, server.padlink, order(tx), c, () => true), 'base64');
    const signed = VersionedTransaction.deserialize(raw);
    const pub = createPublicKey({ format: 'der', type: 'spki', key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), from.toBuffer()]) });
    assert.ok(verify(null, Buffer.from(signed.message.serialize()), pub, Buffer.from(signed.signatures[0])), 'venue owner signature verifies');
    assert.ok(reviews >= 1, 'the pad showed the review');
    const err = await signVenueOrder(server.padlink.sessionPeer(pad.device), server.padlink, order(await build(2)), c, () => true).then(() => null, e => e);
    assert.match(err?.message || '', /Venue owner refused/);
  } finally {
    await new Promise(r => server.close(r)); pad.close?.(); delete process.env.XORR_ALLOW_MAINNET;
  }
});
