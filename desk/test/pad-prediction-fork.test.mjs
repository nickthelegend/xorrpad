import test from "node:test";
import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {fileURLToPath,pathToFileURL} from "node:url";
import path from "node:path";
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
  const endTs=Math.floor(Date.now()/1000)+900;
  if(process.env.PYTH_API_KEY){
    const {TEMPLATES}=await load("markets"),{createRecurring}=await load("run");
    const record=await createRecurring(context,TEMPLATES.find(t=>t.symbol==="SOL" && t.periodSeconds===3600),endTs);
    return {market:record.market,signature:record.createSignature,oracle:true};
  }
  const created=await context.create({marketId:Date.now()%2**40+1,endTs,name:"XORR fork trade-path test, no oracle",depositRaw});
  return {...created,oracle:false};
}
test("both outcome pills propose the keeper market and YES confirms the fork fill",
 {skip:process.env.XORR_LOCALFORK!=="1"},async()=>withForkDesk(async({call,press,next,pad,conn,genesis,who,fundTokens})=>{
  const created=await openKeeperMarket(conn,fundTokens);
  // The operator authorizes exactly these two outcome instruments in the fresh fork desk.
  const limits={allow:["yes","no"].map(side=>"pmamm:"+created.market+":"+side),max_trade_usd:5,max_day_usd:10};
  await call("/memory/seed",{limits});
  const steps=[],records=[];
  for(const side of ["yes","no"]){
    const start=pad.history.length;
    press("desk:prediction");
    const ticket=await next(start,m=>m.page==="prediction");assert.ok(ticket.creator);assert.equal(ticket.market,created.market);records.push(ticket);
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
    pad.key("yes",{heldMs:800});
    const receipt=await next(start,m=>m.type==="receipt" && m.signature);
    const tx=await conn.getTransaction(receipt.signature,{maxSupportedTransactionVersion:0});assert.ok(tx);assert.equal(tx.meta.err,null);
    const after=await balance();assert.ok(after>before);
    steps.push({side,market:ticket.market,yesPrice,mint,owner:who.toBase58(),beforeRaw:String(before),afterRaw:String(after),signature:receipt.signature,slot:tx.slot,sizeUsd:signal.sizeUsd});
  }
  const last=pad.history.length;
  press("desk:outcome",{side:"no",ticket:records.at(-1).id});
  const rejected=await wait(()=>pad.history.slice(last).find(m=>m.page==="error"));
  assert.equal(rejected.detail,"Refresh prediction ticket");records.push(rejected);
  await writeFile(new URL("../../docs/proof/pad-prediction-fork.json",import.meta.url),JSON.stringify({network:"local fork",genesis,
    at:new Date().toISOString(),status:pad.history.find(m=>m.type==="status"),created,limits,records,frames:[{name:"prediction",choice:0},{name:"prediction_no",choice:1},{name:"desk_error"}],steps},null,2)+"\n");
}));
