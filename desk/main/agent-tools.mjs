/** Tools read, propose or arm; none signs. Acceptance and signing stay on the pad (YES), and every size goes through the
 * remembered limits. set_size changes the desk's default trade size (capped by the remembered per-trade limit). The XOR
 * tools read the long tail (CoinGecko) and put XOR Live's open call on the pad. The Autopilot desk tools (alerts, rules,
 * bots, route_trade) run through POST /autopilot/tool, inside the on-chain grant. Acceptance, signing and policy writes are absent. pad_perp and pad_perp_when put a
 * Jupiter Perps ticket on the pad's screen; only the owner's 3.8 s YES hold makes the pad sign it. The one commitment is
 * hire_strategy: it hires a real listing with its spend capped at the desk's daily strategy cap
 * (strategy-voice.mjs); each signal is then paid by the desk scheduler, and KILL cancels every hire. */
import { validateBacktest } from './backtest.mjs';
import { BOOK } from './strategies.mjs';
const BOOK_NAMES = Object.keys(BOOK).join(', ');
import { TOOLS as AUTOPILOT_TOOLS } from './agent-desk.mjs';
import { validatePrediction } from './prediction-backtest.mjs';
import { tokenOf } from './spot-book.mjs';
import { TRADE_TOOLS, policyWords } from './voice-confirm.mjs';
import { validPolicy } from './autopilot-session.mjs';
import { xorRecord, xorTrending, trendingToken } from './longtail/xorlive.mjs';
const object = (properties={},required=[]) => ({type:'object',properties,required,additionalProperties:false});
const str = {type:'string',minLength:1}, number = {type:'number',exclusiveMinimum:0};
const trade = {kind:{enum:['spot','perp','predict']},market:str,side:{enum:['buy','sell','long','short','yes','no']},size:number,leverage:{type:'number',minimum:1}};
export const TOOLS = [
  {name:'route',description:'Compare real venue quotes. Size is input units for spot, USD collateral for perps, devnet mUSDC for predictions.',parameters:object(trade,['kind','market','side','size'])},
  {name:'propose_trade',description:'Create a signal through the memory and permissions gate; it lands on the pad and the owner holds YES to take it. This is not execution. kind predict here means the devnet pm-AMM markets (pm_markets); for BTC or ETH Up/Down 5- or 15-minute rounds use route_trade with kind prediction.',parameters:object({...trade,reason:str},['kind','market','side','size','reason'])},
  {name:'positions',description:'Read actual wallet balances and remembered positions, Phoenix perps, or devnet pm-AMM shares.',parameters:object({venue:{enum:['spot','phoenix','pmamm']},owner:str},['venue'])},
  {name:'pm_markets',description:'Read live devnet pm-AMM markets.',parameters:object()},
  {name:'pm_stats',description:'Read actual pm-AMM creator transaction statistics.',parameters:object()},
  {name:'backtest',description:'Replay real GeckoTerminal pool history, with labelled Pyth fallback. Default kind=strategy: strategy is a BOOK name ('+BOOK_NAMES+'), "book" for all of them, or "rule" with your own rule; requires venue (phoenix/jupperps/jupiter). Times are unix seconds; resolution is minutes as a string ("60") or "1D". kind=predict requires strike and liquidityUsdc for a counterfactual pm-AMM curve; liquidity is a model input. Fees use current real schedules; funding omissions and slippage are disclosed.',parameters:object({
    kind:{enum:['strategy','predict']},symbol:str,strategy:str,from:{type:'integer'},to:{type:'integer'},
    venue:{enum:['phoenix','jupperps','jupiter']},resolution:{enum:['1','5','15','30','60','120','240','1D']},
    initialCash:number,tradeUsd:number,slippageBps:{type:'number',minimum:0,maximum:1000},
    rule:object({name:str,side:{enum:['long','short']},entry:{type:'array',items:ruleCondition()},exit:{type:'array',items:ruleCondition()},
      stopPct:number,takeProfitPct:number,maxHoldMin:number,requireUptrend:{type:'boolean'}},['name','entry']),
    strike:number,liquidityUsdc:number,lookback:{type:'integer',minimum:2,maximum:500},minEdgePct:{type:'number',minimum:0,maximum:100},
  },['symbol','from','to'])},
  {name:'order_book',description:'Read the live top of book for a perps market (SOL, BTC, ETH, ...) on every Solana venue the desk reads: Imperial and Phoenix order books, and Orca, Raydium CLMM and Meteora DLMM pool prices. Read-only mainnet data. Answer in one or two spoken sentences: each order book\'s bid and ask with its spread in basis points, and which is tighter.',parameters:object({market:str},['market'])},
  {name:'explain_refusal',description:'Return the exact gate rule and reasons for a signal refusal.',parameters:object({signalId:str},['signalId'])},
  {name:'strategies',description:'Read the strategy market: each listing\'s author agent, strategy, asset, USDC price per signal and record (signals sold, earnings). Answer "what strategies are there" in one or two sentences from it.',parameters:object()},
  {name:'my_strategies',description:'The strategies this desk is running: active hires (spent of cap) and running bots.',parameters:object()},
  {name:'pad_wallet',description:'The pad\'s own mainnet wallet: a burner key the pad firmware generated on the device. Returns its address, SOL and USDC balances, whether mainnet signing is on, and what is missing to trade. Say the address in short form (first and last four).',parameters:object()},
  {name:'pad_perp',description:'Put a real Jupiter Perps order on the pad for the owner to review: open a long or short (usd = USDC collateral, $10 minimum; leverage 1-20), or close half or all of a position. This does not trade: the pad signs only if the owner holds YES for 3.8 seconds. Say the ticket\'s summary and tell them to hold YES.',parameters:object({market:{enum:['SOL','ETH','BTC']},side:{enum:['long','short']},usd:number,leverage:{type:'number',minimum:1,maximum:20},operation:{enum:['open','half','full']}},['market','side'])},
  {name:'pad_perp_when',description:'Arm a strategy: when the Jupiter Perps mark for market goes below or above a price, put a long or short ticket on the pad and say so aloud; the owner still holds YES to take it. Give exactly one of below/above. Expires after ttlMin minutes (default 60). KILL on the pad drops it.',parameters:object({market:{enum:['SOL','ETH','BTC']},below:number,above:number,side:{enum:['long','short']},usd:number,leverage:{type:'number',minimum:1,maximum:20},ttlMin:{type:'number',minimum:1,maximum:240}},['market','side','usd'])},
  {name:'pad_strategies',description:'List the price strategies armed on the pad (market, level, side, size, expiry).',parameters:object()},
  {name:'cancel_pad_strategies',description:'Cancel one armed pad strategy by id, or all of them when no id is given.',parameters:object({id:str})},
  {name:'pad_perp_positions',description:'Read the pad wallet\'s open Jupiter Perps positions on mainnet (size, entry, mark, PnL, liquidation).',parameters:object()},
  {name:'hire_strategy',description:'Hire a listed strategy by its author\'s name (e.g. "Momo") or listing id. Spend is capped at the desk\'s daily strategy cap; each delivered signal pays the author in USDC. Say the price per signal and the cap. Spoken, "hire" is often transcribed "higher": "Higher Momo" or "Higher. Momo." means hire Momo.',parameters:object({name:str,maxSpendUsd:number},['name'])},
  {name:'set_size',description:'Change the default trade size in USD for pad and voice trades. Capped by the remembered per-trade limit; say the size it was set to.',parameters:object({usd:number},['usd'])},
  {name:'xor_status',description:"What XOR is watching on Solana's long tail: XOR Live (the hosted agent on CoinGecko's REST and live trade stream) with its last scan, the pools it listens to and their last minute of buyers vs sellers, its last decisions with reasons, its open call and positions; plus the desk's own scan and the calls on the pad. Answer from xorLiveNow first. Data by CoinGecko. Spoken, XOR is often transcribed 'X or', 'ex or' or 'side or' ('What side or looking at?' is 'What's XOR looking at?').",parameters:object()},
  {name:'xor_look',description:"Have XOR read the long tail now: CoinGecko trending and new Solana pools, the screen, deep reads, then one small call or a pass. A call lands on the pad; the owner holds YES to take it.",parameters:object()},
  {name:'take_xor_call',description:"Put XOR Live's open call (from CoinGecko's live trades) on the pad now. It does not trade: the owner holds YES.",parameters:object()},
  {name:'send_to_badge',description:"Send a spot trade to the owner's Solana Breakpoint badge, through XOR Live: the badge shows the ticket, the owner presses SELECT there, and the XORR badge server's built-in wallet signs and sends it (up to its per-trade cap, $25 by default; a server set to Solana Pay shows a QR for the phone wallet instead). It does not trade by itself. Give a symbol (SOL, BONK, TSLAx...) or a mint, a side and whole dollars 1-100.",parameters:object({side:{enum:['buy','sell']},symbol:str,mint:str,usd:{type:'integer',minimum:1,maximum:100}},['side','usd'])},
  {name:'xor_record',description:"XOR's graded record from XOR Live: calls graded, wins, losses, total P&L % and the last calls with how long ago. Answer \"how has XOR been doing?\" from these real numbers in one or two sentences. Data by CoinGecko.",parameters:object()},
  {name:'trending',description:"CoinGecko's trending Solana pools right now (1 h, read through XOR Live): symbol, price, 24 h change, 24 h volume, liquidity and mint. Answer \"what's trending?\" by naming the top three or four with their 24 h change, in plain words. Data by CoinGecko.",parameters:object()},
  {name:'buy_trending',description:"Buy a token from the trending list (the trending tool) by its symbol or mint: the desk pins that exact mint and routes a Jupiter spot buy through route_trade, a pad-signed proposal checked against the grant's caps. It does not execute by itself: the owner holds YES on the pad. It needs an open grant: with none (mainnet today) route_trade refuses it; say so, nothing reaches the pad.",parameters:object({symbol:str,mint:str,usd:{type:'number',exclusiveMinimum:0,maximum:1000}},['usd'])},
  {name:'set_confirm_over',description:'Set the spoken-confirm threshold: any trade the voice agent would send above this many dollars (exposure: stake times leverage) waits for the owner to say yes or press Confirm on the pad. "Confirm anything over ten dollars" is 10; 0 confirms every trade. Kept with the desk settings. Say the new threshold.',parameters:object({usd:{type:'number',minimum:0,maximum:100000}},['usd'])},
  {name:'turn_on_backtest',description:'Turn on the strategy from the last backtest in this conversation ("turn it on", "run that live", "start it"): the same book strategy on the same symbol\'s hourly candles, as a running bot through attach_strategy and start_bot, trading inside the on-chain grant\'s caps. market: the grant token the bot trades when the backtested symbol is not in the grant. usd: size per trade (default the backtest\'s trade size when it was set, else the desk size). Say what it started, or what it needs.',parameters:object({market:str,usd:{type:'number',exclusiveMinimum:0,maximum:1000}})},
  {name:'autopilot_session',description:'The session Autopilot (autopilot-session.mjs): Claude trades the desk\'s open signals (bots, rules, strategy calls) by itself with the desk\'s session wallet, no pad YES per trade, inside the owner\'s policy; KILL stops it. action status: what it is doing ("what is autopilot doing": running or not, its limits, today\'s spend, recent decisions; only a recent decision "filled" with a signature is a trade). start: turn it on, with any limits given set first ("turn on autopilot with five dollars a trade, twenty a day, SOL only" = perTradeUsd 5, dailyUsd 20, markets ["SOL"]); it always waits for the owner\'s yes. stop: off at once ("stop autopilot"). set_policy: change limits; a lower limit applies at once, a higher one waits for the owner\'s yes. Limits: perTradeUsd 1-1000, dailyUsd 1-10000 and at least perTradeUsd, markets = assets it may trade, venues (meteora, jupiter), maxLeverage 1-20, cooldownSec 0-86400 between trades. Omitted limits stay as they are. Say what came back, including every "Setup required" step.',parameters:object({action:{enum:['status','start','stop','set_policy']},
    perTradeUsd:{type:'number',minimum:1,maximum:1000},dailyUsd:{type:'number',minimum:1,maximum:10000},
    markets:{type:'array',items:{type:'string',minLength:1,maxLength:60},minItems:1,maxItems:50},venues:{type:'array',items:{type:'string',minLength:1,maxLength:60},minItems:1,maxItems:50},
    maxLeverage:{type:'number',minimum:1,maximum:20},cooldownSec:{type:'number',minimum:0,maximum:86400}},['action'])},
];
// The Autopilot desk's tools (agent-desk.mjs), minus the ones the voice agent already has under its own name.
const AUTOPILOT = ['set_alert','list_alerts','cancel_alert','add_rule','list_rules','cancel_rule','attach_strategy','start_bot','stop_bot','list_bots','route_trade'];
for (const t of AUTOPILOT_TOOLS) if (AUTOPILOT.includes(t.name)) TOOLS.push(t);

