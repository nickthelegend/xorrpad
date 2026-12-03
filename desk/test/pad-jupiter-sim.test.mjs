// MIT · Copyright (c) 2026 Nivesh Gajengi
// Read-only Jupiter rehearsal. The public simulation wallet never supplies a signature.
import test from "node:test";
import assert from "node:assert/strict";
import {savePadProof} from "./pad-proof.mjs";
import {mkdtemp,rm} from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import {createHash} from "node:crypto";
import {base58} from "../main/pad-v2.mjs";
import {setTimeout as delay} from "node:timers/promises";
import {SessionPadSimulator} from "../../tools/padsim/session.mjs";
import {mainnetConnection} from "../main/venue-route.mjs";
async function paired(rehearse){
  try{process.loadEnvFile(new URL("../../.env",import.meta.url));}catch{}
  delete process.env.XORR_ALLOW_MAINNET;
  process.env.JUPPERPS_AUTHORITY=process.env.XORR_TEST_USDC_HOLDER || "AYcun6jaNoFAxaNjiyf1vyaWoFCxQVnoRnKQXHzHcjHT";
  const dir=await mkdtemp(path.join(os.tmpdir(),"pad-venue-sim-"));process.env.XORR_USER_DATA=dir;process.env.PAD_TOKEN="simulation";
  const {Memory}=await import("../main/memory.mjs"),{createServer}=await import("../main/server.mjs");
  const mem=new Memory({db:path.join(dir,"memory.db")}),server=createServer(mem),pad=new SessionPadSimulator({device:"sim-pad",serial:true,sessionStateFile:path.join(dir,"accounting")});
  const until=async f=>{for(let i=0;i<600;i++){const v=f();if(v)return v;await delay(70);}throw Error("Pad response timed out");};
  try{
    await new Promise(r=>server.listen(0,"127.0.0.1",r));
    const address=await pad.listen(process.env.XORR_PAD_PREDICT_SIM==="1"?8728:8727),peer=server.padlink.attach(net.createConnection(address.port,"127.0.0.1"),"usb");
    await until(()=>peer.candidate);server.padlink.pair(pad.pairing);await until(()=>peer.verified && pad.verified);
    let seq=0;const press=(action,fields)=>pad.send({type:"key",edge:"down",id:"sim-"+ ++seq,action,...fields});
    await rehearse({pad,until,press});
  }finally{
    server.padlink.close();server.signals.close();await pad.close();server.closeAllConnections();await new Promise(r=>server.close(r));mem.stop();await rm(dir,{recursive:true,force:true});
  }
}

