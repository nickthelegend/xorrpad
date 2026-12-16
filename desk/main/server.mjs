import {readPerps,usePerpsOwner} from './perps-cockpit.mjs';
import {PanicFlatten,killSummary,readFlattenInventory} from './panic-flatten.mjs';
import { connectionStatus } from './connection-status.mjs';
import { Abilities } from './abilities.mjs';
import { Profiles } from './profiles.mjs';
function decodeOtaPatch(data) {
  if(typeof data !== 'string' || !data.length || data.length > 4194304) throw Error('Select a valid delta.bin under 3 MB');
  const bytes=Buffer.from(data,'base64');
  if(bytes.toString('base64')!==data) throw Error('Select a valid base64 delta.bin');
  return bytes;
}
import { DeskStatus } from './desk-status.mjs';
import { SpotQuotes } from './spot-quotes.mjs';
/**
 * server.mjs — what the pad on your desk talks to.
 *
 *   GET  /health                 open, so the pad can check connectivity
 *   POST /key    {id}            a key press: agent select, buy/sell, yes/no...
 *   GET  /portfolio              balances + positions + P&L
 *   GET  /memory                 what Sibyl currently knows (the judge's pane)
 *   POST /memory/wipe            the demo's "what breaks without memory"
 *   POST /tick                   run one agent pass
 *   POST /panic                  kill switch: disarm everything
 *
 * Bearer PAD_TOKEN on everything except /health.
 */
import http from "node:http";
import { Credentials } from './credentials.mjs';
import { AgentSettings } from './agent-settings.mjs';
import { LLM } from './llm.mjs';
import { Agent, prewarmAgent } from './agent.mjs';
import { Chats } from './chats.mjs';
import { assemblePrompt, proposalSpeech } from './persona.mjs';
import { hardwareAction, autopilotKey } from "./pad-hardware.mjs";
import { plainSpeech, sayUsd, sayAsset, sayVenue } from "./spoken.mjs";
import { AgentCalls } from "./agent-calls.mjs";
import { strategyIntent, answerStrategy } from "./strategy-voice.mjs";
import { VoiceConfirm, confirmWord, confirmedSpeech, confirmedHeadline, confirmPage, answerHeldKey } from "./voice-confirm.mjs";
import { marketMenu } from "./pad-market-menu.mjs";
import { PadLink } from "./padlink.mjs";
import {OTA_PUBLIC_KEY} from "./firmware-release.mjs";
import {verifyManifestSignature,verifyManifest} from "./pad-v2.mjs";
import { SignalQueue, attachEvents } from "./signals.mjs";
import { Permissions } from "./permissions.mjs";
import { Executor } from "./executor.mjs";
import { AgentWallet, NO_AGENT_WALLET, fundRecord } from './agent-wallet.mjs';
import { randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Memory, DEFAULT_LIMITS, NO_MEMORY_LIMITS } from "./memory.mjs";
import { runOnce, getMarket } from "./trader.mjs";
import { portfolioSnapshot } from './portfolio.mjs';
import { propose } from "./propose.mjs";
import { evaluate, AGENT_KINDS } from "./agents.mjs";
import { reflect, acceptRule, rejectRule, findContradictions, decayRules } from "./reflect.mjs";
import { prices as feedPrices } from "./scan.mjs";
import { readFile } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { stt, sttProvider, tts, ttsProvider, padSpeech, voiceOffReason, think, parseIntent, pcmToWav, configureVoiceKeys, ttsStream, warmSpeech } from "./voice.mjs";
import { DeepgramVoice } from "./voice-deepgram.mjs";
import { scan, stopScanWarmup } from "./scan.mjs";
import { marketCandles, regimeOf } from "./candles.mjs";
import { MARKETS, SYMBOLS, DELISTED, delistReason, VERIFIED_MARKETS } from "./markets.mjs";
import { active as activeChain, survey as surveyChains, assertNeverSigns } from "./chains/index.mjs";
import * as pmamm from "./chains/pmamm.mjs";
import * as phoenix from "./chains/phoenix.mjs";
import { keeperStats } from "./pmamm-stats.mjs";
import { keeperCreator,keeperResolutions } from "./keeper-read.mjs";
import { proposeHedges } from "./hedge.mjs";
import { marketHours } from "./xstocks.mjs";
import { route, venues } from "./aggregate.mjs";
import { backtest, MostTradedHistory } from './backtest.mjs';
import {scanRecord, readScan} from './pad-scan.mjs';
import { predictionBacktest } from './prediction-backtest.mjs';
import { RESOLUTIONS, HISTORY_SOURCE } from './history.mjs';
import { BOOK } from './strategies.mjs';
import { GrantDesk, GRANT_ROUTES } from './grant-desk.mjs';
import { handleAction, ACTION_HEADERS, chainHeader } from './actions.mjs';
import { route as liveRoute, LIVE_ROUTES } from './markets-live.mjs';
import { route as venueRoute, ROUTES as VENUE_ROUTES } from './venue-routes.mjs';
import { route as agentRoute, ROUTES as AGENT_ROUTES, bindAgentDesk } from './agent-routes.mjs';
import { route as bookRoute, ROUTES as BOOK_ROUTES } from './books/routes.mjs';
import { GuestPasses } from './guest.mjs';
import { guestDesk, GUEST_ROUTES } from './guest-routes.mjs';
import { strategyDesk, STRATEGY_ROUTES } from './strategy-routes.mjs';
import { LongTail } from './longtail/calls.mjs';
import { longtailRoute, LONGTAIL_ROUTES } from './longtail/routes.mjs';
import { followXorLive } from './longtail/xorlive.mjs';
import { AgentDesk } from './agent-desk.mjs';
import { CallDesk, spotRaiser } from './call-subscriber.mjs';
import { SessionAutopilot } from './autopilot-session.mjs';
import { BrainClient, runIntents, spokenReply } from './brain.mjs';

/** Solana venues share the same read-only interface. */
const CHAIN = activeChain();
if (CHAIN.id !== "solana") throw new Error("The spot desk uses CHAIN=solana; prediction markets use /pm/*");

const PORT = Number(process.env.PORT || 8710);
const HOST = process.env.HOST || "0.0.0.0";
/**
 * The pad listens on 0.0.0.0 so the hardware can reach it over Wi-Fi, which
 * means an unset token would leave a trading API open to the whole network.
 * Generate one instead of running without auth, and print it once so the pad
 * and the browser can be pointed at it.
 */
const GENERATED = !process.env.PAD_TOKEN;

/** The address the pad can actually reach — not 127.0.0.1, which it cannot. */
function lanAddress() {
  for (const list of Object.values(networkInterfaces()))
    for (const n of list || [])
      if (n.family === "IPv4" && !n.internal) return `http://${n.address}:${PORT}`;
  return `http://127.0.0.1:${PORT}`;
}
const TOKEN = process.env.PAD_TOKEN || randomBytes(16).toString("hex");

/** Open on SOL, the first verified market. The catalog's first symbol is whatever Jupiter lists first. */
const DEFAULT_MARKET = process.env.MARKET || VERIFIED_MARKETS[0];

/** Seed the gate from the Solana book. */
const CHAIN_LIMITS = {
  ...DEFAULT_LIMITS,
  allow: [...CHAIN.markets().symbols, CHAIN.markets().quoteAsset, "BTC", "ETH"],
};

export const state = {
  agent: "momentum",        // the baton: which agent the keys act through
  market: DEFAULT_MARKET,
  sizeUsd: 50,              // the knob
  armed: true,
  pending: null,            // a signal waiting on YES/NO
  lastFill: null,
  lastScan: null,
  scanHistory: [],
  // What the last wipe cost, settled at the moment it happened. Kept in the
  // process and never written back — a record of the wipe living inside the
  // store would mean the wipe had not really wiped, which is the one claim
  // this product must not fudge.
  wipeCost: null,
  log: [],
};

const note = (m) => { state.log.unshift({ t: new Date().toISOString(), m }); state.log.length = Math.min(state.log.length, 50); console.log("  " + m); };

/** Only a live manual question occupies the pad's single YES/NO slot. */
function pendingSignal(signals, queued, proposal, extra = {}) {
  return signals.get(queued.id)?.state === 'awaiting'
    ? {id:queued.id,sig:proposal.signal,verdict:proposal.verdict,routing:proposal.routing,...extra} : null;
}

/**
 * Spot price from the active venue, cached briefly.
 *
 * /pad is polled by the hardware and by every open browser tab. Quoting the
 * aggregator on each of those would be rude and slow; a few seconds of staleness
 * on a price that is already a quote is not a lie worth avoiding.
 */
const PRICE_TTL_MS = Number(process.env.PRICE_TTL_MS || 6000);
const priceCache = new Map();
async function chainPrice(symbol) {
  const hit = priceCache.get(symbol);
  if (hit && Date.now() - hit.at < PRICE_TTL_MS) return hit.v;
  try {
    const v = await CHAIN.price(symbol);
    priceCache.set(symbol, { at: Date.now(), v });
    return v;
  } catch {
    // Say nothing rather than something stale: a price with no timestamp on a
    // 2.8" panel reads as current no matter how old it is.
    return hit ? hit.v : null;
  }
}

