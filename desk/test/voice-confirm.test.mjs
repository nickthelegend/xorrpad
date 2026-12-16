// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Spoken confirm before big trades, "turn it on" after a backtest, and XOR Live's record and trending tokens on the pad.
 * Pure checks plus the desk's own tool routing (a recorded desk `request`, never a stubbed external API); the live
 * XOR Live reads run against the hosted service when XOR_LIVE_URL is set. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {VoiceConfirm,tradeOf,confirmLine,confirmHeadline,confirmWord,sayPrice,confirmedSpeech,confirmPage,DEFAULT_CONFIRM_OVER_USD} from '../main/voice-confirm.mjs';
import {marketMenu,takeCommand} from '../main/pad-market-menu.mjs';
import {TOOLS,validateTool,executeTool,lastBacktest,turnOnBacktest,assetTicker,sendToBadge} from '../main/agent-tools.mjs';
import {AgentSettings} from '../main/agent-settings.mjs';
import {xorRecord,xorTrending,trendingToken} from '../main/longtail/xorlive.mjs';
import {routeIntent} from '../main/venue-route.mjs';
import {replyHeadline} from '../main/pad-headline.mjs';

const noPrice=async()=>null;
const gate=(over=25,extra={})=>new VoiceConfirm({threshold:()=>over,price:noPrice,...extra});

test('trade size per tool: stake times leverage; closes, reads and non-trades are never held',()=>{
  assert.deepEqual(tradeOf('propose_trade',{kind:'spot',market:'bonk',side:'buy',size:50,reason:'r'}),{usd:50,leverage:1,exposureUsd:50,side:'buy',asset:'BONK',kind:'spot',mint:null,badge:false});
  assert.equal(tradeOf('route_trade',{asset:'SOL',side:'long',usd:10,leverage:5}).exposureUsd,50);
  assert.equal(tradeOf('route_trade',{asset:'SOL',side:'long',usd:10,leverage:5}).kind,'perp');
  assert.deepEqual(tradeOf('pad_perp',{market:'SOL',side:'short'}),{usd:15,leverage:2,exposureUsd:30,side:'short',asset:'SOL',kind:'perp'});
  assert.equal(tradeOf('pad_perp',{market:'SOL',side:'long',operation:'full'}),null);
  assert.equal(tradeOf('send_to_badge',{side:'buy',symbol:'BONK',usd:40}).badge,true);
  assert.equal(tradeOf('buy_trending',{symbol:'TWO',usd:10}).side,'buy');
  for(const name of ['route','backtest','set_size','xor_record','trending','turn_on_backtest','pad_perp_when'])assert.equal(tradeOf(name,{usd:500,size:500}),null,name);
});

test('the confirm line says the exact trade back, and the pad headline fits six words',()=>{
  const t=tradeOf('buy_trending',{symbol:'BONK',usd:50});
  assert.equal(confirmLine(t,0.000018),"That's $50 of BONK at about $0.0000180. Say yes, or press Confirm on the pad.");
  assert.equal(confirmLine(t,null),"That's $50 of BONK. Say yes, or press Confirm on the pad.");
  assert.equal(confirmLine(tradeOf('route_trade',{asset:'SOL',side:'long',usd:10,leverage:5}),123.456),"That's a $10 SOL long at 5x, $50 of exposure, at about $123.46. Say yes, or press Confirm on the pad.");
  assert.equal(confirmLine(tradeOf('propose_trade',{kind:'spot',market:'JUP',side:'sell',size:30,reason:'r'}),0.5),"That's a $30 sell of JUP at about $0.500. Say yes, or press Confirm on the pad.");
  assert.match(confirmLine(tradeOf('send_to_badge',{side:'buy',symbol:'BONK',usd:40})),/\$40 of BONK, sent to your badge\./);
  assert.equal(confirmHeadline(t),'Confirm buy $50 BONK?');
  assert.ok(confirmHeadline(t).split(' ').length<=6);
  assert.equal(replyHeadline(confirmLine(t,0.000018)),"That's $50 of BONK at…");
  assert.equal(sayPrice(0),null);assert.equal(sayPrice(71.24283119),'$71.24');
});

