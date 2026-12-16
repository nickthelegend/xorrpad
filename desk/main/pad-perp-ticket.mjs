// MIT · Copyright (c) 2026 Nivesh Gajengi
import {signVenueOrder,reviewSimulation} from "./pad-venue-owner.mjs";
import {base58} from "./pad-v2.mjs";
import {randomUUID} from "node:crypto";
import {VersionedTransaction} from "@solana/web3.js";
import {perpTicket,phoenixPosition,signPerp} from "./pad-phoenix.mjs";
import * as jup from "./chains/jupperps.mjs";
import {mainnetConnection,simulateOnMainnet} from "./venue-route.mjs";
import {marketMenu,dollars} from "./pad-market-menu.mjs";

const liveEnabled=()=>process.env.XORR_ALLOW_MAINNET==="I_ACKNOWLEDGE_REAL_FUNDS";
// usePerpTicketOwner: in session mode the desk's funded session wallet owns (and, through the desk's gate, signs)
// Jupiter Perps tickets; the pad's own venue key holds nothing there (Dec 16). Null keeps the pad venue owner.
let ownerOverride=null;
export function usePerpTicketOwner(fn){ownerOverride=typeof fn==="function"?fn:null;}
export const sessionOwner=async()=>{try{return ownerOverride?await ownerOverride():null;}catch{return null;}};
const ticketOwner=async peer=>(await sessionOwner()) || (liveEnabled()?peer.sessionState?.venuePublicKey:process.env.JUPPERPS_AUTHORITY || peer.sessionState?.venuePublicKey || process.env.SOLANA_ADDRESS);
const jupiter="Jupiter Perps";
const defaultVenue=()=>process.env.XORR_PHOENIX_FORK_DIR?"Phoenix":jupiter;
const venueOf=m=>m.venue===jupiter || m.venue==="Phoenix"?m.venue:defaultVenue();
const operations={open:"Open",half:"Close 50%",full:"Close 100%",deposit:"Add margin",withdraw:"Remove margin",tp:"Take profit",sl:"Stop loss"};
export async function padPerpTicket(peer,m){
  const prior=peer.perpOrder;delete peer.perpOrder;
  const venue=venueOf(m),symbol=venue===jupiter?(m.symbol || "SOL"):"SOL";
  // $10 x 5x: Jupiter Perps refuses new positions under $10 collateral, and the desk wallet holds about $15.
  const operation=m.operation || "open",size=m.size??10,leverage=m.leverage??5,side=m.side==="short"?"short":"long";
  try{
    if(!Object.hasOwn(operations,operation))throw Error("Unknown adjustment");
    if(venue==="Phoenix")return await perpTicket(peer,{side,size,leverage,operation});
    if(!["SOL","ETH","BTC"].includes(symbol))throw Error("Select a Jupiter market");
    if(!Number.isSafeInteger(size) || size<1 || size>1000000 || !Number.isInteger(leverage) || leverage<1 || leverage>100)
      throw Error("Choose size and leverage");
    const owner=await ticketOwner(peer),session=owner===await sessionOwner();
    if(!owner)throw Error("Setup required: JUPPERPS_AUTHORITY with SOL and USDC");
    let built,position;
    if(operation==="open")built=await jup.buildOpen({owner,market:symbol,side,usd:size,leverage});
    else{
      const p=(await jup.positions(owner)).find(p=>p.market===symbol && p.side===side);
      if(!p)throw Error("Open this Jupiter position first");
      position=p;
      built=["half","full"].includes(operation)
        ? await jup.buildClose({owner,position:p.position,expectedSide:p.side,expectedNotionalUsd:p.notionalUsd,reducePct:operation==="full"?100:50})
        : await jup.buildAdjustment({owner,position:p.position,operation,value:size,chooseTrigger:m.chooseTrigger===true,
          trigger:m.trigger || (prior?.owner===owner && prior.symbol===symbol && prior.side===side && prior.operation===operation?prior.trigger:undefined)});
    }
    const tx=VersionedTransaction.deserialize(Buffer.from(built.unsignedTx,"base64"));
    const q=built.quote || {}, micro=k=>q[k]!=null && /^\d+$/.test(q[k])?Number(q[k])/1e6:null;
    const liq=micro("liquidationPriceUsd")??position?.liquidationPrice;
    const fee=micro("totalFeeUsd")??(micro("openFeeUsd")!=null && micro("priceImpactFeeUsd")!=null?micro("openFeeUsd")+micro("priceImpactFeeUsd")+(micro("outstandingBorrowFeeUsd")||0):null);
    const summary=[venue+" "+symbol+" / "+operations[operation],side,operation==="open"?dollars(size)+" x "+leverage:
      ["tp","sl"].includes(operation)?"Trigger "+dollars(size):["deposit","withdraw"].includes(operation)?"Collateral "+dollars(size):operations[operation],
      "Liq "+(liq==null?"unavailable":dollars(liq)),"Venue fee "+(fee==null?"unavailable":dollars(fee))];
    const networkFee=await (await mainnetConnection()).getFeeForMessage(tx.message,"confirmed");
    if(networkFee.value==null)throw Error("Refresh network fee");
    summary.push("Network "+networkFee.value+" lamports");
    if(session)summary.push("Desk wallet "+owner.slice(0,4)+"…"+owner.slice(-4));
    const id=randomUUID();peer.perpOrder={id,venue,symbol,side,operation,size,leverage,session,positionId:position?.position || null,trigger:built.trigger,tx,built,summary,owner,cluster:"mainnet-beta",live:liveEnabled(),expires:Date.now()+85000};
    return {type:"hardware",page:"perp",id,venue,symbol,operation,headline:operations[operation],network:liveEnabled()?"Mainnet":"Mainnet sim",side,size,leverage,liquidation:liq,summary,detail:summary.join(" · ")};
  }catch(e){
    if(e.triggers)return triggerMenu(peer,{kind:"perp-trigger",venue,symbol,side,operation,size,triggers:e.triggers},0);
    return {type:"hardware",page:"perp",venue,symbol,operation,size,leverage,side,network:venue===jupiter?(liveEnabled()?"Mainnet":"Mainnet sim"):"Local fork",
      headline:"Quote unavailable",detail:e.message};
  }
}
/** Values in the read-only position menu share a 320-pixel row. */
export function positionDisplayRows(position) {
  const price = value => {
    if (!Number.isFinite(value)) return "—";
    const maximumFractionDigits = Math.abs(value) >= 10000 ? 0 : Math.abs(value) >= 1 ? 2 : 4;
    return value.toLocaleString("en-US", {style:"currency",currency:"USD",minimumFractionDigits:0,maximumFractionDigits});
  };
  return [["Entry / mark", price(position.entryPrice) + " / " + price(position.markPrice)],
    ["Liquidation", price(position.liquidationPrice)], ["PnL", price(position.unrealizedPnlUsd)]];
}

