// MIT · Copyright (c) 2026 Nivesh Gajengi
/** A headless backend (no Electron) reads provider keys from its process environment by variable
 * name; it never writes them to disk, and a stored Electron credential would still win. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Credentials} from '../main/credentials.mjs';

test('headless backend reads provider keys from the environment and never persists them', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'xorr-cred-env-'));
  const saved = process.env.OPENAI_API_KEY;
  try {
    delete process.env.OPENAI_API_KEY;
    const credentials = new Credentials({dir});
    assert.equal(await credentials.get('openai'), '');
    process.env.OPENAI_API_KEY = 'env-only-test-value-1234';
    assert.equal(await credentials.get('openai'), 'env-only-test-value-1234');
    assert.equal(await credentials.masked('openai'), '••••1234');
    assert.equal(await credentials.get('pad-token'), '', 'only provider keys map to environment variables');
    await assert.rejects(credentials.set('openai', 'x'), /Setup required: Electron safeStorage encryption/);
    assert.deepEqual(await readdir(dir), [], 'nothing written to disk');
  } finally {
    await rm(dir,{recursive:true,force:true});
    if (saved === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = saved;
  }
});

test('desk reads only the named Anthropic assignment and reports presence without key characters', async t => {
  const dir=await mkdtemp(path.join(tmpdir(),'xorr-key-file-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const credentials=new Credentials({dir,configDir:dir});
  assert.equal(await credentials.masked('anthropic'),'');
  const file=path.join(dir,'anthropic.env');
  await writeFile(file,'OTHER=ignore\n# ANTHROPIC_API_KEY=ignore\n');
  assert.equal(await credentials.get('anthropic'),'');
  await writeFile(file,'OTHER=ignore\nexport ANTHROPIC_API_KEY="parser-fixture" # comment\n');
  assert.equal(await credentials.get('anthropic'),'parser-fixture');
  assert.equal(await credentials.masked('anthropic'),'Configured');
  await assert.rejects(credentials.set('anthropic',''),/anthropic\.env/);
});