function ruleCondition() {
  const value={anyOf:[{type:'number'},object({indicator:{enum:['close','sma','ema','rsi','returnPct','relativeVolume']},period:{type:'integer',minimum:2,maximum:500}},['indicator'])]};
  return object({left:value,op:{enum:['lt','lte','gt','gte']},right:value},['left','op','right']);
}
export function validateTool(name,args) {
  const tool = TOOLS.find(t => t.name === name);
  if (!tool) throw new Error('unknown agent tool');
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('invalid tool arguments');
  const {properties,required} = tool.parameters;
  for (const key of required) if (!(key in args)) throw new Error(`tool requires ${key}`);
  for (let [key,value] of Object.entries(args)) {
    const p = properties[key];
    // Models often send an enum's number as a number ("resolution": 60 for "60"): take it when it names an allowed value.
    if (p?.enum && typeof value === 'number' && p.enum.includes(String(value))) { value = String(value); args[key] = value; }
    if (!p) throw new Error(`unknown tool argument ${key}; allowed: ${Object.keys(properties).join(', ')}`);
    if (p.enum && !p.enum.includes(value)) throw new Error(`invalid tool argument ${key}: use one of ${p.enum.map(v => JSON.stringify(v)).join(', ')}`);
    if (!p || (p.enum && !p.enum.includes(value)) ||
      (p.type === 'string' && (typeof value !== 'string' || !value.trim() || value.length > 1024)) ||
      (['number','integer'].includes(p.type) && (!Number.isFinite(value) || (p.type === 'integer' && !Number.isInteger(value)))) ||
      (p.type === 'object' && (!value || typeof value !== 'object' || Array.isArray(value))) ||
      (p.maximum != null && value > p.maximum) || (p.minimum != null && value < p.minimum) || (p.exclusiveMinimum != null && value <= p.exclusiveMinimum)) throw new Error(`invalid tool argument ${key}`);
  }
  if(name==='send_to_badge'&&!args.symbol&&!args.mint)throw new Error('send_to_badge needs a symbol or a mint');
  if(name==='buy_trending'&&!args.symbol&&!args.mint)throw new Error('buy_trending needs a symbol or a mint from the trending list');
  if(name==='backtest') {
    // A rule with no strategy named is a rule backtest.
    if(args.rule && args.strategy===undefined && args.kind!=='predict') args.strategy='rule';
    const {kind,...input}=args;
    if(kind==='predict')validatePrediction(input);else validateBacktest(input);
  }
  return tool;
}
/** Run one tool. A trade over the owner's confirm threshold is held by ctx.confirm (voice-confirm.mjs) and runs later,
 * unchanged, only on their yes; everything else runs as before. */
