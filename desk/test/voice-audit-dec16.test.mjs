// MIT · Copyright (c) 2026 Nivesh Gajengi
/** VOICE audit fixes (Dec 16, docs/audit-dec16/VOICE.md): "Confirmed" is said only after a real send, the spot
 * positions read fits the agent's tool-result cap, and the web pad says "OK", not "Confirmed", on a yes it can't sign.
 * Pure checks on the desk's own modules; nothing external is called or stubbed. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {VoiceConfirm,tradeOf,confirmedSpeech,confirmedHeadline,sentOnChain} from '../main/voice-confirm.mjs';
import {executeTool,spotHoldings} from '../main/agent-tools.mjs';
import {HostedPad,WEB_SIGN} from '../main/hosted-pad.mjs';

const held=(name,args)=>({name,args,trade:tradeOf(name,args)});

test('"Confirmed" only after a real send: a grant trade with a signature; never for a ticket, a quote or a refusal',()=>{
  const route=held('route_trade',{asset:'BONK',side:'buy',usd:10});
  const sent={inGrant:true,venue:'meteora',receipt:{ok:true,signature:'5h1Ld3mo',explorer:'x'}};
  assert.equal(sentOnChain(sent),true);
  assert.equal(confirmedSpeech(route,sent),'Confirmed. Bought $10 of BONK inside your grant.');
  assert.equal(confirmedHeadline(route,sent),'Confirmed');
  // In the grant but the chain refused it, or no signature came back: not sent, and it says why.
  const refused={inGrant:true,receipt:{ok:false,refused:'over the per-trade cap'}};
  assert.equal(sentOnChain(refused),false);
  assert.equal(confirmedSpeech(route,refused),"I couldn't send it: over the per-trade cap.");
  assert.equal(confirmedHeadline(route,refused),'Not sent');
  assert.equal(confirmedSpeech(route,{inGrant:true,receipt:{ok:false,error:'RPC timeout'}}),"I couldn't send it: RPC timeout.");
  assert.equal(confirmedSpeech(route,{inGrant:true,receipt:{ok:true}}),"I couldn't send it: the grant trade came back without a signature.");
  // Every outcome that has not been sent: a ticket on the pad, a gated signal, a perp ticket, the generic fallback.
  const notSent=[
    [route,{proposal:{status:'awaiting_pad',venue:'jupiter-spot'}},'OK. $10 of BONK on jupiter-spot is on the pad. Hold YES to sign it.','On the pad'],
    [held('propose_trade',{kind:'spot',market:'SOL',side:'buy',size:20,reason:'r'}),{awaitingPadYes:true},'OK. Buy $20 of SOL is on the pad. Hold YES to sign it.','On the pad'],
    [held('pad_perp',{market:'SOL',side:'long',usd:15,leverage:2}),{ok:true},'OK. The SOL long ticket is on the pad. Hold YES to take it.','On the pad'],
    [held('route_trade',{asset:'SOL',side:'long',usd:15,leverage:2}),{via:'pad_perp',ok:true},'OK. The SOL long ticket is on the pad. Hold YES to take it.','On the pad'],
    [held('buy_trending',{symbol:'TWO',usd:10}),{},'OK. The desk ran it; the pad shows what came back.','On the pad'],
    [route,{proposal:{status:'refused',reason:'BONK is not in the grant'}},'The desk refused it: BONK is not in the grant.','Not sent'],
    [held('pad_perp',{market:'SOL',side:'long',usd:15,leverage:2}),{ok:false,detail:'Quote unavailable'},'The SOL long ticket could not be quoted: Quote unavailable. Nothing is waiting on the pad.','Not sent'],
  ];
  for(const [h,result,reply,headline] of notSent){
    assert.equal(confirmedSpeech(h,result),reply);
    assert.equal(confirmedHeadline(h,result),headline);
    assert.doesNotMatch(reply,/\bconfirmed\b|\bsent\b(?! for)|filled|bought|sold/i,reply);
  }
  // A tool that says what it did (the badge hand-off, Autopilot) is spoken as it said; its headline is "Done".
  assert.equal(confirmedHeadline(held('send_to_badge',{side:'buy',symbol:'BONK',usd:40}),{sent:true,say:'Sent to your badge: buy $40 of BONK. Press SELECT on the badge to sign.'}),'Done');
  const ap={name:'autopilot_session',args:{action:'start'},trade:{usd:5,asset:'SOL',side:'buy'}};
  assert.equal(confirmedHeadline(ap,{started:true,say:'Autopilot is on.'}),'Done');
  assert.equal(confirmedHeadline(ap,{error:'Setup required: a session wallet'}),'Not sent');
});

test('the pad YES on a held trade that only lands a ticket shows "On the pad", not "Confirmed"',async()=>{
  const g=new VoiceConfirm({threshold:()=>10,price:async()=>null});
  await g.hold('route_trade',{asset:'SOL',side:'buy',usd:30},async()=>({proposal:{status:'awaiting_pad',venue:'jupiter-spot'}}));
  const yes=await g.answer('yes');
  assert.equal(yes.ok,true);assert.equal(yes.headline,'On the pad');
  assert.equal(yes.reply,'OK. $30 of SOL on jupiter-spot is on the pad. Hold YES to sign it.');
  await g.hold('route_trade',{asset:'BONK',side:'buy',usd:30},async()=>({inGrant:true,receipt:{ok:true,signature:'4sig'}}));
  const sent=await g.answer('yes');
  assert.equal(sent.headline,'Confirmed');assert.equal(sent.reply,'Confirmed. Bought $30 of BONK inside your grant.');
});

/** GET /portfolio as the desk serves it: the wallet plus the memory brief (allowlist = the whole chain catalog) and
 * the market list. 7,550 symbols, as on Nick's desk on Dec 16. */
