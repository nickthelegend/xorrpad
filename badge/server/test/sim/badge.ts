// A simulated Breakpoint badge for tests. The app's real main.lua runs in Lua 5.5 (the badge's
// version) under test/sim/host.lua, which gives it only the badge's APIs and limits. This side plays
// the badge server: it signs each http request with the X-Badge-* headers exactly as
// docs/LUA_API.md specifies, enforces the documented limits (hosts list, 60 http calls and 30 rpc
// calls a virtual minute, 2 KB sent, ~3.5 KB answers, 6 s, the rpc method list) and forwards rpc
// to a real Solana node. Time is virtual: tick() moves the badge's clock and every timer with it.
import { spawn, type Subprocess } from 'bun';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface Obj { k: string; x: number; y: number; w?: number; h?: number; t?: string; c?: string | number; s?: number; a?: string; src?: string }
export interface Screen { objs: Obj[]; hint?: string; bg?: number; toast?: string; n: number }
type Signer = (method: string, url: string, body?: string) => Promise<Record<string, string>>;

const HTTP_LIMIT = 60, RPC_LIMIT = 30, SEND_LIMIT = 6, BODY_MAX = 2048, ANSWER_MAX = 3584;
const RPC_METHODS = new Set([
  'getAccountInfo', 'getBalance', 'getMultipleAccounts', 'getMinimumBalanceForRentExemption', 'getTokenAccountBalance',
  'getTokenAccountsByOwner', 'getTokenLargestAccounts', 'getTokenSupply', 'getSignaturesForAddress', 'getSignatureStatuses',
  'getTransaction', 'getFeeForMessage', 'simulateTransaction', 'sendTransaction', 'getSlot', 'getBlockHeight', 'getBlockTime',
  'getEpochInfo', 'getLatestBlockhash', 'isBlockhashValid', 'getRecentPrioritizationFees', 'getRecentPerformanceSamples',
  'getHealth', 'getVersion', 'getGenesisHash',
]);

export interface BadgeOptions {
  appDir: string;
  /** The app's `http` requests to these hosts go to these origins instead (the server under test). */
  route: Record<string, (req: Request) => Promise<Response> | Response>;
  sign: Signer;
  rpcUrl: string;
  /** What the badge server answers instead of making calls: "offline", "not linked", "denied". */
  refuse?: string;
  storage?: string;
  /** Override the app's hosts list (what the badge server allows). */
  hosts?: string[];
}

export class Badge {
  private proc!: Subprocess<'pipe', 'pipe', 'inherit'>;
  private lines: string[] = [];
  private waiters: (() => void)[] = [];
  private buf = '';
  screen: Screen = { objs: [], n: 0 };
  leds: number[] = [];
  ledHistory: number[][] = [];
  toasts: string[] = [];
  meshSent: { to: string; msg: any }[] = [];
  log: string[] = [];
  errors: string[] = [];
  exited = false;
  now = 0;
  http: { method: string; url: string; status?: number; err?: string; at: number }[] = [];
  rpcs: { method: string; err?: string; at: number }[] = [];
  hosts: string[];
  refuse?: string;
  storageFile: string;

  constructor(private o: BadgeOptions) {
    const manifest = JSON.parse(readFileSync(join(o.appDir, 'app.json'), 'utf8'));
    this.hosts = o.hosts ?? manifest.hosts ?? [];
    this.refuse = o.refuse;
    this.storageFile = o.storage ?? join(mkdtempSync(join(tmpdir(), 'xorr-sim-')), 'storage.json');
  }

  async boot() {
    this.proc = spawn({
      cmd: ['lua5.5', join(import.meta.dir, 'host.lua'), this.o.appDir, this.storageFile],
      stdin: 'pipe', stdout: 'pipe', stderr: 'inherit',
    });
    this.pump();
    await this.settle();
    return this;
  }