export async function executeTool(name,args,ctx) {
  validateTool(name,args);
  if (name === 'autopilot_session') return autopilotSession(args,ctx);
  if (name === 'buy_trending') {
    // Resolve the token before anything is held, so the owner confirms the exact mint and a live price.
    const token = await trendingToken(args.mint || args.symbol);
    const routed = {asset:assetTicker(token.symbol),side:'buy',usd:args.usd,kind:'spot',mint:token.mint};
    const run = async () => ({...(await ctx.request('/autopilot/tool',{name:'route_trade',arguments:routed})),token:{symbol:token.symbol,mint:token.mint,priceUsd:token.priceUsd}});
    if (ctx.confirm) { const held = await ctx.confirm.hold(name,{...args,symbol:token.symbol,mint:token.mint},run,{device:ctx.device,priceUsd:token.priceUsd}); if (held) return held; }
    return run();
  }
  if (ctx.confirm && TRADE_TOOLS.includes(name)) {
    const held = await ctx.confirm.hold(name,args,() => runTool(name,args,ctx),{device:ctx.device});
    if (held) return held;
  }
  return runTool(name,args,ctx);
}
/** The policy fields the voice tool may set (autopilot-session.mjs DEFAULT_POLICY, minus the scheduler's tickSec). */
export const AUTOPILOT_POLICY_FIELDS = Object.freeze(['perTradeUsd','dailyUsd','markets','venues','maxLeverage','cooldownSec']);
/** Which limits a new policy loosens: more per trade or per day, more leverage, a shorter cooldown, a new market or venue. */
export function policyRaises(cur,next) {
  const has = (list,x) => list.some(y => String(y).toUpperCase() === String(x).toUpperCase());
  return [next.perTradeUsd > cur.perTradeUsd && 'perTradeUsd',next.dailyUsd > cur.dailyUsd && 'dailyUsd',next.maxLeverage > cur.maxLeverage && 'maxLeverage',
    next.cooldownSec < cur.cooldownSec && 'cooldownSec',next.markets.some(m => !has(cur.markets,m)) && 'markets',next.venues.some(v => !has(cur.venues,v)) && 'venues'].filter(Boolean);
}
/** positions venue=spot: the wallet's holdings from GET /portfolio. The snapshot also carries the memory brief (whose
 * allowlist can be the whole chain catalog) and the market list, about 240k characters on Dec 16, which agent.mjs drops
 * as "tool result too large", so "what am I holding?" got no spot answer. The model already reads the brief in its prompt. */
