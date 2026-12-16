// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Claude Haiku 5.5 request rules in llm.mjs and the agent loop: no sampling parameters, effort only when set, cache
 * breakpoints on the tools and the stable system head plus top-level caching, one user message per assistant turn's
 * tool results (is_error on failures), this turn's thinking blocks replayed unchanged, and stop_reason read before
 * content (refusal, max_tokens). The desk's own request is recorded here; the live call runs with ANTHROPIC_API_KEY. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {LLM,anthropicMessages,anthropicSystem,REFUSAL_TEXT,RETRY_MAX_TOKENS} from '../main/llm.mjs';
import {Agent} from '../main/agent.mjs';
import {TOOLS} from '../main/agent-tools.mjs';
import {assemblePrompt,SYSTEM_DATA_MARKER} from '../main/persona.mjs';

const recorder=replies => {
  const llm=new LLM({provider:'anthropic',effort:'low'},{getKey:async()=>'recorded'}),bodies=[];
  llm.request=async(endpoint,body)=>{bodies.push(structuredClone(body));return replies.shift();};
  return {llm,bodies};
};

test('Haiku 5.5 body: model, no sampling or budget, effort low, cache breakpoints on tools and the stable system head',()=>{
  const llm=new LLM({provider:'anthropic',effort:'low'});
  assert.equal(llm.config.model,process.env.XORR_AGENT_MODEL || 'claude-haiku-5-5');
  const system=assemblePrompt({brief:{limits:{max_trade_usd:5}}})+'\n\nNow: 2026-12-16T00:00:00Z';
  const body=llm.anthropicBody({messages:[{role:'user',content:'hi'}],system,tools:TOOLS});
  for (const k of ['temperature','top_p','top_k','thinking','stop_sequences']) assert.equal(k in body,false,k);
  assert.equal(JSON.stringify(body).includes('budget_tokens'),false);
  assert.deepEqual(body.output_config,{effort:'low'});
  assert.deepEqual(body.cache_control,{type:'ephemeral'});
  assert.equal(body.tools.length,39);
  assert.deepEqual(body.tools.at(-1).cache_control,{type:'ephemeral'});
  assert.equal(body.tools.slice(0,-1).some(t=>t.cache_control),false);
  assert.equal(body.system.length,2);
  assert.deepEqual(body.system[0].cache_control,{type:'ephemeral'});
  assert.ok(body.system[1].text.startsWith(SYSTEM_DATA_MARKER) && body.system[1].text.endsWith('Now: 2026-12-16T00:00:00Z'));
  assert.equal(body.system[1].cache_control,undefined);
  assert.equal(body.system.map(b=>b.text).join(''),system,'the split loses nothing');
  assert.deepEqual(body.messages.map(m=>m.role),['user'],'no system message is moved into the conversation');
  assert.equal('output_config' in new LLM({provider:'anthropic'}).anthropicBody({messages:[]}),false,'effort is sent only when set');
  assert.deepEqual(anthropicSystem('plain rules'),[{type:'text',text:'plain rules',cache_control:{type:'ephemeral'}}]);
  assert.throws(()=>new LLM({provider:'anthropic',effort:'fast'}),/invalid effort/);
});

test('tool results of one assistant turn go back in one user message; failures carry is_error; thinking replays only this turn',()=>{
  const thinking={type:'thinking',thinking:'',signature:'sig'};
  const old={role:'assistant',content:'',toolCalls:[{id:'t0',name:'set_size',arguments:{usd:5}}]};
  Object.defineProperty(old,'blocks',{value:[thinking,{type:'tool_use',id:'t0',name:'set_size',input:{usd:5}}]});
  const now={role:'assistant',content:'',toolCalls:[{id:'t1',name:'route',arguments:{}},{id:'t2',name:'xor_status',arguments:{}}]};
  Object.defineProperty(now,'blocks',{value:[thinking,{type:'tool_use',id:'t1',name:'route',input:{}},{type:'tool_use',id:'t2',name:'xor_status',input:{}}]});
  const messages=[{role:'user',content:'size'},old,{role:'tool',toolCallId:'t0',content:'{}'},{role:'assistant',content:''},
    {role:'user',content:'two things'},now,{role:'tool',toolCallId:'t1',content:'{"ok":1}'},{role:'tool',toolCallId:'t2',content:'{"error":"x"}',isError:true}];
  const wired=anthropicMessages(messages,4);
  assert.deepEqual(wired.map(m=>m.role),['user','assistant','user','user','assistant','user']);
  assert.deepEqual(wired[1].content,[{type:'tool_use',id:'t0',name:'set_size',input:{usd:5}}],'an earlier turn is rebuilt without thinking');
  assert.equal(wired[4].content[0],thinking,'this turn: the exact blocks');
  assert.deepEqual(wired[5].content,[{type:'tool_result',tool_use_id:'t1',content:'{"ok":1}'},{type:'tool_result',tool_use_id:'t2',content:'{"error":"x"}',is_error:true}]);
});

