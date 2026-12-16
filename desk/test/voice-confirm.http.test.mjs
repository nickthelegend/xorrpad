// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The spoken confirm on the real authenticated desk server: the threshold in /agent/settings, a held trade answered
 * by a typed voice turn (POST /voice/text) and by the desk's YES and NO keys. No provider keys are needed: a held
 * trade's yes and no are answered by the desk itself, before any model is asked. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Credentials} from '../main/credentials.mjs';
import {Memory} from '../main/memory.mjs';
for (const k of ['ANTHROPIC_API_KEY','OPENAI_API_KEY','DEEPGRAM_API_KEY','GROQ_API_KEY']) delete process.env[k];
process.env.PAD_TOKEN='xorr-confirm-http';
const {createServer}=await import('../main/server.mjs');
const base='http://127.0.0.1:8841',headers={authorization:'Bearer xorr-confirm-http','content-type':'application/json'};

test('held trades are answered by voice text and by the YES and NO keys, and the threshold persists',{timeout:30000},async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'xorr-confirm-http-'));process.env.XORR_USER_DATA=dir;
  const mem=new Memory({db:path.join(dir,'memory.db')}),server=createServer(mem,{credentials:new Credentials({dir,configDir:dir})});
  await new Promise((r,j)=>{server.once('error',j);server.listen(8841,'127.0.0.1',r);});
  const call=async(route,body,method=body?'POST':'GET')=>{
    const response=await fetch(base+route,{method,headers,...(body?{body:JSON.stringify(body)}:{})});
    return {status:response.status,body:await response.json()};
  };
  const vc=server.voiceConfirm;vc.price=async()=>null; // no price read in this test: the line simply omits it
  try {
    assert.equal((await fetch(base+'/voice/text',{method:'POST',body:'{"text":"yes"}'})).status,401);
    assert.equal((await call('/agent/settings')).body.confirmOverUsd,25);
    assert.equal((await call('/agent/settings',{confirmOverUsd:10})).body.confirmOverUsd,10);
    assert.equal((await call('/agent/settings')).body.confirmOverUsd,10);
    assert.equal((await call('/agent/settings',{confirmOverUsd:-5})).status>=400,true);
    const runs=[];
    const hold=async usd=>vc.hold('route_trade',{asset:'SOL',side:'buy',usd},async()=>{runs.push(usd);return {proposal:{status:'awaiting_pad',venue:'jupiter-spot'}};});
    assert.equal(await hold(10),null,'at the threshold: runs as today');
    // Voice "no" drops it; nothing runs.
    assert.equal((await hold(30)).held,true);
    let r=await call('/voice/text',{text:'no, cancel that'});
    assert.equal(r.status,200);assert.equal(r.body.reply,'Cancelled. Nothing was sent for SOL.');assert.equal(r.body.confirm,null);
    // Voice "yes" runs the held call once.
    await hold(30);
    r=await call('/voice/text',{text:'yes do it'});
    assert.equal(r.body.reply,'Confirmed. $30 of SOL on jupiter-spot is on the pad. Hold YES to sign it.');assert.deepEqual(runs,[30]);
    // The desk's YES key confirms, NO cancels; with nothing held they fall through to the pad's own decision keys.
    await hold(40);
    r=await call('/key',{id:'yes'});assert.equal(r.body.ok,true);assert.equal(r.body.tool,'route_trade');assert.deepEqual(runs,[30,40]);
    await hold(50);
    r=await call('/key',{id:'no'});assert.equal(r.body.reply,'Cancelled. Nothing was sent for SOL.');assert.deepEqual(runs,[30,40]);
    r=await call('/key',{id:'yes'});assert.equal(r.body.confirmed,undefined);
    assert.equal(vc.pending(),null);
  } finally {
    vc.cancel();
    await new Promise(r=>server.close(r));server.closeAllConnections?.();
    mem.stop(); // the memory bridge is a child process: left running, it kept this file's test process alive
    await rm(dir,{recursive:true,force:true});
  }
});