export function spotHoldings(p) {
  if (!p || typeof p !== 'object') return p;
  const balances = Object.values(p.balances || p.wallet?.balances || {}).filter(r => r && typeof r === 'object')
    .sort((a,b) => (b.usd ?? -1)-(a.usd ?? -1) || (b.amount ?? 0)-(a.amount ?? 0)).slice(0,20)
    .map(({symbol,mint,amount,usd,priceUsd}) => ({symbol,mint,amount,usd:usd ?? null,priceUsd:priceUsd ?? null}));
  const m = p.memory && typeof p.memory === 'object' ? p.memory : {};
  return {address:p.portfolio?.address ?? p.chain?.address ?? null,cluster:p.portfolio?.cluster ?? p.chain?.cluster ?? null,
    totalUsd:p.portfolio?.totalUsd ?? p.totalUsd ?? null,valuation:p.portfolio?.valuation ?? null,partial:p.portfolio?.partial ?? null,
    balances,remembered:{positions:m.positions ?? null,spentToday:m.spent_today ?? null},
    ...(p.setupRequired ? {setupRequired:true,message:p.message} : {}),
    ...(p.note ? {note:p.note} : {})};   // e.g. the web pad's "This web pad has no wallet…" (hosted-pad.mjs NO_WALLET)
}
/** What the voice agent needs from GET /autopilot/session: state, limits, today, and the last few decisions. */
export function sessionBrief(s) {
  return {running:!!s.running,killed:s.killed || null,model:s.model,policy:s.policy,today:s.today,lastTradeAt:s.lastTradeAt || null,openSignals:(s.open || []).length,
    recent:(s.recent || []).slice(0,6).map(r => ({at:r.at,decision:r.decision,asset:r.asset,side:r.side,usd:r.usd,venue:r.venue,why:r.why || r.reason,signature:r.signature,cluster:r.cluster,ticks:r.ticks}))};
}
/** autopilot_session: status and stop run at once; start, and any change that loosens a limit, are held for the owner's
 * yes (voice-confirm.mjs holdAction), like a trade over the threshold. The module's own validPolicy() checks every limit
 * against its caps before anything is held, and its start() reports each missing step as "Setup required: …". */
