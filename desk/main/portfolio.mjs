import {AgentWallet,NO_AGENT_WALLET} from './agent-wallet.mjs';
import {AGENT_KINDS} from './agents.mjs';
import {active} from './chains/index.mjs';

/** The wallet that signs: the phone address in phone mode, otherwise the executor's wallet (the desk session wallet in
 * session mode). The phone address used to win in every mode, so the pad showed an empty wallet while the funded
 * session wallet signed (Dec 16). */
export async function portfolioSnapshot(mem,executor) {
  const reader = new AgentWallet(executor);
  let wallet;
  try {
    wallet = process.env.SOLANA_ADDRESS && executor.mode() === 'phone'
      ? await reader.read({address:process.env.SOLANA_ADDRESS,source:'phone'}) : await reader.get();
  } catch (e) {
    if (e.message !== NO_AGENT_WALLET) throw e;
    return {chain:{chain:'solana',mode:'solana',chainId:501,label:'Solana',address:null,cluster:null,slot:null,signing:'external'},route:'jupiter',
      balances:{},prices:{},totalUsd:null,setupRequired:true,message:NO_AGENT_WALLET,
      memory:await mem.recallBrief(),agents:AGENT_KINDS,markets:active().markets(),
      portfolio:{address:null,cluster:null,totalUsd:null,rows:[],message:NO_AGENT_WALLET}};
  }
  const rows = Object.entries(wallet.balances);
  const prices = Object.fromEntries(rows.filter(([,r]) => r.priceUsd != null).map(([key,r]) => [key,r.priceUsd]));
  // Open Jupiter Perps positions of the same wallet count toward what the owner has: collateral plus unrealised P&L.
  let perps = [], perpsUsd = 0, perpsError = null;
  try {
    const jup = await import('./chains/jupperps.mjs');
    perps = (await jup.positions(wallet.address)).map(x => {
      const collateral = x.leverage > 0 ? x.notionalUsd / x.leverage : 0, value = Math.max(0, collateral + (x.unrealizedPnlUsd || 0));
      return {symbol:`${x.market} ${x.side} ${Math.round(x.leverage)}x`, amount:x.markPrice > 0 ? +(x.notionalUsd / x.markPrice).toPrecision(4) : 0,
        usd:+value.toFixed(2), pnlUsd:+(x.unrealizedPnlUsd || 0).toFixed(2), entry:x.entryPrice, liq:x.liquidationPrice, position:x.position};
    });
    perpsUsd = perps.reduce((n, x) => n + x.usd, 0);
  } catch (e) { perpsError = e.message; }
  const top = rows.filter(([key,r]) => !['SOL','USDC'].includes(key) && r.amount > 0)
    .sort((a,b) => (b[1].usd ?? -1)-(a[1].usd ?? -1) || b[1].amount-a[1].amount).slice(0,3).map(([,r]) => r);
  return {chain:{chain:'solana',mode:'solana',chainId:501,label:'Solana',address:wallet.address,cluster:wallet.cluster,slot:wallet.slot,signing:'external'},
    route:'jupiter',balances:wallet.balances,prices,totalUsd:wallet.totalUsd == null ? null : +(wallet.totalUsd + perpsUsd).toFixed(2),wallet,
    perps,perpsUsd:+perpsUsd.toFixed(2),...(perpsError ? {perpsError} : {}),
    memory:await mem.recallBrief(),agents:AGENT_KINDS,markets:active().markets(),
    portfolio:{address:wallet.address,source:wallet.source,cluster:wallet.cluster,
      totalUsd:wallet.totalUsd == null ? null : +(wallet.totalUsd + perpsUsd).toFixed(2),cashUsd:wallet.totalUsd,perpsUsd:+perpsUsd.toFixed(2),
      partial:wallet.unpricedMints.length > 0 || !!perpsError,valuation:wallet.valuation,
      // The pad shows at most 5 rows: SOL, USDC, open perps first, then the largest other tokens.
      rows:[...[wallet.balances.SOL,wallet.balances.USDC].map(({mint,symbol,amount,usd}) => ({mint,symbol,amount,usd})),
        ...perps.map(({symbol,amount,usd}) => ({symbol,amount,usd})),
        ...top.map(({mint,symbol,amount,usd}) => ({mint,symbol,amount,usd}))].slice(0,5)}};
}
