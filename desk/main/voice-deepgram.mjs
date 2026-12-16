/** Desk-only Nova-3 transcription and Aura speech. */
import { WebSocket } from 'ws';
import {wavToPadPcm} from './pad-pcm.mjs';
const missing = () => new Error('Setup required: DEEPGRAM_API_KEY');
// Nova-3 keyterm prompting: tickers and venues the pad trades, so "SOL book" isn't heard as "soul book". The phrases
// fix what Nova-3 heard on Dec 16: "long SOL" as "long sold" and "on BTC" as "on BDC".
export const KEYTERMS = ['SOL','BONK','JUP','WIF','BTC','ETH','XOR','USDC','Phoenix','Imperial','Jupiter','Meteora','Orca','Raydium',
  'perps','long','short','leverage','momentum','long SOL','short SOL','long BTC','short BTC','long ETH','short ETH',
  // VOICE audit Dec 16: misheard in the e2e run ("Hire Momo" as "Higher. Momo.", "BONK rule" as "bunk roll").
  'hire','Momo','XOR Live','autopilot','backtest','trending','badge','buy the dip','rule','alert'];
const keyterms = KEYTERMS.map(k => '&keyterm='+encodeURIComponent(k)).join('');
const liveListen = 'listen?model=nova-3&encoding=linear16&sample_rate=16000&channels=1&interim_results=true&punctuate=true'+keyterms;

/** `speak`: a whole 24 kHz WAV. `stream`: headerless 16 kHz mono linear16, the pad's own format, read as it arrives
 * (no resample, and the first bytes reach the pad while Aura is still speaking). `listen`: a recorded WAV. */
export function speechRequest(operation, input, key) {
  if (!key) throw missing();
  const speaking=operation === 'speak' || operation === 'stream';
  if (!speaking && operation !== 'listen') throw new Error('Unknown Deepgram operation');
  const endpoint=operation === 'speak' ? 'speak?model=aura-2-thalia-en&encoding=linear16&container=wav&sample_rate=24000'
    : operation === 'stream' ? 'speak?model=aura-2-thalia-en&encoding=linear16&sample_rate=16000&container=none'
    : 'listen?model=nova-3&smart_format=true&punctuate=true'+keyterms;
  return new Request('https://api.deepgram.com/v1/'+endpoint, {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(30000),
    headers:{authorization:'Token '+key,'content-type':speaking?'application/json':'audio/wav'},
    body:speaking ? JSON.stringify({text:input}) : input,
  });
}
/** Aura accepts up to 2,000 characters per request. Keep words together across requests. */
function auraParts(text) {
  const parts=[];let rest=text;
  while (rest.length) {
    let end=Math.min(2000,rest.length);
    if (end<rest.length) {
      const space=rest.lastIndexOf(' ',end);
      if (space>0) end=space;
      else if (/[\uD800-\uDBFF]/.test(rest[end-1])) end--;
    }
    parts.push(rest.slice(0,end));
    rest=rest.slice(end).trimStart();
  }
  return parts;
}
/** Streamed speech goes one sentence (or a few short ones) per request: Aura cut a whole-answer stream part-way about
 * one time in six from this desk ("terminated" after ~5 s of audio, VOICE audit Dec 16), and the rest of the answer,
 * numbers included, was never spoken. A sentence ends at . ! or ? followed by a space, so "$55.38" stays whole. */
