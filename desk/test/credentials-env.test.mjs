// MIT · Copyright (c) 2026 Nivesh Gajengi
/** A headless backend (no Electron) reads provider keys from its process environment by variable
 * name; it never writes them to disk, and a stored Electron credential would still win. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Credentials} from '../main/credentials.mjs';

test('headless backend reads provider keys from the environment and never persists them', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'xorr-cred-env-'));
  const saved = process.env.ANTHROPIC_API_KEY;
  try {
    delete process.env.ANTHROPIC_API_KEY;
    const credentials = new Credentials({dir});
    assert.equal(await credentials.get('anthropic'), '');
    process.env.ANTHROPIC_API_KEY = 'env-only-test-value-1234';
    assert.equal(await credentials.get('anthropic'), 'env-only-test-value-1234');
    assert.equal(await credentials.masked('anthropic'), '••••1234');
    assert.equal(await credentials.get('pad-token'), '', 'only provider keys map to environment variables');
    await assert.rejects(credentials.set('anthropic', 'x'), /Setup required: Electron safeStorage encryption/);
    assert.deepEqual(await readdir(dir), [], 'nothing written to disk');
  } finally {
    if (saved === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = saved;
  }
});
