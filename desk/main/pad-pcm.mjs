// MIT · Copyright (c) 2026 Nivesh Gajengi
export const PAD_SAMPLE_RATE = 16000;

/** Decode mono PCM WAV, including extra RIFF chunks and streaming WAVs with an unknown data size. */
export function wavToPadPcm(wav) {
  if (wav.toString('ascii',0,4) !== 'RIFF' || wav.toString('ascii',8,12) !== 'WAVE')
    throw new Error('Speech provider returned invalid WAV');
  let rate, data;
  for (let pos=12; pos+8<=wav.length;) {
    const id=wav.toString('ascii',pos,pos+4), size=wav.readUInt32LE(pos+4), start=pos+8;
    // Streaming WAVs write a placeholder data size: 0xFFFFFFFF, or 0x7FFF0000 (Deepgram Aura).
    if (id === 'data' && (size === 0xffffffff || size === 0x7fff0000) && size > wav.length-start) {
      data=wav.subarray(start, start+((wav.length-start) & ~1)); break;
    }
    if (size > wav.length-start) throw new Error('Speech provider returned truncated WAV');
    if (id === 'fmt ') {
      if (size < 16 || wav.readUInt16LE(start) !== 1 || wav.readUInt16LE(start+2) !== 1 ||
          wav.readUInt16LE(start+14) !== 16 || wav.readUInt16LE(start+12) !== 2)
        throw new Error('Speech provider must return mono 16-bit PCM');
      rate=wav.readUInt32LE(start+4);
    }
    if (id === 'data') { data=wav.subarray(start,start+size); break; }
    pos=start+size+(size%2);
  }
  if (!data?.length || data.length%2 || !(rate >= 8000 && rate <= 192000))
    throw new Error('Speech provider returned invalid PCM data or sample rate');
  if (rate === PAD_SAMPLE_RATE) return data;
  const samples=data.length/2, count=Math.floor(samples*PAD_SAMPLE_RATE/rate);
  if (!count) throw new Error('Speech provider returned empty audio');
  const out=Buffer.alloc(count*2);
  for (let i=0;i<count;i++) {
    const position=i*rate/PAD_SAMPLE_RATE, left=Math.floor(position);
    const a=data.readInt16LE(left*2), b=data.readInt16LE(Math.min(left+1,samples-1)*2);
    out.writeInt16LE(Math.round(a+(b-a)*(position-left)),i*2);
  }
  return out;
}