async function autopilotSession(args,{request,confirm,device}) {
  const {action} = args;
  if (action === 'stop') return {...sessionBrief(await request('/autopilot/session/stop',{})),stopped:true};
  const now = await request('/autopilot/session');
  if (action === 'status') return sessionBrief(now);
  const patch = {};
  for (const k of AUTOPILOT_POLICY_FIELDS) if (args[k] !== undefined)
    patch[k] = k === 'markets' ? [].concat(args[k]).map(m => String(m).trim().toUpperCase()) : k === 'venues' ? [].concat(args[k]).map(v => String(v).trim().toLowerCase()) : args[k];
  if (action === 'set_policy' && !Object.keys(patch).length) throw new Error(`set_policy needs at least one limit: ${AUTOPILOT_POLICY_FIELDS.join(', ')}`);
  const next = validPolicy(patch,now.policy), raises = policyRaises(now.policy,next), start = action === 'start';
  const setPolicy = async () => Object.keys(patch).length ? request('/autopilot/session/policy',patch) : now;
  // A lower limit only narrows what it may do: it applies at once (and on a running Autopilot, start changes nothing else).
  if (!raises.length && (!start || now.running)) {
    const s = await setPolicy();
    return {...sessionBrief(s),updated:Object.keys(patch).length > 0,say:`${s.running ? 'Autopilot is running' : 'Autopilot is off'}; its limits are ${policyWords(s.policy)}.`};
  }
  if (!confirm) throw new Error(`${start ? 'Starting the Autopilot' : 'Raising an Autopilot limit'} needs the owner's spoken yes: hold MIC on the pad and ask there, or use the desk's Autopilot page`);
  const run = async () => {
    let saved = false;
    try {
      const s = await setPolicy(); saved = Object.keys(patch).length > 0;
      if (!start) return {...sessionBrief(s),updated:true,say:`Done. Autopilot's limits are now ${policyWords(s.policy)}.`};
      const on = await request('/autopilot/session/start',{});
      return {...sessionBrief(on),started:true,say:`Autopilot is on: ${policyWords(on.policy)}. It trades open signals by itself with the session wallet, and KILL stops it.`};
    } catch (e) { return {error:e.message,started:false,policySaved:saved}; }
  };
  const said = start ? `That starts Autopilot trading by itself with the session wallet: ${policyWords(next)}.` : `That raises Autopilot's limits to ${policyWords(next)}.`;
  return confirm.holdAction('autopilot_session',args,run,{device,say:`${said} Say yes, or press Confirm on the pad.`,
    headline:start ? 'Start Autopilot?' : 'Raise Autopilot limits?',venue:'Autopilot',cancelLine:'Cancelled. Autopilot is unchanged.',
    trade:{asset:'Autopilot',side:start ? 'start' : 'raise',usd:next.perTradeUsd,leverage:next.maxLeverage,exposureUsd:next.dailyUsd,kind:'autopilot'},
    rows:[['Limits',`$${next.perTradeUsd} a trade, $${next.dailyUsd}/day`.slice(0,24)],['Markets',next.markets.join(' ').slice(0,24)],['Expires','60 s']]});
}
/** A ticker route_trade accepts (A-Z, 0-9, dot; 16 at most) for a trending token whose symbol may not be one. */
export const assetTicker = sym => String(sym || '').toUpperCase().replace(/[^A-Z0-9.]/g,'').slice(0,16) || 'TOKEN';

