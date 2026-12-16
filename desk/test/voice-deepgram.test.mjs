// MIT · Copyright (c) 2026 Nivesh Gajengi
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Credentials} from '../main/credentials.mjs';
import {speechRequest,transcriptionSocketRequest,DeepgramVoice,KEYTERMS} from '../main/voice-deepgram.mjs';
import {wavToPadPcm} from '../main/pad-pcm.mjs';
import {pcmToWav,configureVoiceKeys,stt,tts,padSpeech} from '../main/voice.mjs';

test('Aura receives JSON and Nova-3 receives the recorded WAV at fixed Deepgram endpoints',async()=>{
  const utterance=pcmToWav(Buffer.alloc(512));
  const listen=speechRequest('listen',utterance,'request-shape-fixture');
  const listenUrl=new URL(listen.url);
  assert.equal(listenUrl.origin+listenUrl.pathname,'https://api.deepgram.com/v1/listen');
  assert.deepEqual([...listenUrl.searchParams.entries()].filter(([k])=>k!=='keyterm'),[['model','nova-3'],['smart_format','true'],['punctuate','true']]);
  assert.deepEqual(listenUrl.searchParams.getAll('keyterm'),KEYTERMS);
  assert.equal(listen.headers.get('content-type'),'audio/wav');
  assert.deepEqual(Buffer.from(await listen.arrayBuffer()),utterance);
  const speak=speechRequest('speak','The order is waiting.','request-shape-fixture');
  assert.equal(speak.url,'https://api.deepgram.com/v1/speak?model=aura-2-thalia-en&encoding=linear16&container=wav&sample_rate=24000');
  assert.equal(speak.headers.get('content-type'),'application/json');
  assert.deepEqual(await speak.json(),{text:'The order is waiting.'});
  for (const request of [listen,speak]) {
    assert.equal(request.method,'POST');
    assert.equal(request.redirect,'error');
    assert.equal(request.headers.get('authorization'),'Token request-shape-fixture');
  }
});
test('live Nova-3 accepts the pad’s raw mono PCM with interim results',()=>{
  const {url,options}=transcriptionSocketRequest('request-shape-fixture');
  const endpoint=new URL(url);
  assert.equal(endpoint.origin+endpoint.pathname,'wss://api.deepgram.com/v1/listen');
  assert.deepEqual(Object.fromEntries([...endpoint.searchParams].filter(([k])=>k!=='keyterm')),{model:'nova-3',encoding:'linear16',sample_rate:'16000',
    channels:'1',interim_results:'true',punctuate:'true'});
  assert.ok(endpoint.searchParams.getAll('keyterm').includes('SOL'));
  assert.equal(options.headers.Authorization,'Token request-shape-fixture');
  assert.equal(options.followRedirects,false);
});
test('24 kHz signed mono WAV becomes 16 kHz headerless little-endian PCM',()=>{
  const samples=Buffer.alloc(12);
  [-900,-600,-300,0,300,600].forEach((n,i)=>samples.writeInt16LE(n,i*2));
  const wav=pcmToWav(samples,24000), output=wavToPadPcm(wav);
  assert.equal(output.length,8);
  assert.deepEqual([0,2,4,6].map(i=>output.readInt16LE(i)),[-900,-450,0,450]);
  assert.deepEqual(wavToPadPcm(pcmToWav(samples,16000)),samples);
  assert.throws(()=>wavToPadPcm(wav.subarray(0,-1)),/truncated/);
  wav.writeUInt16LE(3,20);
  assert.throws(()=>wavToPadPcm(wav),/16-bit PCM/);
});
test('default microphone and speaker fail explicitly before any audio leaves the desk',async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'xorr-dg-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await writeFile(path.join(dir,'deepgram.env'),'DIFFERENT_NAME=ignored\n');
  const credentials=new Credentials({dir,configDir:dir});
  configureVoiceKeys(n=>credentials.get(n));
  t.after(()=>configureVoiceKeys(n=>new Credentials().get(n)));
  for (const name of ['XORR_TTS','XORR_STT']) {
    const previous=process.env[name];delete process.env[name];
    t.after(()=>{if(previous!==undefined) process.env[name]=previous;});
  }
  const missing={message:'Setup required: DEEPGRAM_API_KEY'};
  await assert.rejects(stt(pcmToWav(Buffer.alloc(2))),missing);
  await assert.rejects(tts('Pending approval.'),missing);
  await assert.rejects(new DeepgramVoice({getKey:()=>credentials.get('deepgram')}).transcribeLive(),missing);
  const result=await padSpeech('Pending approval.');
  assert.equal(result.error,missing.message);
  assert.equal(result.voiceOff,'Deepgram key missing');
  assert.equal(result.pcm.length,0);
});

test('Aura streaming WAV with a 0x7FFF0000 placeholder data size decodes to pad PCM',()=>{
  const pcm=Buffer.alloc(48000);for(let i=0;i<24000;i++)pcm.writeInt16LE(Math.round(Math.sin(i/9)*8000),i*2);
  const wav=pcmToWav(pcm,24000);wav.writeUInt32LE(0x7fff0000,4);wav.writeUInt32LE(0x7fff0000,40);
  const out=wavToPadPcm(wav);
  assert.equal(out.length,32000);
  const cut=Buffer.from(pcmToWav(pcm,24000));cut.writeUInt32LE(1000000,40);
  assert.throws(()=>wavToPadPcm(cut),/truncated WAV/);
});

test('streamed Aura asks for the pad format itself (16 kHz headerless linear16), and Nova-3 hears "long SOL" and "BTC"',()=>{
  const stream=speechRequest('stream','Done, ser.','request-shape-fixture');
  assert.equal(stream.url,'https://api.deepgram.com/v1/speak?model=aura-2-thalia-en&encoding=linear16&sample_rate=16000&container=none');
  assert.deepEqual(stream.headers.get('content-type'),'application/json');
  for (const k of ['BTC','ETH','XOR','long SOL']) assert.ok(KEYTERMS.includes(k),k);
});
test('live: Aura streams whole 16 kHz samples to the pad as they arrive',{skip:!process.env.DEEPGRAM_API_KEY && 'set DEEPGRAM_API_KEY'},async()=>{
  const voice=new DeepgramVoice({getKey:async()=>process.env.DEEPGRAM_API_KEY}),parts=[];let first=null;const t0=Date.now();
  const pcm=await voice.speakStream('Your trade size is five dollars.',p=>{first??=Date.now()-t0;parts.push(p.length);});
  assert.ok(parts.length>1,'more than one piece: it streamed');
  assert.ok(parts.every(n=>n%2===0));
  assert.equal(parts.reduce((a,b)=>a+b,0),pcm.length);
  assert.ok(pcm.length/32000>1 && pcm.length/32000<6,`${pcm.length/32000} s of audio`);
  assert.ok(first<pcm.length/32000*1000,'the first audio arrived before the whole reply could have played');
});