test('only a plain yes confirms; no, cancel and anything else do not',()=>{
  for(const y of ['yes','Yes.','yeah do it','yep','confirm','confirm it please','okay go ahead','sure','do it','send it'])assert.equal(confirmWord(y),'yes',y);
  for(const n of ['no','No, cancel that','nope','cancel','never mind','don\'t','stop','wait'])assert.equal(confirmWord(n),'no',n);
  for(const o of ['okay buy SOL instead','what is trending','yes buy fifty more of SOL','go long SOL','',null])assert.equal(confirmWord(o),null,String(o));
});

test('at or under the threshold runs as today; over it is held, said back, and runs once only on yes',async()=>{
  const runs=[];const g=gate(25);
  assert.equal(await g.hold('propose_trade',{kind:'spot',market:'SOL',side:'buy',size:25,reason:'r'},()=>runs.push('a')),null);
  assert.equal(await g.hold('propose_trade',{kind:'spot',market:'SOL',side:'buy',size:10,reason:'r'},()=>runs.push('b')),null);
  const held=await g.hold('propose_trade',{kind:'spot',market:'BONK',side:'buy',size:50,reason:'r'},async()=>{runs.push('c');return {awaitingPadYes:true};},{priceUsd:0.000018});
  assert.equal(held.held,true);assert.equal(held.overUsd,25);
  assert.equal(held.say,"That's $50 of BONK at about $0.0000180. Say yes, or press Confirm on the pad.");
  assert.deepEqual(runs,[],'nothing runs before the yes');
  // The pad's confirm page: the existing market_tools page, whose Confirm / Cancel knob press comes back as this id.
  const peer={},page=marketMenu(peer,confirmPage(g.pending()),{kind:'voice-confirm',id:held.confirmId});
  assert.equal(page.page,'market_tools');assert.equal(page.headline,'Confirm buy $50 BONK?');
  assert.deepEqual(page.rows,[['Trade','buy $50 BONK'],['Price','$0.0000180'],['Expires','60 s']]);
  assert.deepEqual(page.actions,[['Confirm','confirm'],['Cancel','cancel']]);
  assert.deepEqual(takeCommand(peer,{ticket:page.id,command:'confirm'}),{kind:'voice-confirm',id:held.confirmId});
  const done=await g.confirm(held.confirmId);
  assert.deepEqual(runs,['c']);assert.equal(confirmedSpeech(done.held,await done.result),'Confirmed. Buy $50 of BONK is on the pad. Hold YES to sign it.');
  await assert.rejects(g.confirm(held.confirmId),/Nothing waiting/);
  assert.deepEqual(runs,['c'],'a second yes runs nothing');
});

test('no, a replacement and 60 s of silence drop the held trade without running it',async()=>{
  const runs=[],cleared=[],expired=[];
  const g=gate(25,{ttlMs:40,clear:(h,why)=>cleared.push(why),onExpire:h=>expired.push(h.id)});
  const a=await g.hold('route_trade',{asset:'SOL',side:'buy',usd:30},()=>runs.push('a'));
  const b=await g.hold('route_trade',{asset:'SOL',side:'buy',usd:40},()=>runs.push('b'));
  assert.notEqual(a.confirmId,b.confirmId);assert.deepEqual(cleared,['replaced']);
  assert.equal(g.cancel('cancelled').id,b.confirmId);assert.equal(g.pending(),null);
  const c=await g.hold('route_trade',{asset:'SOL',side:'buy',usd:40},()=>runs.push('c'));
  await new Promise(r=>setTimeout(r,90));
  assert.deepEqual(expired,[c.confirmId]);assert.equal(g.pending(),null);
  assert.deepEqual(cleared,['replaced','cancelled','expired']);
  assert.deepEqual(runs,[],'no dropped trade ever ran');
  const zero=gate(0);
  assert.equal((await zero.hold('route_trade',{asset:'SOL',side:'buy',usd:1},()=>{})).held,true,'0 confirms every trade');
  zero.cancel();
});

