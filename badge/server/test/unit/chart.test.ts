// The badge's 24 h chart: GeckoTerminal's answer is labelled with its source and read time, and when GeckoTerminal fails
// an earlier chart is served only while it is under 15 minutes old (never an old line passed off as today's).
// fetch is replaced by a recorder that answers in GeckoTerminal's shapes (checked live Dec 16: pools list with
// relationships.base_token/quote_token ids "solana_<mint>", ohlcv_list rows [t s, o, h, l, c, v] newest first).
import { afterAll, expect, setSystemTime, test } from 'bun:test';
import { chart, STALE_MAX_MS } from '../../src/chart';
import type { Market } from '../../src/markets';

const MINT = 'So11111111111111111111111111111111111111112', USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const market = { sym: 'SOL', name: 'Solana', mint: MINT, decimals: 9, kind: 'coin' } as unknown as Market;
const realFetch = globalThis.fetch;
const seen: string[] = [];
let failing = false;
globalThis.fetch = (async (input: string | URL | Request) => {
  const url = String(input);
  seen.push(url);
  if (failing) return new Response('{"errors":[{"status":"503"}]}', { status: 503 });
  if (url.includes('/tokens/')) return Response.json({ data: [
    { attributes: { address: 'POOLUSDC', reserve_in_usd: '13707702' }, relationships: { base_token: { data: { id: `solana_${MINT}` } }, quote_token: { data: { id: `solana_${USDC}` } } } },
  ] });
  const t0 = 1797400800;
  return Response.json({ data: { attributes: { ohlcv_list: Array.from({ length: 96 }, (_, i) => [t0 - i * 900, 55, 56, 54, 55 + (i % 3) / 10, 1000]) } } });
}) as typeof fetch;
afterAll(() => { globalThis.fetch = realFetch; setSystemTime(); });

test('a fresh chart names its source and read time, priced for the token side of its USDC pool', async () => {
  const c = await chart(market);
  expect(c.src).toBe('GeckoTerminal');
  expect(Math.abs(c.at - Date.now() / 1000)).toBeLessThan(5);
  expect(c.p.length).toBe(48);
  expect(seen.at(-1)).toContain('/pools/POOLUSDC/ohlcv/minute?aggregate=15&limit=96&currency=usd&token=base');
}, 15_000);

test('when GeckoTerminal fails, a chart under 15 min old is served as it was; an older one is refused', async () => {
  const first = await chart(market);
  failing = true;
  setSystemTime(new Date(Date.now() + 6 * 60_000));            // past the 5-minute cache, inside the 15-minute bound
  expect((await chart(market)).at).toBe(first.at);              // the same chart with its own read time, not relabelled
  setSystemTime(new Date(Date.now() + STALE_MAX_MS));           // now 21 minutes old
  await expect(chart(market)).rejects.toThrow(/GeckoTerminal 503/);
}, 20_000);
