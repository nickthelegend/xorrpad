/** Validation and arithmetic only; no fake market candles or service responses. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {historyRequest,pythSymbol,historyMint} from '../main/history.mjs';
import {metrics,validateBacktest,validateRule} from '../main/backtest.mjs';
import {validatePrediction} from '../main/prediction-backtest.mjs';
import {validateTool} from '../main/agent-tools.mjs';
const base={symbol:'SOL',from:1793491200,to:1794096000,strategy:'mr_band_fade',venue:'phoenix'};
test('Pyth symbols, bounded ranges, completed historical time and resolutions',()=>{
  assert.equal(pythSymbol('SOL-PERP'),'Crypto.SOL/USD');
  assert.equal(historyMint(pythSymbol('SOL-PERP')),'So11111111111111111111111111111111111111112');
  assert.equal(historyMint(pythSymbol('BTC-PERP')),'3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh');
  for(const s of ['AAPL','AAPLx','aaplx'])assert.equal(pythSymbol(s),'Equity.US.AAPL/USD');
  assert.equal(pythSymbol('Equity.US.NVDA/USD'),'Equity.US.NVDA/USD');
  assert.equal(historyRequest({...base,resolution:'D'}).step,86400);
  for(const bad of [{symbol:'../SOL'},{from:1.1},{to:base.from},{to:Math.ceil(Date.now()/1000)+100},{resolution:'bad'},{from:0,to:1e9}])
    assert.throws(()=>historyRequest({...base,...bad}),/invalid|must/);
});
test('bounded declarative rules reject arbitrary code, unknown operators, warmup and invalid sizing',()=>{
  const rule={name:'value',entry:[{left:{indicator:'rsi',period:14},op:'lt',right:30}],side:'short'};
  assert.equal(validateRule(rule),rule);
  assert.equal(validateBacktest({...base,strategy:'rule',rule}).initialCash,10000);
  for(const bad of [{strategy:'missing'},{venue:'missing'},{slippageBps:NaN},{slippageBps:1001},{tradeUsd:20000},
    {initialCash:0},{fees:{entryRate:0}},{candles:[]},{strategy:'rule',rule:{...rule,eval:'true'}},
    {strategy:'rule',rule:{...rule,entry:[{left:{indicator:'future',period:2},op:'gt',right:0}]}},
    {strategy:'rule',rule:{...rule,entry:[{left:1,op:'constructor',right:2}]}},
    {strategy:'rule',rule:{...rule,entry:[{left:{indicator:'ema',period:501},op:'gt',right:0}]}},
    {strategy:'rule',rule,venue:'jupiter'}])assert.throws(()=>validateBacktest({...base,...bad}),/invalid|must/);
});
test('metrics use net equity, sample returns, elapsed exposure and undefined nulls',()=>{
  // Pure arithmetic, not market data: $100 -> $110 -> $99 has a 10% peak drawdown.
  const m=metrics([{t:0,equity:100},{t:3600000,equity:110},{t:7200000,equity:99}], [{pnl:10},{pnl:-11}],100,3600000);
  assert.equal(m.pnl,-1);assert.equal(m.finalEquity,99);assert.equal(m.maxDrawdownPct,10);
  assert.equal(m.winRate,0.5);assert.equal(m.exposure,0.5);assert.ok(Math.abs(m.sharpe)<1e-10);
  const none=metrics([{t:0,equity:100},{t:3600000,equity:100}],[],100);
  assert.equal(none.winRate,null);assert.equal(none.sharpe,null);assert.equal(none.exposure,0);
});
test('prediction model and agent schema enforce required inputs and forbid fee/candle overrides',()=>{
  const p={symbol:base.symbol,from:base.from,to:base.to,strike:100,liquidityUsdc:50};
  assert.equal(validatePrediction(p).lookback,20);
  for(const bad of [{strike:0},{liquidityUsdc:undefined},{lookback:1},{minEdgePct:-1},{slippageBps:1001},{tradeUsd:0.0000001},{candles:[]}])
    assert.throws(()=>validatePrediction({...p,...bad}),/invalid|rounds/);
  validateTool('backtest',base);validateTool('backtest',{kind:'predict',...p});
  assert.throws(()=>validateTool('backtest',{...base,slippageBps:1001}),/invalid/);
  assert.throws(()=>validateTool('backtest',{kind:'predict',...p,venue:'phoenix'}),/invalid/);
  assert.throws(()=>validateTool('backtest',{...base,rule:[]}),/invalid/);
});

// Dec 16 fix: history.mjs picks a market's largest USDC/USDT-quoted pool, a thin one for ETH (WETH/USDC Orca), JUP and BTC.
// Strategies, bots and backtests now read SOL/BTC/ETH/JUP from the same most-traded pools as the 1-minute calls
// (MINUTE_POOLS). The recorded response is CoinGecko on-chain's real WETH/SOL Orca hourly page (fixture file names it).
test('strategy history reads the most-traded pool (MINUTE_POOLS), priced in USD for the asset, and leaves other markets to history.mjs',async()=>{
  const {pinnedPool,MostTradedHistory}=await import('../main/backtest.mjs');
  const {MINUTE_POOLS}=await import('../main/strategy-calls.mjs');
  const {readFile}=await import('node:fs/promises');
  for(const a of ['SOL','BTC','ETH','JUP'])assert.equal(pinnedPool({symbol:a,from:1,to:7200}).pool,MINUTE_POOLS[a].pool,a);
  assert.equal(pinnedPool({symbol:'Crypto.ETH/USD',from:1,to:7200}).name,'WETH / SOL · Orca');
  assert.equal(pinnedPool({symbol:'BONK',from:1,to:7200}),null);
  const rec=JSON.parse(await readFile(new URL('./fixtures/geckoterminal-pools/ETH-WETH-SOL-orca-hour.json',import.meta.url),'utf8'));
  const urls=[];
  const fetchImpl=async url=>{urls.push(url);return {ok:true,status:200,json:async()=>url.includes(`before_timestamp=${Date.UTC(2026,11,16)/1000-1}&`)&&url.includes('aggregate=1&')?rec.response:{...rec.response,data:{...rec.response.data,attributes:{ohlcv_list:[]}}}};};
  let fellBack=0;const h=new MostTradedHistory({fetchImpl,fallback:{get:async()=>{fellBack++;return {candles:[]};}}});
  const to=Date.UTC(2026,11,16)/1000,from=to-24*3600;
  const r=await h.get({symbol:'ETH',from,to,resolution:'60'});
  assert.match(urls[0],/\/pools\/HktfL7iwGKT5QHjywQkcDnZXScoh811k7akrMZJkCcEF\/ohlcv\/hour\?/);
  assert.match(urls[0],/currency=usd/);assert.match(urls[0],/token=7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs/);
  assert.equal(r.source,'GeckoTerminal · WETH / SOL · Orca (most-traded pool)');
  assert.equal(r.candles.length,24);assert.equal(r.complete,true);
  const last=rec.response.data.attributes.ohlcv_list.find(row=>row[0]===to-3600);
  assert.equal(r.candles.at(-1).close,last[4]);
  assert.ok(r.candles.every(c=>c.close>500&&c.close<5000),'ETH priced in USD, not in SOL');
  await assert.rejects(h.get({symbol:'ETH',from,to,resolution:'240'}),/no completed candles/);
  assert.ok(urls.at(-1).includes('/ohlcv/hour?')&&urls.at(-1).includes('aggregate=4'),'4-hour bars are asked of the same pool');
  await h.get({symbol:'BONK',from,to,resolution:'60'});assert.equal(fellBack,1);
  // SOL: history.mjs's answer is kept while it names SOL/USDC Orca (the most-traded pool); any other pool is read past.
  const solPool=MINUTE_POOLS.SOL.pool,solUrls=[];
  const sol=new MostTradedHistory({fetchImpl:async u=>{solUrls.push(u);throw new Error('offline');},fallback:{get:async()=>({provider:'geckoterminal',pool:{address:solPool},candles:[{t:0}]})}});
  assert.equal((await sol.get({symbol:'SOL',from,to,resolution:'60'})).pool.address,solPool);assert.equal(solUrls.length,0);
  const moved=new MostTradedHistory({fetchImpl:async u=>{solUrls.push(u);return {ok:false,status:404};},fallback:{get:async()=>({provider:'geckoterminal',pool:{address:'SomeOtherPool1111111111111111111111111111111'},candles:[]})}});
  await assert.rejects(moved.get({symbol:'SOL',from,to,resolution:'60'}),/HTTP 404/);assert.match(solUrls[0],new RegExp(`/pools/${solPool}/ohlcv/hour`));
  const other=new MostTradedHistory({fetchImpl:async()=>({ok:true,status:200,json:async()=>({...rec.response,meta:{base:{address:'x'},quote:{address:'y'}}})}),fallback:{get:async()=>null}});
  await assert.rejects(other.get({symbol:'ETH',from,to,resolution:'60'}),/answered for another token/);
});