function portfolioSnapshot(){
  const allow=Array.from({length:7550},(_,i)=>'TOKEN'+i);
  const balances={SOL:{mint:'So11111111111111111111111111111111111111112',symbol:'SOL',amount:2,usd:null,priceUsd:null},
    USDC:{mint:'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',symbol:'USDC',amount:60,usd:null}};
  return {chain:{chain:'solana',address:'DuUK',cluster:'localfork'},route:'jupiter',balances,prices:{},totalUsd:null,wallet:{address:'DuUK',balances},
    memory:{limits:{allow,perTradeUsd:100},positions:[{symbol:'BONK',usd:5}],rules:[],spent_today:12,baton:{}},agents:['a'],
    markets:allow.map(s=>({symbol:s,mint:s.padEnd(44,'1')})),
    portfolio:{address:'DuUK',source:'phone',cluster:'localfork',totalUsd:null,partial:true,valuation:'Local fork balances have no USD market value',
      rows:[balances.SOL,balances.USDC]}};
}

test('positions venue=spot answers "what am I holding?" within the tool-result cap (it was 240k characters)',async()=>{
  const snap=portfolioSnapshot();
  assert.ok(JSON.stringify(snap).length>100000,'the raw snapshot is over agent.mjs\'s 100,000-character cap');
  const asked=[];
  const out=await executeTool('positions',{venue:'spot'},{request:async(route,body)=>{asked.push(route);return snap;}});
  assert.deepEqual(asked,['/portfolio']);
  assert.ok(JSON.stringify(out).length<2000,JSON.stringify(out).length);
  assert.equal(out.address,'DuUK');assert.equal(out.cluster,'localfork');
  assert.deepEqual(out.balances.map(b=>[b.symbol,b.amount]),[['USDC',60],['SOL',2]]);
  assert.deepEqual(out.remembered,{positions:[{symbol:'BONK',usd:5}],spentToday:12});
  assert.equal(out.valuation,'Local fork balances have no USD market value');
  // No agent wallet: the setup message comes through.
  const none=spotHoldings({balances:{},setupRequired:true,message:'Setup required: an agent wallet',memory:{},portfolio:{address:null,rows:[]}});
  assert.equal(none.setupRequired,true);assert.equal(none.message,'Setup required: an agent wallet');assert.deepEqual(none.balances,[]);
  // The web pad answers /portfolio with a note (no wallet); it reaches the model unchanged.
  assert.equal(spotHoldings({owner:null,wallet:null,note:'This web pad has no wallet.'}).note,'This web pad has no wallet.');
});

test('the web pad says "OK", never "Confirmed", when a yes runs a trade it cannot sign',async()=>{
  const pad=new HostedPad({llm:null}),s=pad.create('t');
  try{
    await s.confirm.hold('route_trade',{asset:'BONK',side:'buy',usd:50,kind:'spot'},
      async()=>({proposal:{status:'web-pad',venue:'jupiter',intent:{side:'buy',asset:'BONK',usd:50},reason:`routed to jupiter. ${WEB_SIGN}`}}));
    const yes=await pad.answerHeld(s,true);
    assert.match(yes.text,/^OK: buy BONK \$50 routed to jupiter\./);
    assert.ok(yes.text.endsWith(WEB_SIGN));
    assert.doesNotMatch(yes.text,/confirmed/i);
    assert.deepEqual(yes.ticket.lines,['your yes · quote only',"this web pad can't sign"]);
  } finally { pad.stop(); }
});