test("paired pad reviews Jupiter perps before mainnet simulation",{skip:process.env.XORR_PAD_JUPITER_SIM!=="1",timeout:360000},()=>paired(async({pad,until,press})=>{
    const steps=[],records=[],frames=[],reviews=[];
    const openingOwner=process.env.JUPPERPS_AUTHORITY;
    const positionOwner=process.env.XORR_TEST_JUPITER_POSITION_OWNER || openingOwner;
    const inventory=await (await import("../main/chains/jupperps.mjs")).positions(positionOwner);
    const eligible=inventory.filter(p=>p.liquidationPrice>0 && p.markPrice>0);
    const pos=eligible.find(p=>p.market===process.env.XORR_TEST_JUPITER_POSITION_MARKET) || eligible[0];
    if(process.env.XORR_TEST_JUPITER_POSITION_OWNER)assert.ok(pos,"The selected simulation owner has no current position");
    if(pos){
      process.env.JUPPERPS_AUTHORITY=positionOwner;
      let start=pad.history.length;press("desk:perp_tools",{venue:"Jupiter Perps",symbol:pos.market,side:pos.side});
      const position=await until(()=>pad.history.slice(start).find(m=>m.type==="hardware"));
      assert.equal(position.rows.length,3);records.push(position);frames.push({name:"jupiter_position"});
      start=pad.history.length;press("desk:ticket_action",{ticket:position.id,command:"market"});
      const markets=await until(()=>pad.history.slice(start).find(m=>m.type==="hardware"));
      assert.ok(markets.actions.some(([label])=>label==="SOL"));records.push(markets);frames.push({name:"perp_markets"});
    }
    const triggerOwner=process.env.XORR_TEST_JUPITER_TRIGGER_OWNER || "E8DX7eJnLHzQNFfwDpHCxJRyesHDv67nbAUbqPqB6c85";
    const active=await fetch("https://perps-api.jup.ag/v2/positions?walletAddress="+triggerOwner).then(r=>r.json());
    const witness=active.dataList?.find(p=>p.tpslRequests?.filter(t=>t.requestType==="tp").length>0);
    const operations=["long","short",...(pos?["deposit","withdraw","tp","sl","half","full"]:[]),...(witness?["update_tp"]:[])];
    for(const op of operations){
      const updating=op==="update_tp",opening=op==="long" || op==="short";
      process.env.JUPPERPS_AUTHORITY=updating ? triggerOwner : opening ? openingOwner : positionOwner;
      const side=opening?op:updating?witness.side:pos.side,symbol=opening?"SOL":updating?witness.asset:pos.market;
      const size=opening?15:updating?Math.round(Number(witness.markPriceUsd)/1e6*(side==="long"?1.05:.95)):op==="sl"?Math.round((pos.liquidationPrice+pos.markPrice)/2):
        op==="tp"?Math.round(pos.markPrice*(side==="long"?1.04:.96)):5;
      const expected=updating?/Jupiter (update|create) TP\/SL/:opening || op==="deposit"?"Jupiter increase position":op==="tp" || op==="sl"?/Jupiter (create|update) TP\/SL/:"Jupiter decrease position";
      const request=async(action,fields)=>{
        const before=pad.history.length;press(action,fields);
        return until(()=>pad.history.slice(before).find(m=>m.type==="hardware"));
      };
      let ticket;
      if(updating){
        const position=await request("desk:perp_tools",{venue:"Jupiter Perps",symbol,side});
        const menu=await request("desk:ticket_action",{ticket:position.id,command:"tp"});
        assert.equal(menu.headline,"Choose TP");records.push(menu);frames.push({name:"jupiter_triggers"});
        ticket=await request("desk:ticket_action",{ticket:menu.id,command:"pick0"});
      }else ticket=await request("desk:perp",{venue:"Jupiter Perps",symbol,side,size,leverage:2,operation:opening?"open":op});
      if(ticket.page==="market_tools" && ticket.headline.startsWith("Choose ")){
        ticket=await request("desk:ticket_action",{ticket:ticket.id,command:"pick0"});
      }
      assert.equal(ticket.page,"perp",op+" "+ticket.detail);assert.ok(ticket.id,op+" "+ticket.detail);
      const start=pad.history.length;
      records.push(ticket);frames.push({name:"jupiter_"+op});
      pad.review=null;press("desk:perp_sign",{ticket:ticket.id});const review=await until(()=>pad.review || pad.history.slice(start).find(m=>m.page==="error"));
      assert.ok(review.ok,op+" "+review.detail);assert.ok(review.venueEligible,op+" "+JSON.stringify(review.reviewRows));
      if(updating)assert.ok(review.reviewRows.includes("Jupiter update TP/SL") || review.reviewRows.includes("Jupiter close trigger request"));
      assert.ok(review.reviewRows.some(row=>typeof expected==="string"?row===expected:expected.test(row)),op+" "+JSON.stringify(review.reviewRows));
      assert.ok(!review.reviewRows.some(row=>row.startsWith("UNKNOWN")),JSON.stringify(review.reviewRows));
      await pad.approveReview();reviews.push({name:"jupiter_"+op+"_review",rows:review.reviewRows,selected:1,remainingMs:pad.request.remainingMs,
        fingerprint:base58(createHash("sha256").update(Buffer.from(pad.request.message,"hex")).digest()).slice(0,6)});
      const result=await until(()=>pad.history.slice(start).find(m=>m.page==="market_tools" || m.page==="error"));
      assert.equal(result.headline,"Request simulated",result.detail);
      records.push(result);frames.push({name:"jupiter_"+op+"_sim"});
      console.info(op,symbol,result.headline,result.rows[1][1]);
      steps.push({operation:opening?"open":op,side,at:new Date().toISOString(),owner:process.env.JUPPERPS_AUTHORITY,symbol,size:ticket.size,leverage:ticket.leverage,
        method:"simulateTransaction",sigVerify:false,quote:ticket.summary,unitsConsumed:Number(result.rows[0][1]),slot:Number(result.rows[1][1]),
        messageHash:createHash("sha256").update(Buffer.from(pad.request.message,"hex")).digest("hex"),transport:result.rows[2][1],signed:false,sent:false});
    }
    const out=new URL("../../docs/proof/pad-perps.json",import.meta.url);
    await savePadProof(out,"mainnet",{genesis:await (await mainnetConnection()).getGenesisHash(),
      scope:"Mainnet simulateTransaction, sigVerify false and replaceRecentBlockhash true. No owner signature or send.",
      execution:"The local validator has no Jupiter execute relay or mainnet keeper co-signer.",steps,status:pad.history.find(m=>m.type==="status"),records,frames,reviews});
}));