export function speechSentences(text) {
  const out=[];
  for (const part of auraParts(text)) {
    let group='';
    for (const s of part.split(/(?<=[.!?])\s+/)) {
      group=group ? `${group} ${s}` : s;
      if (group.length>=24) { out.push(group); group=''; }
    }
    if (group) { if (out.length && out.at(-1).length+group.length<2000) out[out.length-1]+=' '+group; else out.push(group); }
  }
  return out;
}
/** Worth asking again: the connection failed or was cut, it timed out, or Deepgram was busy (429/5xx). A 4xx is not. */
export function retryableSpeechError(error) {
  const message=String(error?.message || ''), m=/Deepgram \w+ HTTP (\d{3})/.exec(message);
  if (m) return m[1]==='429' || m[1][0]==='5';
  return ['TimeoutError','AbortError'].includes(error?.name) || /^(terminated|fetch failed|other side closed)$|ECONNRESET|socket hang up/i.test(message);
}
async function deepgramRequest(operation,input,key) {
  const response=await fetch(speechRequest(operation,input,key));
  if (!response.ok) throw new Error(`Deepgram ${operation} HTTP ${response.status}`);
  return response;
}
export function transcriptionSocketRequest(key) {
  if (!key) throw missing();
  return {url:'wss://api.deepgram.com/v1/'+liveListen, options:{
    headers:{Authorization:'Token '+key},handshakeTimeout:10000,maxPayload:2*1024*1024,followRedirects:false,
  }};
}
async function socket(key) {
  const {url,options}=transcriptionSocketRequest(key);
  const ws=new WebSocket(url,options);
  // Keep a handler installed throughout shutdown, including handshake failures.
  ws.on('error',()=>{});
  await new Promise((resolve,reject)=>{
    ws.once('open',resolve);ws.once('error',()=>reject(new Error('Deepgram connection failed')));
    ws.once('unexpected-response',(_req,res)=>{res.resume();ws.terminate();reject(new Error(`Deepgram HTTP ${res.statusCode}`));});
  });
  return ws;
}
export class DeepgramVoice {
  /** `request` is Deepgram's HTTPS endpoint; a test can hand in a stream that is cut part-way. */
  constructor({getKey=async()=>'',request=deepgramRequest}={}) {this.getKey=getKey;this.request=request;}
  async transcribeWav(wav) {
    const response=await deepgramRequest('listen',wav,await this.getKey());
    const data=await response.json();
    return data.results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim() || '';
  }
  async speak(text) {
    const key=await this.getKey(), chunks=[];
    for (const part of auraParts(text)) {
      const response=await deepgramRequest('speak',part,key);
      chunks.push(wavToPadPcm(Buffer.from(await response.arrayBuffer())));
    }
    return Buffer.concat(chunks);
  }
  /** Aura, streamed: `onPcm` receives 16 kHz mono 16-bit PCM (whole samples) as Deepgram sends it; resolves to all of it. */
  async speakStream(text, onPcm=()=>{}) {
    const key=await this.getKey(), chunks=[];
    // A sentence whose stream fails (before or part-way through its audio) is asked for once more and spoken again from
    // its start; a second failure, or a 4xx, still throws and is shown as the speech error.
    for (const part of speechSentences(text)) for (let attempt=1;;attempt++) {
      try {
        const response=await this.request('stream',part,key);
        let odd=Buffer.alloc(0);
        for await (const bytes of response.body) {
          const data=odd.length ? Buffer.concat([odd,bytes]) : Buffer.from(bytes);
          const whole=data.length-(data.length%2);
          odd=data.subarray(whole);
          if (!whole) continue;
          const pcm=data.subarray(0,whole);chunks.push(pcm);await onPcm(pcm);
        }
        break;
      } catch (error) {
        if (attempt>=2 || !retryableSpeechError(error)) throw error;
      }
    }
    return Buffer.concat(chunks);
  }
  /** MIC is down: open (or keep open) the HTTPS connection Aura will answer on, so the reply's first audio does not
   * wait for a TLS handshake. An unauthenticated OPTIONS: no key leaves the desk, nothing is billed. Never throws. */
  warm() {
    return fetch('https://api.deepgram.com/v1/speak',{method:'OPTIONS',redirect:'error',signal:AbortSignal.timeout(5000)})
      .then(r => r.arrayBuffer()).then(() => true,() => false);
  }
  async transcribeLive({onTranscript=()=>{}}={}) {
    const ws=await socket(await this.getKey());
    let ended=false,settled=false,bytes=0,resolve,reject;const finals=[];
    const done=new Promise((a,b)=>{resolve=a;reject=b;});done.catch(()=>{});
    const cleanup=()=>{clearTimeout(timeout);clearInterval(keepalive);};
    const fail=error=>{if(settled)return;settled=true;cleanup();ws.terminate();reject(error);};
    const timeout=setTimeout(()=>fail(new Error('Deepgram transcription timed out')),45000);
    const keepalive=setInterval(()=>{if(ws.readyState===WebSocket.OPEN)ws.send('{"type":"KeepAlive"}');},5000);keepalive.unref();
    ws.on('error',()=>fail(new Error('Deepgram transcription connection failed')));
    ws.on('message',(data,binary)=>{
      if(binary)return;
      try {
        const m=JSON.parse(data.toString());
        if(m.type==='Error')return fail(new Error('Deepgram transcription failed'));
        if(m.type==='Results') {
          const text=m.channel?.alternatives?.[0]?.transcript || '';
          if(m.is_final && text)finals.push(text);
          if(text)onTranscript({text,final:!!m.is_final});
        }
      }catch {fail(new Error('Deepgram returned invalid transcription data'));}
    });
    ws.on('close',code=>{
      if(settled)return;
      if(code!==1000)return fail(new Error('Deepgram transcription connection interrupted'));
      if(!ended)return fail(new Error('Deepgram transcription closed before finalization'));
      settled=true;cleanup();resolve(finals.join(' ').trim());
    });
    return {
      write(pcm) {
        if(settled || ended || ws.readyState!==WebSocket.OPEN)throw new Error('Deepgram transcription stream closed');
        if(!Buffer.isBuffer(pcm) || pcm.length%2 || (bytes+=pcm.length)>384000)throw new Error('invalid PCM input or utterance limit');
        if(ws.bufferedAmount>1024*1024)throw new Error('Deepgram transcription backpressure');
        if(pcm.length)ws.send(pcm);
      },
      finish() {if(!ended && !settled){ended=true;ws.send('{"type":"CloseStream"}');}return done;},
      abort() {fail(new Error('Deepgram transcription aborted'));},
    };
  }
  async transcribe(pcm,options) {
    const input=await this.transcribeLive(options);
    try {input.write(pcm);return await input.finish();}catch(e){input.abort();throw e;}
  }
}