export async function perpTools(peer,m){
  delete peer.perpOrder;
  const venue=venueOf(m),symbol=venue===jupiter?(m.symbol || "SOL"):"SOL",side=m.side==="short"?"short":"long";
  let p=null,detail="",otherSide,failed=false;
  try{
    if(venue==="Phoenix"){
      const pos=await phoenixPosition();
      if(pos.positionSize)p={side:pos.positionSize>0?"long":"short",entryPrice:pos.entryPriceUsd,markPrice:pos.mark,
        liquidationPrice:pos.liquidation,unrealizedPnlUsd:pos.pnlUsd};
      detail="Cross margin "+dollars(pos.collateralUsd);
    }else{
      const owner=await ticketOwner(peer),rows=await jup.positions(owner);
      detail=(owner===await sessionOwner()?"Desk wallet ":owner===peer.sessionState?.venuePublicKey?"Pad venue owner ":"Simulation owner ")+owner;
      p=rows.find(r=>r.market===symbol && r.side===side) || rows.find(r=>r.market===symbol);
      otherSide=rows.find(r=>r.market===symbol && r.side!==p?.side)?.side;
    }
  }catch(e){failed=true;detail=e.message;}
  const rows=p ? positionDisplayRows(p) : [];
  const actions=[["Market","market"],["Trade","open"],["Detail","detail"]];
  if(p)actions.push(["Close 50%","half"],["Close all","full"]);
  if(venue==="Phoenix" || p)actions.push(["Add margin","deposit"],["Withdraw","withdraw"]);
  if(p && venue===jupiter)actions.push(["Set TP","tp"],["Set SL","sl"]);
  if(otherSide)actions.push(["Other side","otherSide"]);
  return marketMenu(peer,{venue,network:venue===jupiter?(liveEnabled()?"Mainnet":"Mainnet sim"):"Local fork",headline:p?symbol+" "+p.side:failed?"Position unavailable":"No open position",
    rows,actions,detail:detail || (p?"Venue position after fees":"No position for this side")},{kind:"perp",venue,symbol,side:p?.side || side,mark:p?.markPrice,liquidation:p?.liquidationPrice,otherSide});
}
function triggerMenu(peer,context,page){
  const start=page*6;
  const actions=context.triggers.slice(start,start+6).map((t,i)=>[dollars(t.price),"pick"+(start+i)]);
  if(page>0)actions.push(["Previous","previous"]);
  if(start+6<context.triggers.length)actions.push(["Next","next"]);
  actions.push(["Position","position"]);
  return marketMenu(peer,{venue:jupiter,network:liveEnabled()?"Mainnet":"Mainnet sim",headline:"Choose "+context.operation.toUpperCase(),
    rows:[["Position",context.symbol+" "+context.side],["Trigger prices","USD"]],actions},{...context,page});
}
export async function perpCommand(peer,context,cmd,link){
  if(context.kind==="perp-trigger"){
    if(cmd==="position")return perpTools(peer,context);
    if(cmd==="previous" || cmd==="next")return triggerMenu(peer,context,context.page+(cmd==="next"?1:-1));
    const trigger=context.triggers[Number(cmd.slice(4))];
    return padPerpTicket(peer,{...context,trigger:trigger.address});
  }
  if(cmd==="otherSide")return perpTools(peer,{...context,side:context.otherSide});
  if(cmd==="market"){
    const markets=process.env.XORR_PHOENIX_FORK_DIR?[["Phoenix","SOL"]]:[];
    let detail="";
    try{for(const row of await jup.perpMarkets())markets.push([jupiter,row.market]);}catch(e){detail=e.message;}
    return marketMenu(peer,{venue:"Perps",network:"Markets",headline:markets.length?"Choose market":"Markets unavailable",
      actions:[...markets.map(([v,s],i)=>[v==="Phoenix"?"Phoenix":s,String(i)]),["Detail","detail"]],detail},{kind:"perp-market",markets});
  }
  if(context.kind==="perp-market"){
    const [venue,symbol]=context.markets[Number(cmd)];
    if(venue===jupiter && !peer.sessionState?.venuePublicKey)await link.sessionStatus(peer.device);
    return padPerpTicket(peer,{venue,symbol,operation:"open",size:venue==="Phoenix"?50:15});
  }
  const size=["tp","sl"].includes(cmd)?Math.max(1,Math.round(cmd==="sl" && context.liquidation>0?(context.mark+context.liquidation)/2:context.mark*((cmd==="tp")===(context.side==="long")?1.02:0.98))):
    ["deposit","withdraw"].includes(cmd)?5:context.venue===jupiter?15:50;
  return padPerpTicket(peer,{...context,operation:cmd,size,chooseTrigger:true});
}
export async function reviewPerp(peer,m,link,armed){
  if(peer.perpOrder?.venue!==jupiter)return signPerp(peer,m.ticket,link,armed);
  const order=peer.perpOrder;delete peer.perpOrder;
  if(order.id!==m.ticket || order.expires<=Date.now() || !armed())throw Error("Refresh perp ticket");
  const connection=await mainnetConnection();
  if(!order.live)await reviewSimulation(peer,link,order,connection);
  if(!armed() || link.sessionPeer(peer.device)!==peer || order.expires<=Date.now())throw Error("Review expired");
  const sim=await simulateOnMainnet(connection,order.tx);
  if(order.live && sim.ok){
    if(!liveEnabled())throw Error("Mainnet signing disabled");
    const signed=await signVenueOrder(peer,link,order,connection,armed);
    if(!liveEnabled() || !armed())throw Error("Mainnet signing disabled");
    const signature=await jup.execute(order.built.action,signed);
    if(signature!==base58(order.tx.signatures[0]))throw Error("Relay signature mismatch; check owner history");
    const result=await connection.confirmTransaction({signature,blockhash:order.tx.message.recentBlockhash,
      lastValidBlockHeight:Number(order.built.lastValidBlockHeight)},"confirmed");
    if(result.value.err)throw Error("Jupiter request failed");
    return marketMenu(peer,{venue:jupiter,network:"Mainnet",headline:"Request confirmed",rows:[["Slot",String(result.context.slot)]],
      actions:[["Markets","market"],["Detail","detail"]],detail:"Owner signed. Jupiter relay confirmed the request."},{kind:"perp"});
  }
  return marketMenu(peer,{venue:jupiter,network:"Mainnet sim",headline:sim.ok?"Request simulated":"Simulation refused",
    rows:[["Compute units",String(sim.unitsConsumed??"—")],["Slot",String(sim.slot)],["Transport",order.built.submit]],
    actions:[["Markets","market"],["Detail","detail"]],detail:order.summary.join(" · ")+" · "+JSON.stringify(sim.err)},{kind:"perp"});
}