test("paired pad browses active Jupiter rounds and simulates the selected outcome",{skip:process.env.XORR_PAD_PREDICT_SIM!=="1",timeout:240000},()=>paired(async({pad,until,press})=>{
  process.env.PREDICT_TEST_OWNER=process.env.JUPPERPS_AUTHORITY;
  const records=[],frames=[],reviews=[],steps=[];
  const request=async(action,fields)=>{
    const start=pad.history.length;press(action,fields);
    const ack=await until(()=>pad.history.slice(start).find(m=>m.type==="hardware"));
    assert.notEqual(ack.page,"error",ack.detail);return ack;
  };
  const capture=(name,record,choice=0)=>{records.push(record);frames.push({name,choice});};
  let market=await request("desk:prediction",{});assert.equal(market.page,"prediction",market.detail);
  capture("jupiter_prediction",market);
  const browse=await request("desk:browse",{ticket:market.id});capture("jupiter_prediction_browse",browse);
  market=await request("desk:ticket_action",{ticket:browse.id,command:"next"});
  assert.equal(market.page,"prediction",market.detail);capture("jupiter_prediction_next",market);
  const captureRefusals=process.env.XORR_CAPTURE_VENUE_REFUSAL==="1";
  const firstSide=market.yesCents<=market.noCents?"yes":"no";
  const sides=captureRefusals?[firstSide,firstSide==="yes"?"no":"yes"]:[firstSide];
  const selectedMarket=market.market;
  for(const [index,side] of sides.entries()){
    if(index){
      market=await request("desk:prediction",{});
      if(market.market!==selectedMarket){
        const menu=await request("desk:browse",{ticket:market.id});
        market=await request("desk:ticket_action",{ticket:menu.id,command:"next"});
      }
      assert.equal(market.page,"prediction",market.detail);
    }
    const confirm=await request("desk:outcome",{ticket:market.id,side});
    assert.equal(confirm.page,"market_tools",confirm.detail);
    if(!index)capture("jupiter_outcome_quote",confirm);
    const start=pad.history.length;pad.review=null;press("desk:ticket_action",{ticket:confirm.id,command:"authorize"});
    const r=await until(()=>pad.review || pad.history.slice(start).find(m=>m.page==="error"));
    assert.ok(r.ok,r.detail);
    assert.ok(r.reviewRows.includes("Jupiter Prediction order"),JSON.stringify(r.reviewRows));
    const hash=createHash("sha256").update(Buffer.from(pad.request.message,"hex")).digest();
    const detail={at:new Date().toISOString(),owner:process.env.PREDICT_TEST_OWNER,round:market.market,side,
      quote:confirm.detail,messageHash:hash.toString("hex"),signed:false,sent:false};
    const review=(name,selected)=>reviews.push({name,rows:r.reviewRows,selected,remainingMs:pad.request.remainingMs,
      fingerprint:base58(hash).slice(0,6)});
    if(captureRefusals && !r.venueEligible){
      const unknown=r.reviewRows.findIndex(row=>row.startsWith("UNKNOWN"));
      assert.ok(unknown>=0,JSON.stringify(r.reviewRows));
      if(!reviews.some(v=>v.name==="jupiter_prediction_unknown"))review("jupiter_prediction_unknown",unknown);
      await pad.approveReview({yes:false});
      const refused=await until(()=>pad.history.slice(start).find(m=>m.page==="error"));
      assert.match(refused.detail,/clear review refused/i);
      if(!frames.some(v=>v.name==="jupiter_prediction_refused"))capture("jupiter_prediction_refused",refused);
      steps.push({...detail,method:"declined on pad",reason:refused.detail});
      continue;
    }
    assert.ok(r.venueEligible,JSON.stringify(r.reviewRows));
    assert.ok(!r.reviewRows.some(row=>row.startsWith("UNKNOWN")),JSON.stringify(r.reviewRows));
    review("jupiter_prediction_review",2);
    await pad.approveReview();
    const result=await until(()=>pad.history.slice(start).find(m=>m.page==="market_tools" || m.page==="error"));
    assert.equal(result.headline,"Request simulated",result.detail);capture("jupiter_prediction_sim",result);
    steps.push({...detail,method:"simulateTransaction",sigVerify:false,slot:Number(result.rows[0][1]),unitsConsumed:Number(result.rows[1][1])});
    break;
  }
  const out=new URL("../../docs/proof/pad-predict.json",import.meta.url);
  await savePadProof(out,"mainnet",{genesis:await (await mainnetConnection()).getGenesisHash(),steps,status:pad.history.find(m=>m.type==="status"),records,frames,reviews});
}));