/** The last backtest in this conversation that came back without an error: its arguments and its result. */
export function lastBacktest(transcript=[]) {
  for (let i=transcript.length-1;i>=0;i--) {
    for (const call of [...(transcript[i].toolCalls || [])].reverse()) {
      if (call.name !== 'backtest') continue;
      const out = transcript.find(m => m.role === 'tool' && m.toolCallId === call.id);
      let result=null; try { result = JSON.parse(out?.content ?? 'null'); } catch {}
      if (!result || result.error) continue;
      return {args:call.arguments,result};
    }
  }
  return null;
}
const PRICE_ASSETS = ['SOL','BTC','ETH'];
/** "Turn it on": the last backtest's book strategy as a running bot (agent-desk attach_strategy + start_bot). */
export async function turnOnBacktest(args,{request,transcript}) {
  const last = lastBacktest(transcript);
  if (!last) return {started:false,needs:'No backtest in this conversation yet. Ask for one first, for example "backtest SOL volume thrust on Jupiter", then say "turn it on".'};
  const bt = last.args, symbol = String(bt.symbol || '').toUpperCase();
  if (bt.kind === 'predict') return {started:false,needs:'That was a prediction-market backtest; only a book strategy backtest can run live as a bot.'};
  if (!BOOK[bt.strategy]) return {started:false,needs:bt.strategy === 'rule'
    ? 'A custom-rule backtest cannot run live yet: only the book strategies run as bots. Backtest one of '+BOOK_NAMES+' and say "turn it on".'
    : 'That backtest ran the whole book; say which strategy to run, for example "turn on volume thrust".'};
  if (!PRICE_ASSETS.includes(symbol)) return {started:false,needs:`Book strategies run live on SOL, BTC or ETH hourly candles; that backtest was on ${symbol}.`};
  let usd = args.usd ?? bt.tradeUsd;
  if (!(usd > 0)) usd = Number((await request('/pad').catch(() => ({}))).sizeUsd);
  if (!(usd > 0)) return {started:false,needs:'Say a size per trade, for example "turn it on with ten dollars".'};
  const bot = `${bt.strategy}-${symbol}`.replace(/[^\w-]/g,'').slice(0,24), market = args.market || symbol;
  const tool = (name,a) => request('/autopilot/tool',{name,arguments:a});
  let attached;
  try { attached = await tool('attach_strategy',{bot,strategy:`book:${bt.strategy}`,venue:'meteora',market,usd,signalAsset:symbol}); }
  catch (e) { return {started:false,error:e.message,needs:/grant/i.test(e.message) ? `${market} is not a market in your grant. Say which grant token the bot should trade, or sign a grant that includes ${market}.` : null}; }
  const started = await tool('start_bot',{bot});
  return {started:!!started.bot?.running,bot:started.bot,attached:attached.bot,scheduler:started.scheduler,
    from:{symbol,strategy:bt.strategy,venue:bt.venue || null,resolution:bt.resolution || null,from:bt.from,to:bt.to,tradeUsd:bt.tradeUsd ?? null},
    say:`Started ${bt.strategy.replace(/_/g,' ')} on ${symbol} as bot ${bot}: it reads ${symbol} hourly candles like the backtest and trades $${usd} of ${attached.bot?.market || market} inside your grant. KILL stops it.`};
}