  private async pump() {
    const dec = new TextDecoder();
    for await (const chunk of this.proc.stdout) {
      this.buf += dec.decode(chunk);
      let i;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        this.lines.push(this.buf.slice(0, i));
        this.buf = this.buf.slice(i + 1);
        this.waiters.shift()?.();
      }
    }
    this.exited = true;
    for (const w of this.waiters.splice(0)) w();
  }

  private async next(): Promise<string | null> {
    while (!this.lines.length) {
      if (this.exited) return null;
      await new Promise<void>((r) => this.waiters.push(r));
    }
    return this.lines.shift()!;
  }

  /** Read until the host is idle, answering every http/rpc call it makes (in order), until none are left. */
  private async settle() {
    const calls: [string, number, any][] = [];
    for (;;) {
      const line = await this.next();
      if (line === null) return;
      const sp = line.indexOf(' ');
      const kind = sp < 0 ? line : line.slice(0, sp);
      const rest = sp < 0 ? '' : line.slice(sp + 1);
      if (kind === '@idle') {
        if (!calls.length) return;
        const [k, id, payload] = calls.shift()!;
        const answer = k === 'http' ? await this.doHttp(payload) : await this.doRpc(payload);
        this.write(`res ${id} ${JSON.stringify(answer)}`);
        continue;
      }
      if (kind === '@screen') { this.screen = JSON.parse(rest); if (this.screen.toast) this.toasts.push(this.screen.toast); }
      else if (kind === '@led') { this.leds = JSON.parse(rest); this.ledHistory.push(this.leds); }
      else if (kind === '@print') this.log.push(rest);
      else if (kind === '@mesh') { const s2 = rest.indexOf(' '); this.meshSent.push({ to: rest.slice(0, s2), msg: JSON.parse(rest.slice(s2 + 1)) }); }
      else if (kind === '@error') this.errors.push(rest);
      else if (kind === '@exit') this.exited = true;
      else if (kind === '@http' || kind === '@rpc') {
        const s2 = rest.indexOf(' ');
        calls.push([kind.slice(1), Number(rest.slice(0, s2)), JSON.parse(rest.slice(s2 + 1))]);
      }
    }
  }

  private write(line: string) {
    this.proc.stdin.write(line + '\n');
    this.proc.stdin.flush();
  }

  private recent(list: { at: number }[]) {
    return list.filter((c) => c.at > this.now - 60_000).length;
  }

  private async doHttp(p: { method: string; url: string; headers?: Record<string, string>; body?: string }) {
    const rec: (typeof this.http)[number] = { method: p.method, url: p.url, at: this.now };
    this.http.push(rec);
    const fail = (err: string) => ((rec.err = err), { ok: false, err });
    if (this.refuse) return fail(this.refuse);
    if (this.recent(this.http) > HTTP_LIMIT) return fail('too fast');
    const url = new URL(p.url);
    const allowed = this.hosts.some((h) => (h.startsWith('*.') ? url.hostname.endsWith(h.slice(1)) : url.hostname === h));
    if (!allowed) return fail('host not allowed');
    const body = p.body ?? '';
    if (new TextEncoder().encode(body).length > BODY_MAX) return fail('request too big');
    const handler = this.o.route[url.hostname];
    if (!handler) return fail('unreachable');
    const headers: Record<string, string> = { 'user-agent': 'SolanaOS-Badge/1', ...(p.headers ?? {}), ...(await this.o.sign(p.method, p.url, body)) };
    let res: Response;
    try {
      res = await Promise.race([
        Promise.resolve(handler(new Request(p.url, { method: p.method, headers, body: body || undefined }))),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 6000)),
      ]);
    } catch (e) {
      return fail(String((e as Error).message) === 'timeout' ? 'timeout' : 'unreachable');
    }
    let text = await res.text();
    const truncated = new TextEncoder().encode(text).length > ANSWER_MAX;
    if (truncated) text = text.slice(0, ANSWER_MAX);
    rec.status = res.status;
    return { ok: true, res: { status: res.status, body: text, type: res.headers.get('content-type') ?? '', truncated } };
  }

  private async doRpc(p: { method: string; params: unknown; cluster: string }) {
    const rec: (typeof this.rpcs)[number] = { method: p.method, at: this.now };
    this.rpcs.push(rec);
    const fail = (err: string) => ((rec.err = err), { ok: false, err });
    if (this.refuse) return fail(this.refuse);
    if (this.recent(this.rpcs) > RPC_LIMIT) return fail('too fast');
    if (p.method === 'sendTransaction' && this.rpcs.filter((c) => c.method === 'sendTransaction' && c.at > this.now - 60_000).length > SEND_LIMIT) return fail('too fast');
    if (!RPC_METHODS.has(p.method)) return fail('method not allowed');
    const res = await fetch(this.o.rpcUrl, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: p.method, params: Array.isArray(p.params) ? p.params : [] }),
    }).catch(() => null);
    if (!res) return fail('unavailable');
    // Whole numbers past 32 bits come back as exact strings (the badge server's rule).
    const raw = (await res.text()).replace(/([:\[,]\s*)(-?\d{10,})(?=\s*[,\]}])/g, (m, pre, n) =>
      Math.abs(Number(n)) > 2147483647 ? `${pre}"${n}"` : m);
    const body = JSON.parse(raw);
    if (body.error) return fail(`rpc ${body.error.code}: ${body.error.message}`.slice(0, 120));
    if (JSON.stringify(body.result ?? null).length > ANSWER_MAX) return fail('too big');
    return { ok: true, res: body.result ?? null };
  }

  /** A mesh message from another badge running XORR (it shows up in mesh.nearby()). */
  async meshFrom(id: string, name: string, msg: unknown) {
    this.write(`mesh ${id} ${name} ${JSON.stringify(msg)}`);
    await this.settle();
    return this;
  }

  /** Press a button (up down left right select back). */
  async press(...keys: string[]) {
    for (const k of keys) {
      this.write(`key ${k}`);
      await this.settle();
    }
    return this;
  }

  /** Let virtual time pass, in steps, answering network calls as they come. */
  async tick(ms: number, step = 250) {
    for (let t = 0; t < ms && !this.exited; t += step) {
      const d = Math.min(step, ms - t);
      this.now += d;
      this.write(`tick ${d}`);
      await this.settle();
    }
    return this;
  }

  /** Tick until the screen shows `text` (or `pred` holds), up to `ms` of virtual time. */
  async until(want: string | RegExp | ((b: Badge) => boolean), ms = 30_000, step = 250) {
    const ok = () => (typeof want === 'function' ? want(this) : this.has(want));
    for (let t = 0; t <= ms; t += step) {
      if (ok()) return this;
      if (this.errors.length || this.exited) break;
      await this.tick(step, step);
    }
    throw new Error(`badge never showed ${String(want)}; screen: ${JSON.stringify(this.texts())}; errors: ${this.errors.join(' | ')}`);
  }

  texts() { return this.screen.objs.filter((o) => o.k === 'label' && o.t).map((o) => o.t!); }
  has(want: string | RegExp) { return this.texts().some((t) => (typeof want === 'string' ? t.includes(want) : want.test(t))); }
  qr() { return this.screen.objs.find((o) => o.k === 'qr')?.t; }
  /** The label with exactly this text (first one). */
  label(text: string) { return this.screen.objs.find((o) => o.k === 'label' && o.t === text); }
  canvas() { return this.screen.objs.find((o) => o.k === 'canvas') as (Obj & { painted?: number }) | undefined; }

  async quit() {
    if (!this.exited) {
      this.write('quit');
      await this.settle();
    }
    this.proc.kill();
  }
}