test('the voice agent\'s trade tools go through the gate; the desk route is reached only after the yes',async()=>{
  const calls=[];const request=async(route,body)=>{calls.push([route,body]);return {signalId:'s1',signalState:'awaiting',signal:{kind:'spot',side:'BUY',symbol:'SOL',sizeUsd:body?.size}};};
  const confirm=gate(25);
  const small=await executeTool('propose_trade',{kind:'spot',market:'SOL',side:'buy',size:10,reason:'owner asked'},{request,confirm});
  assert.equal(small.signalId,'s1');assert.equal(calls.length,1);
  const big=await executeTool('propose_trade',{kind:'spot',market:'SOL',side:'buy',size:60,reason:'owner asked'},{request,confirm});
  assert.equal(big.held,true);assert.match(big.note,/Do not call it again/);assert.equal(calls.length,1);
  const again=await executeTool('propose_trade',{kind:'spot',market:'SOL',side:'buy',size:60,reason:'owner asked'},{request,confirm});
  assert.equal(again.held,true,'calling it again holds again; it never bypasses');assert.equal(calls.length,1);
  const done=await confirm.confirm();
  assert.equal((await done.result).awaitingPadYes,true);
  assert.deepEqual(calls[1],['/signals',{kind:'spot',market:'SOL',side:'buy',size:60,reason:'owner asked',source:'agent-proposal'}]);
  // Without a gate (the desk's typed chat) trades behave as before.
  await executeTool('route_trade',{asset:'SOL',side:'buy',usd:60},{request});
  assert.deepEqual(calls[2],['/autopilot/tool',{name:'route_trade',arguments:{asset:'SOL',side:'buy',usd:60}}]);
});

test('the confirm threshold is settable by voice and kept with the desk settings',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'xorr-confirm-'));
  try {
    const s=new AgentSettings({dir});assert.equal(s.read().confirmOverUsd,DEFAULT_CONFIRM_OVER_USD);assert.equal(DEFAULT_CONFIRM_OVER_USD,25);
    s.update({confirmOverUsd:10});assert.equal(new AgentSettings({dir}).read().confirmOverUsd,10);
    s.update({persona:'Calm.'});assert.equal(new AgentSettings({dir}).read().confirmOverUsd,10,'other settings keep it');
    for(const bad of [-1,'10',NaN,1e9])assert.throws(()=>s.update({confirmOverUsd:bad}),/confirmOverUsd/);
    const calls=[];const request=async(route,body)=>{calls.push([route,body]);return s.update(body);};
    const r=await executeTool('set_confirm_over',{usd:5},{request});
    assert.deepEqual(calls,[['/agent/settings',{confirmOverUsd:5}]]);assert.equal(r.say,'Trades over $5 now wait for your yes.');
    assert.equal((await executeTool('set_confirm_over',{usd:0},{request})).say,'Every trade now waits for your yes.');
  } finally { await rm(dir,{recursive:true,force:true}); }
});

const backtestTurn=(args,result={metrics:{trades:4}})=>[
  {role:'user',content:'backtest SOL volume thrust on Jupiter'},
  {role:'assistant',content:'',toolCalls:[{id:'t1',name:'backtest',arguments:args}]},
  {role:'tool',name:'backtest',toolCallId:'t1',content:JSON.stringify(result)},
  {role:'assistant',content:'Four trades.'}];

test('"turn it on" starts the last backtest\'s strategy as a bot, or says what it needs',async()=>{
  const calls=[];const request=async(route,body)=>{calls.push([route,body]);
    if(route==='/pad')return {sizeUsd:7};
    if(body.name==='attach_strategy')return {ok:true,bot:{name:body.arguments.bot,market:body.arguments.market}};
    return {ok:true,bot:{name:body.arguments.bot,running:true,strategy:'book:volume_thrust'},scheduler:{running:true}};};
  assert.match((await turnOnBacktest({},{request,transcript:[]})).needs,/No backtest in this conversation yet/);
  assert.match((await turnOnBacktest({},{request,transcript:backtestTurn({symbol:'SOL',strategy:'rule',from:1,to:2})})).needs,/custom-rule/);
  assert.match((await turnOnBacktest({},{request,transcript:backtestTurn({symbol:'SOL',strategy:'book',from:1,to:2})})).needs,/whole book/);
  assert.match((await turnOnBacktest({},{request,transcript:backtestTurn({symbol:'JUP',strategy:'volume_thrust',from:1,to:2})})).needs,/SOL, BTC or ETH/);
  assert.equal(lastBacktest(backtestTurn({symbol:'SOL',strategy:'volume_thrust',from:1,to:2},{error:'no candles'})),null,'a failed backtest is not one to run');
  assert.deepEqual(calls,[]);
  const t=backtestTurn({symbol:'SOL',strategy:'volume_thrust',venue:'jupiter',resolution:'60',from:1,to:2});
  validateTool('turn_on_backtest',{});
  const r=await executeTool('turn_on_backtest',{market:'BONK'},{request,transcript:t});
  assert.equal(r.started,true);assert.equal(r.from.strategy,'volume_thrust');
  assert.deepEqual(calls,[['/pad',undefined],
    ['/autopilot/tool',{name:'attach_strategy',arguments:{bot:'volume_thrust-SOL',strategy:'book:volume_thrust',venue:'meteora',market:'BONK',usd:7,signalAsset:'SOL'}}],
    ['/autopilot/tool',{name:'start_bot',arguments:{bot:'volume_thrust-SOL'}}]]);
  assert.match(r.say,/^Started volume thrust on SOL as bot volume_thrust-SOL: .*\$7 of BONK inside your grant/);
  const sized=await turnOnBacktest({},{request,transcript:backtestTurn({symbol:'ETH',strategy:'mr_band_fade',tradeUsd:12,from:1,to:2})});
  assert.equal(calls.at(-2)[1].arguments.usd,12,'the backtest\'s own trade size');assert.equal(calls.at(-2)[1].arguments.market,'ETH');assert.equal(sized.started,true);
  const refused=await turnOnBacktest({},{request:async(route,body)=>{if(body?.name==='attach_strategy')throw new Error('unknown meteora market SOL: sign a grant that includes it first');return {sizeUsd:5};},transcript:t});
  assert.equal(refused.started,false);assert.match(refused.needs,/SOL is not a market in your grant/);
});