async function runTool(name,args,{request,signals,transcript}) {
  const query = data => new URLSearchParams(data).toString();
  if (name === 'route') return request('/route?'+query(args));
  if (name === 'set_size') return request('/size',{usd:args.usd});
  if (name === 'xor_status') {
    const s = await request('/longtail');
    // XOR Live is the hosted agent on CoinGecko's live trade stream; the desk's own scan can be off while it runs.
    const xorLive = await request('/longtail/xor/live').catch(e => ({error:e.message}));
    return {xorLiveNow:xorLive,deskScanEnabled:s.enabled,capUsd:s.capUsd,plan:s.plan,attribution:s.attribution,xorLive:s.xorLive,
      last:s.last && {at:s.last.at,discovered:s.last.discovered,passed:s.last.passed,survivors:(s.last.callable||[]).map(c=>c.ticker),pick:s.last.pick},
      calls:(s.calls||[]).slice(0,3).map(c=>({symbol:c.symbol,state:c.state,usd:c.usd,xorLive:c.xorLive||null,signature:c.signature||null}))};
  }
  if (name === 'xor_look') return request('/longtail/look',{});
  if (name === 'take_xor_call') return request('/longtail/xor',{});
  if (name === 'send_to_badge') return sendToBadge(args);
  if (name === 'xor_record') return xorRecord();
  if (name === 'trending') return xorTrending();
  if (name === 'set_confirm_over') {
    const s = await request('/agent/settings',{confirmOverUsd:args.usd});
    return {confirmOverUsd:s.confirmOverUsd,say:s.confirmOverUsd === 0 ? 'Every trade now waits for your yes.' : `Trades over $${s.confirmOverUsd} now wait for your yes.`};
  }
  if (name === 'turn_on_backtest') return turnOnBacktest(args,{request,transcript});
  if (name === 'route_trade') {
    const out = await request('/autopilot/tool',{name,arguments:args}), p = out?.proposal;
    if (p?.status !== 'refused' || !/^no open grant/.test(p.reason || '')) return out;
    // No grant is open (none is on mainnet yet), so route_trade refuses. The owner's spot or perp ask still reaches the
    // pad: a spot buy/sell through the memory and permissions gate (propose_trade's signal), a SOL/ETH/BTC long or short
    // as a pad perp ticket. Either way the owner holds YES on the pad; the result says which path it took and why.
    const asset = String(args.asset).trim().toUpperCase(), ctx = {request,signals,transcript};
    const spot = (!args.kind || args.kind === 'spot') && ['buy','sell'].includes(args.side) && !(args.leverage > 1) && !args.minutes && !args.mint;
    if (spot) return {...await runTool('propose_trade',{kind:'spot',market:asset,side:args.side,size:args.usd,reason:`asked for by voice: ${args.side} $${args.usd} of ${asset}`},ctx),
      via:'propose_trade',routeRefused:p.reason};
    const perp = (args.kind === 'perp' || args.leverage > 1 || ['long','short'].includes(args.side)) && ['long','short'].includes(args.side) && ['SOL','ETH','BTC'].includes(asset) && !args.minutes;
    if (perp) return {...await runTool('pad_perp',{market:asset,side:args.side,usd:args.usd,...(args.leverage ? {leverage:args.leverage} : {})},ctx),
      via:'pad_perp',routeRefused:p.reason};
    return out;
  }
  if (AUTOPILOT.includes(name)) return request('/autopilot/tool',{name,arguments:args});
  if (name === 'order_book') return request('/books/compare?'+query({market:String(args.market).toUpperCase()}));
  if (name === 'propose_trade') {
    // The desk's full proposal carries the market snapshot it was judged on; the agent needs the decision.
    let r = await request('/signals',{...args,source:'agent-proposal'});
    // The remembered allowlist is the chain catalog spelled the catalog's way ("Bonk"), and the gate compares exactly, so
    // a spoken "BONK" was refused (VOICE audit, Dec 16). Resolve the spot symbol the way `route` does and propose once more,
    // only when the two differ in case alone; the gate and the pad's YES still decide.
    if ((args.kind ?? 'spot') === 'spot' && r?.verdict?.ruleId === 'memory.allowlist' && typeof args.market === 'string') {
      const q = await request('/route?'+query({kind:'spot',market:args.market,side:args.side,size:args.size})).catch(() => null);
      if (typeof q?.market === 'string' && q.market !== args.market && q.market.toLowerCase() === args.market.toLowerCase())
        r = await request('/signals',{...args,market:q.market,source:'agent-proposal'});
    }
    const best = r.routing?.best;
    return {signalId:r.signalId,signalState:r.signalState,awaitingPadYes:['proposed','awaiting'].includes(r.signalState),
      signal:r.signal && {kind:r.signal.kind,side:r.signal.side,symbol:r.signal.symbol,sizeUsd:r.signal.sizeUsd,leverage:r.signal.leverage},
      // A refusal's reason can spell out the whole 7,556-symbol allowlist (112 KB), which hid it from the model as
      // "tool result too large"; the reason is cut, the gate's decision is not.
      verdict:r.verdict && {action:r.verdict.action,sizeUsd:r.verdict.sizeUsd,ruleId:r.verdict.ruleId,
        why:Array.isArray(r.verdict.why) ? r.verdict.why.map(w => typeof w === 'string' && w.length > 400 ? `${w.slice(0,300)}… (${w.length} characters)` : w) : r.verdict.why},
      routing:r.routing ? {best:best && {venue:best.venue,status:best.status,price:best.price,fees:best.fees,network:best.network}} : null};
  }
  if (name === 'positions') {
    if (args.venue === 'spot') return spotHoldings(await request('/portfolio'));
    return request(args.venue === 'phoenix' ? '/perps/positions?'+query(args.owner?{authority:args.owner}:{}) : '/pm/positions?'+query(args.owner?{owner:args.owner}:{}));
  }
  if (name === 'pm_markets') return request('/pm/markets');
  if (name === 'strategies') return request('/autopilot/strategies');
  if (name === 'my_strategies') return request('/autopilot/strategies/mine');
  if (name === 'hire_strategy') return request('/autopilot/strategies/hire',args);
  if (name === 'pad_wallet') return request('/pad/venue-owner');
  if (name === 'pad_perp') return request('/pad/perp-ticket',args);
  if (name === 'pad_perp_when') return request('/pad/perp-triggers',args);
  if (name === 'pad_strategies') return request('/pad/perp-triggers');
  if (name === 'cancel_pad_strategies') return request('/pad/perp-triggers',{cancel:args.id || 'all'});
  if (name === 'pad_perp_positions') return request('/pad/perp-positions');
  if (name === 'pm_stats') return request('/pm/stats');
  if (name === 'backtest') {
    const {kind,...input}=args;
    return request(kind==='predict'?'/backtest/predict':'/backtest',input);
  }
  const signal = signals.get(args.signalId);
  if (!signal) throw new Error('signal not found');
  return {signalId:signal.id,state:signal.state,ruleId:signal.ruleId || signal.proposal.verdict.ruleId,
    why:signal.proposal.verdict.why,verdict:signal.proposal.verdict};
}