/** The short data credit the pad draws under an hourly chart ("GECKOTERMINAL", "COINGECKO"), from the feed's source. */
export function chartCredit(source) {
  const s = String(source || "");
  if (/geckoterminal/i.test(s)) return "GECKOTERMINAL";
  if (/coingecko/i.test(s)) return "COINGECKO";
  const word = s.split(/[\s·:(]/)[0].replace(/[^A-Za-z0-9.]/g, "");
  return word ? word.toUpperCase().slice(0, 16) : undefined;
}

export function createServer(mem, {credentials = new Credentials()} = {}) {
  const agentSettings = new AgentSettings(), chats = new Chats();
  configureVoiceKeys(n => credentials.get(n));
  const deepgram = new DeepgramVoice({getKey:() => credentials.get('deepgram')});
  const voiceChats=new Map();
  const permissions = new Permissions();
  const spotQuotes = new SpotQuotes();
  let deskStatus, abilityStore, livePulse=null;
  const abilityRequest=async(path,body)=>{
    const r=await fetch(`http://127.0.0.1:${srv.address().port}`+path,{method:body===undefined?'GET':'POST',headers:{authorization:'Bearer '+TOKEN,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
    const data=await r.json();if(!r.ok||data.ok===false)throw Error(data.error||'Setup required: ability request');return data;
  };
  function abilities(){return abilityStore??=new Abilities({pad:srv.padlink,permissions,configured:async n=>n==='model'?!!agentSettings.read().model:!!(await credentials.masked(n)),request:abilityRequest,
    scan:async c=>{
      const to=Math.floor(Date.now()/3600000)*3600,history=new MostTradedHistory(); // each asset's most-traded pool, as the bots readconst h=await history.get({symbol:c.market||'SOL',from:to-300*3600,to});
      const daily=await history.get({symbol:'BTC',from:to-202*86400,to,resolution:'1D'});
      const recent=daily.candles.slice(-200),ctx={symbol:c.market||'SOL',regime:regimeOf(h.candles),uptrend:recent.length===200&&recent.at(-1).close>recent.reduce((n,r)=>n+r.close,0)/200};
      const fired=(c.strategy?[c.strategy]:Object.keys(BOOK)).map(name=>{if(!BOOK[name])throw Error('invalid BOOK strategy');return BOOK[name](h.candles,ctx);}).filter(Boolean);
      if(!fired.length)return {signals:[],summary:'No setup in the real completed candles.',source:h.source,warnings:daily.warnings};
      const f=fired[0],proposal=await propose({agent:f.strategy,kind:'perp',side:f.side==='SELL'?'SHORT':'LONG',symbol:c.market||'SOL',sizeUsd:state.sizeUsd,leverage:1,reason:f.rationale},await mem.recallBrief());
      const entry=await signals.create(proposal);state.pending=pendingSignal(signals,entry,proposal);return {signal:entry,source:h.source};
    },speak:speakReply,publish:e=>signals.publish(e),capture:()=>new Profiles(srv.padlink).capture()});}

  const signals = new SignalQueue({
    ttlSeconds:Number(process.env.XORR_SIGNAL_TTL_SECONDS || 60),
    reviewAgentProposal:sig => grants().reviewProposal(sig),
    acceptGuard:signal => srv.padlink.tiltRefusal(signal),
    gate:async e => {
      if (!(e.proposal.signal.source==="pad-flatten"?flatten.allows(e.id,e.proposal):state.armed)) return {...e.proposal,verdict:{...e.proposal.verdict,action:'REJECT',sizeUsd:0,ruleId:'signals.disarmed',why:['disarmed — re-arm before trading']}};
      return propose({...e.proposal.signal,sizeUsd:e.proposal.verdict.sizeUsd},await mem.recallBrief());
    },
    journal:e => mem.journal(e),
    announce:async e => {
      if (!state.armed) throw new Error('disarmed — re-arm before trading');
      const text = `Auto-accepting. ${proposalSpeech(e.proposal)}`;
      // Local speech (Chatterbox) is slower than the 60 s signal can wait for a full read-out, so it
      // announces only the essentials: what, how much, where. Nothing executes until it has spoken.
      const sig = e.proposal.signal, venue = sayVenue(sig.venue || e.proposal.routing?.best?.venue || "");
      const short = `Auto-accepting: ${sig.outcomeSide ? `${sig.side.toLowerCase()} ${sig.outcomeSide}` : sig.side.toLowerCase()} ${sig.symbol?.startsWith("pmamm:") ? "an outcome" : sayAsset(sig.symbol)}, ${sayUsd(e.proposal.verdict.sizeUsd)}${venue ? ", on " + venue : ""}.`;
      await speakReply(short);
      note(text);
    },
  });
  const executor = new Executor({mem,signals,guard:signal => srv.padlink.tiltRefusal(signal),isArmed:(id,p) => p?.signal.source==="pad-flatten"?flatten.allows(id,p):state.armed});
  const flatten=new PanicFlatten({signals,executor,propose:async sig=>propose(sig,await mem.recallBrief()),stopped:()=>srv.killSummary || '',
    // KILL > FLATTEN ALL closes what the signing wallet holds: the session wallet when the desk signs, else the env owners.
    inventory:async()=>readFlattenInventory(executor.mode()==='session'?{owner:(await executor.wallet.info()).publicKey}:{}),
    killed:device=>srv.padlink.killed.has(device),publish:(device,record)=>{
      for(const p of srv.padlink.peers)if(p.device===device && p.secure && p.verified){p.flatten=record;srv.padlink.send(p,record);}
      signals.publish({...record,device});
    }});
  const agentWallet = new AgentWallet(executor);
  // The perps cockpit reads the wallet that signs perp trades (session mode: the desk's session wallet).
  // Session mode: the desk wallet signs every perp, so its positions are the ones on the pad (JUPPERPS_AUTHORITY is the phone owner).
  usePerpsOwner(async () => (executor.mode() === "session" ? (await executor.wallet.info()).publicKey : process.env.JUPPERPS_AUTHORITY || process.env.SOLANA_ADDRESS) || null);
  let grantDesk;
  // The Autopilot's alerts, rules, bots and strategy market (agent-desk.mjs): its tools join the grant agent's.
  const agentDesk = bindAgentDesk(new AgentDesk({grants:() => grants(),publish:e => signals.publish(e),speak:text => speakReply(text),isArmed:() => state.armed}));
  // Agent calls: the agent raises one gated, spoken trade idea at a time while the Autopilot runs.
  const agentCalls = new AgentCalls({ signals, publish:e => signals.publish(e), notify:(...a) => agentDesk.notify(...a),
    find:async () => (await import("./pad-keys.mjs")).agentCall({ state, note, recordScan, heldQty, pendingSignal }, mem, signals) });
  agentDesk.calls = agentCalls; keyDesk = agentDesk;
  // The long-tail agent: CoinGecko on-chain data -> scout -> Claude picks one -> a spoken, gated call -> ✓ fills via Jupiter.
  const longtail = new LongTail({ llm:new LLM({provider:'anthropic',model:process.env.XORR_AGENT_MODEL},{getKey:n => credentials.get(n)}), signals, mem, state, propose,
    notify:(...a) => agentDesk.notify(...a), publish:e => signals.publish(e) });
  keyLongtail = longtail;
  // XOR Live (apps/xor-live): the hosted agent on CoinGecko's live trade stream; its calls land on the pad too.
  longtail.xorLive = followXorLive({ longtail, publish:e => signals.publish(e), log:m => note(m) });
  const longtailHttp = longtailRoute({ longtail, mem, note });
  const grants = () => {
    if(!grantDesk){grantDesk=new GrantDesk({padlink:srv.padlink,publish:e => signals.publish(e),getKey:n => credentials.get(n),isArmed:() => state.armed});grantDesk.autopilot.extend(agentDesk.extension());
      grantDesk.autopilot.onTick=() => agentCalls.consider({ origin:"autopilot" }).catch(e => signals.publish({ type:"agent_call_error", error:e.message }));}
    return grantDesk;
  };
  signals.onAccepted = e => e.automatic ? executor.execute(e.id) : undefined;
  signals.on('event',e => {
    if (e.type === 'receipt') { state.lastFill = e.receipt; note(`Confirmed ${e.receipt.signature} · ${e.receipt.explorer}`); }
    if (e.type === 'signal' && state.pending?.id === e.signal.id && ['refused','expired','executed','failed'].includes(e.signal.state)) state.pending = null;
  });
  async function acceptTrade(id,fingerprint,confirmedOnPad=false) {
    const answered=await signals.accept(id,fingerprint,confirmedOnPad);
    return answered.state === 'accepted' ? {...answered,execution:await executor.execute(id)} : answered;
  }
  // The XOR demo: guest passes talk to this desk's agent inside the pass's caps and the desk's own gate (guest.mjs).
  const guestRoute = guestDesk({ passes:new GuestPasses({dir:executor.dir}), state, signals, acceptTrade,
    onKey:(id,options) => onKey(mem,id,options,signals,executor),
    transcribe:async pcm => { if(!Buffer.isBuffer(pcm)||!pcm.length||pcm.length%2)throw Object.assign(new Error('send 16 kHz mono 16-bit PCM'),{status:400}); return sttProvider()==='deepgram' ? deepgram.transcribe(pcm) : stt(pcmToWav(pcm)); },
    speak:text => padSpeech(text) });
  // Downloadable strategies: export, import (files or an MCP source), run once through the gate (strategy-files.mjs).
  const strategyRoute = strategyDesk({ dir:executor.dir, mem, signals, state, note });
  let speechTail=Promise.resolve();
  // The first 512-byte PCM chunk also carries the text reply.
  const speakReply = raw => {
    const text=plainSpeech(raw); // never read ids, signatures or URLs aloud (spoken.mjs)
    const result=speechTail.then(async () => {
      // Aura streams (voice.mjs ttsStream): each 512-byte chunk goes to the pad as it arrives, and the last is held back to
      // carry `end`. A stream that fails part-way is still ended, so the pad's speaker stops cleanly.
      const stream=randomUUID();let seq=0,rest=Buffer.alloc(0);
      // Chatterbox renders the whole line before any audio (~8 s a sentence): the words go on the pad now, the voice follows.
      const shown=ttsProvider()==='chatterbox';
      if(shown)signals.publish({type:'speech_text',text,stream});
      const emit=(pcm,end) => signals.publish({type:'speech_chunk',text,stream,seq:seq++,end,pcm:pcm.toString('base64'),sampleRate:16000,...(shown ? {shown:true} : {})});
      try {
        const pcm=await ttsStream(text,part => {rest=Buffer.concat([rest,part]);while(rest.length>512){emit(rest.subarray(0,512),false);rest=rest.subarray(512);}});
        emit(rest,true);return pcm;
      } catch (error) { if(seq)emit(Buffer.alloc(0),true);throw error; }
    });
    speechTail=result.catch(()=>{});return result;
  };
  async function speakAnswer(text, device) {
    try { await speakReply(text); }
    catch (error) {
      console.error('[voice]',error.message);
      signals.publish({type:'speech_error',device,text,error:error.message,voiceOff:voiceOffReason(error)});
      return error.message;
    }
  }
  let perpTriggerEngine=null;
  const perpTriggers=async () => {
    if(perpTriggerEngine)return perpTriggerEngine;
    const {PerpTriggers}=await import('./pad-voice-perps.mjs');
    return perpTriggerEngine=new PerpTriggers(srv.padlink,{onFire:async fired => {
      signals.publish({type:'perp_trigger',...fired});
      const words=fired.result?.ok
        ? `${fired.market} hit ${fired.mark.toFixed(2)}. Your ${fired.usd} dollar ${fired.side} at ${fired.leverage}x is on the pad. Hold yes to take it.`
        : `${fired.market} hit ${fired.mark.toFixed(2)}, but the ticket failed: ${fired.result?.detail || 'quote unavailable'}.`;
      await speakAnswer(words,fired.result?.device);
    }});
  };
  // Voice turns are spoken on the pad's speaker: keep them short and plain (a 75 s markdown read-out is unusable).
  const VOICE_RULE='\n\nThis reply is spoken aloud by the pad. Answer in at most two short sentences of plain speech, under 30 words in all: no markdown, no lists, no headings. Round prices to cents, name at most one venue, and skip spreads and basis points unless asked. Still say plainly when something is a quote and not a fill.';
  // Spoken confirm before big trades (voice-confirm.mjs): the held trade's page on every paired pad, cleared when it ends.
  const padPeers=() => [...(srv.padlink?.peers || [])].filter(p => p.device && p.secure && p.verified);
  const voiceConfirm=new VoiceConfirm({
    threshold:() => agentSettings.read().confirmOverUsd,
    show:h => {
      h.shownOn=padPeers();
      for (const p of h.shownOn) srv.padlink.send(p,marketMenu(p,confirmPage(h),{kind:'voice-confirm',id:h.id}));
      signals.publish({type:'voice_confirm',state:'held',id:h.id,say:h.say,tool:h.name,trade:h.trade,expiresAt:new Date(h.expiresAt).toISOString()});
    },
    clear:(h,why) => {
      // Close the page where it is still ours (a knob press already took the menu; another page opened since stays).
      for (const p of h.shownOn || []) if (!p.marketMenu || p.marketMenu.context?.id===h.id) { delete p.marketMenu; srv.padlink.send(p,{type:'hardware',page:''}); }
      signals.publish({type:'voice_confirm',state:why,id:h.id,tool:h.name});
    },
    onExpire:h => { speakAnswer(`No answer in a minute, so I dropped the ${h.trade.asset} trade. Nothing was sent.`,h.device); },
  });
  /** Yes / YES / Confirm: run the held call as it was asked, and say what the desk did with it. */
  async function confirmHeld(id) {
    let out;
    try { out=await voiceConfirm.confirm(id); }
    catch (e) { return {ok:false,error:e.message,reply:'Nothing is waiting for a yes.'}; }
    const result=await Promise.resolve(out.result).catch(e => ({error:e.message}));
    return {ok:!result?.error,confirmed:out.held.id,tool:out.held.name,args:out.held.args,result,reply:confirmedSpeech(out.held,result),
      headline:confirmedHeadline(out.held,result)};
  }
  // The clock, so "backtest the last two weeks" has an end time (backtest takes unix seconds).
  const nowLine=() => { const d=new Date(); return `\n\nNow: ${d.toISOString()} (unix ${Math.floor(d.getTime()/1000)} seconds).`; };
  // The voice agent: Claude Haiku 5.5 at low effort (a spoken turn is a tool pick and a sentence; XORR_VOICE_EFFORT overrides).
  const voiceLLM=() => new LLM({provider:'anthropic',model:process.env.XORR_VOICE_MODEL,effort:process.env.XORR_VOICE_EFFORT || 'low'},{getKey:n => credentials.get(n)});
  async function answerAgent(message,{chatId,title='Voice conversation',voice=false,device='desk'}={}) {
    const existing=chatId ? chats.get(chatId) : null;
    if(typeof message!=='string' || !message.trim() || message.length>16000)throw Object.assign(new Error('invalid chat message'),{status:400});
    const config=agentSettings.read();
    const llm=voice ? voiceLLM() : new LLM(config,{getKey:n => credentials.get(n)});
    const chat=existing || chats.create({title,model:llm.config.model,provider:llm.config.provider});
    const agent = new Agent({llm,signals,confirm:voice ? voiceConfirm : null,device,
      publish:e => signals.publish({...e,chatId:chat.id}),request:async (route,body) => {
        const response=await fetch(`http://127.0.0.1:${srv.address().port}`+route,{
          method:body?'POST':'GET',headers:{authorization:`Bearer ${TOKEN}`,'content-type':'application/json'},
          // A cold backtest reads paced public history (candles.mjs caches it); 120 s is its backstop, 60 s for the rest.
          ...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(route.startsWith('/backtest') ? 120000 : 60000)});
        const result=await response.json();
        if(!response.ok)throw Object.assign(new Error(result.error || `tool HTTP ${response.status}`),{status:response.status});
        return result;
      }});
    const result=await chats.turn(chat.id,async c => agent.reply({message,messages:c.messages,
      system:assemblePrompt({persona:config.persona,brief:await mem.recallBrief()})+(voice ? VOICE_RULE : '')+nowLine(),
      onMessage:m => chats.append(c.id,{...m,model:m.model || llm.config.model,provider:m.provider || config.provider})}));
    return {chatId:chat.id,...result};
  }
  async function voiceAnswer(transcript,device) {
    if(!transcript.trim())return "I didn't catch that. Say it again, ser.";
    // A trade held for a spoken yes: this turn answers it. Yes runs it; no drops it; anything else drops it and is answered.
    let dropped='';
    if(voiceConfirm.pending()){
      const word=confirmWord(transcript),chatId=voiceChats.get(device);
      if(word==='yes'){
        const r=await confirmHeld();
        if(chatId)try{
          chats.append(chatId,{role:'user',content:transcript});
          // The held call and what it returned, as a tool pair, so the next turn's model sees the desk's own answer.
          if(r.confirmed){const id=`confirm-${r.confirmed}`;chats.append(chatId,{role:'assistant',content:'',toolCalls:[{id,name:r.tool,arguments:r.args}]});
            chats.append(chatId,{role:'tool',name:r.tool,toolCallId:id,content:JSON.stringify(r.result ?? null).slice(0,20000),...(r.result?.error ? {isError:true} : {})});}
          chats.append(chatId,{role:'assistant',content:r.reply});
        }catch{}
        return r.reply;
      }
      const h=voiceConfirm.cancel(word==='no' ? 'cancelled' : 'dropped');
      if(word==='no'){
        const reply=`Cancelled. Nothing was sent for ${h.trade.asset}.`;
        if(chatId)try{chats.append(chatId,{role:'user',content:transcript});chats.append(chatId,{role:'assistant',content:reply});}catch{}
        return reply;
      }
      dropped=`I dropped the unconfirmed ${h.trade.asset} trade. `;
    }
    // "What strategies are there?", "hire Momo", "which strategies am I running?": the real market, answered directly.
    const strategy=strategyIntent(transcript);
    if(strategy)return dropped+(await answerStrategy(strategy,agentDesk)).speech;
    const before=voiceConfirm.pending();
    const answer=await answerAgent(transcript,{chatId:voiceChats.get(device),title:`Voice · ${device}`,voice:true,device});
    voiceChats.set(device,answer.chatId);
    // A trade held on this turn is said back exactly, whatever the model wrapped around it.
    const held=voiceConfirm.pending();
    if(held && held!==before)return dropped+held.say;
    return dropped+answer.text;
  }
  // Hosted brain, local keys (brain.mjs): with XORR_BRAIN_URL + XORR_BRAIN_TOKEN the MIC audio is heard and parsed on the
  // VPS (Nova-3 -> Haiku intents) and every intent runs here, through this desk's own gate, tickets and pad YES.
  const brain=new BrainClient(), brainMemo={}, hostedBrain=brain; // hostedBrain: /voice has its own local `brain` label
  const brainRequest=async (route,body) => {
    const response=await fetch(`http://127.0.0.1:${srv.address().port}`+route,{method:body?'POST':'GET',
      headers:{authorization:`Bearer ${TOKEN}`,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(90000)});
    const result=await response.json();
    if(!response.ok)throw Object.assign(new Error(result.error || `HTTP ${response.status}`),{status:response.status});
    return result;
  };
  async function brainTurn(heard,device='desk') {
    // A trade held for a spoken yes is answered first, exactly as on the local path.
    if(voiceConfirm.pending() && heard.transcript && confirmWord(heard.transcript))return {...heard,results:[],reply:await voiceAnswer(heard.transcript,device)};
    const results=await runIntents(heard.intents,{link:srv.padlink,device,request:brainRequest,settings:agentSettings,callDesk:srv.callDesk,signals,
      isArmed:() => state.armed && !srv.padlink?.killed?.size,brief:() => mem.recallBrief(),memo:brainMemo});
    const reply=spokenReply(heard,results);
    note(`brain heard "${heard.transcript}" -> ${heard.intents.map(i => i.type).join(', ') || 'nothing'} (${heard.timings?.rttMs ?? '?'} ms)`);
    signals.publish({type:'brain_turn',device,transcript:heard.transcript,intents:heard.intents,results:results.map(({intent,...r}) => r),timings:heard.timings,brain:brain.status()});
    await mem.journal({evaluated:{heard:heard.transcript,intents:heard.intents},acted:{action:'BRAIN',executed:false},forward:{reply,results:results.map(r => ({type:r.type,ok:r.ok,detail:r.detail}))}}).catch(() => {});
    return {...heard,results,reply};
  }
  if(brain.enabled()){
    const ping=() => brain.ping().then(() => signals.publish({type:'brain_status',brain:brain.status()}));
    ping();const brainTimer=setInterval(ping,15000);brainTimer.unref(); // heartbeat: POST /v1/desk/heartbeat every 15 s
  }
  const srv = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    // Raw chain amounts can be bigints; JSON has no bigint, so
    // serialise them as strings rather than crashing the server.
    const jsonSafe = (_k, v) => (typeof v === "bigint" ? v.toString() : v);
    const send = (code, body) => {
      if (res.headersSent) return;
      res.writeHead(code, { "content-type": "application/json", "access-control-allow-origin": "*" });
      res.end(JSON.stringify(body, jsonSafe));
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" });
      return res.end();
    }

    // /setup is deliberately open: it is where the operator supplies the token,
    // so requiring the token to reach it would lock a fresh install out of
    // itself. It only ever writes to the app's own config file, and it binds to
    // the LAN, so it refuses any request that did not come from this machine.
    if(url.pathname==='/' || url.pathname==='/index.html' || url.pathname.startsWith('/desktop/')) {
      let name;try{name=(url.pathname==='/'||url.pathname==='/index.html')?'index.html':decodeURIComponent(url.pathname.slice(9));}catch{return send(400,{error:'invalid app asset encoding'});}
      if(!name || name.split('/').some(p=>p==='..'||p==='.'||!p) || name.includes('\\'))return send(400,{error:'invalid app asset'});
      try {
        const file=new URL('../app/dist/'+name,import.meta.url),bytes=await readFile(file);
        const ext=name.split('.').pop(),type={html:'text/html; charset=utf-8',js:'text/javascript',css:'text/css',wasm:'application/wasm',glb:'model/gltf-binary',png:'image/png',woff2:'font/woff2',webp:'image/webp',jpg:'image/jpeg',webm:'video/webm',mp4:'video/mp4',svg:'image/svg+xml'}[ext]||'application/octet-stream';
        res.writeHead(200,{'content-type':type,'cache-control':ext==='html'?'no-store':'public, max-age=3600'});return res.end(bytes);
      }catch(e){return send(['ENOENT','ENOTDIR','EISDIR'].includes(e.code)?404:500,{error:'Setup required: npm run build:app --prefix desk'});}
    }
    const uiFiles = new Set(['crew.mjs','abilities.mjs','status.mjs','signals.mjs','price-chart.mjs','desk.css','app.mjs','shared.mjs','pad.mjs','trade.mjs','predict.mjs','positions.mjs','chats.mjs','agent.mjs','permissions.mjs','backtest.mjs','link.mjs','device-attestation.mjs','attestation-roots.mjs']);
    const uiName = url.pathname.startsWith('/ui/') ? url.pathname.slice(4) : '';
    const open = url.pathname === '/v1' || url.pathname === '/classic' || uiFiles.has(uiName) || url.pathname === "/setup" || url.pathname === "/health"
      || url.pathname === "/" || url.pathname === "/index.html"
      || url.pathname === "/favicon.ico"
      || url.pathname.startsWith("/fonts/")
      || url.pathname.startsWith("/api/actions/") || url.pathname === "/actions.json"
      || url.pathname.startsWith("/guest/api/") // guest pass token, checked by guest-routes.mjs
      || /^\/(?:pm|perps|wallet)\/request\/[a-f0-9]{48}$/.test(url.pathname);
    if (!open && TOKEN) {
      const auth = req.headers.authorization || "";
      const given = auth.startsWith("Bearer ") ? auth.slice(7) : req.headers["x-pad-token"];
      if(given!==TOKEN){if(url.pathname==='/padlink'&&req.headers['x-xorr-protocol']==='2')req.padV2Only=true;else return send(401,{error:"bad pad token"});}
    }

    if (url.pathname === '/padlink') {
      if (req.method !== 'POST') return send(405,{error:'use POST NDJSON or WebSocket'});
      return srv.padlink.http(req,res,url.searchParams.get('device'));
    }
    if (url.pathname === '/pad/keymap' && req.method === 'GET') return send(200,srv.padlink.keymap);

    // A known path reached with the wrong verb is 405, not 404. Answering
    // "no such route" for `POST /pad` is a lie — the route exists — and it
    // sends the caller looking for a missing endpoint instead of a wrong
    // method. It misled me while testing this very server.
    //
    // This runs BEFORE any handler, and that placement is the whole point.
    // The check used to sit at the bottom, after every route, so it only ever
    // saw requests nothing had matched — and seven handlers matched on the
    // path alone without looking at the method. `POST /markets` therefore
    // answered 200 and quietly did a GET's work. Enforcing the table up front
    // means a handler cannot accept a verb the table does not list, and a new
    // route cannot reintroduce the hole by forgetting to check.
    const allowedMethods = /^\/abilities(?:\/[^/]+(?:\/run)?)?$/.test(url.pathname) ? (url.pathname==='/abilities'?['GET']:['POST']) : /^\/chats\/[^/]+$/.test(url.pathname) ? ['GET','POST','PATCH','DELETE'] : /^\/signals\/[^/]+\/(?:accept|refuse|sign)$/.test(url.pathname) ? ['POST'] : /^\/(?:pm|perps|wallet)\/request\/[a-f0-9]{48}$/.test(url.pathname)
      ? ["GET", "POST"] : ROUTE_METHODS[url.pathname];
    if (allowedMethods && !allowedMethods.includes(req.method)) {
      res.setHeader("Allow", allowedMethods.join(", "));
      return send(405, {
        error: `${req.method} is not allowed on ${url.pathname} — use ${allowedMethods.join(" or ")}`,
      });
    }

    if (url.pathname === "/guest/api/voice" && req.method === "POST") {
      const chunks=[];let bytes=0;
      for await (const c of req) {bytes+=c.length;if(bytes>384000)return send(413,{error:'voice message exceeds 12 seconds'});chunks.push(c);}
      return guestRoute(url,req,send,Buffer.concat(chunks),req.headers['x-guest-token']);
    }
    if (url.pathname === "/brain" && req.method === "GET") {
      if(url.searchParams.get('ping')==='1' && brain.enabled())await brain.ping();
      return send(200,brain.status());
    }
    if ((url.pathname === "/brain/voice" || url.pathname === "/brain/text") && req.method === "POST") {
      const chunks=[];let bytes=0;
      for await (const c of req) {bytes+=c.length;if(bytes>384000)return send(413,{error:'voice utterance exceeds 12 seconds'});chunks.push(c);}
      const raw=Buffer.concat(chunks);
      try{
        let device='desk',heard;
        if(url.pathname==='/brain/text'){
          let b;try{b=JSON.parse(raw.toString('utf8')||'{}');}catch{return send(400,{error:'body must be JSON {text, device?}'});}
          if(typeof b.text!=='string' || !b.text.trim() || b.text.length>500)return send(400,{error:'body must be {text: what the owner said}'});
          if(typeof b.device==='string' && /^[\w.-]{1,64}$/.test(b.device))device=b.device;
          heard=await brain.text(b.text.trim());
        }else heard=await brain.voice(raw);
        const out=await brainTurn(heard,url.searchParams.get('device') || device);
        if(url.searchParams.get('speak')==='1')await speakAnswer(out.reply,device);
        return send(200,{...out,brain:brain.status()});
      }catch(e){return send(e.status || (/^Setup required/.test(e.message)?503:502),{error:e.message,brain:brain.status()});}
    }
    if (url.pathname === "/voice/text" && req.method === "POST") {
      let raw='';for await (const c of req){raw+=c;if(raw.length>8000)return send(413,{error:'text too long'});}
      let body;try{body=JSON.parse(raw||'{}');}catch{return send(400,{error:'body must be JSON {text, device?}'});}
      const text=typeof body.text==='string' ? body.text.trim() : '';
      if(!text || text.length>2000)return send(400,{error:'body must be {text: what the owner said}'});
      const device=typeof body.device==='string' && /^[\w.-]{1,64}$/.test(body.device) ? body.device : 'desk';
      try{
        const reply=await voiceAnswer(text,device),held=voiceConfirm.pending();
        if(body.speak===true)await speakAnswer(reply,device);
        return send(200,{heard:text,reply,confirm:held ? {id:held.id,say:held.say,tool:held.name,trade:held.trade,expiresAt:new Date(held.expiresAt).toISOString()} : null});
      }catch(e){return send(/^Setup required/.test(e.message)?503:502,{error:e.message});}
    }
    if (url.pathname === "/voice" && req.method === "POST") {
      const chunks = [];
      let bytes=0;
      for await (const c of req) {bytes+=c.length;if(bytes>384000)return send(413,{error:'voice utterance exceeds 12 seconds'});chunks.push(c);}
      const pcm = Buffer.concat(chunks);
      // A request with no audio in it is not a question.
      if (pcm.length === 0) return send(400, { error: "no audio in the request body" });
      if (pcm.length%2) return send(400,{error:"invalid 16-bit PCM length"});
      const respond = async (transcript, reply, action, brain) => {
        const audio = await padSpeech(reply);
        if (audio.error) {
          console.error('[voice]',audio.error);
          signals.publish({type:'voice_error',error:audio.error});
        }
        res.writeHead(200, {"content-type": "application/octet-stream","content-length":audio.pcm.length,
          "x-transcript": encodeURIComponent(transcript), "x-reply": encodeURIComponent(reply),
          "x-action": action, ...(brain ? {"x-brain": brain} : {}),
          ...(audio.voiceOff ? {"x-voice-off": audio.voiceOff,"x-voice-error":encodeURIComponent(audio.error)} : {})});
        return res.end(audio.pcm);
      };
      try {
        if (hostedBrain.enabled() && url.searchParams.get('fallback') !== 'legacy') {
          const out=await brainTurn(await hostedBrain.voice(pcm),'desk');
          return await respond(out.transcript, out.reply, 'BRAIN', `hosted ${hostedBrain.host} ${out.timings?.rttMs ?? ''}ms`);
        }
        if (url.searchParams.get('fallback') !== 'legacy' && sttProvider() === 'deepgram') {
          const transcript=await deepgram.transcribe(pcm,{onTranscript:t => signals.publish({type:'transcript',device:'desk',...t})});
          return await respond(transcript, await voiceAnswer(transcript,'desk'), 'ANSWER');
        }
        const transcript = await stt(pcmToWav(pcm));
        // Deepgram heard nothing — silence, or noise it could not resolve. Say
        // so and stop. Handing an empty transcript to the brain made it answer
        // as though something had been asked: an empty POST came back with a
        // confident spoken portfolio summary, invented out of no input at all.
        // That is the one thing this agent must never do, and it cost a
        // Deepgram call and a Claude call to do it.
        if (!transcript.trim()) {
          const reply = "I didn't catch that. Say it again?";
          note("heard nothing — no answer invented");
          return await respond(transcript, reply, 'UNHEARD');
        }
        const brief = await mem.recallBrief();
        const market = await getMarket([state.market]).catch(() => ({ prices: {} }));

        // An order goes through the same decide() gate as an automated signal;
        // anything else is just answered out loud.
        let reply, verdict = null;
        // Which brain answered. "memory" means both language models were
        // unreachable and the reply came from the store alone.
        let brain = null;
        const sig = parseIntent(transcript, state.agent, state.market);
        // The operator named a market and it resolved to nothing. Refusing and
        // asking again is the only safe answer: falling back to whatever is in
        // hand is how a spoken "ETH" becomes a VIRTUAL position.
        if (sig?.needsMarket) {
          const say = `I heard ${sig.side.toLowerCase()} ${sig.sizeUsd} dollars, but not which market — ` +
                      `"${sig.heard}" is not one I trade. Say it again.`;
          note(`heard "${transcript}" -> unresolved market "${sig.heard}"`);
          return await respond(transcript, say, 'UNCLEAR');
        }
        if (sig) {
          const proposal = await propose(sig,brief,{price:market.prices[sig.symbol]});
          verdict = proposal.verdict;
          state.pending = pendingSignal(signals,await signals.create(proposal),proposal,{market});
          reply = proposalSpeech(proposal)+(verdict.action === 'EXECUTE'
            ? (state.pending ? ' Press yes to confirm.' : ' See the signal status for execution.')
            : " That's a fade. The gate refused it.");
        } else {
          const answer = await think(transcript, brief, market, mem, {persona:agentSettings.read().persona});
          reply = answer.text;
          brain = answer.brain;
        }
        await mem.journal({ evaluated: { heard: transcript },
                            acted: { action: sig ? "PROPOSED" : "ANSWERED", executed: false },
                            forward: { reply } });
        note(`heard "${transcript}" -> ${reply.slice(0, 60)}`);
        return await respond(transcript, reply, verdict?.action || 'ANSWER', brain);
      } catch (e) {
        console.error("[voice]", e.message);
        signals.publish({type:'voice_error',error:e.message});
        if (e.message === 'Setup required: DEEPGRAM_API_KEY') res.setHeader('x-voice-off',voiceOffReason(e));
        if (!res.headersSent) { res.writeHead(String(e.message).startsWith("Setup required:") ? 503 : 500, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: String(e.message) })); }
        return;
      }
    }

    // An unparseable body used to become `{}`, so `POST /key` with broken JSON
    // answered "unknown key ''" — a true statement about a consequence, and a
    // useless one about the cause. An empty body is still `{}`, because several
    // routes legitimately take none; only a non-empty body that will not parse
    // is an error, and it says so.
    const body = await new Promise((r) => {
      const c = []; req.on("data", (d) => c.push(d));
      req.on("end", () => {
        const raw = Buffer.concat(c).toString().trim();
        if (!raw) return r({});
        try { r(JSON.parse(raw)); } catch (e) { r({ __malformed: e.message }); }
      });
    });
    if (!body || typeof body !== "object" || Array.isArray(body)) return send(400, { error: "request body must be a JSON object" });
    if (body.__malformed)
      return send(400, { error: `request body is not valid JSON: ${body.__malformed}` });
    // Solana Actions (Blinks): public, read-only builders of unsigned transactions (actions.mjs).
    if (url.pathname.startsWith('/api/actions/') || url.pathname === '/actions.json') {
      let r;
      try { r = await handleAction(req, url, body, `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}`); }
      catch (e) { r = { status: e.status || 502, body: { message: String(e.message || e) } }; }
      res.writeHead(r.status, { 'content-type': 'application/json', ...ACTION_HEADERS, 'x-blockchain-ids': chainHeader(r.chain) });
      return res.end(JSON.stringify(r.body));
    }
    // Live Phoenix markets and L2 books, every verified xStock (markets-live.mjs).
    if (url.pathname.startsWith('/phoenix/') || url.pathname === '/xstocks') {
      try { if (await liveRoute(url, send, body)) return; }
      catch (e) { return send(e.status || 502, { error: String(e.message || e) }); }
    }
    // Venue router: Phoenix, Jupiter spot + Prediction, Pacifica (venue-routes.mjs); agent alerts, rules, bots and the
    // strategy market (agent-routes.mjs). Each owns exactly the paths in its ROUTES table.
    if (Object.hasOwn(GUEST_ROUTES, url.pathname)) {
      try { if (await guestRoute(url, req, send, body, req.headers['x-guest-token'])) return; }
      catch (e) { return send(e.status || 400, { error: String(e.message || e) }); }
    }
    if (Object.hasOwn(LONGTAIL_ROUTES, url.pathname)) {
      try { if (await longtailHttp(url, send, body)) return; }
      catch (e) { const m = String(e.message || e); return send(m.startsWith('Setup required:') ? 503 : 502, { error: m, ...(m.startsWith('Setup required:') ? { status: 'Setup required' } : {}) }); }
    }
    if (Object.hasOwn(STRATEGY_ROUTES, url.pathname)) {
      try { if (await strategyRoute(url, send, body)) return; }
      catch (e) { const m = String(e.message || e); return send(m.startsWith('Setup required:') ? 503 : 400, { error: m, ...(m.startsWith('Setup required:') ? { status: 'Setup required' } : {}) }); }
    }
    for (const [table, handler] of [[VENUE_ROUTES, venueRoute], [AGENT_ROUTES, agentRoute], [BOOK_ROUTES, bookRoute]]) {
      if (!Object.hasOwn(table, url.pathname)) continue;
      try { if (await handler(url, send, body)) return; }
      catch (e) { const m = String(e.message || e); return send(e.status || (m.startsWith('Setup required:') ? 503 : 502), { error: m, ...(m.startsWith('Setup required:') ? { status: 'Setup required' } : {}) }); }
    }
    // The agent grant and its Autopilot (programs/xorr-grant, grant-desk.mjs).
    if (url.pathname.startsWith('/grant')) {
      try { if (await grants().route(url, req, body, send)) return; }
      catch (e) {
        const msg = String(e.message || e);
        // A bad request (an unknown tool or argument from MCP, a bad cap) is 400, not an upstream failure (Dec 16 audit).
        return send(e.status || (msg.startsWith('Setup required:') ? 503 : /must|pick|invalid|not in|already|no grant|no open grant|revoke it|one grant per|caps must|unknown tool|tool requires/.test(msg) ? 400 : 502),
          { error: msg, ...(msg.startsWith('Setup required:') ? { status: 'Setup required' } : {}) });
      }
    }

    try {
      if(url.pathname==='/desk/connection')return send(200,await connectionStatus(srv.padlink.snapshot()));
      if(url.pathname==='/desk/discover'){await srv.padlink.discover();return send(200,srv.padlink.snapshot());}
      if(url.pathname==='/abilities')return send(200,await abilities().list());
      const abilityMatch=url.pathname.match(/^\/abilities\/([a-z]+)(\/run)?$/);
      if(abilityMatch)return send(200,await (abilityMatch[2]?abilities().run(abilityMatch[1]):abilities().install(abilityMatch[1],body)));
      if (url.pathname==='/agent/voice-test') {
        if (ttsProvider()==='deepgram' && !(await credentials.get('deepgram')))
          throw Error('Setup required: DEEPGRAM_API_KEY');
        if (![...srv.padlink.peers].some(p=>p.device && p.secure && p.verified))
          throw Error('Setup required: connect a verified pad for speaker playback');
        await speakReply('Your pad. Your rules. I am ready when you are.');
        return send(200,{spoken:true});
      }
      if (url.pathname === '/pad/abilities') {
        const device=req.method==='GET'?url.searchParams.get('device'):body.device;
        if(req.method==='GET')return send(200,await srv.padlink.abilities(device));
        if(body.action==='developer'){
          if(typeof body.developerPublicKey!=='string'||! /^[0-9a-f]{64}$/.test(body.developerPublicKey))return send(400,{error:'Enter a 64-character developer public key'});
          return send(200,await srv.padlink.abilities(device,{type:'ability_developer',developerPublicKey:body.developerPublicKey}));
        }
        if(body.action==='remove'&&Number.isInteger(body.slot)&&body.slot>=0&&body.slot<=1)return send(200,await srv.padlink.abilities(device,{type:'ability_remove',slot:body.slot}));
        if(body.action==='install')return send(200,await srv.padlink.installAbility(device,body.slot,body.bundle));
        return send(400,{error:'Choose developer, install or remove'});
      }
      if (url.pathname === '/pad/journal') return send(200,srv.padlink.journal(url.searchParams.get('device')));
      if (url.pathname === '/pad/options') return send(200,req.method==='GET'?srv.padlink.options:srv.padlink.setOptions(body));
      if (url.pathname === '/pad/pair') return send(200,srv.padlink.pair(body));
      if (url.pathname === '/pad/crew') return send(200,req.method==='GET'?{policy:executor.crew.read(),rounds:executor.crew.status()}:executor.crew.write(body));
      if (url.pathname === '/pad/price-alerts') return send(200,await srv.padlink.priceAlerts(req.method==='GET'?url.searchParams.get('device'):body.device,req.method==='GET'?undefined:body.alerts));
      // Voice and strategy orders for the pad's burner (venue owner): build the real Jupiter Perps ticket and
      // put it on the pad. Signing stays on the pad (hold YES 3.8 s); see pad-voice-perps.mjs.
      if (url.pathname === '/pad/perp-ticket') {
        const {pushPerpTicket} = await import('./pad-voice-perps.mjs');
        try { return send(200, await pushPerpTicket(srv.padlink, body, {device: body.device})); }
        catch (e) { return send(409, {error: e.message}); }
      }
      if (url.pathname === '/pad/perp-triggers') {
        const t = await perpTriggers();
        try {
          if (req.method === 'GET') return send(200, {armed: t.armed()});
          if (body.cancel) return send(200, t.cancel(body.cancel === 'all' ? null : body.cancel));
          return send(200, t.add(body));
        } catch (e) { return send(400, {error: e.message}); }
      }
      if (url.pathname === '/pad/perp-positions') {
        // Session mode: the desk wallet signs perps, so its positions are shown; otherwise the pad's own venue key.
        const st = executor.mode() === 'session' ? null : await srv.padlink.sessionStatus(url.searchParams.get('device'));
        const owner = st ? st.venuePublicKey : executor.mode() === 'session' ? (await executor.wallet.info()).publicKey : null;
        if (!owner) return send(409, {error: 'Pair the pad first'});
        const jup = await import('./chains/jupperps.mjs');
        return send(200, {owner, positions: await jup.positions(owner)});
      }
      if (url.pathname === '/pad/venue-owner/fund' && req.method === 'POST') {
        if (!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) return send(403,{error:'moving funds is local only'});
        if (executor.mode() !== 'session') return send(409,{error:'Switch the desk to its session wallet first'});
        const st = await srv.padlink.sessionStatus(body.device);
        try {
          const {fundPadFromDesk} = await import('./pad-venue-funds.mjs');
          const r = await fundPadFromDesk({wallet:executor.wallet, venueOwner:st?.venuePublicKey, asset:body.asset, amount:body.amount});
          note(`${r.summary.join(' ')} · ${r.signature}`);
          return send(200, r);
        } catch (e) { return send(400,{error:e.message}); }
      }
      if (url.pathname === '/pad/venue-owner/return') {
        const peer = srv.padlink.sessionPeer(body.device);
        if (!peer) return send(409, {error:'Pair the pad first'});
        const {returnFunds} = await import('./pad-venue-funds.mjs');
        return send(200, await returnFunds({peer, link:srv.padlink, to:body.to, asset:body.asset, amount:body.amount,
          armed:() => state.armed && !srv.padlink.killed.has(peer.device)}));
      }
      if (url.pathname === '/pad/venue-owner') {
        const st = await srv.padlink.sessionStatus(url.searchParams.get('device'));
        if (!st?.venuePublicKey) return send(200, {owner:null, error:'Pad did not report a venue owner (pair the pad and approve a session policy)'});
        const {venueOwnerFunds, fundingGaps} = await import('./pad-venue-funds.mjs');
        const f = await venueOwnerFunds(st.venuePublicKey);
        return send(200, {...f, gaps: fundingGaps(f)});
      }
      if (url.pathname === '/pad/session') return send(200,req.method==='GET'?await srv.padlink.sessionStatus(url.searchParams.get('device')):await srv.padlink.configureSession(body.device,body.policy));
      if (url.pathname === '/pad/clear-sign') return send(202,await srv.padlink.clearSign(body.device,body));
      if (url.pathname === '/pad/rearm') return send(200,srv.padlink.rearm(body.device));
      if (url.pathname === '/pad/debug') return send(200,srv.padlink.debugCommand(body.device,body.command,
        {autoAccept:Object.values(permissions.read().autoAccept).some(group => Object.values(group).some(Boolean))}));
      if (url.pathname === '/pad/profiles') return send(200,req.method==='GET'?srv.padlink.profiles:srv.padlink.setProfiles(body.profiles));
      if (url.pathname === '/pad/profile') return send(200,srv.padlink.selectProfile(body));
      if (url.pathname === '/pad/ota-channel') return send(200,await srv.padlink.otaChannel(req.method==='GET'?url.searchParams.get('device'):body.device,req.method==='GET'?undefined:body.channel));
      if (url.pathname === '/pad/manifest'){verifyManifestSignature(body.manifest,OTA_PUBLIC_KEY);return send(200,{ok:true,...body.manifest});}
      if (url.pathname === '/pad/ota'){if(typeof body.image!=='string'||body.image.length>4194304)return send(400,{error:'Select an app.bin under 3 MB'});const image=Buffer.from(body.image,'base64');verifyManifest(body.manifest,image,OTA_PUBLIC_KEY);srv.padlink.update(body.device,body.manifest,image,OTA_PUBLIC_KEY,body.patch===undefined?undefined:decodeOtaPatch(body.patch)).catch(error=>signals.publish({type:'ota_error',device:body.device,error:error.message}));return send(202,{ok:true,state:'uploading'});}
      if (url.pathname === '/pad/keymap') {
        try {abilities().validateBindings(body);const before=srv.padlink.keymap;const map=srv.padlink.setKeymap(body);abilities().captureBindings(before,map);new Profiles(srv.padlink).capture();return send(200,map);} catch(e) {return send(400,{error:e.message});}
      }
      if (url.pathname === '/events') {res.setHeader('Upgrade','websocket'); return send(426,{error:'use WebSocket at /events'});}
      if(url.pathname==='/desk/profiles'){const p=new Profiles(srv.padlink);if(req.method==='GET')return send(200,p.read());try{const r=p.select(body.name);signals.publish({type:'profile',profile:r.active});return send(200,r);}catch(e){return send(400,{error:e.message});}}
      if (url.pathname === '/desk/status') { deskStatus ??= new DeskStatus(executor,srv.padlink); return send(200,await deskStatus.get()); }
      if (url.pathname === '/permissions') {
        try { return send(200,req.method === 'GET' ? permissions.read() : permissions.write(body)); }
        catch(e) { return send(400,{error:e.message}); }
      }
      if (url.pathname === '/agent-wallet') {
        const local = ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
        if (req.method === 'POST' && !local) return send(403,{error:'wallet configuration is local only'});
        if (req.method === 'POST' && (!['create','fund'].includes(body.action) || Object.keys(body).some(k => k !== 'action')))
          return send(400,{error:'Use {action:"create"} or {action:"fund"}'});
        try {
          const wallet=await agentWallet.get({create:req.method === 'POST' && body.action === 'create'});
          if(req.method === 'POST' && body.action === 'fund') {
            const sent=srv.padlink.showFund(fundRecord(wallet));
            return send(sent?200:409,{ok:sent>0,sent,...(sent?{}:{error:'Connect your pad to show its funding QR'})});
          }
          return send(200,wallet);
        }
        catch (e) {
          const setup = e.message === NO_AGENT_WALLET || e.message.startsWith('Setup required:');
          return send(setup ? 503 : 502,{error:setup ? e.message : 'Agent wallet unavailable: check local wallet storage and Solana RPC'});
        }
      }
      if (url.pathname === '/session-wallet' || url.pathname === '/wallet/mode') {
        const local = ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
        if (req.method === 'POST' && !local) return send(403,{error:'wallet configuration is local only'});
        try {
          if (url.pathname === '/wallet/mode') return send(200,req.method === 'GET' ? {mode:executor.mode()} : executor.setMode(body.mode,body.device));
          return send(200,req.method === 'GET' ? await executor.wallet.info() : body.secretKey
            ? await executor.wallet.import(body.secretKey) : await executor.wallet.create());
        } catch(e) { return send(e.message.startsWith('Setup required:') ? 503 : 400,{error:e.message}); }
      }
      if (url.pathname === '/signals' && req.method === 'GET') return send(200,{signals:signals.list()});
      const signalAction = url.pathname.match(/^\/signals\/([^/]+)\/(accept|refuse|sign)$/);
      if (signalAction) {
        if (!signals.get(signalAction[1])) return send(404,{error:'signal not found'});
        try {
          const [ ,id,action] = signalAction;
          if (action === 'sign') return send(200,await executor.completePhone(id,body));
          return send(200,action === 'accept' ? await acceptTrade(id,body.fingerprint) : await signals.refuse(id));
        }
        catch(e) { return send(409,{error:e.message}); }
      }
      if (/^\/(?:pm|perps|wallet)\/request\/[a-f0-9]{48}$/.test(url.pathname)) {
        const result = await pmamm.walletRequest(url.pathname.split("/").pop(), req.method, body.account);
        return send(result.status, result.body);
      }
      if (url.pathname === "/propose" || (url.pathname === "/signals" && req.method === "POST")) {
        const kind = body.kind || "spot", side = String(body.side || "").toUpperCase();
        const closeOutcome = kind === "predict" && body.reduceOnly === true;
        if (closeOutcome && !["YES","NO"].includes(side)) return send(400,{error:"outcome close needs side yes or no"});
        const sig = closeOutcome ? {agent:"agent",kind,side:"SELL",symbol:`pmamm:${body.market}:${side.toLowerCase()}`,market:body.market,
          outcomeSide:side.toLowerCase(),reduceOnly:true,venue:"pmamm",manualConfirmation:true,source:body.source || "outcome-close",
          owner:process.env.SOLANA_ADDRESS && executor.mode() === "phone" ? process.env.SOLANA_ADDRESS : (await executor.agentWalletIdentity()).address,
          sizeUsd:Number(body.size) || 1,leverage:1,reason:body.reason || "close outcome position"} : {agent:"agent",kind,side:kind==="predict"?"BUY":side,
          symbol:kind==="predict"?`pmamm:${body.market}:${side.toLowerCase()}`:body.market,
          market:body.market,manualConfirmation:["agent-proposal","pad-predict","pad-market-ticket","pad-liq-guard"].includes(body.source) || body.reduceOnly===true,
          ...(body.source==="agent-proposal"?{source:body.source}:{}),
          ...(body.source==="pad-market-ticket" && kind==="predict"?{source:body.source,device:body.device}:{}),
          ...(body.reduceOnly===true?{reduceOnly:true,reducePct:body.reducePct,positionId:body.positionId,venue:body.venue}:{}),outcomeSide:kind==="predict"?side.toLowerCase():undefined,
          ...(typeof body.marketName==="string" && body.marketName.trim()?{marketName:body.marketName.trim().slice(0,40)}:{}),
          sizeUsd:Number(body.size),leverage:Number(body.leverage ?? 1),reason:body.reason || "agent propose tool"};
        const proposal = await propose(sig,await mem.recallBrief());
        const queued = await signals.create(proposal);
        state.pending = pendingSignal(signals,queued,proposal);
        await mem.journal({evaluated:{signal:proposal.signal},acted:{action:proposal.verdict.action,executed:false},forward:{why:proposal.verdict.why}});
        return send(200,{...proposal,signalId:queued.id,signalState:queued.state});
      }
      if (url.pathname === '/backtest' && req.method === 'GET') return send(200,{
        strategies:['book',...Object.keys(BOOK),'rule'],venues:['phoenix','jupperps','jupiter'],
        resolutions:Object.keys(RESOLUTIONS),historySource:HISTORY_SOURCE,
        defaults:{resolution:'60',initialCash:10000,tradeUsd:1000,slippageBps:10},
        rules:{indicators:['close','sma','ema','rsi','returnPct','relativeVolume'],comparisons:['lt','lte','gt','gte'],
          entry:'AND array of {left: number or {indicator,period}, op, right: number or {indicator,period}}',
          exit:'Optional AND array; fills at next open',sides:['long','short']},
        prediction:{endpoint:'/backtest/predict',required:['symbol','from','to','strike','liquidityUsdc'],
          model:'Counterfactual pm-AMM curve on real labelled history; liquidity is a model input, not historical pool data.'},
        feeBasis:'Current observed venue schedules; historical schedule changes not modelled.',
      });
      if (url.pathname === '/backtest' && req.method === 'POST') return send(200,await backtest(body));
      if (url.pathname === '/backtest/predict') return send(200,await predictionBacktest(body));
      if (url.pathname === '/backtest/history') return send(200,await new MostTradedHistory().get({ // most-traded pool, as backtests read
        kind:url.searchParams.get('kind')??'spot',symbol:url.searchParams.get('symbol'),from:url.searchParams.has('from')?Number(url.searchParams.get('from')):undefined,
        to:url.searchParams.has('to')?Number(url.searchParams.get('to')):undefined,resolution:url.searchParams.get('resolution')??'60',
      }));
      if (url.pathname === '/spot/quotes') {
        try { return send(200,await spotQuotes.get((url.searchParams.get('symbols') || '').split(','))); }
        catch(e) { return send(e.status || 502,{error:e.message}); }
      }
      if (url.pathname === "/route") return send(200, await route(Object.fromEntries(url.searchParams)));
      if (url.pathname === "/venues") return send(200, { venues: await venues({includeMarkets:url.searchParams.get('markets') === '1'}) });
      if (url.pathname === "/hedge") return send(200, await proposeHedges(url.searchParams.get("authority") || undefined,
        await mem.recallBrief(), Object.fromEntries(url.searchParams)));
      if (url.pathname === '/pad/perps') return send(200,await readPerps());
      if (url.pathname === "/perps/markets") return send(200, { markets: await phoenix.perpMarkets(), cluster: "mainnet-beta", mode: "read-only-mainnet", pollAfterMs: 15000 });
      if (url.pathname === "/perps/quote") return send(200, await phoenix.perpQuote(Object.fromEntries(url.searchParams)));
      if (url.pathname === "/perps/positions") return send(200, { positions: await phoenix.positions(url.searchParams.get("authority") || undefined, Object.fromEntries(url.searchParams)), cluster: "mainnet-beta", pollAfterMs: 15000 });
      if (url.pathname === "/perps/open") return send(200, await phoenix.buildOpen(body));
      if (url.pathname === "/perps/close") return send(200, await phoenix.buildClose(body));
      if (url.pathname === "/pm/stats") return send(200, await keeperStats(await keeperCreator()));
      if (url.pathname === "/pm/resolutions") return send(200, await keeperResolutions());
      if (url.pathname === "/pm/ours") {
        const creator=await keeperCreator();
        return send(200,{creator,cluster:"devnet",source:"chain",markets:await pmamm.ours(creator),pollAfterMs:15000});
      }
      if (url.pathname === "/pm/markets") return send(200, { markets: await pmamm.markets(), cluster: "devnet", pollAfterMs: 15000 });
      if (url.pathname === "/pm/quote") return send(200, await pmamm.quote(Object.fromEntries(url.searchParams)));
      if (url.pathname === "/pm/positions") return send(200, { positions: await pmamm.positions(url.searchParams.get("owner")), cluster: "devnet", pollAfterMs: 15000 });
      if (url.pathname === "/pm/swap") return send(200, await pmamm.buildSwap(body));
      if (url.pathname === "/pm/create") return send(200, await pmamm.buildCreateMarket(body));
      if (url.pathname === "/pm/claim") return send(200, await pmamm.buildClaim(body));
      // ── first run: no credentials anywhere ──────────────────────────────
      // A packaged app has no .env and no shell environment. Without this the
      // window opens onto a working-looking desk whose mic silently fails.
      if (url.pathname === '/chats') {
        if (req.method === 'GET') return send(200,chats.list(url.searchParams.get('search') || ''));
        const config=agentSettings.read();
        return send(201,chats.create({title:body.title,model:config.model,provider:config.provider}));
      }
      const chatMatch=url.pathname.match(/^\/chats\/([^/]+)$/);
      if (chatMatch) {
        const id=chatMatch[1];
        if (req.method === 'DELETE') {chats.delete(id);return send(200,{ok:true});}
        if (req.method === 'PATCH') return send(200,chats.rename(id,body.title));
        if (req.method === 'GET') {
          if (url.searchParams.get('export') === 'markdown') {
            const markdown=chats.markdown(id);
            res.writeHead(200,{'content-type':'text/markdown; charset=utf-8','content-disposition':`attachment; filename="${id}.md"`});
            return res.end(markdown);
          }
          return send(200,chats.get(id));
        }
      }
      if (url.pathname === '/agent/chat' || (chatMatch && req.method === 'POST')) {
        const result=await answerAgent(body.message,{chatId:chatMatch?.[1] || body.chatId,title:'New conversation'});
        if(body.speak !== false) {
          result.voiceError=await speakAnswer(result.text);
        }
        return send(200,result);
      }
      if (url.pathname === '/agent/settings') {
        if (req.method === 'POST') return send(200,agentSettings.update(body));
        const keys = {};
        for (const name of ['anthropic','openai','deepgram','groq','tailscale']) keys[name] = await credentials.masked(name);
        return send(200,{...agentSettings.read(),keys,voice:{stt:sttProvider(),tts:ttsProvider()}});
      }
      if (url.pathname === '/agent/keys' && req.method === 'POST') {
        if (!['openai','groq','tailscale'].includes(body.provider)) return send(400,{error:'invalid provider'});
        await credentials.set(body.provider,body.key);
        return send(200,{provider:body.provider,key:await credentials.masked(body.provider)});
      }
      if (url.pathname === '/agent/models') {
        const config = {...agentSettings.read()};
        for (const k of ['provider','baseUrl','model']) if (url.searchParams.has(k)) config[k] = url.searchParams.get(k);
        return send(200,await new LLM(config,{getKey:n => credentials.get(n)}).models());
      }

      if (url.pathname === "/setup") {
        const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
        if (!local) return send(403, { error: "setup is only reachable from the machine running the app" });
        // /setup answers without the pad token and its POST returns the token in force. A web page that rebinds its own
        // DNS name to 127.0.0.1 reaches it from this machine with a matching Origin, so the Host must be loopback too.
        if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(req.headers.host || ""))
          return send(403, { error: "setup is only reachable at http://127.0.0.1 or http://localhost on this machine" });

        if (req.method === "GET") {
          const html = await readFile(new URL("../renderer/setup.html", import.meta.url));
          res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
          return res.end(html);
        }
        if (req.method === "POST") {
          if(req.headers.origin && req.headers.origin !== `http://${req.headers.host}`)return send(403,{error:'setup requires the local app origin'});
          if (body.deepgram) return send(400,{error:'Set DEEPGRAM_API_KEY in ~/.config/grokbot/deepgram.env'});
          // The old shared default would reopen every route to the LAN (Dec 16 audit): refuse it.
          if (typeof body.token === 'string' && body.token.trim() === 'xorrpad-dev') return send(400,{error:'pick your own pad token: xorrpad-dev is a public default'});
          const fields = {'pad-token':body.token};
          const entries = Object.entries(fields).filter(([,v]) => typeof v === 'string' && v.trim());
          if (!entries.length) return send(400,{error:'nothing to save'});
          for (const [name,value] of entries) await credentials.set(name,value);
          return send(200,{ok:true,saved:entries.map(([name]) => name),token:TOKEN,
            restartRequired:!!body.token && body.token !== TOKEN});
        }
        return send(405, { error: "GET or POST" });
      }

      if (uiFiles.has(uiName)) {
        if (req.method !== 'GET') return send(405,{error:'use GET'});
        try {
          const bytes=await readFile(new URL('../renderer/ui/'+uiName,import.meta.url));
          res.writeHead(200,{'content-type':uiName.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8','cache-control':'no-store'});
          return res.end(bytes);
        } catch(e) {if(e.code==='ENOENT')return send(404,{error:'no such UI asset'});throw e;}
      }
      if (url.pathname === '/desk/link') return send(200,srv.padlink.snapshot());
      if (url.pathname === "/" || url.pathname === "/index.html" || url.pathname === '/v1' || url.pathname === '/classic') {
        const html = await readFile(new URL(url.pathname === "/classic" ? "../renderer/classic.html" : "../renderer/index.html", import.meta.url));
        // The page is the app. Letting a client cache it means an edit ships
        // and the window keeps rendering yesterday's build, which reads as
        // "the fix did not work" rather than "you are looking at a cached page".
        res.writeHead(200, { "content-type": "text/html; charset=utf-8",
                             "cache-control": "no-store, must-revalidate" });
        return res.end(html);
      }

      // The two faces ship with the repo rather than loading from a CDN: the
      // pad has to work on venue wi-fi, and a readout whose type fails to
      // arrive is a readout nobody can trust.
      // Every real browser asks for this before it has a token, and an app
      // whose first request 401s shows a blank icon in the tab and a red line
      // in the network panel on every single load. It is the same icon the
      // packaged .app ships, so there is nothing here to protect.
      if (url.pathname === "/favicon.ico") {
        try {
          const buf = await readFile(new URL("../build/icon.png", import.meta.url));
          res.writeHead(200, { "content-type": "image/png", "cache-control": "public, max-age=86400" });
          return res.end(buf);
        } catch { return send(404, { error: "no icon" }); }
      }

      if (url.pathname.startsWith("/fonts/")) {
        const name = path.basename(url.pathname);
        if (!/^[a-z0-9-]+\.woff2$/.test(name)) return send(404, { error: "no such font" });
        try {
          const buf = await readFile(new URL(`../renderer/fonts/${name}`, import.meta.url));
          res.writeHead(200, { "content-type": "font/woff2", "cache-control": "public, max-age=31536000, immutable" });
          return res.end(buf);
        } catch { return send(404, { error: "no such font" }); }
      }

      // ── the display pod's chart ─────────────────────────────────────────
      // The pad's 1.54" screen draws the market in hand as a line. Hourly
      // closes from the market's own pool history (the cached feed SCAN and
      // the agent keys read), so this never touches the chain either, and the
      // newest close is the last completed hour. A dead or slow feed still
      // answers 200 — with no closes and the reason — inside the pad's 5 s
      // read, so the screen can say why instead of freezing on a stale line.
      if (url.pathname === "/pad/chart" && req.method === "GET") {
        const sym = url.searchParams.get("symbol") || state.market;
        // SOL / BTC / ETH move live from CoinGecko (call-subscriber.mjs LiveChart): 48 closes of 30 s, labelled.
        // An explicit ?hours= (the ambient screen) keeps the hourly history below.
        const liveChart = !url.searchParams.has("hours") && srv.callDesk?.chart?.chart(sym);
        if (liveChart) return send(200, liveChart);
        const hours = Math.min(Math.max(Number(url.searchParams.get("hours")) || 48, 12), 168);
        try {
          if (!MARKETS[sym]) throw new Error(`unknown market '${sym}'`);
          let closes, source, credit;
          try {
            const { candles: c, source: s } = await marketCandles(sym, { hours: hours + 1, budgetMs: 4000 });
            closes = c.map((k) => Number(k.close.toPrecision(6))); source = s; credit = chartCredit(s);
          } catch (e) {
            // No USDC-quoted pool or no candles there (most memes trade against SOL): CoinGecko's on-chain OHLCV prices
            // the mint's busiest pool in USD. The original error is kept if that fails too.
            const { geckoChart } = await import("./pad-books.mjs");
            const g = await geckoChart(MARKETS[sym].mint, hours).catch(() => { throw e; });
            closes = g.closes; source = g.source; credit = g.credit;
          }
          const last = closes[closes.length - 1];
          const dayAgo = closes.length > 24 ? closes[closes.length - 25] : NaN;
          return send(200, {
            symbol: sym, price: last,
            change24h: dayAgo > 0 ? +(((last - dayAgo) / dayAgo) * 100).toFixed(2) : null,
            hi: Math.max(...closes), lo: Math.min(...closes), hours, closes,
            // Attribution for the pad's hourly chart: the full source here, a short credit the pad draws on screen.
            source: source || null, credit, at: new Date().toISOString(),
          });
        } catch (e) {
          return send(200, { symbol: sym, price: null, change24h: null, closes: [],
                             error: String(e.message || e).slice(0, 80) });
        }
      }

      // ── the physical pad's one poll ──────────────────────────────────────
      // Everything the ESP32 needs to light its LED and label its keys, in a
      // single cheap request it can make once a second.
      //
      // It deliberately touches NEITHER the chain nor a swap quote: prices come
      // from the cached candle feed. A pad whose status light goes dark every
      // time the Solana service hiccups is worse than no light at all, so this route
      // must not be able to 503.
      if (url.pathname === "/calls" && req.method === "GET") return send(200, srv.callDesk ? srv.callDesk.status() : { mode: "off" });
      if (url.pathname === "/pad" && req.method === "GET") {
        const symbol = state.market;
        const brief = await mem.recallBrief().catch(() => null);
        const px = await feedPrices([...new Set([symbol,...Object.keys(brief?.positions || {})])]).catch(() => ({}));
        // NYSE hours describe the market behind a tokenized SHARE. A token has no
        // listing and no closing bell, and telling the operator it is "shut on
        // the NYSE" would be describing an exchange this asset was never on.
        const equity = CHAIN.isEquity(symbol);
        const hrs = equity ? marketHours() : {
          state: "CRYPTO", open: true, why: "crypto has no exchange hours",
          nyTime: marketHours().nyTime,
          note: "crypto trades around the clock",
          short: "always open - no closing bell",
        };
        // Reachability and price both come from the venue in hand. Asking the
        // different service whether Solana is up produced `chainOk: false` next to a
        // live Jupiter quote — two true-looking fields disagreeing about the
        // same chain.
        const [chainOk, livePrice] = await Promise.all([
          CHAIN.info().then(() => true).catch(() => false),
          chainPrice(symbol),
        ]);

        // Unrealised P&L against the entry prices the store remembers. With no
        // remembered entry there is no cost basis, and the field is null rather
        // than a zero the pad would render as "flat".
        let unrealised = null, basis = 0, open = 0, held = 0, priced = 0;
        const positionDetails = [];
        for (const [sym, pos] of Object.entries(brief?.positions || {})) {
          if (!(pos.qty > 0)) continue;
          held++;
          const p = sym === "USDC" ? 1 : px[sym];
          if (positionDetails.length < 8) positionDetails.push({
            market: sym, qty: pos.qty,
            pnl: Number.isFinite(p) && p > 0 && pos.avg_entry_usd > 0
              ? Math.round(pos.qty * (p - pos.avg_entry_usd) * 100) / 100 : null,
          });
          if (p == null) continue;
          priced++;
          open  += pos.qty * p;
          basis += pos.qty * Number(pos.avg_entry_usd || 0);
        }
        // The pad prints this as the book's P&L, so it has to be the book's. A
        // market whose reference feed is down drops out of `prices()` silently,
        // and a number covering two of three positions reads exactly like a
        // number covering three. Same reasoning as the null above: say nothing
        // rather than something that reads as more than it is.
        if (basis > 0 && priced === held) unrealised = Math.round((open - basis) * 100) / 100;

        return send(200, {
          ok: true,
          mode: CHAIN.id === "solana" ? "solana" : CHAIN.id,
          armed: state.armed,
          agent: state.agent,
          market: symbol,
          sizeUsd: state.sizeUsd,
          pending: !!state.pending,
          verdict: state.pending?.verdict?.action || null,
          chainOk,
          remembers: !!brief?.limits,
          positions: held,
          positionDetails,
          rules: (brief?.rules || []).length,
          spentToday: Number.isFinite(brief?.spent_today) ? brief.spent_today : null,
          dayLimit: brief?.limits?.max_day_usd ?? null,
          unrealised,
          unpriced: held - priced,   // why `unrealised` is null, when it is
          price: livePrice ?? px[symbol] ?? null,

          // Which venue is in hand, and — the part the display leads on —
          // whether the exchange behind the asset is even open. A tokenized
          // share trades around the clock; the market it tracks does not. The
          // pad states which of those two worlds it is in rather than letting
          // a price imply the exchange is open.
          chain: CHAIN.id,
          chainLabel: CHAIN.label,
          venue: "jupiter",
          signing: executor.mode(),
          signalId: state.pending?.id || null,
          signalState: state.pending?.id ? signals.get(state.pending.id)?.state : null,
          signature: state.lastFill?.signature || null,
          explorer: state.lastFill?.explorer || null,
          // Flat as well as nested, on purpose: the firmware parses this body
          // by hand with a flat scanner (net.h), and giving it a nested object
          // to dig into would be handing the smallest machine in the system the
          // hardest job.
          hoursState: hrs.state,
          marketOpen: hrs.open,
          hoursNote: hrs.short,   // the pad's bar is one short line; see marketHours()
          nyTime: hrs.nyTime,
          hours: hrs,
        });
      }

      // ── the venues, and what each can actually do ────────────────────────
      // Both are reported whichever one is in hand, because "the other chain
      // is reachable" and "the other chain is configured" are different facts
      // and the difference is what you want to know before a demo.
      if (url.pathname === "/chains" && req.method === "GET") {
        const venues = await surveyChains();
        let neverSigns = false;
        try { neverSigns = await assertNeverSigns(); } catch { neverSigns = false; }
        return send(200, { active: CHAIN.id, neverSigns, venues });
      }

      // A quote from the active venue. Read-only: this prices a trade, it
      // cannot place one.
      if (url.pathname === "/quote" && req.method === "GET") {
        const sell = url.searchParams.get("sell") || "USDC";
        const buy = url.searchParams.get("buy") || state.market;
        const amount = Number(url.searchParams.get("amount") || state.sizeUsd);
        try {
          return send(200, { ...(await CHAIN.quote(sell, buy, amount)), raw: undefined });
        } catch (e) {
          return send(400, { error: String(e.message || e) });
        }
      }

      // ── speech, for the pad's amp ────────────────────────────────────────
      // The pad has no TTS of its own. It asks for a sentence and streams the
      // raw PCM straight to the amp, which is why this answers octet-stream at
      // the same 16 kHz the mic records at rather than a container format the
      // firmware would have to parse.
      if (url.pathname === "/speak" && req.method === "GET") {
        const text = (url.searchParams.get("text") || "").trim();
        // An empty body would reach the amp as a click. Say what was wrong.
        if (!text) return send(400, { error: "pass ?text= — there is nothing to say" });
        if (text.length > 400) return send(400, { error: "text too long: 400 characters is the ceiling" });
        try {
          const pcm = await tts(text);
          res.writeHead(200, { "content-type": "application/octet-stream",
                               "content-length": pcm.length,
                               "x-sample-rate": "16000" });
          return res.end(pcm);
        } catch (e) {
          return send(String(e.message).startsWith("Setup required:") ? 503 : 502, { error: `speech failed: ${String(e.message || e).slice(0, 120)}` });
        }
      }

      if (url.pathname === "/health")
        return send(200, { ok: true, mode: CHAIN.id, chain: CHAIN.id, chainLabel: CHAIN.label,
                           agent: state.agent,
                           armed: state.armed, pending: !!state.pending,
                           market: state.market, sizeUsd: state.sizeUsd,
                           // The store this process actually opened. Anything that
                           // reads the same memory should ask rather than assume.
                           memoryDb: state.memoryDb || null });

      if (url.pathname === "/memory" && req.method === "GET")
        return send(200, await mem.recallBrief());

      // Everything Sibyl holds, tier by tier — not the decision-shaped summary.
      // The operator asked to see the whole store, so show the whole store.
      if (url.pathname === "/memory/full" && req.method === "GET")
        return send(200, await mem.fullStore(Number(url.searchParams.get("limit")) || 60));

      // The deck's own history. Without this the UI could only ever show what
      // was clicked in that one tab — every physical pad press and every
      // automated tick would be invisible, and a refresh would erase it all.
      if (url.pathname === "/log" && req.method === "GET")
        return send(200, { log: state.log });

      if (url.pathname === "/memory/wipe" && req.method === "POST") {
        // Photograph the store on the way out and settle the cost immediately.
        // Recomputing it later compared a historical snapshot against a store
        // that had since regrown, which reported "lost -7 journal events" and
        // listed nothing as lost from tiers the wipe had certainly emptied.
        const preWipe = await mem.fullStore(200).catch(() => null);
        const out = await mem.wipe();
        if (preWipe)
          state.wipeCost = { at: new Date().toISOString(),
                             ...diffStores(preWipe, await mem.fullStore(200).catch(() => null)) };
        // Any outstanding ✓ was reasoned from limits, positions and rules that
        // no longer exist. Honouring it would execute against forgotten facts,
        // so the wipe invalidates it and the operator has to decide again.
        const dropped = !!state.pending;
        await signals.cancelAll('signals.memory_wiped');
        state.pending = null;
        note("MEMORY WIPED — the agent has forgotten its limits, positions and rules"
             + (dropped ? "; the pending decision was voided with it" : ""));
        return send(200, { ...out, pendingVoided: dropped });
      }

      // Teach it its limits again. Without this a wipe is one-way until the
      // process restarts, so the demo could only ever be run once.
      if (url.pathname === "/memory/seed" && req.method === "POST") {
        // allowExtra: extra allowlist entries on top of the chain defaults (the film rig adds the pm-AMM markets it made).
        const extra = Array.isArray(body.allowExtra) ? body.allowExtra.filter(x => typeof x === "string" && x.length <= 80).slice(0, 20) : [];
        const limits = body.limits || (extra.length ? { ...CHAIN_LIMITS, allow: [...CHAIN_LIMITS.allow, ...extra] } : CHAIN_LIMITS);
        await mem.setReference("risk/limits", limits);
        note(`re-taught: $${limits.max_trade_usd}/trade, $${limits.max_day_usd}/day`);
        return send(200, { limits });
      }

      // Run the measured-edge book across every market. This is the pad's
      // actual trading brain, and it is honest about finding nothing.
      if (url.pathname === "/scan") {
        const r = await readScan(scan);
        recordScan(r, signals);
        return send(200, r);
      }

      // A live ✓ must survive a page refresh. Without this the signal pane came
      // back empty while the pad would still have executed on YES — a decision
      // you can no longer see is not a decision you can consent to.
      if (url.pathname === "/pending")
        return send(200, state.pending
          ? { pending: true, signalId:state.pending.id, signalState:signals.get(state.pending.id)?.state, signal: state.pending.sig, verdict: state.pending.verdict, routing:state.pending.routing }
          : { pending: false });

      // The last book run, whoever ran it. Without this a scan triggered from
      // the physical pad updated the server and never appeared on the desk.
      if (url.pathname === "/scan/history") return send(200, {scans:state.scanHistory});
      if (url.pathname === "/scan/last")
        return send(200, state.lastScan || { markets: [], signals: [], summary: null });

      // ── the code that provisions the pad ────────────────────────────────
      // Typing http://192.168.1.19:8080 and a token into a captive portal on a
      // phone keyboard, in front of an audience, is where a demo dies.
      if (url.pathname === "/padqr") {
        const { svg } = await import("./qr.mjs");
        const lan = lanAddress();
        const payload = `${lan}|${TOKEN}`;
        try {
          return send(200, { svg: svg(payload, { scale: 5 }), url: lan, token: TOKEN, payload });
        } catch (e) { return send(500, { error: String(e.message || e) }); }
      }

      if (url.pathname === "/markets") {
        // The venue's own book, priced live. Serving a different book under a
        // Solana session had the Markets page listing markets this build cannot
        // reach, above equities marked "NOT YET" that it can.
          const m = CHAIN.markets();
          const tradeable = m.symbols.filter((sym) => sym !== m.quoteAsset);
          const prices = {};
          await Promise.all([state.market].map(async (sym) => {
            const p = await chainPrice(sym);
            if (p) prices[sym] = p;
          }));
          const book = CHAIN.TOKENS;
          return send(200, {
            chain: CHAIN.id, chainLabel: CHAIN.label, kind: m.kind,
            quoteAsset: m.quoteAsset, active: state.market,
            hours: m.kind === "tokenized-equity" ? marketHours() : null,
            symbols: tradeable,
            book: Object.fromEntries(tradeable.map((sym) => [sym, {
              ...(book?.[sym] || {}),
              price: prices[sym] ?? null,
              tradeable: true,
            }])),
            // Kept visible: an omission the operator cannot see reads as an
            // oversight rather than a decision.
            rejected: Object.fromEntries(Object.entries(CHAIN.REJECTED || {}).filter(([sym])=>!book[sym])),
            prices,
          });
      }

      if (url.pathname === "/reflect" && req.method === "GET")
        return send(200, await reflect(mem));

      if (url.pathname === "/reflect/accept" && req.method === "POST") {
        if (!body.proposal?.id) return send(400, { error: "body must be {proposal:{id,…}}" });
        const r = await acceptRule(mem, body.proposal);
        note(`learned a rule: ${r.text}`);
        return send(200, r);
      }
      if (url.pathname === "/reflect/reject" && req.method === "POST") {
        if (!body.proposal?.id) return send(400, { error: "body must be {proposal:{id,…}}" });
        return send(200, await rejectRule(mem, body.proposal));
      }

      // Rules that cannot do what they claim. An accepted rule reads like a
      // guarantee; one that can never fire is worse than none at all.
      if (url.pathname === "/memory/contradictions" && req.method === "GET") {
        const b = await mem.recallBrief();
        return send(200, { findings: findContradictions(b.rules || [], b.limits), rules: (b.rules || []).length });
      }

      // Forget deliberately: retire rules nothing has needed. Archived with the
      // reason, never deleted, so the operator can still read them back.
      if (url.pathname === "/memory/decay" && req.method === "POST") {
        // `Number(body.days) || 14` would turn an explicit 0 back into 14 —
        // silently ignoring the caller and retiring nothing.
        const d = Number(body.days);
        const r = await decayRules(mem, { days: Number.isFinite(d) && d >= 0 ? d : 14 });
        if (r.archived.length) note(`retired ${r.archived.length} unused rule(s): ${r.archived.join(", ")}`);
        return send(200, r);
      }

      // What the pad knew at a moment in the past, rebuilt by replaying the
      // journal up to that timestamp — the temporal tier used as a time
      // machine rather than a log.
      if (url.pathname === "/memory/at" && req.method === "GET") {
        const ts = url.searchParams.get("ts");
        if (!ts || Number.isNaN(Date.parse(ts)))
          return send(400, { error: "pass ?ts=<ISO timestamp>" });
        return send(200, await stateAt(mem, ts));
      }

      // What a wipe actually cost, measured against the snapshot taken as it
      // happened. Held in the process, not the store — writing it to the store
      // would mean the wipe had not really wiped.
      if (url.pathname === "/memory/diff" && req.method === "GET") {
        if (!state.wipeCost) return send(200, { had: null, note: "nothing has been wiped this session" });
        return send(200, state.wipeCost);
      }

      // Recall as the first thing that happens: what the pad remembers, in one
      // sentence, before it is trusted with anything.
      if (url.pathname === "/briefing" && req.method === "GET")
        return send(200, { text: await briefing(mem) });

      // Trade size. The pad's knob is a mock part with no encoder, so the size
      // has to be settable from somewhere — it was pinned at $50 with no route,
      // no key and no control, which meant the operator could not size a trade
      // at all. Clamped to the remembered per-trade cap so this cannot be used
      // to walk around the risk limits.
      if (url.pathname === "/size" && req.method === "POST") {
        const asked = Number(body.usd);
        if (!Number.isFinite(asked) || asked <= 0)
          return send(400, { error: "body must be {usd:<positive number>}" });
        const brief = await mem.recallBrief();
        const cap = brief.limits?.max_trade_usd ?? NO_MEMORY_LIMITS.max_trade_usd;
        const sizeUsd = Math.min(Math.round(asked * 100) / 100, cap);
        state.sizeUsd = sizeUsd;
        await mem.setState("baton", { agent: state.agent, market: state.market, sizeUsd,
                                      at: new Date().toISOString() });
        note(`size -> $${sizeUsd}${sizeUsd < asked ? ` (asked $${asked}, capped by the remembered $${cap} limit)` : ""}`);
        return send(200, { sizeUsd, asked, cappedBy: sizeUsd < asked ? cap : null });
      }

      // Disarming is one-way from the red key and from /panic. Re-arming is
      // its own deliberate act, so nobody re-arms by mashing KILL twice.
      if (url.pathname === "/arm" && req.method === "POST") {
        if(srv.padlink.killed.size)return send(409,{error:"Clear the pad kill latch with a desk rearm request and an 800ms hold on the pad"});
        state.armed = true;
        note("ARMED — trading re-enabled");
        return send(200, { armed: true });
      }

      // The desk UI's whole first paint hangs off this. Built from the active
      // venue rather than from Base, which on a Solana run had the browser
      // reporting "the Base node at :8545 did not answer" over a backend that
      // was happily quoting Jupiter the whole time.
      if (url.pathname === "/portfolio") {
        return send(200,await portfolioSnapshot(mem,executor));
      }

      if (url.pathname === "/tick" && req.method === "POST") {
        const r = await runOnce(mem, { execute: false });
        if (r.signal && r.verdict) {
          const queued = await signals.create({signal:r.signal,verdict:r.verdict,routing:r.routing});
          r.signalId = queued.id;
          state.pending = pendingSignal(signals,queued,{signal:r.signal,verdict:r.verdict,routing:r.routing});
        }
        if (r.fill) { state.lastFill = r.fill; note(`FILL ${r.fill.hash.slice(0, 12)}… ${Number(r.fill.received).toFixed(6)} ${r.fill.receivedSymbol}`); }
        return send(200, r);
      }

      if (url.pathname === "/panic" && req.method === "POST") {
        state.armed = false; await signals.cancelAll(); state.pending = null; grants().autopilot.stop(); agentDesk.kill('PANIC');
        note("PANIC — disarmed, pending cleared");
        return send(200, { armed: false });
      }

      if (url.pathname === "/key" && req.method === "POST") {
        // Key ids are lowercase, but market symbols are not (cbBTC, EURC).
        // Resolve a symbol case-insensitively before flattening the rest.
        const raw = String(body.id || "");
        if(raw.startsWith('ability:'))return send(200,await abilities().run(raw.slice(8)));
        // A pad key bound to `autopilot` starts or pauses the agent; KILL always stops it.
        if(raw==='autopilot')return send(200,await autopilotKey(agentDesk,grants())); // the session Autopilot when no grant is open
        if(raw.toLowerCase()==='kill'){
          grants().autopilot.stop();agentDesk.kill('KILL');voiceConfirm.cancel('killed'); // KILL also drops a trade held for a spoken yes
          const killed=await onKey(mem,'kill',body,signals,executor);
          srv.killSummary=killSummary(agentDesk.state.killed || {},killed.botsStopped || []);
          return send(200,{...killed,stopped:srv.killSummary});
        }
        // YES / NO answer a trade held for a spoken yes, when no pad decision is waiting (voice-confirm.mjs).
        if(['yes','no'].includes(raw.toLowerCase()) && voiceConfirm.pending() && !signals.list().some(e => e.state==='awaiting' && e.expiresAt>Date.now())){
          if(raw.toLowerCase()==='no'){const h=voiceConfirm.cancel('cancelled');const reply=`Cancelled. Nothing was sent for ${h.trade.asset}.`;await speakAnswer(reply);return send(200,{ok:true,cancelled:h.id,reply});}
          const r=await confirmHeld();await speakAnswer(r.reply);return send(200,r);
        }
        const controls = new Set(["dca","grid","momentum","rebalance","yield","risk","market","scan","buy","sell","long","short","yes","no","base","portfolio","fund","kill","mic","book","tail"]);
        const asSymbol = !controls.has(raw.toLowerCase()) && (SYMBOLS.find((k) => k.toLowerCase() === raw.toLowerCase())
          || Object.keys(DELISTED).find((k) => k.toLowerCase() === raw.toLowerCase()));
        const result=await onKey(mem, asSymbol || raw.toLowerCase(), body, signals, executor);
        if (raw.toLowerCase()==='mic' && result.reply) result.voiceError=await speakAnswer(result.reply);
        return send(200,result);
      }

      // Wrong-verb requests never reach here — ROUTE_METHODS is enforced
      // before any handler runs. What is left is genuinely an unknown path.
      return send(404, { error: "no such route" });
    } catch (e) {
      if(url.pathname.startsWith("/pad/"))return send(400,{error:e.message});
      console.error("[route]", url.pathname, e.message);
      if (res.headersSent) return;
      // Distinguish "the trade failed" from "the chain is not answering": they
      // need completely different things from the operator.
      const msg = String(e.message || e);
      if (msg.startsWith('Setup required:')) return send(503,{error:msg,status:'Setup required'});
      if (url.pathname.startsWith('/backtest')) return send(e.status || (/invalid|must|requires|choose/.test(msg)?400:502),{error:msg,...(e.providers?{providers:e.providers}:{})});
      if (url.pathname.startsWith('/agent/') || url.pathname.startsWith('/chats')) return send(e.status || (/invalid|must be/.test(msg)?400:502),{error:msg});
      if (url.pathname === "/route" && /must be|required|invalid side|unambiguous|not traded/.test(msg)) return send(400, {error:msg});
      if (url.pathname.startsWith("/pm/") || url.pathname.startsWith("/perps/") || url.pathname === "/hedge") {
        const setup = msg.startsWith("Setup required:");
        const invalid = /invalid |must |must be|side must|out of range|at most|rounds to zero|not found|not resolved|no liquidity|no shares|market does not use|unknown Phoenix|leverage exceeds|insufficient live|below one|no open Phoenix|specify subaccountIndex|Phoenix market is/.test(msg);
        return send(setup ? 503 : invalid ? 400 : 502, { error: msg, ...(setup ? { status: "Setup required" } : {}) });
      }
      if (/timed out|took too long|fetch failed|ECONNREFUSED/i.test(msg))
        return send(503, { error: "the Solana service did not answer in time. Nothing was traded." });
      return send(500, { error: msg.split("\n")[0] });
    }
  });
  srv.signals = signals;
  srv.executor = executor;
  srv.flatten=flatten;
  srv.agentWallet = agentWallet;
  srv.agentDesk = agentDesk;
  srv.voiceConfirm = voiceConfirm;
  srv.once('close',() => voiceConfirm.cancel('closed'));
  srv.once('close',() => agentDesk.stop());
  srv.once('close',stopScanWarmup);
  srv.once('close',() => perpTriggerEngine?.stop());
  attachEvents(srv,signals,TOKEN);
  let padBrief=null;
  const refreshPadBrief=() => mem.recallBrief().then(b => {padBrief=b;}).catch(() => {padBrief=null;});
  refreshPadBrief();const padBriefTimer=setInterval(refreshPadBrief,5000);padBriefTimer.unref();
  srv.once('close',() => clearInterval(padBriefTimer));
  srv.padlink = new PadLink({token:TOKEN,signals,acceptOnPad:(id,fp)=>acceptTrade(id,fp,true),speak:speakReply,voiceInput:async device => {
    // Hosted brain: buffer the pad's PCM (12 s at most) and send the utterance to the VPS when MIC is released.
    if(brain.enabled()){
      let pcm=[],bytes=0,aborted=false;
      return {write:chunk => {if(aborted)throw new Error('voice aborted');if((bytes+=chunk.length)>384000)throw new Error('invalid PCM input or utterance limit');pcm.push(chunk);},
        abort:() => {aborted=true;pcm=[];},
        finish:async () => {
          const out=await brainTurn(await brain.voice(Buffer.concat(pcm)),device);
          signals.publish({type:'transcript',device,text:out.transcript,final:true});
          await speakAnswer(out.reply,device);
        }};
    }
    if(sttProvider() === 'whisper' || !(await credentials.get('deepgram')))return null;
    // Don't hold the pad's voice frames while the Deepgram socket opens: the pad keeps streaming, and a
    // blocked first frame lets its input queue pass the link's backlog limit and drop the pad. Buffer instead.
    // MIC is down: while the owner speaks, warm Claude (connection + cached tools and rules) and Aura's connection.
    prewarmAgent(voiceLLM(),{persona:agentSettings.read().persona});warmSpeech();
    const opening=deepgram.transcribeLive({onTranscript:t => signals.publish({type:'transcript',device,...t})});
    let live=null,pending=[],failed=null;
    opening.then(l => {
      try {for(const pcm of pending)l.write(pcm);live=l;}catch(e){failed=e;l.abort();}
      pending=null;
    },e => {failed=e;pending=null;});
    return {write:pcm => {
      if(failed)throw failed;
      if(live)return live.write(pcm);
      if(pending.reduce((n,b) => n+b.length,pcm.length)>384000)throw new Error('invalid PCM input or utterance limit');
      pending.push(pcm);
    },abort:() => {failed??=new Error('Deepgram transcription aborted');opening.then(l => l.abort(),() => {});},finish:async () => {
      await opening;if(failed)throw failed;
      // Warm Aura's connection again as the answer starts: it idles out after ~5 s, and the MIC-down warm-up is older.
      const transcript=await live.finish();warmSpeech();const reply=await voiceAnswer(transcript,device);
      await speakAnswer(reply,device);
    }};
  },status:() => ({...livePulse,armed:state.armed,market:state.market,sizeUsd:state.sizeUsd,remembers:!!padBrief?.limits,
    agent:state.agent,venue:state.pending?.sig?.venue || '',autoAccept:Object.values(permissions.read().autoAccept).some(group => Object.values(group).some(Boolean))})});
  srv.padlink.activeProfile=new Profiles(srv.padlink).read().active;
  // The pad's ✓ / ✗ with no decision on its screen answer a trade held for a spoken yes (voice-confirm.mjs), exactly
  // as the /key route does; null when none is held (the pad then says nothing is pending).
  srv.padlink.answerHeld=async (action,device) => {
    const r=await answerHeldKey(voiceConfirm,action,{decisionPending:signals.list().some(e => e.state==='awaiting' && e.expiresAt>Date.now())});
    if(r?.reply)speakAnswer(r.reply,device);
    return r;
  };
  agentDesk.padlink=srv.padlink;
  // Strategy calls (strategy-calls.mjs) on the pad's CALL page, and the home chart's live CoinGecko ticks (call-subscriber.mjs).
  // Spot calls (JUP, bots, rules) raise the BUY/SELL keys' decision through spotRaiser; the session Autopilot trades them by itself.
  const spot=spotRaiser({state,mem,signals,propose,getMarket,heldQty:s => heldQty(executor,s),pendingSignal});
  const callDesk=new CallDesk({link:srv.padlink,settings:agentSettings,notify:(...a) => agentDesk.notify(...a),journal:e => mem.journal(e),brief:() => mem.recallBrief(),
    raise:spot.raise,raisePerp:spot.raisePerp,perpViaDecision:() => executor.mode()==="session",
    // XORR_CALL_ONE_PRESS=1: ↑/✓ on a call takes it (the press is the owner's YES), no second decision screen.
    acceptNow:process.env.XORR_CALL_ONE_PRESS==="1" ? id => acceptTrade(id,signals.get(id)?.fingerprint,true) : null,signals,size:() => state.sizeUsd,pendingDecision:() => !!state.pending,dir:executor.dir,holds:s => heldQty(executor,s),
    publish:e => signals.publish(e),isArmed:() => state.armed,pushTicket:async (peer,order) => {
      const {padPerpTicket}=await import("./pad-perp-ticket.mjs");
      if(order.venue==="Jupiter Perps" && !peer.sessionState?.venuePublicKey)await srv.padlink.sessionStatus(peer.device);
      return padPerpTicket(peer,order);
    }});
  const sessionPilot=new SessionAutopilot({dir:executor.dir,signals,executor,permissions:() => permissions.read(),quote:a => spot.quote({...a,manual:false,source:'session-autopilot',agent:'autopilot'}),
    queue:spot.queue,held:s => heldQty(executor,s),isArmed:() => state.armed && !srv.padlink.killed?.size,link:srv.padlink,notify:(...a) => agentDesk.notify(...a),
    publish:e => signals.publish(e),llm:new LLM({provider:'anthropic',model:'claude-haiku-5-5'},{getKey:n => credentials.get(n)})});
  agentDesk.session=callDesk.autopilot=sessionPilot;agentDesk.callDesk=callDesk;
  srv.callDesk=callDesk;callDesk.start().catch(e => note(`calls: ${e.message}`));
  srv.once('close',() => callDesk.stop());
  // Session mode: the desk's funded session wallet owns the pad's Jupiter Perps tickets (PERPS page, BOOKS Long/Short),
  // and holding YES on one fills it from that wallet through the same gate as BUY/SELL (pad-perp-ticket.mjs).
  import("./pad-perp-ticket.mjs").then(t => t.usePerpTicketOwner(async () => executor.mode()==="session" ? (await executor.wallet.info()).publicKey : null));
  async function sessionPerpSign(peer, m) {
    const o=peer.perpOrder;
    if(!o || o.id!==m.ticket || o.expires<=Date.now())throw Error("Refresh perp ticket");
    if(!state.armed || srv.padlink.killed?.has(peer.device))throw Error("Killed: re-arm on the pad to trade");
    delete peer.perpOrder;
    let r;
    if(o.operation==="open")
      r=await spot.raisePerp({asset:o.symbol,side:o.side,usd:o.size,leverage:o.leverage,source:"strategy",strategy:"Pad",agent:"pad",
        reason:`${o.side} ${o.symbol} $${o.size} x ${o.leverage} from the PERPS page`});
    else if(o.operation==="half" || o.operation==="full"){
      // Close 50% or all of the desk wallet's Jupiter Perps position: a reduce-only decision through the same gate.
      const pct=o.operation==="half"?50:100;
      const {readPerps}=await import("./perps-cockpit.mjs");
      const pos=(await readPerps()).positions.find(p=>p.venue==="jupperps" && p.market===o.symbol && p.side===o.side);
      if(!pos)throw Error(`No open ${o.symbol} ${o.side} in the desk wallet`);
      const sig={agent:"pad",kind:"perp",symbol:o.symbol,market:o.symbol,venue:"jupperps",side:o.side==="long"?"SHORT":"LONG",positionId:pos.id,
        reduceOnly:true,reducePct:pct,sizeUsd:pos.notionalUsd*pct/100,leverage:1,confidence:1,manualConfirmation:true,source:"Pad",
        reason:pct===100?`Close ${o.symbol} ${o.side}`:`Close 50% of ${o.symbol} ${o.side}`};
      const proposal=await propose(sig,await mem.recallBrief());
      r={proposal,entry:proposal.verdict.action==="EXECUTE"?await spot.queue(proposal):null};
    }
    else throw Error(`Unknown perp operation ${o.operation}`);
    if(!r.entry){const v=r.proposal?.verdict||{};throw Error(`Desk refused: ${(v.why||[]).at(-1)||v.ruleId||"no quote"}`);}
    // Holding YES on the ticket is the owner's confirmation: accept the decision and fill it now.
    const done=await acceptTrade(r.entry.id,signals.get(r.entry.id)?.fingerprint,true);
    const ex=done.execution||done, sig=ex?.receipt?.signature||ex?.signature||ex?.transaction?.signature;
    const failed=ex?.state==="failed" || ex?.error;
    note(`PERPS ${o.operation} ${o.side} ${o.symbol} $${o.size} x ${o.leverage}: ${failed?"failed: "+(ex.error||ex.why||ex.state):sig||ex?.state||done.state}`);
    return {type:"reply",headline:failed?"Not sent":sig?"Sent":"On the pad",
      text:failed?String(ex.error||ex.why||"failed"):`${o.operation==="open"?"Opened":o.operation==="full"?"Closed":"Closed 50% of"} ${o.side} ${o.symbol} from the desk wallet${sig?" · "+sig.slice(0,8):""}`};
  }
  srv.padlink.hardwareAction = async (m, peer) => {
    if (["desk:call_agree","desk:call_fade","desk:call_skip"].includes(m.action)) return callDesk.action(peer,m);
    if (["desk:prediction","desk:outcome","desk:browse"].includes(m.action)) {
      const {predictionTicket,proposePrediction,predictionBrowse}=await import("./pad-prediction-ticket.mjs");
      if(m.action==="desk:browse")return predictionBrowse(peer,m);
      return m.action==="desk:prediction"?predictionTicket(peer,grants()):proposePrediction(peer,m,srv.padlink,grants());
    }
    // BOOKS: the market in hand on every perp and spot venue, against the CoinGecko price (pad-books.mjs).
    if (m.action==="desk:books") {
      const {booksPage}=await import("./pad-books.mjs");
      return booksPage(peer,{symbol:state.market});
    }
    if (["desk:perp","desk:perp_sign","desk:perp_tools","desk:ticket_action"].includes(m.action)) {
      const {padPerpTicket,perpTools,perpCommand,reviewPerp}=await import("./pad-perp-ticket.mjs");
      if((m.venue==="Jupiter Perps" || (m.action==="desk:perp" && !m.venue && !process.env.XORR_PHOENIX_FORK_DIR)) && !peer.sessionState?.venuePublicKey)await srv.padlink.sessionStatus(peer.device);
      if(m.action==="desk:perp")return padPerpTicket(peer,m);
      if(m.action==="desk:perp_tools")return perpTools(peer,m);
      if(m.action==="desk:ticket_action"){
        const {takeCommand}=await import("./pad-market-menu.mjs");
        const context=takeCommand(peer,m);
        if(context.kind==="voice-confirm"){
          if(m.command==="cancel"){
            const h=voiceConfirm.cancel("cancelled");
            const text=h ? `Cancelled. Nothing was sent for ${h.trade.asset}.` : "Nothing was waiting.";
            speakAnswer(text,peer.device);return {type:"reply",text,headline:"Cancelled"};
          }
          const r=await confirmHeld(context.id);
          speakAnswer(r.reply,peer.device);
          // "Confirmed" only after a real send (confirmedHeadline); a ticket still waiting for YES says "On the pad".
          return {type:"reply",text:r.reply,headline:r.headline || (r.ok ? "On the pad" : "Not sent")};
        }
        if(context.kind==="books"){
          const {booksCommand}=await import("./pad-books.mjs");
          if((m.command==="long" || m.command==="short") && !peer.sessionState?.venuePublicKey)await srv.padlink.sessionStatus(peer.device);
          return booksCommand(peer,context,m.command);
        }
        if(context.kind==="predict"){
          const {predictionCommand}=await import("./pad-prediction-ticket.mjs");
          return predictionCommand(peer,context,m.command,srv.padlink,grants(),()=>state.armed && !srv.padlink.killed.has(peer.device));
        }
        return perpCommand(peer,context,m.command,srv.padlink);
      }
      if(m.action==="desk:perp_sign" && peer.perpOrder?.session && peer.perpOrder?.venue==="Jupiter Perps")return sessionPerpSign(peer,m);
      const reviewed=await reviewPerp(peer,m,srv.padlink,()=>state.armed && !srv.padlink.killed.has(peer.device) &&
        !signals.list().some(e=>e.state==="awaiting" && e.expiresAt>Date.now()));
      if(reviewed?.page==="perp_fill" && reviewed.signature)callDesk.filled(m.ticket,reviewed);
      return reviewed;
    }
    if (m.action==="desk:alert_buy" || m.action==="desk:dismiss") {
      const hit=peer.hardwareAlert;
      if (!hit || hit.id!==m.alert || hit.until<Date.now()) throw Error("Alert expired");
      peer.hardwareAlert=null;
      if (m.action==="desk:alert_buy") {
        if (!state.armed || signals.list().some(e=>e.state==="awaiting" && e.expiresAt>Date.now())) throw Error("Desk busy or disarmed");
        const prediction=/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(hit.asset);
        if(prediction){
          const r=await srv.padlink.request("/signals",{kind:"predict",market:hit.asset,side:hit.side || "yes",size:5,source:"pad-predict"});
          if(r.verdict.action==="REJECT")throw Error(r.verdict.why.join(" "));
        }else{
          const r=await onKey(mem,"buy",{market:hit.asset,alertBuy:true},signals,executor);
          if(!r.ok || r.verdict.action==="REJECT")throw Error(r.error || r.verdict.why.join(" "));
        }
      }
      return {type:"hardware",page:""};
    }
    return hardwareAction(m.action,agentDesk,grants(),peer,m);
  };
  srv.padlink.flatten=flatten;
  executor.setPadLink(srv.padlink);
  signals.on('event',e=>{
    if(e.type!=='pad_signer' || !e.ok || !e.automatic)return;
    const text=`Pad policy auto-accepted signing for ${e.signalId}.`;note(text);
    speakReply("Your pad policy auto-accepted this trade.").catch(error=>signals.publish({type:'pad_signer_speech_error',error:error.message}));
  });
  srv.padlink.bind(srv);
  let seenDevices=new Set();
  const abilityEvent=e=>{if(e.type!=='pad_link')return;const next=new Set(e.devices.map(d=>d.device));for(const id of next)if(!seenDevices.has(id)&&abilities().state().morning?.installed)abilities().run('morning').catch(error=>signals.publish({type:'ability_error',error:error.message}));seenDevices=next;};
  signals.on('event',abilityEvent);
  const pulseTimer=setInterval(async()=>{if(!abilities().state().pulse?.installed||!srv.padlink.peers.size)return;try{const price=await CHAIN.price(state.market);livePulse={price,priceAt:new Date().toISOString()};}catch{livePulse={price:null,priceAt:null};}},15000);pulseTimer.unref();
  srv.on('close',()=>{clearInterval(pulseTimer);signals.off('event',abilityEvent);});
  return srv;
}

/** The deck. Every physical key lands here — and so does every UI click, so a
 *  dead switch never blocks a demo. */
function recordScan(result, signals) {
  state.lastScan=result;
  const record={...scanRecord(result),id:randomUUID(),at:result.at};
  state.scanHistory.push(record);state.scanHistory=state.scanHistory.slice(-100);
  note(`SCAN — ${record.summary}`);
  signals.publish(record);
}
/** Live on-chain quantity of a spot token in the wallet that would sign; null when it can't be read. */
async function heldQty(executor, symbol) {
  try {
    const identity = process.env.SOLANA_ADDRESS && executor.mode() === "phone"
      ? { address: process.env.SOLANA_ADDRESS, source: "phone" } : await executor.agentWalletIdentity();
    // USDC is the quote/collateral coin, not a market: the wallet reads it under its own key (devnet or mainnet mint).
    const mint = MARKETS[symbol]?.mint;
    if (!mint && symbol !== "USDC") return null;
    const wallet = await new AgentWallet(executor).read(identity);
    const row = symbol === "USDC" ? wallet.balances.USDC : Object.values(wallet.balances).find((r) => r.mint === mint);
    if (!row) return 0;
    // Native SOL is read as lamports (no token account, so no rawAmount); keep 0.01 SOL for fees and rent.
    if (row.rawAmount == null) return row.symbol === "SOL" ? Math.max(0, Math.floor((Number(row.amount) - 0.01) * 1e9) / 1e9) : Number(row.amount ?? 0);
    return Number(row.rawAmount) / 10 ** row.decimals;
  } catch { return null; }
}

let keyDesk = null; // the AgentDesk createServer made: MIC strategy questions read and hire on it
let keyLongtail = null; // the LongTail agent createServer made: the pad's TAIL key looks once
async function onKey(mem, id, options = {}, signals, executor) {
  // Every key's job lives in pad-keys.mjs (docs/KEYS.md); this desk's state and helpers are handed in.
  const { padKey } = await import("./pad-keys.mjs");
  return padKey({ state, note, recordScan, heldQty, pendingSignal, agentDesk: keyDesk, longtail: keyLongtail ? () => keyLongtail.look({ origin: 'pad' }) : null }, mem, id, options, signals, executor);
}


/**
 * What the pad knew at a past moment.
 *
 * read_events(until=ts) gives the journal up to that instant; replaying it
 * rebuilds the positions it held and the rules it had accepted by then. This
 * is the temporal tier used as a time machine rather than a log — and it is
 * honest about its limits: it reconstructs what the journal recorded, so
 * anything never journalled cannot be recovered.
 */
export async function stateAt(mem, ts) {
  const events = await mem.eventsBetween({ until: ts, limit: 1000 }).catch(() => []);
  const positions = {}, rules = [], fills = [];
  let spent = 0;
  const parse = (v) => (typeof v === "string" ? (() => { try { return JSON.parse(v); } catch { return null; } })() : v);

  for (const e of events) {
    const ev = parse(e.evaluated), ac = parse(e.acted), fw = parse(e.forward);
    if (ac?.action === "RULE_ACCEPTED" && ev?.proposal) rules.push(ev.proposal);
    if (ac?.action !== "FILL" || !ev?.signal) continue;
    const sig = ev.signal, usd = Number(ac.usd) || 0;
    spent += usd;
    const got = Number(fw?.received) || 0;
    const px = got > 0 ? usd / got : 0;
    const cur = positions[sig.symbol] || { qty: 0, avg_entry_usd: 0 };
    if (sig.side === "BUY") {
      const q = px > 0 ? usd / px : 0;
      const newQty = cur.qty + q;
      positions[sig.symbol] = { qty: newQty,
        avg_entry_usd: newQty ? ((cur.qty * cur.avg_entry_usd) + usd) / newQty : px };
    } else {
      const q = px > 0 ? usd / px : cur.qty;
      const newQty = Math.max(0, cur.qty - q);
      if (newQty * (px || 0) < 0.01) delete positions[sig.symbol];
      else positions[sig.symbol] = { qty: newQty, avg_entry_usd: cur.avg_entry_usd };
    }
    fills.push({ ts: e.ts, side: sig.side, symbol: sig.symbol, usd });
  }
  return { at: ts, replayed: events.length, positions, rules, spent, fills: fills.slice(-12) };
}

/** What a wipe cost, tier by tier. */
export function diffStores(before, after) {
  const rows = (s, cat) => (s?.entities?.[cat] || []).map((r) => r.name);
  const cats = [...new Set([...Object.keys(before?.entities || {}), ...Object.keys(after?.entities || {})])];
  const lost = {};
  for (const c of cats) {
    const b = rows(before, c), a = new Set(rows(after, c));
    const gone = b.filter((n) => !a.has(n));
    if (gone.length) lost[c] = gone;
  }
  const refs = Object.keys(before?.references || {}).filter((k) => !(after?.references || {})[k]);
  const states = Object.keys(before?.state || {}).filter((k) => !(after?.state || {})[k]);
  return {
    had: {
      entities: Object.fromEntries(cats.map((c) => [c, rows(before, c).length])),
      references: Object.keys(before?.references || {}).length,
      state: Object.keys(before?.state || {}).length,
      journal: (before?.journal || []).length,
    },
    lost: { entities: lost, references: refs, state: states,
            journal: Math.max(0, (before?.journal || []).length - (after?.journal || []).length) },
  };
}

/**
 * What the pad remembers, in one sentence, said before it is trusted with
 * anything. If it remembers nothing it says exactly that, because an agent
 * that opens by implying it knows you when it does not is the failure this
 * whole product is about.
 */
export async function briefing(mem) {
  const b = await mem.recallBrief().catch(() => null);
  if (!b) return "I cannot reach my memory, so I know nothing. Nothing should be traded on my say-so.";
  if (!b.limits)
    return "I remember nothing — no limits, no positions, no rules. Until you teach me again I will refuse anything but the smallest trade.";
  const bits = [`I remember your limits: $${b.limits.max_trade_usd} a trade, $${b.limits.max_day_usd} a day.`];
  const pos = Object.entries(b.positions || {});
  bits.push(pos.length
    ? `You are holding ${pos.map(([s, p]) => `${Number(p.qty).toFixed(4)} ${s}`).join(" and ")}.`
    : "You are flat.");
  if (b.rules?.length) bits.push(`${b.rules.length} rule${b.rules.length === 1 ? "" : "s"} you taught me ${b.rules.length === 1 ? "is" : "are"} in force.`);
  if (Number.isFinite(b.spent_today) && b.spent_today > 0) bits.push(`$${b.spent_today} has already gone out today.`);
  return bits.join(" ");
}


/**
 * Which verbs each route answers. Used only to turn a wrong-method request into
 * a truthful 405 instead of a 404 that claims the route does not exist.
 */
// Every fixed path the desk serves, with its verbs (exported for the route sweep, test/surface-routes.fork.test.mjs).
export const ROUTE_METHODS = {
  '/classic':['GET'],
  '/backtest':['GET','POST'], '/backtest/history':['GET'], '/backtest/predict':['POST'],
  '/desk/connection':['GET'], '/desk/discover':['POST'], '/desk/profiles':['GET','POST'], '/desk/status':['GET'], '/desk/link':['GET'], '/pad/keymap':['GET','POST'], '/signals':['GET','POST'], '/session-wallet':['GET','POST'], '/agent-wallet':['GET','POST'], '/wallet/mode':['GET','POST'], '/permissions':['GET','POST'], '/events':['GET'],
  '/pad/journal':['GET'], '/pad/perps':['GET'], '/pad/crew':['GET','POST'], '/pad/price-alerts':['GET','POST'], '/pad/abilities':['GET','POST'], '/pad/session':['GET','POST'], '/pad/venue-owner':['GET'], '/pad/venue-owner/return':['POST'], '/pad/perp-ticket':['POST'], '/pad/perp-triggers':['GET','POST'], '/pad/perp-positions':['GET'], '/pad/clear-sign':['POST'], '/pad/options':['GET','POST'], '/pad/pair':['POST'], '/pad/rearm':['POST'], '/pad/debug':['POST'], '/pad/profiles':['GET','POST'], '/pad/profile':['POST'], '/pad/ota-channel':['GET','POST'], '/pad/manifest':['POST'], '/pad/ota':['POST'],
  "/spot/quotes": ["GET"], "/propose": ["POST"], "/route": ["GET"], "/venues": ["GET"],
  "/hedge": ["GET"],
  "/perps/markets": ["GET"], "/perps/quote": ["GET"], "/perps/positions": ["GET"],
  "/perps/open": ["POST"], "/perps/close": ["POST"],
  "/pm/stats": ["GET"], "/pm/resolutions": ["GET"], "/pm/ours": ["GET"],
  "/pm/markets": ["GET"], "/pm/quote": ["GET"], "/pm/positions": ["GET"],
  "/pm/swap": ["POST"], "/pm/create": ["POST"], "/pm/claim": ["POST"],
  "/pad/chart": ["GET"], "/calls": ["GET"],
  "/health": ["GET"], "/pad": ["GET"], "/speak": ["GET"], "/portfolio": ["GET"],
  "/markets": ["GET"], "/memory": ["GET"], "/memory/full": ["GET"], "/log": ["GET"],
  "/briefing": ["GET"], "/reflect": ["GET"], "/pending": ["GET"], "/scan/last": ["GET"], "/scan/history": ["GET"],
  "/memory/contradictions": ["GET"], "/memory/at": ["GET"], "/memory/diff": ["GET"],
  "/padqr": ["GET"], "/scan": ["GET"], "/chains": ["GET"], "/quote": ["GET"],
  "/voice": ["POST"], "/voice/text": ["POST"], "/brain": ["GET"], "/brain/voice": ["POST"], "/brain/text": ["POST"], "/key": ["POST"], "/arm": ["POST"], "/panic": ["POST"],
  "/tick": ["POST"], "/size": ["POST"], "/memory/wipe": ["POST"], "/memory/seed": ["POST"],
  "/memory/decay": ["POST"], "/reflect/accept": ["POST"], "/reflect/reject": ["POST"],
  "/setup": ["GET", "POST"],
  ...GRANT_ROUTES, ...LIVE_ROUTES, ...VENUE_ROUTES, ...AGENT_ROUTES, ...BOOK_ROUTES, ...GUEST_ROUTES, ...STRATEGY_ROUTES, ...LONGTAIL_ROUTES,
  '/chats':['GET','POST'], '/agent/chat':['POST'], '/agent/settings':['GET','POST'], '/agent/models':['GET'], '/agent/voice-test':['POST'], '/agent/keys':['POST'],
};

export async function start() {
  const mem = new Memory();
  await mem.ping();
  // Resolved once, at boot: Memory falls back to ~/.sibyl-memory/memory.db when
  // SIBYL_DB is unset, and nothing downstream could tell which store it got.
  try { state.memoryDb = (await mem.where())?.db || null; } catch { state.memoryDb = null; }
  const brief = await mem.recallBrief();
  // The baton remembers the size, so a restart does not silently reset it.
  if (Number.isFinite(brief.baton?.sizeUsd)) state.sizeUsd = brief.baton.sizeUsd;
  if (brief.limits) {
    // Limits taught before perps had no leverage cap (decide() reads that as 1x, so every perp call was refused) and
    // allowed only the pinned book, so a BTC or ETH call was refused as "not in the allowlist". Add both, once.
    // Every market NEXT/PREV MKT can select (the 50 coins and the xStocks), so BUY/SELL works on each.
    const { KNOB_MARKETS } = await import("./pad-keys.mjs");
    const want = ["SOL", "BTC", "ETH", "JUP", ...KNOB_MARKETS, ...KNOB_MARKETS.map(s => s.split("@")[0])];
    const allow = [...new Set([...(brief.limits.allow || []), ...want])];
    if (brief.limits.max_leverage == null || allow.length !== (brief.limits.allow || []).length) {
      await mem.setReference("risk/limits", { ...brief.limits, max_leverage: brief.limits.max_leverage ?? DEFAULT_LIMITS.max_leverage, allow });
      console.log(`  risk limits: ${brief.limits.max_leverage ?? DEFAULT_LIMITS.max_leverage}x leverage cap, ${allow.length} markets allowed`);
    }
  }
  if (!brief.limits) {
    await mem.setReference("risk/limits", CHAIN_LIMITS);
    console.log(`  seeded risk limits: $${CHAIN_LIMITS.max_trade_usd}/trade, ` +
                `$${CHAIN_LIMITS.max_day_usd}/day, ${CHAIN_LIMITS.allow.length} markets on ${CHAIN.label}`);
  }
  const srv = createServer(mem);
  // Wait for the bind to actually succeed. Returning as soon as listen() is
  // called reported success while the port was owned by someone else, and the
  // desk app then opened a window onto a backend it did not start — which for
  // a trading app means confirming trades against the wrong server.
  await new Promise((resolve, reject) => {
    srv.once("error", (e) => reject(e.code === "EADDRINUSE"
      ? new Error(`port ${PORT} is already in use. Another xorr-pad (or a stale one) is running: stop it, or set PORT to something else.`)
      : e));
    srv.listen(PORT, HOST, () => { srv.removeAllListeners("error"); resolve(); });
  });
  {
    console.log(`xorrpad backend on http://${HOST}:${PORT}  (${CHAIN.label}, quotes only, auth on)`);
    if (GENERATED) {
      console.log(`  no PAD_TOKEN was set, so one was generated for this run:`);
      console.log(`  ${TOKEN}`);
      console.log(`  open  http://localhost:${PORT}/?token=${TOKEN}`);
      console.log(`  set PAD_TOKEN in the environment to keep it stable across restarts.`);
    }
  }
  await assertNeverSigns();
  await srv.padlink.discover();

  // A listener from here on keeps a late socket error from taking the app down.
  srv.on("error", (e) => console.error("[server]", e.message));
  return { srv, mem };
}

// run directly (argv[1] may be relative, so resolve before comparing)
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) start();
