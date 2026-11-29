/** Live Nova-3 speech-to-text. Speech out is Chatterbox (voice.mjs tts). Keys never leave this process except to Deepgram. */
import { WebSocket } from 'ws';
const missing = () => new Error('Setup required: Deepgram API key');
async function socket(endpoint,key) {
  if (!key) throw missing();
  const ws=new WebSocket('wss://api.deepgram.com/v1/'+endpoint,{headers:{Authorization:`Token ${key}`},handshakeTimeout:10000,maxPayload:2*1024*1024});
  // Keep a handler installed throughout shutdown, including handshake failures.
  ws.on('error',()=>{});
  await new Promise((resolve,reject)=>{
    ws.once('open',resolve);ws.once('error',()=>reject(new Error('Deepgram connection failed')));
    ws.once('unexpected-response',(_req,res)=>{res.resume();ws.terminate();reject(new Error(`Deepgram HTTP ${res.statusCode}`));});
  });
  return ws;
}
export class DeepgramVoice {
  constructor({getKey=async()=>''}={}) {this.getKey=getKey;}
  async transcribeLive({onTranscript=()=>{}}={}) {
    const ws=await socket('listen?model=nova-3&encoding=linear16&sample_rate=16000&channels=1&interim_results=true&punctuate=true',await this.getKey());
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