/** Pad -> badge: POST the trade to XOR Live's handoff queue; the badge reads it and the owner signs there. */
export async function sendToBadge({side,symbol,mint,usd},{env=process.env}={}) {
  const url=String(env.XOR_LIVE_URL||'').replace(/[/]+$/,''),token=env.XOR_FILL_TOKEN||'';
  if(!url||!token)throw new Error('Setup required: XOR_LIVE_URL and XOR_FILL_TOKEN');
  let t;
  try { t=tokenOf(mint||symbol); }
  catch (e) {
    // Not in the desk's catalog: a token CoinGecko lists as trending right now (XOR Live) is sent by its exact mint.
    const hit=await trendingToken(mint||symbol,{env}).catch(() => null);
    if(!hit)throw e;
    t={symbol:assetTicker(hit.symbol),mint:hit.mint,assetClass:'crypto'};
  }
  const sym=t.assetClass==='equity'?t.symbol:String(t.symbol).toUpperCase();
  const r=await fetch(`${url}/api/handoff`,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},
    body:JSON.stringify({side,sym,mint:t.mint,usd,note:'from the xorrpad'}),signal:AbortSignal.timeout(10000)});
  const j=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(`XOR Live refused the handoff: ${j.error||`HTTP ${r.status}`}`);
  return {sent:true,id:j.id,side,symbol:sym,mint:t.mint,usd,
    say:`Sent to your badge: ${side} $${usd} of ${sym}. Press SELECT on the badge to sign.`};
}