test('the web pad refuses a hire and an Autopilot start without telling the visitor to hold YES',async()=>{
  const pad=new HostedPad({llm:null}),s=pad.create('t');
  try{
    await assert.rejects(pad.tool(s,'hire_strategy',{name:'Momo'}),e=>/no wallet, so it hires nothing/.test(e.message) && !/hold YES/.test(e.message));
    await assert.rejects(pad.tool(s,'autopilot_session',{action:'start',perTradeUsd:5}),/no wallet, so it has no Autopilot/);
  } finally { pad.stop(); }
});

test('the cached prefix stays byte-stable: tools and the rules+persona head do not change with the brief or the clock',async()=>{
  const {TOOLS}=await import('../main/agent-tools.mjs');
  const {assemblePrompt,SYSTEM_DATA_MARKER}=await import('../main/persona.mjs');
  const {anthropicSystem,anthropicTools}=await import('../main/llm.mjs');
  const a=anthropicSystem(assemblePrompt({brief:{baton:{sizeUsd:10}}})+'\n\nNow: 2026-12-16T07:00:00Z');
  const b=anthropicSystem(assemblePrompt({brief:{baton:{sizeUsd:25},limits:{allow:['SOL']}}})+'\n\nNow: 2026-12-16T09:30:00Z');
  assert.equal(a[0].text,b[0].text,'the cached system head is the same for every turn');
  assert.deepEqual(a[0].cache_control,{type:'ephemeral'});
  assert.ok(!a[0].text.includes(SYSTEM_DATA_MARKER)&&a[1].text.startsWith(SYSTEM_DATA_MARKER),'the brief and clock sit after the breakpoint');
  assert.equal(JSON.stringify(anthropicTools(TOOLS)),JSON.stringify(anthropicTools(TOOLS)));
  // The two rules this audit added live in that cached head, not in the per-turn data.
  assert.match(a[0].text,/read them again with the tool instead of repeating an earlier answer/);
  assert.match(a[0].text,/use the desk size \(baton\.sizeUsd in the brief\) and say it; ask only if the brief has none/);
  // The two transcription slips seen on the e2e run are named in the tools that need them.
  assert.match(TOOLS.find(t=>t.name==='hire_strategy').description,/"Higher\. Momo\." means hire Momo/);
  assert.match(TOOLS.find(t=>t.name==='xor_status').description,/'side or'/);
});