test('stop_reason first: a refusal runs no tool and says a plain decline; max_tokens retries once, then runs nothing cut off',async()=>{
  let {llm,bodies}=recorder([{stop_reason:'refusal',stop_details:{category:'cyber'},content:[{type:'tool_use',id:'x',name:'route_trade',input:{}}],model:'claude-haiku-5-5'}]);
  let r=await llm.chat({messages:[{role:'user',content:'q'}],tools:TOOLS});
  assert.equal(r.content,REFUSAL_TEXT);assert.deepEqual(r.toolCalls,[]);assert.equal(r.stopReason,'refusal');assert.deepEqual(r.refusal,{category:'cyber'});
  ({llm,bodies}=recorder([{stop_reason:'max_tokens',content:[{type:'thinking',thinking:'',signature:'s'}]},
    {stop_reason:'tool_use',content:[{type:'tool_use',id:'a',name:'set_size',input:{usd:5}}],usage:{cache_read_input_tokens:9000}}]));
  r=await llm.chat({messages:[{role:'user',content:'q'}],tools:TOOLS});
  assert.deepEqual(bodies.map(b=>b.max_tokens),[4096,RETRY_MAX_TOKENS]);
  assert.deepEqual(r.toolCalls,[{id:'a',name:'set_size',arguments:{usd:5}}]);assert.equal(r.usage.cache_read_input_tokens,9000);
  assert.equal(Object.keys(r).includes('blocks'),false,'raw blocks are never persisted or published');
  ({llm}=recorder([{stop_reason:'max_tokens',content:[{type:'tool_use',id:'a',name:'route_trade',input:{asset:'SO'}}]},{stop_reason:'max_tokens',content:[{type:'text',text:'Partial'},{type:'tool_use',id:'b',name:'route_trade',input:{}}]}]));
  r=await llm.chat({messages:[{role:'user',content:'q'}],tools:TOOLS});
  assert.equal(r.content,'Partial');assert.deepEqual(r.toolCalls,[],'a possibly cut-off tool call never runs');
  ({llm}=recorder([{stop_reason:'max_tokens',content:[]},{stop_reason:'max_tokens',content:[]}]));
  await assert.rejects(llm.chat({messages:[{role:'user',content:'q'}]}),/max_tokens/);
});

test('agent loop: results go back together with is_error, this turn replays its blocks, a held trade ends the turn',async()=>{
  const {llm,bodies}=recorder([
    {stop_reason:'tool_use',content:[{type:'thinking',thinking:'',signature:'s1'},{type:'tool_use',id:'a',name:'set_size',input:{usd:5}},{type:'tool_use',id:'b',name:'no_such_tool',input:{}}]},
    {stop_reason:'end_turn',content:[{type:'text',text:'Done.'}]},
    {stop_reason:'tool_use',content:[{type:'tool_use',id:'c',name:'route_trade',input:{asset:'SOL',side:'buy',usd:20}}]},
  ]);
  const calls=[];
  const confirm={hold:async(name)=>name==='route_trade'?{held:true,say:"That's $20 of SOL. Say yes, or press Confirm on the pad."}:null};
  const agent=new Agent({llm,confirm,request:async(route,body)=>{calls.push(route);return {ok:true,sizeUsd:body?.usd};}});
  const first=await agent.reply({message:'set size five',system:'rules'});
  assert.equal(first.text,'Done.');
  const second=bodies[1].messages;
  assert.equal(second[1].content[0].type,'thinking','the turn replays its own thinking block');
  assert.equal(second[2].content.length,2);assert.equal(second[2].content[1].is_error,true);
  const held=await agent.reply({message:'buy twenty of sol',messages:first.messages,system:'rules'});
  assert.equal(held.text,"That's $20 of SOL. Say yes, or press Confirm on the pad.");
  assert.equal(bodies.length,3,'no model call after a held trade');
  assert.equal(held.messages.at(-1).spoken,'held');
  assert.ok(Array.isArray(first.timings.modelMs));
});

