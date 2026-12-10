// A wallet's holdings among XORR's markets (plus USDC), valued at live Jupiter prices.
import { MARKETS, USDC, WSOL, byMint, fmtUnits, prices } from './markets';
import { rpc } from './rpc';

const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

export interface Holding {
  sym: string;
  amount: string;
  usd: number;
}

export async function portfolio(owner: string): Promise<{ total: number; rows: Holding[] }> {
  const [bal, t1, t2, px] = await Promise.all([
    rpc<{ value: number }>('getBalance', [owner, { commitment: 'confirmed' }]),
    rpc<any>('getTokenAccountsByOwner', [owner, { programId: TOKEN }, { encoding: 'jsonParsed', commitment: 'confirmed' }]),
    rpc<any>('getTokenAccountsByOwner', [owner, { programId: TOKEN_2022 }, { encoding: 'jsonParsed', commitment: 'confirmed' }]),
    prices(),
  ]);
  const units = new Map<string, bigint>();
  for (const a of [...t1.value, ...t2.value]) {
    const info = a.account.data.parsed.info;
    if (info.mint !== USDC && !byMint(info.mint)) continue;
    units.set(info.mint, (units.get(info.mint) ?? 0n) + BigInt(info.tokenAmount.amount));
  }
  units.set(WSOL, (units.get(WSOL) ?? 0n) + BigInt(bal.value));

  const rows: Holding[] = [];
  const add = (mint: string, sym: string, decimals: number) => {
    const u = units.get(mint) ?? 0n;
    if (u === 0n) return;
    const p = px.get(mint)?.usd ?? (mint === USDC ? 1 : 0);
    const usd = (Number(u) / 10 ** decimals) * p;
    rows.push({ sym, amount: fmtUnits(u, decimals, 4), usd: Math.round(usd * 100) / 100 });
  };
  add(USDC, 'USDC', 6);
  for (const m of MARKETS) add(m.mint, m.sym, m.decimals);
  rows.sort((a, b) => b.usd - a.usd);
  const total = Math.round(rows.reduce((s, r) => s + r.usd, 0) * 100) / 100;
  return { total, rows };
}
