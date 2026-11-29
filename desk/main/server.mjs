import {readPerps} from './perps-cockpit.mjs';
import {PanicFlatten} from './panic-flatten.mjs';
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
import { Agent } from './agent.mjs';
import { Chats } from './chats.mjs';
import { assemblePrompt, proposalSpeech } from './persona.mjs';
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
import { stt, tts, think, parseIntent, pcmToWav, configureVoiceKeys } from "./voice.mjs";
import { DeepgramVoice } from "./voice-deepgram.mjs";
import { scan } from "./scan.mjs";
import { klines, regimeOf } from "./candles.mjs";
import { MARKETS, SYMBOLS, DELISTED, delistReason } from "./markets.mjs";
import { active as activeChain, survey as surveyChains, assertNeverSigns } from "./chains/index.mjs";
import * as pmamm from "./chains/pmamm.mjs";
import * as phoenix from "./chains/phoenix.mjs";
import { keeperStats } from "./pmamm-stats.mjs";
import { keeperCreator,keeperResolutions } from "./keeper-read.mjs";
import { proposeHedges } from "./hedge.mjs";
import { marketHours } from "./xstocks.mjs";
import { route, venues } from "./aggregate.mjs";
import { backtest } from './backtest.mjs';
import {scanRecord, readScan} from './pad-scan.mjs';
import { predictionBacktest } from './prediction-backtest.mjs';
import { History, RESOLUTIONS, HISTORY_SOURCE } from './history.mjs';
import { BOOK } from './strategies.mjs';
import { GrantDesk, GRANT_ROUTES } from './grant-desk.mjs';
import { handleAction, ACTION_HEADERS, chainHeader } from './actions.mjs';
import { route as liveRoute, LIVE_ROUTES } from './markets-live.mjs';
import { route as venueRoute, ROUTES as VENUE_ROUTES } from './venue-routes.mjs';
import { route as agentRoute, ROUTES as AGENT_ROUTES, bindAgentDesk } from './agent-routes.mjs';
import { AgentDesk } from './agent-desk.mjs';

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

/** Open on a tradeable asset from the venue book. */
const DEFAULT_MARKET = process.env.MARKET
  || CHAIN.markets().symbols.find((sym) => sym !== CHAIN.markets().quoteAsset)
  || CHAIN.markets().symbols[0];

