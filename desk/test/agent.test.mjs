/** T3 unit/integration checks use real disk, real queue and real providers; no mocks. */
import {test} from 'node:test';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {mkdtemp,rm,readdir,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Credentials} from '../main/credentials.mjs';
import {LLM,providerConfig} from '../main/llm.mjs';
import {AgentSettings} from '../main/agent-settings.mjs';
import {Chats} from '../main/chats.mjs';
import {DEFAULT_PERSONA,assemblePrompt,proposalSpeech} from '../main/persona.mjs';
import {TOOLS,validateTool,executeTool,sendToBadge} from '../main/agent-tools.mjs';
import {SignalQueue} from '../main/signals.mjs';
import {decide} from '../main/decide.mjs';
import {validatePolicy} from '../main/permissions.mjs';
import {DeepgramVoice} from '../main/voice-deepgram.mjs';
// These checks describe a backend with no provider keys in its environment (the default); the
// headless env-key path has its own test in credentials-env.test.mjs.
for (const k of ['ANTHROPIC_API_KEY','OPENAI_API_KEY','DEEPGRAM_API_KEY','GROQ_API_KEY']) delete process.env[k];
const temporary=async fn=>{const dir=await mkdtemp(path.join(tmpdir(),'xorr-t3-'));try{return await fn(dir);}finally{await rm(dir,{recursive:true,force:true});}};

function setEnv(t,name,value) {
  const previous=process.env[name];
  process.env[name]=value;
  t.after(() => { if (previous===undefined) delete process.env[name]; else process.env[name]=previous; });
}