/** Render a screen to an SVG (for looking at what the badge drew in a failed test). */
export function svg(s: Screen) {
  const col = (c: unknown, d: string) => (typeof c === 'number' ? '#' + c.toString(16).padStart(6, '0') : d);
  const els = s.objs.map((o) => {
    if (o.k === 'rect') return `<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" rx="${(o as any).r ?? 0}" fill="${col(o.c, '#222')}"/>`;
    if (o.k === 'qr') return `<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" fill="#fff"/><text x="${o.x + 4}" y="${o.y + 14}" font-size="9">QR</text>`;
    if (o.k === 'image') return `<rect x="${o.x}" y="${o.y}" width="24" height="24" fill="#AB9FF2" opacity=".4"/>`;
    const size = o.s ?? 14;
    const x = o.a === 'center' ? o.x + (o.w ?? 0) / 2 : o.a === 'right' ? o.x + (o.w ?? 0) : o.x;
    const anchor = o.a === 'center' ? 'middle' : o.a === 'right' ? 'end' : 'start';
    const t = String(o.t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
    return `<text x="${x}" y="${o.y + size}" font-size="${size}" font-family="Inter,sans-serif" text-anchor="${anchor}" fill="${col(o.c, '#fff')}">${t}</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="234" viewBox="0 0 320 234"><rect width="320" height="234" fill="${col(s.bg, '#000')}"/>${els.join('')}<text x="4" y="230" font-size="10" fill="#888">${(s.hint ?? '').replace(/&/g, '&amp;')}</text></svg>`;
}
