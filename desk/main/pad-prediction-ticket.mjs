// MIT · Copyright (c) 2026 Nivesh Gajengi
import {readFile} from "node:fs/promises";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {VersionedTransaction} from "@solana/web3.js";
import * as pmamm from "./chains/pmamm.mjs";
import * as jup from "./chains/jupiter-venue.mjs";
import {marketMenu,dollars} from "./pad-market-menu.mjs";
import {keeperPositions} from "./pad-prediction-positions.mjs";
import {mainnetConnection,simulateOnMainnet} from "./venue-route.mjs";
import {reviewSimulation,signVenueOrder} from "./pad-venue-owner.mjs";
import {base58} from "./pad-v2.mjs";

const XORR="XORR Markets",JUP="Jupiter Prediction";
const fork=()=>process.env.XORR_LOCALFORK==="1";
const live=()=>process.env.XORR_ALLOW_MAINNET==="I_ACKNOWLEDGE_REAL_FUNDS";
const network=v=>v===JUP?(live()?"Mainnet":"Mainnet sim"):fork()?"Local fork":"Devnet";
async function keeper(grants){
  if(!fork()){
    const key=process.env.XORR_KEEPER_PUBLIC_KEY || process.env.KEEPER_PUBLIC_KEY;
    if(!key)throw Error("Setup required: XORR_KEEPER_PUBLIC_KEY");
    return key;
  }
  await grants.forkEndpoint();
  if(process.env.XORR_LOCALFORK_DIR){
    try{
      const meta=JSON.parse(await readFile(path.join(process.env.XORR_LOCALFORK_DIR,"xorr-keeper",".creator-devnet.json"),"utf8"));
      if(meta.cluster!=="localfork")throw Error("Fork keeper metadata required");
      return meta.publicKey;
    }catch(e){if(e.code!=="ENOENT")throw e;}
  }
  if(process.env.XORR_FORK_KEEPER_PUBLIC_KEY)return process.env.XORR_FORK_KEEPER_PUBLIC_KEY;
  throw Error("Setup required: XORR_FORK_KEEPER_PUBLIC_KEY (or the fork's xorr-keeper/.creator-devnet.json)");
}
const nav=[["XORR","xorr"],["Jupiter","jupiter"],["Positions","positions"]];
const safeTitle=s=>String(s).replace(/https?:\/\/\S+|\b(?:orak|gorak|koma)\b/gi,"Market");
const question=s=>safeTitle(s).includes("no oracle")?"Fork market, no oracle":safeTitle(s).split(" at ")[0].split(/\s+/).slice(0,6).join(" ");
export async function predictionTicket(peer,grants,{venue= fork()?XORR:JUP,current,direction=0}={}){
  delete peer.predictionTicket;
  try{
    let list,creator;
    if(venue===JUP){
      list=(await jup.upDownRounds()).filter(r=>r.opensAt<=Date.now() && r.closesAt>Date.now()+30000 &&
        [r.upPriceUsd,r.downPriceUsd].every(n=>Number.isFinite(n) && n>=0 && n<=1))
        .map(r=>({...r,headline:r.asset+" Up / Down",detail:r.title,end:r.closesAt,yes:r.upPriceUsd,no:r.downPriceUsd}));
    }else{
      creator=await keeper(grants);
      const [owned,markets]=await Promise.all([pmamm.ours(creator),pmamm.markets()]);
      const ids=new Set(owned.map(m=>m.market));
      list=markets.filter(m=>ids.has(m.market) && m.endTs*1000>Date.now()+5000 && m.liquidity>0)
        .sort((a,b)=>a.endTs-b.endTs || a.market.localeCompare(b.market))
        .map(m=>({...m,headline:question(m.name),detail:safeTitle(m.name),end:m.endTs*1000}));
    }
    if(!list.length)throw Error(venue===JUP?"No open Up/Down rounds":"Open and fund a keeper market");
    const prev=list.findIndex(m=>m.market===current);
    const index=prev<0?0:(prev+direction+list.length)%list.length, m=list[index];
    const yes=venue===JUP?m.yes:await pmamm.price(m.market,{fresh:true}),no=venue===JUP?m.no:1-yes;
    if(![yes,no].every(p=>Number.isFinite(p) && p>=0 && p<=1))throw Error("Market price unavailable");
    const id=randomUUID();
    peer.predictionTicket={id,venue,market:m.market,up:m.upOutcome,down:m.downOutcome,end:m.end,headline:m.headline,detail:m.detail,
      expires:Math.min(Date.now()+30000,m.end)};
    return {type:"hardware",page:"prediction",network:network(venue),id,venue,creator,market:m.market,
      headline:m.headline,detail:m.detail,expires:new Date(m.end).toISOString(),index:index+1,total:list.length,minutes:m.minutes,
      window:(m.minutes?m.minutes+"m / ":"")+"Closes "+new Date(m.end).toISOString().slice(11,16)+" UTC",
      yesCents:Math.round(100*yes),noCents:Math.round(100*no)};
  }catch(e){
    return marketMenu(peer,{venue,network:network(venue),headline:"Markets unavailable",rows:[],actions:[...nav,["Detail","detail"]],detail:e.message},{kind:"predict",venue});
  }
}
export function predictionBrowse(peer,message){
  const t=peer.predictionTicket;delete peer.predictionTicket;
  if(!t || t.id!==message.ticket || t.expires<=Date.now())throw Error("Refresh prediction ticket");
  return marketMenu(peer,{venue:t.venue,network:network(t.venue),headline:t.headline,
    rows:[["Closes UTC",new Date(t.end).toISOString().slice(11,19)]],
    actions:[["Previous","previous"],["Next","next"],["Positions","positions"],["XORR","xorr"],["Jupiter","jupiter"],["Detail","detail"]],detail:t.detail},
    {kind:"predict",venue:t.venue,current:t.market});
}
const ownerOf=async (peer,link,venue)=>venue===JUP && !live() && process.env.PREDICT_TEST_OWNER?process.env.PREDICT_TEST_OWNER:
  (await link.sessionStatus(peer.device)).venuePublicKey;
