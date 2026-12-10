import { expect, test } from 'bun:test';
import { MARKETS, bySym, fmtPrice, fmtUnits } from '../../src/markets';

test('prices fit a small screen', () => {
  expect(fmtPrice(346.7059)).toBe('346.71');
  expect(fmtPrice(59.054)).toBe('59.05');
  expect(fmtPrice(1234.5)).toBe('1235');
  expect(fmtPrice(0.19786)).toBe('0.1979');
  expect(fmtPrice(0.0000186697)).toBe('0.0000187');
});

test('token amounts from base units', () => {
  expect(fmtUnits(1_442_000n, 8, 4)).toBe('0.0144');
  expect(fmtUnits(5_000_000n, 6, 2)).toBe('5');
  expect(fmtUnits(84_123_456n, 9, 4)).toBe('0.0841');
  expect(fmtUnits(-2_500_000n, 6, 4)).toBe('-2.5');
  expect(fmtUnits(1_234n, 9, 4)).toBe('0.0000012');
});

test('every market has a unique symbol and a 32-byte mint', () => {
  const syms = new Set(MARKETS.map((m) => m.sym));
  expect(syms.size).toBe(MARKETS.length);
  for (const m of MARKETS) expect(m.mint.length).toBeGreaterThanOrEqual(32);
  expect(bySym('tslax')?.sym).toBe('TSLAx');
  expect(bySym('nope')).toBeUndefined();
});
