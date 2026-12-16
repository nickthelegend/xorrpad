/** Desk-managed provider files stay local. Other saved credentials use Electron safeStorage. */
import { mkdir, readFile, writeFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import {homedir} from 'node:os';
import {parseEnv} from 'node:util';
import {randomUUID, randomBytes} from 'node:crypto';
import { appDataDir } from './permissions.mjs';
const ENV = {openai:'OPENAI_API_KEY',groq:'GROQ_API_KEY'};
const FILE_KEYS = {anthropic:'ANTHROPIC_API_KEY',deepgram:'DEEPGRAM_API_KEY'};
const NAMES = new Set(['anthropic','openai','deepgram','groq','tailscale','pad-token']);
export class Credentials {
  constructor({dir = appDataDir(), configDir = path.join(homedir(), '.config', 'grokbot')} = {}) {
    this.dir = dir;
    this.configDir = configDir;
  }
  file(name) {
    if (!NAMES.has(name)) throw new Error('invalid credential name');
    return path.join(this.dir, `${name}.encrypted`);
  }
  async storage() {
    if (!process.versions.electron) throw new Error('Setup required: Electron safeStorage encryption');
    const {safeStorage} = await import('electron');
    if (!safeStorage.isEncryptionAvailable() || safeStorage.getSelectedStorageBackend?.() === 'basic_text')
      throw new Error('Setup required: Electron safeStorage encryption');
    return safeStorage;
  }
  async get(name) {
    if (Object.hasOwn(FILE_KEYS, name)) {
      const variable = FILE_KEYS[name];
      try {
        const source = await readFile(path.join(this.configDir, name + '.env'), 'utf8');
        const assignment = source.split(/\r?\n/).find(line =>
          new RegExp('^\\s*(?:export\\s+)?' + variable + '\\s*=').test(line));
        return assignment ? parseEnv(assignment)[variable]?.trim() || '' : '';
      } catch (error) {
        if (error.code === 'ENOENT') return '';
        throw new Error('Setup required: ' + variable);
      }
    }
    let bytes;
    try { bytes = await readFile(this.file(name)); }
    catch (e) {
      if (e.code !== 'ENOENT') throw e;
      // A headless backend (no Electron) takes keys from its process environment, by variable name only.
      return (!process.versions.electron && ENV[name] && process.env[ENV[name]]) || '';
    }
    return (await this.storage()).decryptString(bytes);
  }
  async set(name, value) {
    if (Object.hasOwn(FILE_KEYS, name)) throw new Error('Set ' + FILE_KEYS[name] + ' in ~/.config/grokbot/' + name + '.env');
    const file = this.file(name);
    if (typeof value !== 'string' || value.length > 16384 || /[\r\n]/.test(value)) throw new Error('invalid API key');
    if (!value.trim()) { await rm(file,{force:true}); return; }
    const encrypted = (await this.storage()).encryptString(value.trim());
    await mkdir(this.dir,{recursive:true,mode:0o700});
    const temp=file+'.'+randomUUID()+'.tmp';
    try {await writeFile(temp,encrypted,{mode:0o600,flag:'wx'});await rename(temp,file);}
    finally {encrypted.fill(0);await rm(temp,{force:true});}
  }
  async masked(name) { const key = await this.get(name); return !key ? '' : Object.hasOwn(FILE_KEYS, name) ? 'Configured' : `••••${key.slice(-4)}`; }
}
/** The desk's pad token: the saved one, else PAD_TOKEN, else a new random one, saved (Electron safeStorage) for the next
 * start. The backend listens on the LAN (0.0.0.0) for the pad, so a well-known default token ("xorrpad-dev", until
 * Dec 16) opened every authenticated route to anyone on the same network. */
export async function padToken(credentials, env = process.env) {
  const saved = await credentials.get('pad-token').catch(() => '');
  if (saved) return {token: saved, source: 'saved', persisted: true};
  if (env.PAD_TOKEN) return {token: env.PAD_TOKEN, source: 'env', persisted: false};
  const token = randomBytes(16).toString('hex');
  try { await credentials.set('pad-token', token); return {token, source: 'generated', persisted: true}; }
  catch (e) { return {token, source: 'generated', persisted: false, error: e.message}; }
}