test('provider defaults, arbitrary compatible URL and URL credential rejection',()=>{
  assert.deepEqual(providerConfig(),{provider:'anthropic',baseUrl:'https://api.anthropic.com/v1',model:'claude-haiku-5-5'});
  assert.equal(providerConfig({provider:'anthropic'}).model,'claude-haiku-5-5');
  assert.equal(providerConfig({provider:'anthropic',model:''}).model,'claude-haiku-5-5');
  assert.equal(providerConfig({provider:'openai',baseUrl:'https://openrouter.ai/api/v1/'}).baseUrl,'https://openrouter.ai/api/v1');
  for(const config of [{provider:'unknown'},{baseUrl:'file:///tmp/model'},{baseUrl:'https://user:password@example.com'},{baseUrl:'https://example.com?key=blocked'},{provider:'anthropic',baseUrl:'https://example.com'},{model:42}])assert.throws(()=>providerConfig(config));
});
test('missing provider keys fail before network access',async()=>{
  for(const provider of ['anthropic','openai']) {
    const llm=new LLM({provider});
    await assert.rejects(llm.models(),{message:provider === "anthropic" ? "Setup required: ANTHROPIC_API_KEY" : "Setup required: openai API key"});
    await assert.rejects(llm.chat({messages:[{role:'user',content:'Hello'}]}),/Setup required:/);
  }
});
test('keys cannot be saved as plaintext in a Node backend',async()=>temporary(async dir=>{
  const credentials=new Credentials({dir});
  assert.equal(await credentials.masked('openai'),'');
  await assert.rejects(credentials.set('openai','storage-rejection-check'),/Setup required: Electron safeStorage encryption/);
  assert.deepEqual(await readdir(dir),[]);
  await assert.rejects(credentials.get('../escape'),/invalid credential/);
}));
test('settings persist provider, model and editable persona; reset preserves provider',async()=>temporary(async dir=>{
  const settings=new AgentSettings({dir});assert.equal(settings.read().persona,DEFAULT_PERSONA);
  settings.update({provider:'anthropic',model:'claude-haiku-5-5',baseUrl:'https://api.anthropic.com/v1'});
  settings.update({persona:'Keep it calm, ser.'});
  const restored=new AgentSettings({dir});assert.equal(restored.read().provider,'anthropic');assert.equal(restored.read().persona,'Keep it calm, ser.');
  assert.equal(restored.update({resetPersona:true}).persona,DEFAULT_PERSONA);
  assert.equal(restored.read().model,'claude-haiku-5-5');
  for(const body of [{apiKey:'must-not-persist'},{persona:''},{persona:'x'.repeat(8001)}])assert.throws(()=>settings.update(body));
  assert.ok(!(await readFile(settings.file,'utf8')).includes('must-not-persist'));
}));
test('persona prompt preserves exact decimals, unknown values and fixed trading truth',()=>{
  const prompt=assemblePrompt({persona:'Speak quietly.',brief:{limits:{max_trade_usd:'23.456789'}},market:{price:'0.000012345678901',fees:null,liquidation:null}});
  for(const value of ['Speak quietly.','23.456789','0.000012345678901','"fees":null','"liquidation":null','venue and risk','confirmed signature','propose_trade','unavailable'])assert.ok(prompt.includes(value),value);
  assert.match(assemblePrompt(),/ser/);assert.match(assemblePrompt(),/we're so back/);
});
test('spoken proposal uses gated size, exact quote values, venue and risk',()=>{
  const text=proposalSpeech({signal:{side:'LONG',symbol:'SOL',kind:'perp'},verdict:{sizeUsd:'1.23456789',why:['permission cap']},routing:{best:{venue:'phoenix',price:'23.45678901',fees:{usd:'0.000001234'},quote:{liquidationPrice:'21.123456789'}}}});
  for(const number of ['1.23456789','23.45678901','0.000001234','21.123456789'])assert.ok(text.includes(number));
  assert.match(text,/phoenix/);assert.match(text,/Risk: leverage/);assert.match(text,/No confirmed execution without a signature/);
  const unknown=proposalSpeech({signal:{side:'BUY',symbol:'SOL'},verdict:{sizeUsd:0},routing:null});assert.match(unknown,/Fees unavailable/);assert.match(unknown,/Liquidation unavailable/);
});
test('chat persistence, tool/result metadata, search, rename, delete and Markdown export',async()=>temporary(async dir=>{
  const chats=new Chats({dir});const c=chats.create({title:'Desk notes',provider:'ollama',model:'operator-selected'});
  chats.append(c.id,{role:'user',content:'Explain my limits'});
  const result=decide({side:'BUY',symbol:'SOL',kind:'spot',venue:'jupiter',sizeUsd:1000},{limits:{allow:['SOL'],max_trade_usd:1,max_day_usd:1},spent_today:1},{policy:validatePolicy({})});
  chats.append(c.id,{role:'assistant',content:'Checking the gate.',model:'operator-selected',provider:'ollama',toolCalls:[{id:'refusal-read',name:'explain_refusal',arguments:{signalId:'local-rule-check'}}]});
  chats.append(c.id,{role:'tool',name:'explain_refusal',toolCallId:'refusal-read',content:JSON.stringify(result),model:'operator-selected',provider:'ollama'});
  const disk=new Chats({dir});assert.equal(disk.get(c.id).messages.length,3);assert.equal(disk.get(c.id).model,'operator-selected');
  assert.equal(disk.list('explain_refusal')[0].id,c.id);assert.equal(disk.list('missing-search-term').length,0);
  assert.match(disk.markdown(c.id),/explain_refusal/);assert.ok(disk.markdown(c.id).includes(result.ruleId));
  disk.rename(c.id,'Limits · ser');assert.equal(new Chats({dir}).get(c.id).title,'Limits · ser');
  assert.throws(()=>disk.rename(c.id,''));assert.throws(()=>disk.get('../escape'));
  disk.delete(c.id);assert.equal(disk.list().length,0);assert.throws(()=>disk.get(c.id),/not found/);
}));
test('chat turn lock rejects overlapping mutations and repairs an interrupted tool pair',async()=>temporary(async dir=>{
  const chats=new Chats({dir}),c=chats.create();
  chats.append(c.id,{role:'assistant',content:'',toolCalls:[{id:'interrupted',name:'positions',arguments:{venue:'spot'}}]});
  await chats.turn(c.id,async stored=>{
    assert.equal(stored.messages.at(-1).role,'tool');assert.match(stored.messages.at(-1).content,/interrupted/);
    assert.throws(()=>chats.delete(c.id),/answering/);assert.throws(()=>chats.rename(c.id,'x'),/answering/);
    await assert.rejects(chats.turn(c.id,()=>{}),/answering/);
  });
  chats.rename(c.id,'Recovered');assert.equal(chats.get(c.id).title,'Recovered');
}));
test('agent tools reject gate bypass fields and signing tools',()=>{
  // order_book is a read-only top-of-book read. hire_strategy is the one capped commitment (strategy-voice.mjs caps spend at the desk's daily strategy cap).
  assert.deepEqual(TOOLS.map(t=>t.name),['route','propose_trade','positions','pm_markets','pm_stats','backtest','order_book','explain_refusal','strategies','my_strategies','pad_wallet','pad_perp','pad_perp_when','pad_strategies','cancel_pad_strategies','pad_perp_positions','hire_strategy','set_size','xor_status','xor_look','take_xor_call','send_to_badge','xor_record','trending','buy_trending','set_confirm_over','turn_on_backtest','autopilot_session','set_alert','list_alerts','cancel_alert','add_rule','list_rules','cancel_rule','attach_strategy','start_bot','stop_bot','list_bots','route_trade']);
  const proposal={kind:'spot',market:'SOL',side:'buy',size:1,reason:'operator request'};
  validateTool('propose_trade',proposal);
  for(const extra of [{autoAccept:true},{signature:'not-a-receipt'},{verdict:{action:'EXECUTE'}},{size:0},{size:NaN},{size:'1'},{leverage:0}])assert.throws(()=>validateTool('propose_trade',{...proposal,...extra}));
  for(const name of ['sign','accept','execute','set_policy'])assert.throws(()=>validateTool(name,{}),/unknown/);
});
test('the voice agent reaches size, XOR and the Autopilot desk through the desk routes',async()=>{
  const calls=[];const request=async (route,body)=>{calls.push([route,body]);return route==='/longtail'?{enabled:true,calls:[],last:null}:{ok:true};};
  await executeTool('set_size',{usd:12},{request});
  await executeTool('xor_status',{},{request});
  await executeTool('xor_look',{},{request});
  await executeTool('take_xor_call',{},{request});
  await executeTool('list_alerts',{},{request});
  assert.deepEqual(calls.map(c=>c[0]),['/size','/longtail','/longtail/xor/live','/longtail/look','/longtail/xor','/autopilot/tool']);
  assert.deepEqual(calls[0][1],{usd:12});
  assert.deepEqual(calls[5][1],{name:'list_alerts',arguments:{}});
  assert.throws(()=>validateTool('set_size',{usd:0}));
});
test('explain_refusal reads the actual gate and queue; no execution receipt appears',async()=>{
  const policy=validatePolicy({}),signal={side:'BUY',kind:'spot',venue:'jupiter',symbol:'SOL',sizeUsd:10};
  const verdict=decide(signal,{limits:{allow:[],max_trade_usd:1,max_day_usd:1}},{policy});
  const signals=new SignalQueue();
  try {
    const entry=await signals.create({signal,verdict,routing:null});
    assert.equal(entry.state,'refused');const result=await executeTool('explain_refusal',{signalId:entry.id},{signals});
    assert.equal(result.ruleId,verdict.ruleId);assert.deepEqual(result.why,verdict.why);assert.equal(result.signature,undefined);
  }finally{signals.close();}
});
test('explicit Chatterbox reports its missing service',async t=>{
  const {tts}=await import('../main/voice.mjs');
  setEnv(t,'XORR_TTS','chatterbox');
  setEnv(t,'CHATTERBOX_URL','http://127.0.0.1:9');
  await assert.rejects(tts('Solana crossed one fifty.'),/^Error: Setup required: CHATTERBOX_URL/);
});
test('a Chatterbox that is up but silent reads "Voice busy", not Setup required',async t=>{
  setEnv(t,'XORR_TTS','chatterbox');
  const {createServer}=await import('node:http'),{tts}=await import('../main/voice.mjs');
  const held=[],srv=createServer((req,res)=>{held.push(res);});// accepts, never answers
  await new Promise(r=>srv.listen(0,'127.0.0.1',r));
  const prev=process.env.CHATTERBOX_URL,prevT=process.env.CHATTERBOX_TIMEOUT_MS;
  process.env.CHATTERBOX_URL='http://127.0.0.1:'+srv.address().port;process.env.CHATTERBOX_TIMEOUT_MS='400';
  try{await assert.rejects(tts('Solana crossed one fifty.'),/^Error: Voice busy: Chatterbox at http:\/\/127\.0\.0\.1:\d+ is up but gave no audio/);}
  finally{held.forEach(r=>r.destroy());srv.closeAllConnections?.();await new Promise(r=>srv.close(r));
    if(prev===undefined)delete process.env.CHATTERBOX_URL;else process.env.CHATTERBOX_URL=prev;
    if(prevT===undefined)delete process.env.CHATTERBOX_TIMEOUT_MS;else process.env.CHATTERBOX_TIMEOUT_MS=prevT;}
});
test('real localhost Ollama model list and provider chat', {timeout:90000},async t=>{
  try {
    const probe=await fetch('http://localhost:11434/api/tags',{signal:AbortSignal.timeout(2000)});
    if(!probe.ok)throw new Error('localhost Ollama HTTP '+probe.status);
  }catch(e){return t.skip('Ollama is not reachable on localhost: '+e.message);}
  const llm=new LLM({provider:"ollama"}),models=await llm.models();
  if(!models.length)return t.skip('Setup required: pull an Ollama model');
  assert.ok(models.every(m=>typeof m.id==='string'));
  const configured=new LLM({provider:"ollama",model:models[0].id});
  const response=await configured.chat({messages:[{role:'user',content:'Say hello in one short sentence.'}],system:assemblePrompt()});
  assert.equal(response.role,'assistant');assert.ok(response.content.trim());assert.equal(response.provider,'ollama');
});
test('live Anthropic /models and specified default model', {timeout:90000},async t=>{
  const keys=new Credentials();
  if(!await keys.masked('anthropic'))return t.skip('Setup required: ANTHROPIC_API_KEY');
  const llm=new LLM({provider:'anthropic'},{getKey:name=>keys.get(name)});
  const models=await llm.models();assert.ok(models.length);
  const response=await llm.chat({system:assemblePrompt(),messages:[{role:'user',content:'Say hello in one short sentence.'}]});
  assert.ok(response.content.trim());assert.equal(response.provider,'anthropic');
});
test('live Aura speech through the pad PCM path is heard by Nova-3', {timeout:90000},async t=>{
  const keys=new Credentials();
  if (!await keys.masked('deepgram')) return t.skip('Setup required: DEEPGRAM_API_KEY');
  setEnv(t,'XORR_TTS','deepgram');
  const {tts}=await import('../main/voice.mjs');
  const pcm=await tts('Check the venue and risk before trading.');
  assert.ok(pcm.length>16000);
  assert.equal(pcm.length%2,0);
  assert.notEqual(pcm.subarray(0,4).toString(),'RIFF');
  const voice=new DeepgramVoice({getKey:()=>keys.get('deepgram')});
  const text=await voice.transcribe(pcm);
  assert.match(text,/venue|risk|trading/i);
});

test('real Electron safeStorage encrypts keys and only lists last four characters',{timeout:30000},async t=>{
  const require=createRequire(import.meta.url);let binary;
  try{
    const pkg=path.dirname(require.resolve('electron'));
    if(!existsSync(path.join(pkg,'path.txt')))return t.skip('Electron binary is not installed');
    const executable=readFileSync(path.join(pkg,'path.txt'),'utf8').trim();
    binary=path.join(pkg,'dist',executable);
    if(!existsSync(binary))return t.skip('Electron binary is not installed');
  }catch{return t.skip('Electron is not installed');}
  const result=await new Promise((resolve,reject)=>{
    const child=spawn(binary,[fileURLToPath(new URL('./safe-storage-check.mjs',import.meta.url))],{stdio:['ignore','pipe','pipe'],env:{...process.env,ELECTRON_RUN_AS_NODE:''}});
    let output='';child.stdout.on('data',b=>{output+=b;});child.stderr.resume();child.on('error',reject);
    const timer=setTimeout(()=>{child.kill('SIGTERM');reject(new Error('Electron safeStorage check timed out'));},25000);
    child.on('close',code=>{clearTimeout(timer);resolve({code,output});});
  });
  if(result.output.includes('SKIP:'))return t.skip(result.output.trim());
  assert.equal(result.code,0,'Electron safeStorage check failed');assert.match(result.output,/PASS: real Electron safeStorage/);
});
test('voice-shaped backtest arguments: a numeric resolution and a rule without strategy are accepted; bad names list the good ones',()=>{
  const rule={name:'momentum',side:'long',entry:[{left:{indicator:'close'},op:'gt',right:{indicator:'sma',period:20}}]};
  const a={kind:'strategy',symbol:'SOL',venue:'jupperps',from:1796713680,to:1797318480,resolution:60,rule};
  validateTool('backtest',a);
  assert.equal(a.resolution,'60');assert.equal(a.strategy,'rule');
  assert.throws(()=>{const {rule:_r,...b}=a;validateTool('backtest',{...b,strategy:'momentum'});},/one of: .*volume_thrust/);
  assert.throws(()=>validateTool('pad_perp',{market:'DOGE',side:'long'}),/use one of "SOL", "ETH", "BTC"/);
});

test('send_to_badge needs a side, whole dollars 1-100 and a symbol or mint, and says Setup required without XOR Live',async()=>{
  validateTool('send_to_badge',{side:'buy',symbol:'BONK',usd:10});
  assert.throws(()=>validateTool('send_to_badge',{side:'buy',usd:10}),/symbol or a mint/);
  assert.throws(()=>validateTool('send_to_badge',{side:'short',symbol:'SOL',usd:10}),/side/);
  assert.throws(()=>validateTool('send_to_badge',{side:'buy',symbol:'SOL',usd:150}),/usd/);
  assert.throws(()=>validateTool('send_to_badge',{side:'buy',symbol:'SOL',usd:2.5}),/usd/);
  await assert.rejects(sendToBadge({side:'buy',symbol:'BONK',usd:10},{env:{}}),/Setup required: XOR_LIVE_URL and XOR_FILL_TOKEN/);
  await assert.rejects(sendToBadge({side:'buy',symbol:'NOTATOKEN123',usd:10},{env:{XOR_LIVE_URL:'http://127.0.0.1:9',XOR_FILL_TOKEN:'t'}}),/not an unambiguous/);
});
test('live: send_to_badge lands on XOR Live and the badge reads it',{skip:!(process.env.XOR_LIVE_URL&&process.env.XOR_FILL_TOKEN)&&'set XOR_LIVE_URL and XOR_FILL_TOKEN'},async()=>{
  const r=await sendToBadge({side:'buy',symbol:'BONK',usd:10});
  assert.equal(r.symbol,'BONK');assert.match(r.say,/^Sent to your badge: buy \$10 of BONK/);
  const b=await (await fetch(`${process.env.XOR_LIVE_URL}/api/badge`)).json();
  assert.equal(b.handoff?.id,r.id);
  const done=await fetch(`${process.env.XOR_LIVE_URL}/api/handoff/${r.id}/done`,{method:'POST',headers:{authorization:`Bearer ${process.env.XOR_FILL_TOKEN}`}});
  assert.equal(done.status,200);
});
