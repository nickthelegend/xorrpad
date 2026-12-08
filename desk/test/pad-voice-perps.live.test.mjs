// MIT · Copyright (c) 2026 Nivesh Gajengi
// Voice and strategy orders reach the pad's own Jupiter Perps ticket, and only the pad's hold reaches mainnet.
// Mainnet signing stays off here: the hold runs simulateTransaction for a funded public owner. Nothing is signed
// by a funded key or sent. XORR_LIVE=1 (reads Jupiter Perps and mainnet RPC).
import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import {setTimeout as delay} from "node:timers/promises";
import {SessionPadSimulator} from "../../tools/padsim/session.mjs";

test("a spoken order and a fired strategy put real Jupiter Perps tickets on the pad; the hold simulates on mainnet",
  {skip:process.env.XORR_LIVE!=="1" && "set XORR_LIVE=1 for mainnet reads",timeout:300000},async()=>{
  try{process.loadEnvFile(new URL("../../.env",import.meta.url));}catch{}
  delete process.env.XORR_ALLOW_MAINNET;
  process.env.JUPPERPS_AUTHORITY=process.env.XORR_TEST_USDC_HOLDER || "AYcun6jaNoFAxaNjiyf1vyaWoFCxQVnoRnKQXHzHcjHT";
  const dir=await mkdtemp(path.join(os.tmpdir(),"pad-voice-perps-"));
  Object.assign(process.env,{XORR_USER_DATA:dir,PAD_TOKEN:"voice-perps"});
  const {Memory}=await import("../main/memory.mjs"),{createServer}=await import("../main/server.mjs");
  const mem=new Memory({db:path.join(dir,"memory.db")}),server=createServer(mem);
  const pad=new SessionPadSimulator({device:"voice-pad",serial:true,sessionStateFile:path.join(dir,"pad.json")});
  const until=async(f,ms=60000)=>{for(const end=Date.now()+ms;Date.now()<end;){const v=f();if(v)return v;await delay(70);}throw Error("Pad response timed out");};
  try{
    await new Promise(r=>server.listen(0,"127.0.0.1",r));
    const base="http://127.0.0.1:"+server.address().port;
    const api=async(route,body)=>{const r=await fetch(base+route,{method:body?"POST":"GET",
      headers:{authorization:"Bearer voice-perps","content-type":"application/json"},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,...await r.json()};};
    const address=await pad.listen(8726),peer=server.padlink.attach(net.createConnection(address.port,"127.0.0.1"),"usb");
    await until(()=>peer.candidate);server.padlink.pair(pad.pairing);await until(()=>peer.verified && pad.verified);
    let seq=0;const press=(action,fields)=>pad.send({type:"key",edge:"down",id:"v-"+ ++seq,action,...fields});

    // Refused before anything reaches the pad.
    const small=await api("/pad/perp-ticket",{market:"SOL",side:"long",usd:5});
    assert.equal(small.status,409);assert.match(small.error,/\$10/);

    // 1 · what the agent's pad_perp tool sends for "long SOL, fifteen dollars, two x".
    let start=pad.history.length;
    const spoken=await api("/pad/perp-ticket",{market:"SOL",side:"long",usd:15,leverage:2});
    assert.equal(spoken.status,200,spoken.error);assert.ok(spoken.ok,spoken.detail);
    const ticket=await until(()=>pad.history.slice(start).find(m=>m.type==="hardware" && m.page==="perp")).catch(e=>{console.info("pad saw:",JSON.stringify(pad.history.slice(start).filter(m=>!["ack","ping","status","tts","audio"].includes(m.type)).map(m=>({type:m.type,page:m.page,text:m.text,headline:m.headline,error:m.error,detail:m.detail})))?.slice(0,3000));throw e;});
    assert.equal(ticket.id,spoken.ticket);assert.equal(ticket.network,"Mainnet sim");assert.equal(ticket.side,"long");
    assert.ok(spoken.summary[0].startsWith("Jupiter Perps SOL / Open"),spoken.summary.join(" · "));
    start=pad.history.length;pad.review=null;press("desk:perp_sign",{ticket:ticket.id});
    const review=await until(()=>pad.review || pad.history.slice(start).find(m=>m.page==="error"));
    assert.ok(review.ok,review.detail);assert.ok(review.reviewRows.includes("Jupiter increase position"),JSON.stringify(review.reviewRows));
    await pad.approveReview();
    const result=await until(()=>pad.history.slice(start).find(m=>m.page==="market_tools" || m.page==="error"));
    assert.equal(result.headline,"Request simulated",result.detail);

    // 2 · what pad_perp_when arms: "if SOL is above one dollar, short fifteen" fires on the next real mark.
    const never=await api("/pad/perp-triggers",{market:"SOL",below:1,side:"long",usd:15});
    assert.equal(never.state,"armed");
    start=pad.history.length;
    const armed=await api("/pad/perp-triggers",{market:"SOL",above:1,side:"short",usd:15,leverage:2});
    assert.equal(armed.when,"above $1");
    const alert=await until(()=>pad.history.slice(start).find(m=>m.type==="hardware" && m.page==="alert"),30000);
    assert.match(alert.headline,/^SOL rose to \$\d+\.\d\d/);
    const fired=await until(()=>pad.history.slice(start).find(m=>m.type==="hardware" && m.page==="perp"),30000);
    assert.equal(fired.side,"short");assert.ok(fired.id,fired.detail);
    const left=await api("/pad/perp-triggers");
    assert.deepEqual(left.armed.map(t=>t.when),["below $1"]);
    assert.deepEqual(await api("/pad/perp-triggers",{cancel:"all"}),{status:200,cancelled:1});
  }finally{
    server.padlink.close();server.signals.close();await pad.close();server.closeAllConnections();await new Promise(r=>server.close(r));mem.stop();
    await rm(dir,{recursive:true,force:true});
  }
});

test("MIC: a spoken trade goes Deepgram → Claude Haiku → the pad's perps ticket, and nothing signs without the hold",
  {skip:process.env.XORR_LIVE!=="1" && "set XORR_LIVE=1 (Deepgram, Anthropic, mainnet reads)",timeout:300000},async()=>{
  try{process.loadEnvFile(new URL("../../.env",import.meta.url));}catch{}
  for(const f of ["deepgram.env","anthropic.env"])try{process.loadEnvFile(path.join(os.homedir(),".config/grokbot",f));}catch{}
  delete process.env.XORR_ALLOW_MAINNET;delete process.env.XORR_STT;delete process.env.XORR_TTS;
  process.env.JUPPERPS_AUTHORITY=process.env.XORR_TEST_USDC_HOLDER || "AYcun6jaNoFAxaNjiyf1vyaWoFCxQVnoRnKQXHzHcjHT";
  const dir=await mkdtemp(path.join(os.tmpdir(),"pad-voice-mic-"));
  Object.assign(process.env,{XORR_USER_DATA:dir,PAD_TOKEN:"voice-mic"});
  const {Memory}=await import("../main/memory.mjs"),{createServer}=await import("../main/server.mjs");
  const {DeepgramVoice}=await import("../main/voice-deepgram.mjs");
  const mem=new Memory({db:path.join(dir,"memory.db")}),server=createServer(mem);
  const pad=new SessionPadSimulator({device:"mic-pad",serial:true,sessionStateFile:path.join(dir,"pad.json")});
  const until=async(f,ms=90000)=>{for(const end=Date.now()+ms;Date.now()<end;){const v=f();if(v)return v;await delay(100);}throw Error("Pad response timed out");};
  try{
    await new Promise(r=>server.listen(0,"127.0.0.1",r));
    server.signals.on("event",e=>{if(["transcript","agent_message","speech_error","agent_error"].includes(e.type) && (e.type!=="transcript" || e.final))console.info("desk:",e.type,JSON.stringify(e.message?.toolCalls || e.message?.content || e.text || e.error).slice(0,240));});
    const address=await pad.listen(8729),peer=server.padlink.attach(net.createConnection(address.port,"127.0.0.1"),"usb");
    await until(()=>peer.candidate);server.padlink.pair(pad.pairing);await until(()=>peer.verified && pad.verified);
    const question=await new DeepgramVoice({getKey:async()=>process.env.DEEPGRAM_API_KEY}).speak("Go long SOL on Jupiter Perps, fifteen dollars at two x.");
    const start=pad.history.length;await pad.talk(question);
    const ticket=await until(()=>pad.history.slice(start).find(m=>m.type==="hardware" && m.page==="perp")).catch(e=>{console.info("pad saw:",JSON.stringify(pad.history.slice(start).filter(m=>!["ack","ping","status","tts","audio"].includes(m.type)).map(m=>({type:m.type,page:m.page,text:m.text,headline:m.headline,error:m.error,detail:m.detail})))?.slice(0,3000));throw e;});
    assert.equal(ticket.side,"long");assert.equal(ticket.symbol,"SOL");assert.equal(ticket.size,15);assert.equal(ticket.leverage,2);
    assert.ok(ticket.id,ticket.detail);
    const reply=await until(()=>pad.history.slice(start).find(m=>m.type==="reply"));
    console.info("pad heard → reply:",reply.text);
    assert.ok(!pad.history.slice(start).some(m=>m.type==="session_sign" || m.type==="clear_begin"),"nothing asked the pad to sign");
  }finally{
    server.padlink.close();server.signals.close();await pad.close();server.closeAllConnections();await new Promise(r=>server.close(r));mem.stop();
    await rm(dir,{recursive:true,force:true});
  }
});