test('live: Haiku 5.5 picks set_size, the second call reads the cache, and a max_tokens 0 prewarm writes or reads it',{skip:!process.env.ANTHROPIC_API_KEY && 'set ANTHROPIC_API_KEY'},async()=>{
  const llm=new LLM({provider:'anthropic',model:'claude-haiku-5-5',effort:'low'},{getKey:async()=>process.env.ANTHROPIC_API_KEY});
  const warm=await llm.prewarm({system:assemblePrompt({}),tools:TOOLS});
  assert.ok(warm.cache_creation_input_tokens+warm.cache_read_input_tokens>4000);
  const system=assemblePrompt({})+'\n\nThis reply is spoken aloud by the pad.';
  const r=await llm.chat({messages:[{role:'user',content:'Set my trade size to five dollars.'}],system,tools:TOOLS,thinkingFrom:0});
  assert.equal(r.stopReason,'tool_use');assert.equal(r.toolCalls[0].name,'set_size');assert.equal(r.toolCalls[0].arguments.usd,5);
  assert.ok(r.usage.cache_read_input_tokens>4000,'tools and rules came from the cache');
});

test('the prompt carries the size of a huge allowlist, not 7,550 symbols; short lists are unchanged',async()=>{
  const {promptBrief}=await import('../main/persona.mjs');
  const allow=Array.from({length:7550},(_,i)=>'T'+i), brief={limits:{max_trade_usd:100,max_day_usd:300,allow},positions:{}};
  const prompt=assemblePrompt({brief});
  assert.ok(prompt.length<6000,`prompt is ${prompt.length} characters`);
  assert.match(prompt,/"count":7550/);assert.match(prompt,/"max_trade_usd":100/);
  assert.equal(brief.limits.allow.length,7550,'the brief itself is not changed');
  const small={limits:{allow:['SOL','USDC']}};assert.equal(promptBrief(small),small);
});

test('route_trade with no grant open still reaches the pad: spot through the gate, SOL/ETH/BTC perps as a pad ticket',async()=>{
  const {executeTool}=await import('../main/agent-tools.mjs');
  const calls=[];
  const request=async(route,body)=>{calls.push([route,body]);
    if(route==='/autopilot/tool')return {proposal:{status:'refused',reason:'no open grant: sign one on your pad; pad-signed trades are checked against its caps'}};
    if(route==='/signals')return {signalId:'s1',signalState:'awaiting',signal:{kind:'spot',side:'BUY',symbol:'SOL',sizeUsd:10}};
    if(route==='/pad/perp-ticket')return {ok:true,ticket:'t1'};
  };
  const spot=await executeTool('route_trade',{asset:'sol',side:'buy',usd:10,kind:'spot'},{request});
  assert.equal(spot.via,'propose_trade');assert.equal(spot.awaitingPadYes,true);assert.match(spot.routeRefused,/no open grant/);
  assert.deepEqual(calls[1],['/signals',{kind:'spot',market:'SOL',side:'buy',size:10,reason:'asked for by voice: buy $10 of SOL',source:'agent-proposal'}]);
  const perp=await executeTool('route_trade',{asset:'SOL',side:'long',usd:20,leverage:5,kind:'perp'},{request});
  assert.equal(perp.via,'pad_perp');assert.deepEqual(calls[3],['/pad/perp-ticket',{market:'SOL',side:'long',usd:20,leverage:5}]);
  const round=await executeTool('route_trade',{asset:'BTC',side:'buy',usd:5,kind:'prediction',minutes:15},{request});
  assert.equal(round.proposal.status,'refused','a prediction round still needs the grant');
  calls.length=0;
  const other=async(route,body)=>{calls.push(route);return {proposal:{status:'awaiting_pad',venue:'jupiter-spot'}};};
  assert.equal((await executeTool('route_trade',{asset:'SOL',side:'buy',usd:10},{request:other})).proposal.status,'awaiting_pad');
  assert.deepEqual(calls,['/autopilot/tool'],'with a grant the route stands');
});