async function positions(peer,link,grants,venue,previous){
  const owner=await ownerOf(peer,link,venue);
  if(!owner)throw Error("Connect a pad venue owner");
  const rows=venue===JUP?await jup.predictionPositions(owner):await keeperPositions(owner,await keeper(grants));
  const index=rows.length?(previous==null?0:(previous+1)%rows.length):0,p=rows[index];
  const actions=[["Markets","back"]];
  if(rows.length>1)actions.push(["Next","nextPosition"]);
  actions.push(["Detail","detail"]);
  if(p?.claimable)actions.unshift(["Claim","claim"]);
  return marketMenu(peer,{venue,network:network(venue),headline:p?(p.side.toUpperCase()+" · "+Number(p.shares.toFixed(4))+" shares"):"No positions",
    rows:p?[["Average",dollars(p.avg)],["Mark",dollars(p.mark)],["PnL",Number.isFinite(p.pnl) && Number(p.pnl.toFixed(4))<0 ? "-"+dollars(-p.pnl) : dollars(p.pnl)]]:[],actions,
    detail:p?safeTitle(p.name)+" · "+p.market+" · "+(p.resolved?"Resolved":"Open"):(venue===JUP && !live() && process.env.PREDICT_TEST_OWNER?"Simulation owner ":"Pad venue owner ")+owner},
    {kind:"predict",venue,index,position:p,owner});
}
export async function predictionCommand(peer,context,cmd,link,grants,armed){
  if(cmd==="positions" || cmd==="nextPosition")return positions(peer,link,grants,context.venue,cmd==="nextPosition"?context.index:null);
  if(cmd==="claim")return claimPrediction(peer,context,link,grants,armed);
  if(cmd==="authorize")return finishPrediction(peer,context,link,armed);
  return predictionTicket(peer,grants,{venue:cmd==="xorr"?XORR:cmd==="jupiter"?JUP:context.venue,current:context.current,
    direction:cmd==="previous"?-1:cmd==="next"?1:0});
}
export async function proposePrediction(peer,message,link,grants){
  const t=peer.predictionTicket;delete peer.predictionTicket;
  if(!t || t.id!==message.ticket || t.expires<=Date.now() || !["yes","no"].includes(message.side))throw Error("Refresh prediction ticket");
  if(t.venue===JUP){
    const owner=await ownerOf(peer,link,JUP), marketId=message.side==="yes"?t.up:t.down;
    const built=await jup.predictionOrder({owner,marketId,depositUsd:5});
    if(built.order.userPubkey!==owner || built.order.marketId!==marketId || built.order.isBuy!==true || built.order.isYes!==true)throw Error("Venue order changed");
    return confirmPrediction(peer,{venue:JUP,owner,built,tx:built.tx,cluster:"mainnet-beta",expires:Math.min(Date.now()+85000,t.end),
      live:live(),summary:[t.headline,message.side==="yes"?"Buy Up":"Buy Down","Deposit 5 USDC","Limit "+dollars(built.maxPriceUsd),
        "Fee "+dollars(built.feeUsd),"Market "+marketId]});
  }
  await keeper(grants);
  await pmamm.quote({market:t.market,side:message.side,usdc:5});
  if(t.expires<=Date.now() || link.killed.has(peer.device) || link.sessionPeer(peer.device)!==peer ||
    link.signals.list().some(e=>e.state==="awaiting" && e.expiresAt>Date.now()))throw Error("Refresh prediction ticket");
  const proposal=await link.request("/signals",{kind:"predict",market:t.market,side:message.side,size:5,source:"pad-market-ticket",device:peer.device});
  if(proposal.verdict.ruleId==="memory.allowlist")throw Error("Allow this outcome in desk limits");
  if(proposal.verdict.action==="REJECT")throw Error(proposal.verdict.why.join(" "));
  return {type:"hardware",page:""};
}
function confirmPrediction(peer,order){
  order.id=randomUUID();
  return marketMenu(peer,{venue:order.venue,network:network(order.venue),headline:order.summary[0],
    rows:[["Action",order.summary[1]],["Amount",order.summary[2]]],actions:[[order.venue===JUP && !order.live?"Simulate":"Review","authorize"],["Back","back"]],
    detail:order.summary.join(" · ")},{kind:"predict",venue:order.venue,order});
}
async function claimPrediction(peer,context,link,grants,armed){
  if(!armed() || !context.position?.claimable)throw Error("No winning shares to claim");
  const {venue,owner,position:p}=context;
  if(owner!==await ownerOf(peer,link,venue))throw Error("Owner changed");
  let built;
  if(venue===JUP){
    const fresh=(await jup.predictionPositions(owner)).find(r=>r.position===p.position);
    if(!fresh?.claimable)throw Error("Wait for venue settlement");
    built=await jup.predictionClaim(owner,p.position);
  }else{
    const creator=await keeper(grants);
    if(!(await pmamm.ours(creator)).some(m=>m.market===p.market && m.resolved && m.winningSide===p.side))throw Error("Wait for keeper resolution");
    built=await pmamm.buildClaim({owner,market:p.market},{request:false});
  }
  return confirmPrediction(peer,{venue,owner,built,cluster:venue===JUP?"mainnet-beta":"devnet",live:live(),expires:Date.now()+85000,
    tx:VersionedTransaction.deserialize(Buffer.from(built.unsignedTx,"base64")),claim:true,summary:["Claim winnings","Claim "+p.side.toUpperCase(),String(p.shares)+" shares"]});
}
async function finishPrediction(peer,{venue,order},link,armed){
  if(!order || order.expires<=Date.now() || !armed())throw Error("Refresh ticket");
  const c=venue===JUP?await mainnetConnection():await pmamm.devnetConnection();
  if(venue===JUP && !order.live){
    await reviewSimulation(peer,link,order,c);
    if(!armed() || link.sessionPeer(peer.device)!==peer || order.expires<=Date.now())throw Error("Venue review expired");
    const sim=await simulateOnMainnet(c,order.tx);
    return marketMenu(peer,{venue,network:"Mainnet sim",headline:sim.ok?"Request simulated":"Simulation refused",
      rows:[["Slot",String(sim.slot)],["Compute units",String(sim.unitsConsumed??"—")]],actions:[["Markets","back"],["Detail","detail"]],detail:JSON.stringify(sim.err)},{kind:"predict",venue});
  }
  const signed=await signVenueOrder(peer,link,order,c,armed);
  if(!armed() || link.sessionPeer(peer.device)!==peer || order.expires<=Date.now())throw Error("Venue review expired");
  let signature;
  if(venue===JUP && !order.claim){
    const response=await jup.predictionExecute(signed,order.built.execution?.context);
    signature=response.signature || response.txid;
  }else signature=await c.sendRawTransaction(Buffer.from(signed,"base64"),{maxRetries:2});
  if(signature!==base58(order.tx.signatures[0]))throw Error("Receipt mismatch. Check venue history");
  const confirmed=await c.confirmTransaction(signature,"confirmed");
  if(confirmed.value.err)throw Error("Venue transaction failed");
  return marketMenu(peer,{venue,network:network(venue),headline:order.claim?"Winnings claimed":"Order submitted",
    rows:[["Slot",String(confirmed.context.slot)]],actions:[["Markets","back"],["Positions","positions"]],detail:"Confirmed transaction "+signature.slice(0,8)},{kind:"predict",venue});
}
