// A wallet's holdings (XORR's markets, USDC and any other token Jupiter prices), valued at live Jupiter prices.
import { MARKETS, USDC, WSOL, byMint, fmtUnits, prices } from './markets';
import { rpc } from './rpc';
import { tokenInfos } from './token';

const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

export interface Holding {
  sym: string;
  mint: string;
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
    units.set(info.mint, (units.get(info.mint) ?? 0n) + BigInt(info.tokenAmount.amount));
  }
  units.set(WSOL, (units.get(WSOL) ?? 0n) + BigInt(bal.value));

  const rows: Holding[] = [];
  const add = (mint: string, sym: string, decimals: number, price?: number | null) => {
    const u = units.get(mint) ?? 0n;
    if (u === 0n) return;
    const p = price ?? px.get(mint)?.usd ?? (mint === USDC ? 1 : 0);
    const usd = (Number(u) / 10 ** decimals) * p;
    rows.push({ sym, mint, amount: fmtUnits(u, decimals, 4), usd: Math.round(usd * 100) / 100 });
  };
  add(USDC, 'USDC', 6);
  for (const m of MARKETS) add(m.mint, m.sym, m.decimals);
  // Every other token with a balance (a trending buy, XOR's position), if Jupiter knows and prices it.
  const others = [...units.keys()].filter((m) => m !== USDC && m !== WSOL && !byMint(m) && units.get(m)! > 0n);
  if (others.length) {
    const infos = await tokenInfos(others.slice(0, 100)).catch(() => new Map());
    for (const m of others) {
      const t = infos.get(m);
      if (t?.priceUsd) add(m, t.market.sym, t.market.decimals, t.priceUsd);
    }
  }
  rows.sort((a, b) => b.usd - a.usd);
  const total = Math.round(rows.reduce((s, r) => s + r.usd, 0) * 100) / 100;
  return { total, rows };
}
