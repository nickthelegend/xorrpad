import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import path from 'node:path';
import { appDataDir } from './permissions.mjs';
import { providerConfig } from './llm.mjs';
import { DEFAULT_PERSONA } from './persona.mjs';
import { DEFAULT_CONFIRM_OVER_USD } from './voice-confirm.mjs';
/** What a strategy call trades when the owner agrees (BUY) or fades (SELL) it on the pad (strategy-calls.mjs). */
export const DEFAULT_CALL_PRESET = { usd: 10, leverage: 5 };
export function validCallPreset(p) {
  if (!p || typeof p !== 'object') throw new Error('invalid callPreset: {usd, leverage}');
  const usd = Number(p.usd), leverage = Number(p.leverage);
  // Jupiter Perps takes $10 collateral at least; the pad caps leverage at 20x (pad-voice-perps.mjs).
  if (!Number.isInteger(usd) || usd < 10 || usd > 1000) throw new Error('invalid callPreset.usd: whole dollars from 10 to 1000');
  if (!Number.isInteger(leverage) || leverage < 1 || leverage > 20) throw new Error('invalid callPreset.leverage: 1 to 20');
  return { usd, leverage };
}
export class AgentSettings {
  constructor({dir=appDataDir()}={}) { this.file=path.join(dir,'agent-settings.json'); }
  read() {
    let saved = {};
    try { saved=JSON.parse(readFileSync(this.file,'utf8')); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    const config=providerConfig(saved);
    if (config.provider === 'anthropic' && process.env.XORR_AGENT_MODEL) config.model=process.env.XORR_AGENT_MODEL;
    // Trades the voice agent would send above this many dollars wait for a spoken yes (voice-confirm.mjs).
    const over=Number(saved.confirmOverUsd);
    let callPreset=DEFAULT_CALL_PRESET;
    try { if (saved.callPreset) callPreset=validCallPreset(saved.callPreset); } catch {}
    return {...config,persona:saved.persona ?? DEFAULT_PERSONA,confirmOverUsd:Number.isFinite(over) && over>=0 ? over : DEFAULT_CONFIRM_OVER_USD,callPreset};
  }
  update(input) {
    if (Object.keys(input).some(k => !['provider','baseUrl','model','persona','resetPersona','confirmOverUsd','callPreset'].includes(k))) throw new Error('invalid settings field');
    const confirmOverUsd=input.confirmOverUsd ?? this.read().confirmOverUsd;
    if (typeof confirmOverUsd !== 'number' || !Number.isFinite(confirmOverUsd) || confirmOverUsd<0 || confirmOverUsd>100000) throw new Error('invalid confirmOverUsd: dollars from 0 to 100000');
    const current=this.read();
    const persona=input.resetPersona ? DEFAULT_PERSONA : input.persona ?? current.persona;
    if (typeof persona !== 'string' || !persona.trim() || persona.length>8000) throw new Error('invalid persona');
    const callPreset=input.callPreset===undefined ? current.callPreset : validCallPreset(input.callPreset);
    const value = {...providerConfig({...current,...input}),persona,confirmOverUsd,callPreset};
    mkdirSync(path.dirname(this.file),{recursive:true,mode:0o700});
    writeFileSync(this.file+'.tmp',JSON.stringify(value)+'\n',{mode:0o600}); renameSync(this.file+'.tmp',this.file);
    return value;
  }
}