test('XOR record, trending and trending buys say Setup required without XOR Live; a trending buy pins the mint',async()=>{
  const prev=process.env.XOR_LIVE_URL;delete process.env.XOR_LIVE_URL;
  try {
    for(const name of ['xor_record','trending'])await assert.rejects(executeTool(name,{},{request:async()=>({})}),/Setup required: XOR_LIVE_URL/);
    await assert.rejects(executeTool('buy_trending',{symbol:'TWO',usd:10},{request:async()=>({})}),/Setup required: XOR_LIVE_URL/);
  } finally { if(prev!==undefined)process.env.XOR_LIVE_URL=prev; }
  assert.throws(()=>validateTool('buy_trending',{usd:10}),/symbol or a mint/);
  assert.throws(()=>validateTool('buy_trending',{symbol:'TWO',usd:0}),/usd/);
  assert.equal(assetTicker('Punch'),'PUNCH');assert.equal(assetTicker('$wif hat'),'WIFHAT');assert.equal(assetTicker('🐸'),'TOKEN');
  const mint='7jHGjfwer6d7eMjvPuHJdxpRxsQk7TDZ7BxVyHEFpump';
  const r=routeIntent({asset:'TWO',side:'buy',usd:10,kind:'spot',mint},{spotMints:{}});
  assert.equal(r.venue,'jupiter-spot');assert.equal(r.outputMint,mint);assert.equal(r.mintBasis,'the mint the intent pinned');
  const route=TOOLS.find(t=>t.name==='route_trade');assert.ok(route.parameters.properties.mint,'route_trade takes a pinned mint');
  await assert.rejects(sendToBadge({side:'buy',symbol:'NOTATOKEN123',usd:10},{env:{XOR_LIVE_URL:'http://127.0.0.1:9',XOR_FILL_TOKEN:'t'}}),/not an unambiguous/);
});