test('a refused proposal in the journal no longer puts the whole allowlist into every voice prompt (~112 KB each)',async()=>{
  const {decide}=await import('../main/decide.mjs');
  const {assemblePrompt,promptBrief}=await import('../main/persona.mjs');
  const allow=['SOL','wSOL','Bonk',...Array.from({length:7553},(_,i)=>'TOKEN'+i+'x')];
  const brief={limits:{max_trade_usd:100,max_day_usd:300,allow},positions:{},rules:[],spent_today:0,journal_recent:[]};
  // The gate's own words for a spoken "buy five dollars of BONK" (the catalog spells it "Bonk").
  const verdict=decide({agent:'agent',kind:'spot',side:'BUY',symbol:'BONK',sizeUsd:5,leverage:1,reason:'Owner asked'},brief);
  assert.equal(verdict.ruleId,'memory.allowlist');
  // The gate now gives the count, not the list; journals written before the fix still hold the whole list.
  assert.equal(verdict.why.at(-1),`BONK is not in the allowlist (${allow.length} symbols)`);
  const legacyWhy=[...verdict.why.slice(0,-1),`BONK is not in the allowlist [${allow.join(', ')}]`];
  const entry=w=>({id:'e'+w,ts:'2026-12-16T07:28:04.339Z',evaluated:{signal:{symbol:'BONK',sizeUsd:5},signalId:'sig-'+w},
    acted:{action:'proposed',executed:false,ruleId:verdict.ruleId},forward:{why:legacyWhy}});
  const journal=[entry(1),entry(2),{id:'e3',ts:'2026-12-16T07:29:00Z',acted:{action:'ANSWERED',executed:false}},entry(4)];
  assert.ok(JSON.stringify(journal).length>200000,'three refusals carry the 7,556-symbol list three times');
  const prompt=assemblePrompt({brief:{...brief,journal_recent:journal}});
  assert.ok(prompt.length<8000,`prompt is ${prompt.length} characters`);
  const seen=promptBrief({...brief,journal_recent:journal}).journal_recent;
  assert.equal(seen.length,4);assert.equal(seen[0].evaluated.signalId,'sig-1');assert.equal(seen[3].acted.ruleId,'memory.allowlist');
  assert.match(seen[0].forward.why.at(-1),/^BONK is not in the allowlist \[.*… \(\d+ characters\)$/);
  assert.equal(journal[0].forward.why,legacyWhy,'the journal itself is not changed');
  // A short journal reaches the model exactly as recalled.
  const short={limits:{allow:['SOL']},journal_recent:[{id:'x',acted:{action:'ANSWERED'}}]};
  assert.equal(promptBrief(short),short);
});

test('a spoken "BONK" proposal reaches the gate as the catalog spells it ("Bonk"), and a refusal reason reaches the model',async()=>{
  const {decide}=await import('../main/decide.mjs');
  const allow=['SOL','wSOL','Bonk',...Array.from({length:7553},(_,i)=>'TOKEN'+i+'x')];
  const brief={limits:{max_trade_usd:100,max_day_usd:300,allow},positions:{},rules:[],spent_today:0,journal_recent:[]};
  const calls=[];
  // The desk's own /signals (the real gate) and /route symbol resolution, in process.
  const request=async(route,body)=>{calls.push([route.split('?')[0],body?.market ?? new URLSearchParams(route.split('?')[1]).get('market')]);
    if(route==='/signals'){const signal={agent:'agent',kind:'spot',side:body.side.toUpperCase(),symbol:body.market,sizeUsd:body.size,leverage:1};
      const verdict=decide(signal,brief);return {signalId:'s'+calls.length,signalState:verdict.action==='EXECUTE'?'awaiting':'refused',signal,verdict};}
    if(route.startsWith('/route?')){const m=new URLSearchParams(route.slice(7)).get('market');const hit=allow.find(a=>a.toLowerCase()===m.toLowerCase());
      if(!hit)throw new Error(`${m} is not an unambiguous allowlisted Solana token`);return {kind:'spot',market:hit};}
  };
  const bonk=await executeTool('propose_trade',{kind:'spot',market:'BONK',side:'buy',size:5,reason:'spoken'},{request});
  assert.equal(bonk.awaitingPadYes,true);assert.equal(bonk.signal.symbol,'Bonk');assert.equal(bonk.verdict.action,'EXECUTE');
  assert.deepEqual(calls,[['/signals','BONK'],['/route','BONK'],['/signals','Bonk']]);
  // An exact symbol is proposed once; an unknown one is refused once, and the model reads why (not "too large").
  calls.length=0;assert.equal((await executeTool('propose_trade',{kind:'spot',market:'SOL',side:'buy',size:5,reason:'spoken'},{request})).awaitingPadYes,true);
  assert.deepEqual(calls,[['/signals','SOL']]);
  calls.length=0;const nope=await executeTool('propose_trade',{kind:'spot',market:'ZZZ',side:'buy',size:5,reason:'spoken'},{request});
  assert.equal(nope.awaitingPadYes,false);assert.equal(nope.verdict.ruleId,'memory.allowlist');
  assert.equal(nope.verdict.why.at(-1),`ZZZ is not in the allowlist (${allow.length} symbols)`);
  assert.ok(JSON.stringify(nope).length<2000,'fits the agent loop\'s 100,000-character tool-result cap');
  assert.deepEqual(calls,[['/signals','ZZZ'],['/route','ZZZ']]);
  // A perp or prediction proposal is never re-spelled.
  calls.length=0;await executeTool('propose_trade',{kind:'perp',market:'bonk',side:'long',size:5,reason:'spoken'},{request});
  assert.deepEqual(calls,[['/signals','bonk']]);
});

test('streamed speech: a sentence Aura cuts part-way is asked for once more and spoken whole; a 401 or a second cut still fails',async()=>{
  const {DeepgramVoice,speechSentences}=await import('../main/voice-deepgram.mjs');
  const said="That's $20 of SOL at about $55.38. Say yes, or press Confirm on the pad.";
  assert.deepEqual(speechSentences(said),["That's $20 of SOL at about $55.38.",'Say yes, or press Confirm on the pad.']);
  assert.deepEqual(speechSentences('OK. Done. Trades over $10 now wait for your yes.'),['OK. Done. Trades over $10 now wait for your yes.']);
  // A stand-in for the HTTPS body: some audio, then the socket is cut ("terminated", as undici reports it).
  const body=(cutAfterFirst)=>({body:(async function*(){yield new Uint8Array(1001);if(cutAfterFirst)throw new TypeError('terminated');yield new Uint8Array(999);})()});
  const asked=[];let cuts=1;
  const voice=new DeepgramVoice({getKey:async()=>'k',request:async(op,text)=>{asked.push([op,text]);return body(text.startsWith('That') && cuts-->0);}});
  const parts=[];const pcm=await voice.speakStream(said,p=>parts.push(p.length));
  assert.deepEqual(asked.map(a=>a[1]),[speechSentences(said)[0],speechSentences(said)[0],speechSentences(said)[1]]);
  assert.ok(asked.every(a=>a[0]==='stream'));
  assert.ok(parts.every(n=>n%2===0),'whole 16-bit samples only');assert.equal(parts.reduce((a,b)=>a+b,0),pcm.length);
  let calls=0;
  const denied=new DeepgramVoice({getKey:async()=>'k',request:async()=>{calls++;throw new Error('Deepgram stream HTTP 401');}});
  await assert.rejects(denied.speakStream(said),/HTTP 401/);assert.equal(calls,1,'a refused key is not asked again');
  calls=0;
  const flaky=new DeepgramVoice({getKey:async()=>'k',request:async()=>{calls++;return body(true);}});
  await assert.rejects(flaky.speakStream(said),/terminated/);assert.equal(calls,2,'one retry, then the error is shown');
});

test('a yes the gate refuses is spoken in one short line, not the 7,556-symbol allowlist Aura could not say',async()=>{
  const {spokenReason}=await import('../main/voice-confirm.mjs');
  const why='BONK is not in the allowlist ['+Array.from({length:7556},(_,i)=>'TOKEN'+i).join(', ')+']';
  const say=confirmedSpeech(held('propose_trade',{kind:'spot',market:'BONK',side:'buy',size:5,reason:'x'}),
    {signalState:'refused',awaitingPadYes:false,verdict:{action:'REJECT',ruleId:'memory.allowlist',why:['limits recalled from memory (max $100/trade)',why]}});
  assert.equal(say,'The desk refused it: BONK is not in the allowlist.');
  assert.equal(confirmedHeadline(held('propose_trade',{kind:'spot',market:'BONK',side:'buy',size:5,reason:'x'}),{signalState:'refused',verdict:{why:[why]}}),'Not sent');
  assert.equal(confirmedSpeech(held('route_trade',{asset:'BONK',side:'buy',usd:50,kind:'spot'}),{proposal:{status:'refused',reason:why}}),
    'The desk refused it: BONK is not in the allowlist.');
  // Short reasons are unchanged; any other long line is cut, never sent whole to speech.
  assert.equal(spokenReason('no open grant: sign one on your pad'),'no open grant: sign one on your pad');
  assert.equal(spokenReason('Setup required: JUPPERPS_AUTHORITY\n    at stack'),'Setup required: JUPPERPS_AUTHORITY');
  assert.ok(spokenReason('y'.repeat(5000)).length<=200);
});

test('a signature the model shortened is not read aloud ("The transaction signature is 4R6g9C4m.G2G9g", Dec 16)',async()=>{
  const {plainSpeech,speechProblems}=await import('../main/spoken.mjs');
  const said='Bought five dollars of BONK on Meteora inside your grant. The transaction signature is 4R6g9C4m.G2G9g, but it is a local fork.';
  assert.deepEqual(speechProblems(said),['base58 run']);
  assert.equal(plainSpeech(said),'Bought five dollars of BONK on Meteora inside your grant. The transaction signature is, but it is a local fork.');
  for (const s of ['Signature 4R6g9C4m…G2G9g landed.','AUTOPILOT buy Bonk · 4R6g9C4m']) assert.deepEqual(speechProblems(plainSpeech(s)),[],s);
  // Prices, tickers and versions stay.
  const keep='SOL is at $55.38; SPYx, B20, BTC15m, x402, mUSDC, 0.00000203427, Jupiter v6, 3x, XORR v2.1.';
  assert.equal(plainSpeech(keep),keep);assert.deepEqual(speechProblems(keep),[]);
});

test('live: the web pad\'s spot route_trade ticket ends at a real venue quote, and still cannot sign',{skip:process.env.XORR_LIVE_QUOTES!=='1' && 'set XORR_LIVE_QUOTES=1 (reads Jupiter/Meteora quotes, no transaction)'},async()=>{
  const pad=new HostedPad({llm:null}),s=pad.create('t');
  try{
    const out=await pad.tool(s,'route_trade',{asset:'SOL',side:'buy',usd:10,kind:'spot'});
    assert.equal(out.proposal.status,'web-pad');assert.ok(out.proposal.reason.includes(WEB_SIGN));
    assert.ok(Number.isFinite(out.quote?.price) && out.quote.price>1,JSON.stringify(out.quote));
    assert.match(out.ticket.lines[0],/^best \S+ \$\d/);
  } finally { pad.stop(); }
});