/** Seed the gate from the Solana book. */
const CHAIN_LIMITS = {
  ...DEFAULT_LIMITS,
  allow: [...CHAIN.markets().symbols, CHAIN.markets().quoteAsset],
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

export function createServer(mem) {
  const credentials = new Credentials(), agentSettings = new AgentSettings(), chats = new Chats();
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
      const to=Math.floor(Date.now()/3600000)*3600,history=new History();const h=await history.get({symbol:c.market||'SOL',from:to-300*3600,to});
      const daily=await history.get({symbol:'BTC',from:to-202*86400,to,resolution:'1D'});
      const recent=daily.candles.slice(-200),ctx={symbol:c.market||'SOL',regime:regimeOf(h.candles),uptrend:recent.length===200&&recent.at(-1).close>recent.reduce((n,r)=>n+r.close,0)/200};
      const fired=(c.strategy?[c.strategy]:Object.keys(BOOK)).map(name=>{if(!BOOK[name])throw Error('invalid BOOK strategy');return BOOK[name](h.candles,ctx);}).filter(Boolean);
      if(!fired.length)return {signals:[],summary:'No setup in the real completed candles.',source:h.source,warnings:daily.warnings};
      const f=fired[0],proposal=await propose({agent:f.strategy,kind:'perp',side:f.side==='SELL'?'SHORT':'LONG',symbol:c.market||'SOL',sizeUsd:state.sizeUsd,leverage:1,reason:f.rationale},await mem.recallBrief());
      const entry=await signals.create(proposal);state.pending=pendingSignal(signals,entry,proposal);return {signal:entry,source:h.source};
    },speak:speakReply,publish:e=>signals.publish(e),capture:()=>new Profiles(srv.padlink).capture()});}

  const signals = new SignalQueue({
    ttlSeconds:Number(process.env.XORR_SIGNAL_TTL_SECONDS || 60),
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
      const sig = e.proposal.signal, short = `Auto-accepting ${sig.outcomeSide ? `${sig.side.toLowerCase()} ${sig.outcomeSide}` : sig.side.toLowerCase()} ${sig.symbol?.startsWith("pmamm:") ? "outcome" : sig.symbol}, ${e.proposal.verdict.sizeUsd} dollars, ${sig.venue || e.proposal.routing?.best?.venue || ""}.`;
      await speakReply(short);
      note(text);
    },
  });
  const executor = new Executor({mem,signals,guard:signal => srv.padlink.tiltRefusal(signal),isArmed:(id,p) => p?.signal.source==="pad-flatten"?flatten.allows(id,p):state.armed});
  const flatten=new PanicFlatten({signals,executor,propose:async sig=>propose(sig,await mem.recallBrief()),
    killed:device=>srv.padlink.killed.has(device),publish:(device,record)=>{
      for(const p of srv.padlink.peers)if(p.device===device && p.secure && p.verified){p.flatten=record;srv.padlink.send(p,record);}
      signals.publish({...record,device});
    }});
  const agentWallet = new AgentWallet(executor);
  let grantDesk;
  // The Autopilot's alerts, rules, bots and strategy market (agent-desk.mjs): its tools join the grant agent's.
  const agentDesk = bindAgentDesk(new AgentDesk({grants:() => grants(),publish:e => signals.publish(e),speak:text => speakReply(text),isArmed:() => state.armed}));
  const grants = () => {
    if(!grantDesk){grantDesk=new GrantDesk({padlink:srv.padlink,publish:e => signals.publish(e),getKey:n => credentials.get(n),isArmed:() => state.armed});grantDesk.autopilot.extend(agentDesk.extension());}
    return grantDesk;
  };
  signals.onAccepted = e => e.automatic ? executor.execute(e.id) : undefined;
  signals.on('event',e => {
    if (e.type === 'receipt') { state.lastFill = e.receipt; note(`Confirmed ${e.receipt.signature} · ${e.receipt.explorer}`); }
    if (e.type === 'signal' && state.pending?.id === e.signal.id && ['refused','expired','executed','failed'].includes(e.signal.state)) state.pending = null;
  });
  let speechTail=Promise.resolve();
  // Speech out is Chatterbox only (voice.mjs tts); pads get it as ordered 512-byte chunks, the first carrying the text.
  const speakReply = text => {
    const result=speechTail.then(async () => {
      const pcm=await tts(text),stream=randomUUID();
      for(let o=0,seq=0;;o+=512,seq++){const end=o+512>=pcm.length;signals.publish({type:'speech_chunk',text,stream,seq,end,pcm:pcm.subarray(o,o+512).toString('base64'),sampleRate:16000});if(end)break;}
      return pcm;
    });
    speechTail=result.catch(()=>{});return result;
  };
  async function answerAgent(message,{chatId,title='Voice conversation'}={}) {
    const existing=chatId ? chats.get(chatId) : null;
    if(typeof message!=='string' || !message.trim() || message.length>16000)throw Object.assign(new Error('invalid chat message'),{status:400});
    const config=agentSettings.read();
    const chat=existing || chats.create({title,model:config.model,provider:config.provider});
    const agent = new Agent({llm:new LLM(config,{getKey:n => credentials.get(n)}),signals,
      publish:e => signals.publish({...e,chatId:chat.id}),request:async (route,body) => {
        const response=await fetch(`http://127.0.0.1:${srv.address().port}`+route,{
          method:body?'POST':'GET',headers:{authorization:`Bearer ${TOKEN}`,'content-type':'application/json'},
          ...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(60000)});
        const result=await response.json();
        if(!response.ok)throw Object.assign(new Error(result.error || `tool HTTP ${response.status}`),{status:response.status});
        return result;
      }});
    const result=await chats.turn(chat.id,async c => agent.reply({message,messages:c.messages,
      system:assemblePrompt({persona:config.persona,brief:await mem.recallBrief()}),
      onMessage:m => chats.append(c.id,{...m,model:m.model || config.model,provider:m.provider || config.provider})}));
    return {chatId:chat.id,...result};
  }
  async function voiceAnswer(transcript,device) {
    if(!transcript.trim())return "I didn't catch that. Say it again, ser.";
    let answer;
    try {
      answer=await answerAgent(transcript,{chatId:voiceChats.get(device),title:`Voice · ${device}`});
      voiceChats.set(device,answer.chatId);
    } catch(e) {
      // A configuration error is actionable; do not silently substitute another model.
      if(e.message.startsWith('Setup required:'))throw e;
      // Preserve the original voice brain as an explicitly labelled fallback.
      const brief=await mem.recallBrief();
      const fallback=await think(transcript,brief,{},mem,{persona:agentSettings.read().persona});
      signals.publish({type:'voice_fallback',brain:fallback.brain});
      return fallback.text;
    }
    return answer.text;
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

    if (url.pathname === "/voice" && req.method === "POST") {
      const chunks = [];
      let bytes=0;
      for await (const c of req) {bytes+=c.length;if(bytes>384000)return send(413,{error:'voice utterance exceeds 12 seconds'});chunks.push(c);}
      const pcm = Buffer.concat(chunks);
      // A request with no audio in it is not a question.
      if (pcm.length === 0) return send(400, { error: "no audio in the request body" });
      if (url.searchParams.get('fallback') !== 'legacy' && await credentials.get('deepgram')) {
        try {
          const transcript=await deepgram.transcribe(pcm,{onTranscript:t => signals.publish({type:'transcript',device:'desk',...t})});
          const reply=await voiceAnswer(transcript,'desk');
          let speech;
          try{speech=await tts(reply);}catch(e){return send(e.message.startsWith('Setup required:')?503:502,{error:e.message,transcript,reply});}
          res.writeHead(200,{'content-type':'application/octet-stream','x-transcript':encodeURIComponent(transcript),'x-reply':encodeURIComponent(reply),'x-action':'ANSWER'});
          return res.end(speech);
        }catch(e){if(!res.headersSent)return send(e.message.startsWith('Setup required:')?503:502,{error:e.message});res.destroy();return;}
      }
      try {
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
          const quiet = await tts(reply);
          res.writeHead(200, { "content-type": "application/octet-stream",
            "x-transcript": "", "x-reply": encodeURIComponent(reply), "x-action": "UNHEARD" });
          return res.end(quiet);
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
          const out2 = await tts(say);
          res.writeHead(200, { "content-type": "application/octet-stream",
            "x-transcript": encodeURIComponent(transcript), "x-reply": encodeURIComponent(say),
            "x-action": "UNCLEAR" });
          return res.end(out2);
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
        const out = await tts(reply);
        res.writeHead(200, { "content-type": "application/octet-stream",
          "x-transcript": encodeURIComponent(transcript), "x-reply": encodeURIComponent(reply),
          "x-action": verdict ? verdict.action : "ANSWER",
          // "memory" means both language models were unreachable and this came
          // from the store alone. The pad and the desk say so rather than
          // presenting a degraded answer as a normal one.
          ...(brain ? { "x-brain": brain } : {}) });
        return res.end(out);
      } catch (e) {
        console.error("[voice]", e.message);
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
    for (const [table, handler] of [[VENUE_ROUTES, venueRoute], [AGENT_ROUTES, agentRoute]]) {
      if (!Object.hasOwn(table, url.pathname)) continue;
      try { if (await handler(url, send, body)) return; }
      catch (e) { const m = String(e.message || e); return send(e.status || (m.startsWith('Setup required:') ? 503 : 502), { error: m, ...(m.startsWith('Setup required:') ? { status: 'Setup required' } : {}) }); }
    }
    // The agent grant and its Autopilot (programs/xorr-grant, grant-desk.mjs).
    if (url.pathname.startsWith('/grant')) {
      try { if (await grants().route(url, req, body, send)) return; }
      catch (e) {
        const msg = String(e.message || e);
        return send(msg.startsWith('Setup required:') ? 503 : /must|pick|invalid|not in|already|no grant|no open grant|revoke it|one grant per|caps must/.test(msg) ? 400 : 502,
          { error: msg, ...(msg.startsWith('Setup required:') ? { status: 'Setup required' } : {}) });
      }
    }

    try {
      if(url.pathname==='/desk/connection')return send(200,await connectionStatus(srv.padlink.snapshot()));
      if(url.pathname==='/desk/discover'){await srv.padlink.discover();return send(200,srv.padlink.snapshot());}
      if(url.pathname==='/abilities')return send(200,await abilities().list());
      const abilityMatch=url.pathname.match(/^\/abilities\/([a-z]+)(\/run)?$/);
      if(abilityMatch)return send(200,await (abilityMatch[2]?abilities().run(abilityMatch[1]):abilities().install(abilityMatch[1],body)));
      if(url.pathname==='/agent/voice-test'){if(![...srv.padlink.peers].some(p=>p.device))throw Error('Setup required: connect a verified pad for speaker playback');await speakReply('Your pad. Your rules. I am ready when you are.');return send(200,{spoken:true});}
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
      if (url.pathname === '/pad/session') return send(200,req.method==='GET'?await srv.padlink.sessionStatus(url.searchParams.get('device')):await srv.padlink.configureSession(body.device,body.policy));
      if (url.pathname === '/pad/clear-sign') return send(202,await srv.padlink.clearSign(body.device,body));
      if (url.pathname === '/pad/rearm') return send(200,srv.padlink.rearm(body.device));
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
          const answered = action === 'accept'
            ? await signals.accept(id,body.fingerprint)
            : await signals.refuse(id);
          return send(200,action === 'accept' && answered.state === 'accepted'
            ? {...answered,execution:await executor.execute(id)} : answered);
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
          market:body.market,manualConfirmation:["pad-predict","pad-liq-guard"].includes(body.source) || body.reduceOnly===true,
          ...(body.reduceOnly===true?{reduceOnly:true,reducePct:body.reducePct,positionId:body.positionId,venue:body.venue}:{}),outcomeSide:kind==="predict"?side.toLowerCase():undefined,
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
      if (url.pathname === '/backtest/history') return send(200,await new History().get({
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
          try {await speakReply(result.text);}catch(e){result.voiceError=e.message;}
        }
        return send(200,result);
      }
      if (url.pathname === '/agent/settings') {
        if (req.method === 'POST') return send(200,agentSettings.update(body));
        const keys = {};
        for (const name of ['anthropic','openai','deepgram','groq','tailscale']) keys[name] = await credentials.masked(name);
        return send(200,{...agentSettings.read(),keys});
      }
      if (url.pathname === '/agent/keys' && req.method === 'POST') {
        if (!['anthropic','openai','deepgram','groq','tailscale'].includes(body.provider)) return send(400,{error:'invalid provider'});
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

        if (req.method === "GET") {
          const html = await readFile(new URL("../renderer/setup.html", import.meta.url));
          res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
          return res.end(html);
        }
        if (req.method === "POST") {
          if(req.headers.origin && req.headers.origin !== `http://${req.headers.host}`)return send(403,{error:'setup requires the local app origin'});
          const fields = {deepgram:body.deepgram, 'pad-token':body.token};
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
      // closes from the same cached candle feed /pad prices from, so this
      // never touches the chain either, and the newest close is the live
      // price. A dead feed still answers 200 — with no closes and the reason —
      // so the screen can say why instead of freezing on a stale line.
      if (url.pathname === "/pad/chart" && req.method === "GET") {
        const sym = url.searchParams.get("symbol") || state.market;
        const hours = Math.min(Math.max(Number(url.searchParams.get("hours")) || 48, 12), 168);
        try {
          const ref = MARKETS[sym]?.binance;
          if (!ref) throw new Error(`${sym} has no reference feed`);
          const c = await klines(ref, { limit: hours + 1 });
          const closes = c.map((k) => Number(k.close.toPrecision(6)));
          const last = closes[closes.length - 1];
          const dayAgo = closes.length > 24 ? closes[closes.length - 25] : NaN;
          return send(200, {
            symbol: sym, price: last,
            change24h: dayAgo > 0 ? +(((last - dayAgo) / dayAgo) * 100).toFixed(2) : null,
            hi: Math.max(...closes), lo: Math.min(...closes), hours, closes,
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
      if (url.pathname === "/pad" && req.method === "GET") {
        const brief = await mem.recallBrief().catch(() => null);
        const px = await feedPrices([...new Set([state.market,...Object.keys(brief?.positions || {})])]).catch(() => ({}));
        // NYSE hours describe the market behind a tokenized SHARE. A token has no
        // listing and no closing bell, and telling the operator it is "shut on
        // the NYSE" would be describing an exchange this asset was never on.
        const equity = CHAIN.isEquity(state.market);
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
          chainPrice(state.market),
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
          market: state.market,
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
          price: livePrice ?? px[state.market] ?? null,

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
        const limits = body.limits || CHAIN_LIMITS;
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
        if(raw==='autopilot')return send(200,await grants().togglePad());
        if(raw.toLowerCase()==='kill'){grants().autopilot.stop();agentDesk.kill('KILL');}
        const controls = new Set(["dca","grid","momentum","rebalance","yield","risk","market","scan","buy","sell","long","short","yes","no","base","portfolio","fund","kill","mic"]);
        const asSymbol = !controls.has(raw.toLowerCase()) && (SYMBOLS.find((k) => k.toLowerCase() === raw.toLowerCase())
          || Object.keys(DELISTED).find((k) => k.toLowerCase() === raw.toLowerCase()));
        return send(200, await onKey(mem, asSymbol || raw.toLowerCase(), body, signals, executor));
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
  srv.once('close',() => agentDesk.stop());
  attachEvents(srv,signals,TOKEN);
  let padBrief=null;
  const refreshPadBrief=() => mem.recallBrief().then(b => {padBrief=b;}).catch(() => {padBrief=null;});
  refreshPadBrief();const padBriefTimer=setInterval(refreshPadBrief,5000);padBriefTimer.unref();
  srv.once('close',() => clearInterval(padBriefTimer));
  srv.padlink = new PadLink({token:TOKEN,signals,speak:speakReply,voiceInput:async device => {
    if(!(await credentials.get('deepgram')))return null;
    const live=await deepgram.transcribeLive({onTranscript:t => signals.publish({type:'transcript',device,...t})});
    return {write:pcm => live.write(pcm),abort:() => live.abort(),finish:async () => {
      const transcript=await live.finish(),reply=await voiceAnswer(transcript,device);
      // With Chatterbox down the pad still shows the answer, and says why it is silent.
      try{await speakReply(reply);}catch(e){
        signals.publish({type:'speech_error',device,text:reply,error:e.message});
        for(const p of srv.padlink.peers)if(p.device===device && (!p.secure || p.verified))srv.padlink.send(p,{type:'reply',text:`${reply}\n${e.message}`.slice(0,2000)});
      }
    }};
  },status:() => ({...livePulse,armed:state.armed,market:state.market,sizeUsd:state.sizeUsd,remembers:!!padBrief?.limits,
    agent:state.agent,venue:state.pending?.sig?.venue || '',autoAccept:Object.values(permissions.read().autoAccept).some(group => Object.values(group).some(Boolean))})});
  srv.padlink.activeProfile=new Profiles(srv.padlink).read().active;
  agentDesk.padlink=srv.padlink;
  srv.padlink.flatten=flatten;
  executor.setPadLink(srv.padlink);
  signals.on('event',e=>{
    if(e.type!=='pad_signer' || !e.ok || !e.automatic)return;
    const text=`Pad policy auto-accepted signing for ${e.signalId}.`;note(text);
    speakReply(text).catch(error=>signals.publish({type:'pad_signer_speech_error',error:error.message}));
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
    const mint = MARKETS[symbol]?.mint;
    if (!mint) return null;
    const wallet = await new AgentWallet(executor).read(identity);
    const row = Object.values(wallet.balances).find((r) => r.mint === mint);
    return row ? Number(row.rawAmount ?? 0) / 10 ** row.decimals : 0;
  } catch { return null; }
}

async function onKey(mem, id, options = {}, signals, executor) {
  if (!state.armed && ["buy", "sell", "long", "short", "scan", "base"].includes(id))
    return { ok: false, error: "Killed: re-arm on the pad to trade", armed: false };

  const AGENTS = ["dca", "grid", "momentum", "rebalance", "yield", "risk"];

  if (AGENTS.includes(id)) {
    state.agent = id;
    await mem.setState("baton", { agent: id, market: state.market, sizeUsd: state.sizeUsd,
                                  at: new Date().toISOString() });
    note(`baton -> ${id}`);
    return { ok: true, agent: id };
  }

  // Pick which market the buy/sell keys act on. The pad has one knob and a
  // fixed deck, so the market cycles rather than needing a key each.
  if (id === "market" || SYMBOLS.includes(id) || DELISTED[id]) {
    const next = id === "market"
      ? SYMBOLS[(SYMBOLS.indexOf(state.market) + 1) % SYMBOLS.length]
      : id;
    if (!MARKETS[next]) {
      const why = delistReason(next);
      return { ok: false, error: why ? `${next} is delisted — ${why}` : `unknown market '${next}'` };
    }
    state.market = next;
    await mem.setState("baton", { agent: state.agent, market: next, sizeUsd: state.sizeUsd,
                                  at: new Date().toISOString() });
    note(`market -> ${next} (${MARKETS[next].class})`);
    return { ok: true, market: next, class: MARKETS[next].class };
  }

  if (id === "scan") {
    const r = await readScan(scan);
    recordScan(r, signals);
    if (r.signals.length) {
      const top = r.signals[0];
      const brief = await mem.recallBrief();
      const sig = { agent: top.strategy, side: top.side, symbol: top.symbol, manualConfirmation:true,
                    sizeUsd: state.sizeUsd, reason: top.rationale, confidence: top.confidence };
      const proposal = await propose(sig,brief,{price:top.price});
      const {verdict,routing} = proposal;
      state.pending = pendingSignal(signals,await signals.create(proposal),proposal,{market:{prices:Object.fromEntries(r.markets.filter(m=>m.price).map(m=>[m.symbol,m.price]))}});
      note(`${sig.side} ${sig.symbol} $${sig.sizeUsd} -> ${verdict.action} $${verdict.sizeUsd}`);
      return { ok: true, scan: r, signal: proposal.signal, verdict, routing:proposal.routing, awaiting: state.pending ? "yes/no" : null };
    }
    return { ok: true, scan: r, signal: null, verdict: null };
  }

  if (["buy","sell","long","short"].includes(id)) {
    const brief = await mem.recallBrief();
    const selected = options.market || state.market;
    const market = ["long","short"].includes(id) ? {prices:{}} : await getMarket([selected]);
    const sig = { agent: state.agent, side: id.toUpperCase(), symbol: selected,
                  kind:["long","short"].includes(id)?"perp":"spot",leverage:Number(options.leverage ?? 1),slippageBps:Number(options.slippageBps ?? 50),
                  sizeUsd: state.sizeUsd, reason: `${id} pressed on the pad`, confidence: 1 };
    if (id === "sell") {
      // A sell never asks for more than the signing wallet holds on chain: a sell sized past the balance
      // would only fail at the venue. Above the holdings it sells exactly the holdings (a full close).
      const held = await heldQty(executor, selected);
      if (held === 0) return { ok: false, error: `nothing to sell: the wallet holds no ${selected}` };
      if (held != null) {
        sig.maxBaseQty = held;
        const price = market.prices[selected];
        if (price > 0 && held * price < sig.sizeUsd) { // a full close: sell exactly the holdings
          sig.sizeUsd = Math.max(0.01, Math.ceil(held * price * 100) / 100); sig.sellAll = true;
        }
      }
    }
    const proposal = await propose(sig,brief,{price:market.prices[selected]});
    const {verdict,routing} = proposal;
    state.pending = pendingSignal(signals,await signals.create(proposal),proposal,{market});
    // A refusal decided HERE used to leave no trace at all. The journal only
    // ever recorded what the operator rejected by pressing NO — never what the
    // gate itself refused — so the store could not answer "what did you turn
    // down, and which rule did it", and a rule that had just vetoed a trade
    // still looked like it had never fired.
    if (verdict.action === "REJECT")
      await mem.journal({
        evaluated: { signal: sig },
        acted: { action: "REJECT", usd: 0, executed: false,
                 ...(verdict.vetoedBy ? { vetoedBy: verdict.vetoedBy } : {}) },
        forward: { why: verdict.why },
      });
    note(`${id.toUpperCase()} ${selected} $${state.sizeUsd} -> ${verdict.action} $${verdict.sizeUsd}`);
    return { ok: true, signal: proposal.signal, verdict, routing:proposal.routing, awaiting: state.pending ? "yes/no" : null };
  }

  if (id === "yes" || id === "no") {
    const p = state.pending;
    if (!p) return { ok: false, error: "nothing pending" };
    // The kill switch has to stop the HUMAN path too, not just the automated
    // one. Pending is deliberately left intact: re-arm and the same ✓ stands.
    if (id === "yes" && !state.armed) {
      note("YES refused — the pad is disarmed");
      return { ok: false, error: "disarmed — re-arm before trading", armed: false };
    }
    const queued = signals.get(p.id);
    if (!queued || queued.state !== 'awaiting') { state.pending = null; return {ok:false,error:`signal is ${queued?.state || 'unavailable'}`}; }
    state.pending = null;
    const answered = id === 'yes' ? await signals.accept(p.id) : await signals.refuse(p.id);
    if (id === 'yes' && answered.state !== 'accepted') return {ok:false,error:answered.proposal.verdict.why.at(-1),...answered.proposal};
    // The answer is the training signal reflection later learns from.
    await mem.journal({
      evaluated: { signal: p.sig, verdict: p.verdict },
      acted: { action: id === "yes" ? "APPROVED" : "REJECTED", usd: p.verdict.sizeUsd, executed: false },
      forward: { by: "operator", key: id },
    });
    if (id === "no") { note(`rejected ${p.sig.side} ${p.sig.symbol}`); return { ok: true, rejected: true }; }
    if (p.verdict.action !== "EXECUTE") return { ok: false, error: "that signal was not executable" };

    return executor.execute(p.id);
  }

  if (id === "base") return onKey(mem, "scan", {}, signals, executor);   // the white key runs the book
  if (id === "portfolio") return { ok: true, ...(await portfolioSnapshot(mem,executor)) };
  if (id === 'fund') {
    try {return {ok:true,fund:fundRecord(await new AgentWallet(executor).get())};}
    catch(e) {
      if(e.message!==NO_AGENT_WALLET)throw e;
      return {ok:true,portfolio:{message:NO_AGENT_WALLET,rows:[],totalUsd:null}};
    }
  }
  // Stopping voids the decision on the table as well as disarming — the same
  // as POST /panic. A loaded ✓ left behind a kill switch is exactly what bites:
  // the operator stops, walks away, and a later re-arm makes a decision reasoned
  // from stale prices executable again. Trade keys are refused while stopped.
  if (id === "kill")      { state.armed = false; await signals.cancelAll(); state.pending = null; note("KILL"); return { ok: true, armed: false }; }
  // The physical pad's mic key streams straight to POST /voice; the on-screen
  // one records in the browser and does the same. Neither routes through here,
  // and answering {ok:true} made a dead on-screen key look like it had worked.
  if (id === "mic")
    return { ok: false, error: "the mic is not a server-side key — record and POST to /voice" };

  return { ok: false, error: `unknown key '${id}'` };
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
const ROUTE_METHODS = {
  '/classic':['GET'],
  '/backtest':['GET','POST'], '/backtest/history':['GET'], '/backtest/predict':['POST'],
  '/desk/connection':['GET'], '/desk/discover':['POST'], '/desk/profiles':['GET','POST'], '/desk/status':['GET'], '/desk/link':['GET'], '/pad/keymap':['GET','POST'], '/signals':['GET','POST'], '/session-wallet':['GET','POST'], '/agent-wallet':['GET','POST'], '/wallet/mode':['GET','POST'], '/permissions':['GET','POST'], '/events':['GET'],
  '/pad/journal':['GET'], '/pad/perps':['GET'], '/pad/crew':['GET','POST'], '/pad/price-alerts':['GET','POST'], '/pad/abilities':['GET','POST'], '/pad/session':['GET','POST'], '/pad/clear-sign':['POST'], '/pad/options':['GET','POST'], '/pad/pair':['POST'], '/pad/rearm':['POST'], '/pad/profiles':['GET','POST'], '/pad/profile':['POST'], '/pad/ota-channel':['GET','POST'], '/pad/manifest':['POST'], '/pad/ota':['POST'],
  "/spot/quotes": ["GET"], "/propose": ["POST"], "/route": ["GET"], "/venues": ["GET"],
  "/hedge": ["GET"],
  "/perps/markets": ["GET"], "/perps/quote": ["GET"], "/perps/positions": ["GET"],
  "/perps/open": ["POST"], "/perps/close": ["POST"],
  "/pm/stats": ["GET"], "/pm/resolutions": ["GET"], "/pm/ours": ["GET"],
  "/pm/markets": ["GET"], "/pm/quote": ["GET"], "/pm/positions": ["GET"],
  "/pm/swap": ["POST"], "/pm/create": ["POST"], "/pm/claim": ["POST"],
  "/pad/chart": ["GET"],
  "/health": ["GET"], "/pad": ["GET"], "/speak": ["GET"], "/portfolio": ["GET"],
  "/markets": ["GET"], "/memory": ["GET"], "/memory/full": ["GET"], "/log": ["GET"],
  "/briefing": ["GET"], "/reflect": ["GET"], "/pending": ["GET"], "/scan/last": ["GET"], "/scan/history": ["GET"],
  "/memory/contradictions": ["GET"], "/memory/at": ["GET"], "/memory/diff": ["GET"],
  "/padqr": ["GET"], "/scan": ["GET"], "/chains": ["GET"], "/quote": ["GET"],
  "/voice": ["POST"], "/key": ["POST"], "/arm": ["POST"], "/panic": ["POST"],
  "/tick": ["POST"], "/size": ["POST"], "/memory/wipe": ["POST"], "/memory/seed": ["POST"],
  "/memory/decay": ["POST"], "/reflect/accept": ["POST"], "/reflect/reject": ["POST"],
  "/setup": ["GET", "POST"],
  ...GRANT_ROUTES, ...LIVE_ROUTES, ...VENUE_ROUTES, ...AGENT_ROUTES,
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