const live=process.env.XOR_LIVE_URL?false:'set XOR_LIVE_URL';
test('live: XOR\'s graded record and CoinGecko trending pools from the hosted XOR Live',{skip:live},async()=>{
  const rec=await xorRecord();
  assert.ok(Number.isInteger(rec.graded) && rec.graded>=rec.wins+rec.losses);assert.ok(Number.isInteger(rec.openNow));
  assert.ok(Number.isFinite(rec.pnlPct));assert.match(rec.attribution,/CoinGecko/);
  const t=await xorTrending();
  assert.ok(t.pools.length>0 && t.pools.length<=10);assert.match(t.attribution,/CoinGecko/);
  for(const p of t.pools){assert.match(p.mint,/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);assert.ok(p.priceUsd>0);}
  const first=await trendingToken(t.pools[0].symbol.toLowerCase());assert.equal(first.mint,t.pools[0].mint);
  await assert.rejects(trendingToken('NOT_TRENDING_ZZZ'),/not in CoinGecko's trending Solana pools right now/);
  // A trending buy over the threshold is held with the live price, and reaches route_trade with the exact mint only on yes.
  const calls=[];const request=async(route,body)=>{calls.push([route,body]);return {proposal:{status:'refused',reason:'no open grant: sign one on your pad; pad-signed trades are checked against its caps'}};};
  const confirm=gate(5);
  const held=await executeTool('buy_trending',{symbol:t.pools[0].symbol,usd:10},{request,confirm});
  assert.equal(held.held,true);assert.equal(calls.length,0);
  assert.ok(held.say.startsWith(`That's $10 of ${t.pools[0].symbol.toUpperCase()} at about $`),held.say);
  const done=await confirm.confirm();const out=await done.result;
  assert.deepEqual(calls[0][1],{name:'route_trade',arguments:{asset:assetTicker(t.pools[0].symbol),side:'buy',usd:10,kind:'spot',mint:t.pools[0].mint}});
  assert.equal(out.token.mint,t.pools[0].mint);assert.match(confirmedSpeech(done.held,out),/^The desk refused it: no open grant/);
});

test('the pad YES / NO keys answer a held trade through VoiceConfirm.answer and answerHeldKey', async()=>{
  const {answerHeldKey}=await import('../main/voice-confirm.mjs');
  const runs=[];const g=gate(10);
  assert.equal(await answerHeldKey(g,'yes'),null,'nothing held: the key is not an answer');
  assert.deepEqual(await g.answer('yes'),{ok:false,error:'Nothing waiting to confirm',reply:'Nothing is waiting for a yes.',headline:'Nothing pending'});
  await g.hold('route_trade',{asset:'SOL',side:'buy',usd:20},async()=>{runs.push(20);return {proposal:{status:'awaiting_pad',venue:'jupiter-spot'}};});
  assert.equal(await answerHeldKey(g,'yes',{decisionPending:true}),null,'a decision on the pad keeps YES');
  assert.equal(await answerHeldKey(g,'mic'),null);
  const yes=await answerHeldKey(g,'YES');
  assert.equal(yes.ok,true);assert.equal(yes.headline,'Confirmed');assert.equal(yes.tool,'route_trade');assert.deepEqual(runs,[20]);
  assert.equal(yes.reply,'Confirmed. $20 of SOL on jupiter-spot is on the pad. Hold YES to sign it.');
  assert.equal(g.pending(),null);
  const held=await g.hold('route_trade',{asset:'SOL',side:'buy',usd:30},async()=>{runs.push(30);});
  assert.equal((await g.answer('yes',{id:'vc-other'})).ok,false,'a different id is not confirmed');
  const no=await answerHeldKey(g,'no');
  assert.deepEqual(no,{ok:true,cancelled:held.confirmId,tool:'route_trade',reply:'Cancelled. Nothing was sent for SOL.',headline:'Cancelled'});
  assert.deepEqual(runs,[20]);
  await g.hold('route_trade',{asset:'SOL',side:'buy',usd:40},async()=>{throw new Error('Setup required: open a grant');});
  const failed=await g.answer('yes');
  assert.equal(failed.ok,false);assert.equal(failed.headline,'Not sent');assert.equal(failed.reply,"I couldn't send it: Setup required: open a grant");
});

test('after a yes the desk says what really happened: a gated signal, a perp ticket, or an unquoted ticket, never "sent"',()=>{
  const route={name:'route_trade',trade:tradeOf('route_trade',{asset:'SOL',side:'buy',usd:20})};
  assert.equal(confirmedSpeech(route,{via:'propose_trade',awaitingPadYes:true}),'Confirmed. Buy $20 of SOL is on the pad. Hold YES to sign it.');
  assert.equal(confirmedSpeech(route,{via:'propose_trade',awaitingPadYes:false,signalState:'refused'}),'The desk refused it: refused.');
  const perp={name:'pad_perp',trade:tradeOf('pad_perp',{market:'SOL',side:'long',usd:20,leverage:5})};
  assert.equal(confirmedSpeech(perp,{ok:true}),'Confirmed. The SOL long ticket is on the pad. Hold YES to take it.');
  assert.equal(confirmedSpeech(perp,{ok:false,detail:'Quote unavailable'}),'The SOL long ticket could not be quoted: Quote unavailable. Nothing is waiting on the pad.');
  assert.equal(confirmedSpeech({name:'route_trade',trade:tradeOf('route_trade',{asset:'SOL',side:'long',usd:20,leverage:5})},{via:'pad_perp',ok:true}),'Confirmed. The SOL long ticket is on the pad. Hold YES to take it.');
  assert.doesNotMatch(confirmedSpeech({name:'buy_trending',trade:tradeOf('buy_trending',{symbol:'TWO',usd:20})},{}),/sent|filled/);
});
