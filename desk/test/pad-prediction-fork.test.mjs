import test from "node:test";
import assert from "node:assert/strict";
import {savePadProof} from "./pad-proof.mjs";
import {fileURLToPath,pathToFileURL} from "node:url";
import path from "node:path";
import {base58} from "../main/pad-v2.mjs";
import {createHash} from "node:crypto";
import {setTimeout as delay} from "node:timers/promises";
import {execFileSync} from "node:child_process";
import {PublicKey} from "@solana/web3.js";
import {getAssociatedTokenAddress} from "@solana/spl-token";
import * as pmamm from "../main/chains/pmamm.mjs";
import {withForkDesk,wait} from "./hardware-fork-operator.mjs";
// Only provision the keeper market here. Both subsequent purchases must originate at the pad.
async function openKeeperMarket(conn,fundTokens){
  const root=process.env.XORR_V2_SERVER || fileURLToPath(new URL("../../../xorr-v2/server",import.meta.url));
  const file=name=>path.join(root,"keeper",name+".mjs");
  const load=name=>import(pathToFileURL(file(name)).href);
  const {forkConfig,guard,MINT}=await load("guards");
  assert.ok(forkConfig());await guard(conn);
  const {publicCreator,ensureDirectories}=await load("paths");
  await ensureDirectories();
  execFileSync(process.execPath,[file("keygen")],{stdio:["ignore","ignore","pipe"]});
  const owner=new PublicKey(await publicCreator());
  const {raw:depositRaw}= (await load("markets")).depositAmount();
  await conn.confirmTransaction(await conn.requestAirdrop(owner,2e9),"confirmed");
  await fundTokens(owner,MINT,depositRaw+10000000n);
  const context={...await (await load("chain")).signingContext(conn),connection:conn};
  const endTs=Math.floor(Date.now()/1000)+330;
  if(process.env.PYTH_API_KEY){
    const {TEMPLATES}=await load("markets"),{createRecurring}=await load("run");
    const record=await createRecurring(context,TEMPLATES.find(t=>t.symbol==="SOL" && t.periodSeconds===3600),endTs);
    return {market:record.market,signature:record.createSignature,oracle:true,resolve:async()=>{
      while(Date.now()<1000*(endTs+2))await delay(1000);
      const {resolveOne}=await load("resolve");
      for(let i=0;i<20;i++){const e=await resolveOne(context,record);if(e)return {signature:e.resolveSignature,outcome:e.outcome,publishTime:e.publishTime};await delay(30000);}
      throw Error("No exact-time Pyth observation");
    }};
  }
  const created=await context.create({marketId:Date.now()%2**40+1,endTs,name:"XORR fork trade-path test, no oracle",depositRaw});
  return {...created,oracle:false};
}
test("both outcome pills propose the keeper market and YES confirms the fork fill",
 {skip:process.env.XORR_LOCALFORK!=="1"},async()=>withForkDesk(async({call,press,next,pad,conn,genesis,fundTokens})=>{
  const state=await pad.driver.call({command:"status"}),who=new PublicKey(state.venuePublicKey);
  await conn.confirmTransaction(await conn.requestAirdrop(who,1e9),"confirmed");
  await fundTokens(who,pmamm.COLLATERAL.toBase58(),20000000n);
  const steps=[],records=[],frames=[],reviews=[];
  const capture=(r,name,choice=0)=>{records.push(r);frames.push({name,choice});};
  const request=async(action,fields={},page="market_tools")=>{
    const start=pad.history.length;press(action,fields);return next(start,m=>m.page===page);
  };
  const noMarket=await request("desk:prediction");
  assert.equal(noMarket.headline,"Markets unavailable");
  capture(noMarket,"prediction_no_market");
  const created=await openKeeperMarket(conn,fundTokens);
  const first=await request("desk:prediction",{},"prediction");
  const browse=await request("desk:browse",{ticket:first.id});
  const empty=await request("desk:ticket_action",{ticket:browse.id,command:"positions"});
  assert.equal(empty.headline,"No positions");assert.equal(empty.rows.length,0);
  assert.ok(!empty.actions.some(([,command])=>command==="nextPosition"));
  capture(empty,"prediction_positions_empty");
  // The operator authorizes exactly these two outcome instruments in the fresh fork desk.
  const limits={allow:["yes","no"].map(side=>"pmamm:"+created.market+":"+side),max_trade_usd:5,max_day_usd:10};
  await call("/memory/seed",{limits});
  for(const side of ["yes","no"]){
    const start=pad.history.length;
    press("desk:prediction");
    const ticket=await next(start,m=>m.page==="prediction");assert.ok(ticket.creator);assert.equal(ticket.market,created.market);capture(ticket,side==="yes"?"prediction":"prediction_no",side==="yes"?0:1);
    const owned=(await pmamm.ours(ticket.creator)).find(m=>m.market===ticket.market);
    const yesPrice=await pmamm.price(ticket.market,{fresh:true});
    assert.equal(ticket.yesCents,Math.round(yesPrice*100));
    assert.equal(ticket.noCents,Math.round((1-yesPrice)*100));
    const mint=side==="yes"?owned.yesMint:owned.noMint;
    const account=await getAssociatedTokenAddress(new PublicKey(mint),who);
    const balance=async()=>{if(!await conn.getAccountInfo(account))return 0n;return BigInt((await conn.getTokenAccountBalance(account)).value.amount);};
    const before=await balance();
    press("desk:outcome",{side,ticket:ticket.id});
    const signal=await next(start,m=>m.type==="signal");assert.match(signal.market,new RegExp(ticket.market+":"+side+"$"));
    pad.review=null;pad.key("yes",{heldMs:800});
    const review=await wait(()=>pad.review);assert.ok(review.ok);assert.ok(review.reviewRows.includes("pm-AMM swap"));
    const signed=await pad.approveSign({heldMs:3800});assert.ok(signed.ok,signed.error);
    reviews.push({name:"prediction_"+side+"_review",rows:review.reviewRows,selected:1,remainingMs:pad.request.remainingMs,fingerprint:base58(Buffer.from(signed.messageHash,"hex")).slice(0,6)});

    const receipt=await next(start,m=>m.type==="receipt" && m.signature);
    const tx=await conn.getTransaction(receipt.signature,{maxSupportedTransactionVersion:0});assert.ok(tx);assert.equal(tx.meta.err,null);
    const after=await balance();assert.ok(after>before);
    assert.equal(createHash("sha256").update(tx.transaction.message.serialize()).digest("hex"),signed.messageHash);
    assert.ok(tx.transaction.message.staticAccountKeys[0].equals(who));
    steps.push({side,market:ticket.market,yesPrice,mint,owner:who.toBase58(),beforeRaw:String(before),afterRaw:String(after),signature:receipt.signature,slot:tx.slot,sizeUsd:signal.sizeUsd,ownerMessageHash:signed.messageHash});
  }
  const last=pad.history.length;
  press("desk:outcome",{side:"no",ticket:records.at(-1).id});
  const rejected=await wait(()=>pad.history.slice(last).find(m=>m.page==="error"));
  assert.equal(rejected.headline,"Refresh ticket");
  assert.equal(rejected.detail,"Refresh prediction ticket");capture(rejected,"desk_error");
  async function positions(){
    const entry=await request("desk:prediction",{},"prediction");
    const browse=await request("desk:browse",{ticket:entry.id});capture(browse,"prediction_browse");
    return request("desk:ticket_action",{ticket:browse.id,command:"positions"});
  }
  let position=await positions();capture(position,"prediction_position_yes");
  const priceRows=[position];
  position=await request("desk:ticket_action",{ticket:position.id,command:"nextPosition"});capture(position,"prediction_position_no");priceRows.push(position);
  for(const [i,row] of priceRows.entries()){
    assert.equal(row.rows[0][0],"Average");assert.notEqual(row.rows[0][1],"—");
    const shares=Number(BigInt(steps[i].afterRaw)-BigInt(steps[i].beforeRaw))/1e6;
    assert.ok(Math.abs(Number(row.rows[0][1].slice(1))-5/shares)<0.000051);
    assert.match(row.rows[2][1],/^-?\$\d/);
    assert.ok(row.actions.some(([,command])=>command==="nextPosition"));
    assert.ok(Math.abs(Number(row.rows[2][1].replace("$",""))-(Number(row.rows[1][1].slice(1))*shares-5))<0.002);
  }
  let resolution={status:"BLOCKED",need:"PYTH_API_KEY"},claim={...resolution};
  if(created.oracle){
    resolution=await created.resolve();
    const start=pad.history.length;press("desk:prediction");
    let menu=await next(start,m=>m.page==="market_tools" || m.page==="prediction");
    if(menu.page==="prediction")menu=await request("desk:browse",{ticket:menu.id});
    let winning=await request("desk:ticket_action",{ticket:menu.id,command:"positions"});
    if(!winning.actions.some(a=>a[1]==="claim"))winning=await request("desk:ticket_action",{ticket:winning.id,command:"nextPosition"});
    assert.ok(winning.actions.some(a=>a[1]==="claim"));
    capture(winning,"prediction_winning_position");
    const offer=await request("desk:ticket_action",{ticket:winning.id,command:"claim"});
    capture(offer,"prediction_claim_quote");
    pad.review=null;const receipt=request("desk:ticket_action",{ticket:offer.id,command:"authorize"});
    const review=await wait(()=>pad.review);
    const signed=await pad.approveSign({heldMs:3800});assert.ok(signed.ok,signed.error);
    reviews.push({name:"prediction_claim_review",rows:review.reviewRows,selected:1,remainingMs:pad.request.remainingMs,fingerprint:base58(Buffer.from(signed.messageHash,"hex")).slice(0,6)});
    const result=await receipt;assert.equal(result.headline,"Winnings claimed");capture(result,"prediction_claim_receipt");
    const signature=base58(Buffer.from(signed.signature,"hex"));
    const tx=await conn.getTransaction(signature,{commitment:"confirmed",maxSupportedTransactionVersion:0});
    assert.ok(tx);assert.equal(tx.meta.err,null);
    assert.equal(createHash("sha256").update(tx.transaction.message.serialize()).digest("hex"),signed.messageHash);
    const collateral=rows=>rows.filter(b=>b.owner===who.toBase58() && b.mint===pmamm.COLLATERAL.toBase58()).reduce((sum,b)=>sum+BigInt(b.uiTokenAmount.amount),0n);
    const payout=collateral(tx.meta.postTokenBalances)-collateral(tx.meta.preTokenBalances);
    assert.ok(payout>0n);
    claim={status:"confirmed",slot:tx.slot,signature,messageHash:signed.messageHash,payoutRaw:String(payout)};
  }
  await savePadProof(new URL("../../docs/proof/pad-predict.json",import.meta.url),"fork",{network:"local fork",genesis,
    at:new Date().toISOString(),status:pad.history.find(m=>m.type==="status"),created,limits,records,frames,reviews,steps,resolution,claim});
}));
