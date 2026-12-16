/** One proposal path for keys, voice, strategy agents and the propose endpoint. */
import {readPerps,reducePosition} from './perps-cockpit.mjs';
import {assertSigningCluster} from './session-wallet.mjs';
import {route} from './aggregate.mjs';
import {decide} from './decide.mjs';
import * as jupiter from './chains/solana.mjs';
import * as meteora from './chains/meteora.mjs';
import * as phoenix from './chains/phoenix.mjs';
import * as jupperps from './chains/jupperps.mjs';
import * as pmamm from './chains/pmamm.mjs';
import {isFlattenLeg} from './panic-flatten.mjs';
export async function propose(signal,brief,{price}={}) {
 const kind=signal.kind||(['LONG','SHORT'].includes(signal.side)?'perp':'spot');
 const sig={...signal,kind,...(kind==='perp'?{leverage:signal.leverage??1}:{})};
 const closing=sig.reduceOnly && kind==='predict' && sig.source!=='pad-flatten';
 if(closing) {
  // Close an outcome position: sell exactly the shares the signing wallet holds, read live from the chain.
  if(!['yes','no'].includes(sig.outcomeSide) || sig.side!=='SELL' || !sig.owner)throw Error('invalid outcome close');
  const held=(await pmamm.positions(sig.owner,{fresh:true})).find(p=>p.market===sig.market)?.[sig.outcomeSide+'Raw'];
  delete sig.sharesRaw;
  if(!held || BigInt(held)<=0n)return {signal:sig,routing:null,verdict:{action:'REJECT',sizeUsd:0,autoAccept:false,ruleId:'close.no_position',rules:['close.no_position'],why:[`no ${sig.outcomeSide.toUpperCase()} shares to close in this market`]}};
  sig.sharesRaw=held;sig.sizeUsd=Number(held)/1e6; // $1 per share is the conservative permission budget
 }
 let verdict=decide(sig,brief);
 if(sig.manualConfirmation || sig.reduceOnly)verdict.autoAccept=false;
 if(verdict.action!=='EXECUTE')return {signal:sig,verdict,routing:null};
 if(sig.source==='pad-flatten') {
  if(!isFlattenLeg(sig) || verdict.sizeUsd!==sig.sizeUsd)throw Error('invalid or capped Flatten all leg');
  const adapter=sig.venue==='phoenix'?phoenix:sig.venue==='jupperps'?jupperps:pmamm;
  const q=sig.flattenAction==='cancel'?null:sig.flattenAction==='perp'?await adapter.quoteClose(sig.closeInput):await pmamm.quoteReduce(sig);
  return {signal:sig,verdict:{...verdict,autoAccept:false},routing:{best:{venue:sig.venue,network:sig.venue==='pmamm'?'devnet':'mainnet-beta',
   market:sig.market,effectivePrice:q?.entryPrice ?? q?.price,fees:{usd:q?.fee},quote:q},alternatives:[]}};
 }
 if(closing) {
  if(verdict.sizeUsd!==sig.sizeUsd)return {signal:sig,routing:null,verdict:{...verdict,action:'REJECT',sizeUsd:0,ruleId:'close.capped',rules:[...verdict.rules,'close.capped'],why:[...verdict.why,'a full close exceeds the per-trade cap; raise the cap or close from a wallet']}};
  const q=await pmamm.quoteReduce(sig);
  return {signal:sig,verdict,routing:{best:{venue:'pmamm',network:'devnet',market:sig.market,side:'sell',effectivePrice:q.price,fees:{usd:q.fee},quote:q},alternatives:[]}};
 }
 if(sig.reduceOnly) {
  const positions=(await readPerps()).positions;
  const input=reducePosition(sig,positions,verdict.sizeUsd);
  const p=positions.find(p=>p.id===sig.positionId);
  const q=await (sig.venue==='phoenix'?phoenix:jupperps).quoteClose(input);
  sig.manualConfirmation=true;verdict.autoAccept=false;
  return {signal:sig,verdict,routing:{best:{venue:sig.venue,network:p.cluster,market:p.market,
    side:sig.side.toLowerCase(),effectivePrice:q.entryPrice,fees:{usd:q.fee},quote:q,closeInput:input},alternatives:[]}};
 }
 // A long-tail call routes through Jupiter on the one pool the scout read (longtail/route.mjs), never the venue table.
 if(sig.longtail){
  const {longtailRoute}=await import('./longtail/route.mjs');
  const routing=await longtailRoute(sig,verdict.sizeUsd);
  if(!routing.best)return {signal:sig,routing,verdict:{...verdict,action:'REJECT',sizeUsd:0,ruleId:'routing.no_quote',rules:[...verdict.rules,'routing.no_quote'],why:[...verdict.why,routing.why||'no Jupiter route through the called pool']}};
  sig.venue='jupiter';
  return {signal:sig,verdict,routing};
 }
 let size=verdict.sizeUsd;
 if(kind==='spot'&&sig.side==='SELL'&&Number.isFinite(sig.baseQty)&&sig.baseQty>0){
  // A re-quote of an accepted sell (the gate at ✓) keeps the base amount the owner was shown: re-deriving it from
  // another reference price changed the quoted fee and refused the sell as signals.quote_changed.
  size=sig.baseQty;
 }else if(kind==='spot'&&sig.side==='SELL'){
  // Identical base input across venues, derived from a real quoted reference.
  if(!(price>0)){
   const reference=await route({kind:'spot',market:sig.symbol,side:'buy',size});
   price=reference.best?.price;
  }
  if(!(price>0))return {signal:sig,verdict:{...verdict,action:'REJECT',sizeUsd:0,ruleId:'routing.no_reference',rules:[...verdict.rules,'routing.no_reference'],why:[...verdict.why,'no live reference price for sell sizing']},routing:null};
  size/=price;
  if(brief?.positions?.[sig.symbol]?.qty!=null)size=Math.min(size,brief.positions[sig.symbol].qty);
  if(Number.isFinite(sig.maxBaseQty)&&sig.maxBaseQty>0)size=sig.sellAll===true?sig.maxBaseQty:Math.min(size,sig.maxBaseQty);
  sig.baseQty=size;
 }
 const routing=await route({kind,market:sig.market||sig.symbol,side:sig.outcomeSide||sig.side,size,leverage:sig.leverage});
 if(!routing.best)return {signal:sig,routing,verdict:{...verdict,action:'REJECT',sizeUsd:0,ruleId:'routing.no_quote',rules:[...verdict.rules,'routing.no_quote'],why:[...verdict.why,'no venue returned a quote; see routing alternatives']}};
 sig.venue=routing.best.venue;
 verdict=decide(sig,brief);
 if(sig.manualConfirmation || sig.reduceOnly)verdict.autoAccept=false;
 return {signal:sig,verdict,routing};
}
export async function buildRouted(proposal, {owner, request = true} = {}) {
 const {signal:sig,verdict,routing}=proposal,best=routing?.best;
 if(verdict.action!=='EXECUTE'||!best)throw new Error('proposal was not approved by the gate');
 if(sig.source==='pad-flatten') {
  assertSigningCluster(best.network);if(!isFlattenLeg(sig) || verdict.sizeUsd!==sig.sizeUsd || best.venue!==sig.venue || owner!==sig.owner)throw Error('invalid Flatten all route or owner');
  const adapter=sig.venue==='phoenix'?phoenix:sig.venue==='jupperps'?jupperps:pmamm;
  return sig.flattenAction==='cancel'?adapter.buildCancel(sig.cancelInput,{request}):sig.flattenAction==='perp'?adapter.buildClose(sig.closeInput,{request}):pmamm.buildReduce(sig,{request});
 }
 if(sig.reduceOnly && sig.kind==='predict' && sig.source!=='pad-flatten') {
  assertSigningCluster(best.network);
  if(owner && owner!==sig.owner)throw Error('outcome close owner differs from the wallet that holds the shares');
  return pmamm.buildReduce({market:sig.market,outcomeSide:sig.outcomeSide,sharesRaw:sig.sharesRaw,owner:sig.owner},{request});
 }
 if(sig.reduceOnly) {
  assertSigningCluster(best.network);
  if(!best.closeInput || !(best.closeInput.reducePct===50 || (best.closeInput.reducePct===100 && best.venue==='jupperps')))throw Error('invalid reduce-only route');
  if(owner && owner!==best.closeInput.authority)throw Error('reduce-only owner differs from live position authority');
  return (best.venue==='phoenix'?phoenix:jupperps).buildClose(best.closeInput,{request});
 }
 if(sig.longtail){const {build}=await import('./longtail/jupiter.mjs');return build(best.quote,owner||process.env.SOLANA_ADDRESS);}
 if(sig.kind==='spot')return (best.venue==='meteora'?meteora:jupiter).buildSwap(best.quote,owner || process.env.SOLANA_ADDRESS,{request});
 if(sig.kind==='perp')return best.venue==='phoenix'
  ?phoenix.buildOpen({authority:owner||process.env.PHOENIX_AUTHORITY||process.env.SOLANA_ADDRESS,market:best.market,side:best.side,usd:verdict.sizeUsd,leverage:sig.leverage})
  :jupperps.buildOpen({owner:owner||process.env.JUPPERPS_AUTHORITY||process.env.SOLANA_ADDRESS,market:best.market,side:best.side,usd:verdict.sizeUsd,leverage:sig.leverage});
 return pmamm.buildSwap({owner:owner||process.env.SOLANA_ADDRESS,market:best.market,side:best.side,usdc:verdict.sizeUsd},{request});
}
