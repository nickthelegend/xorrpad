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
  {name:'hire_strategy',description:'Hire a listed strategy by its author\'s name (e.g. "Momo") or listing id. Spend is capped at the desk\'s daily strategy cap; each delivered signal pays the author in USDC. Say the price per signal and the cap.',parameters:object({name:str,maxSpendUsd:number},['name'])},
  {name:'set_size',description:'Change the default trade size in USD for pad and voice trades. Capped by the remembered per-trade limit; say the size it was set to.',parameters:object({usd:number},['usd'])},
  {name:'xor_status',description:"What XOR is watching on Solana's long tail: XOR Live (the hosted agent on CoinGecko's REST and live trade stream) with its last scan, the pools it listens to and their last minute of buyers vs sellers, its last decisions with reasons, its open call and positions; plus the desk's own scan and the calls on the pad. Answer from xorLiveNow first. Data by CoinGecko.",parameters:object()},
  {name:'xor_look',description:"Have XOR read the long tail now: CoinGecko trending and new Solana pools, the screen, deep reads, then one small call or a pass. A call lands on the pad; the owner holds YES to take it.",parameters:object()},
  {name:'take_xor_call',description:"Put XOR Live's open call (from CoinGecko's live trades) on the pad now. It does not trade: the owner holds YES.",parameters:object()},
  {name:'send_to_badge',description:"Send a spot trade to the owner's Solana Breakpoint badge, through XOR Live: the badge shows the ticket and a Solana Pay QR, and the owner presses SELECT there and approves in their phone wallet. It does not trade by itself. Give a symbol (SOL, BONK, TSLAx...) or a mint, a side and whole dollars 1-100.",parameters:object({side:{enum:['buy','sell']},symbol:str,mint:str,usd:{type:'integer',minimum:1,maximum:100}},['side','usd'])},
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
  if(name==='backtest') {
    // A rule with no strategy named is a rule backtest.
    if(args.rule && args.strategy===undefined && args.kind!=='predict') args.strategy='rule';
    const {kind,...input}=args;
    if(kind==='predict')validatePrediction(input);else validateBacktest(input);
  }
  return tool;
}
export async function executeTool(name,args,{request,signals}) {
  validateTool(name,args);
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
  if (AUTOPILOT.includes(name)) return request('/autopilot/tool',{name,arguments:args});
  if (name === 'order_book') return request('/books/compare?'+query({market:String(args.market).toUpperCase()}));
  if (name === 'propose_trade') {
    // The desk's full proposal carries the market snapshot it was judged on; the agent needs the decision.
    const r = await request('/signals',{...args,source:'agent-proposal'});
    const best = r.routing?.best;
    return {signalId:r.signalId,signalState:r.signalState,awaitingPadYes:['proposed','awaiting'].includes(r.signalState),
      signal:r.signal && {kind:r.signal.kind,side:r.signal.side,symbol:r.signal.symbol,sizeUsd:r.signal.sizeUsd,leverage:r.signal.leverage},
      verdict:r.verdict && {action:r.verdict.action,sizeUsd:r.verdict.sizeUsd,ruleId:r.verdict.ruleId,why:r.verdict.why},
      routing:r.routing ? {best:best && {venue:best.venue,status:best.status,price:best.price,fees:best.fees,network:best.network}} : null};
  }
  if (name === 'positions') {
    if (args.venue === 'spot') return request('/portfolio');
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
  const t=tokenOf(mint||symbol),sym=t.assetClass==='equity'?t.symbol:String(t.symbol).toUpperCase();
  const r=await fetch(`${url}/api/handoff`,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},
    body:JSON.stringify({side,sym,mint:t.mint,usd,note:'from the xorrpad'}),signal:AbortSignal.timeout(10000)});
  const j=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(`XOR Live refused the handoff: ${j.error||`HTTP ${r.status}`}`);
  return {sent:true,id:j.id,side,symbol:sym,mint:t.mint,usd,
    say:`Sent to your badge: ${side} $${usd} of ${sym}. Press SELECT on the badge to sign.`};
}
