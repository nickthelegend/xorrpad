// MIT · Copyright (c) 2026 Nivesh Gajengi
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile,writeFile,mkdtemp,rm} from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {createHash} from "node:crypto";
import net from "node:net";
import {setTimeout as delay} from "node:timers/promises";
import {Connection,Keypair,PublicKey,Transaction,TransactionInstruction,ComputeBudgetProgram} from "@solana/web3.js";
import {decodeTrader,calculateLiquidationPriceUsd} from "@ellipsis-labs/rise";
import {CrewPadSimulator} from "../../tools/padsim/crew.mjs";
import {isLocalForkGenesis} from "../main/localfork.mjs";
const wait=async fn=>{
  const end=Date.now()+30000;
  while(Date.now()<end){const v=fn();if(v)return v;await delay(30);}
  throw Error("Pad response timed out");
};
test("Phoenix ticket routes, simulates margin, obtains a device signature and fills on the fork",
 {skip:process.env.XORR_PAD_PERP_TEST!=="1"},async()=>{
  const rpc=process.env.SOLANA_RPC,c=new Connection(rpc,"confirmed"),genesis=await c.getGenesisHash();
  assert.ok(isLocalForkGenesis(genesis,rpc));
  const data=async name=>JSON.parse(await readFile(path.join(process.env.XORR_PHOENIX_FORK_DIR,name+".json"),"utf8"));
  const meta=await data("meta"),flows=await data("flows"),trader=Keypair.fromSecretKey(Uint8Array.from(await data("trader"))),
    onboarder=Keypair.fromSecretKey(Uint8Array.from(await data("onboarder")));
  for(const who of [trader,onboarder])await c.confirmTransaction(await c.requestAirdrop(who.publicKey,2e9),"confirmed");
  for(const [flow,signers] of [[flows.register,[trader,onboarder]],[flows.deposit,[trader]]]){
    const tx=new Transaction({feePayer:trader.publicKey,...await c.getLatestBlockhash()}).add(
      ComputeBudgetProgram.setComputeUnitLimit({units:1000000}),...flow.map(i=>new TransactionInstruction({programId:new PublicKey(i.programId),
        data:Buffer.from(i.data,"base64"),keys:i.keys.map(k=>({...k,pubkey:new PublicKey(k.pubkey)}))})));
    tx.sign(...signers);
    const sig=await c.sendRawTransaction(tx.serialize());assert.equal((await c.confirmTransaction(sig,"confirmed")).value.err,null);
  }
  const dir=await mkdtemp(path.join(os.tmpdir(),"perp-ticket-"));process.env.XORR_USER_DATA=dir;process.env.PAD_TOKEN="perp-fork";
  const {Memory}=await import("../main/memory.mjs"),{createServer}=await import("../main/server.mjs");
  const mem=new Memory({db:path.join(dir,"memory.db")}),server=createServer(mem),pad=new CrewPadSimulator({device:"perp-pad",serial:true});
  try{
    await new Promise(r=>server.listen(0,"127.0.0.1",r));const address=await pad.listen(8714);
    const peer=server.padlink.attach(net.createConnection(address.port,"127.0.0.1"),"usb");
    await wait(()=>peer.candidate || server.padlink.pendingPairings.has(pad.device));server.padlink.pair(pad.pairing);
    await wait(()=>peer.verified && pad.verified);
    pad.send({type:"key",edge:"down",id:"short-preview",action:"desk:perp",side:"short",size:40,leverage:3});
    const short=await wait(()=>pad.history.find(m=>m.page==="perp"));assert.ok(short.id && short.liquidation>0,short.detail);
    pad.send({type:"key",edge:"down",id:"ticket-1",action:"desk:perp",side:"long",size:50,leverage:2});
    const ticket=await wait(()=>pad.history.find(m=>m.type==="hardware" && m!==short));assert.equal(ticket.page,"perp",ticket.detail);
    assert.ok(ticket.id && ticket.liquidation>0,ticket.detail);
    pad.send({type:"key",edge:"down",id:"ticket-2",action:"desk:perp_sign",ticket:ticket.id});
    const review=await wait(()=>pad.review);assert.ok(review.ok,JSON.stringify(review));const approval=await pad.approveCrew({reviewed:true,heldMs:800});
    assert.ok(approval.ok,approval.error);
    const result=await wait(()=>pad.history.find(m=>m.type==="hardware" && m!==short && m!==ticket));assert.equal(result.page,"perp_fill",result.detail);
    const tx=await c.getTransaction(result.signature,{maxSupportedTransactionVersion:0});assert.ok(tx);assert.equal(tx.meta.err,null);
    assert.equal(createHash("sha256").update(tx.transaction.message.serialize()).digest("hex"),result.messageHash);
    const landed=decodeTrader((await c.getAccountInfo(new PublicKey(meta.traderPda))).data);
    const position=landed.positions.entries[0].value;
    assert.equal(result.inputs.collateralUsd,Number(landed.state.quoteLotCollateral)/1e6);
    assert.equal(result.inputs.entryPriceUsd,-Number(position.virtualQuoteLotPosition)/1e6/result.inputs.positionSize);
    assert.equal(calculateLiquidationPriceUsd(result.inputs),ticket.liquidation);
    assert.ok(position.baseLotPosition>0n);assert.equal(approval.messageHash,result.messageHash);
    await writeFile(new URL("../../docs/proof/pad-perp-fork.json",import.meta.url),JSON.stringify({network:"local fork",genesis,
      at:new Date().toISOString(),status:pad.history.find(m=>m.type==="status"),records:[short,ticket,result],frames:[{name:"perp_short"},{name:"perp"},{name:"perp_fill"}],
      reviews:[{name:"perp_review",rows:review.reviewRows,selected:review.reviewRows.findIndex(r=>r.includes("Phoenix")),
        remainingMs:review.remainingMs,fingerprint:review.fingerprint}],devicePublicKey:peer.candidate.pk,approval,signature:result.signature,slot:tx.slot,baseLotPosition:String(position.baseLotPosition),
      virtualQuoteLotPosition:String(position.virtualQuoteLotPosition),math:"Phoenix Rise calculateLiquidationPriceUsd on simulated post-fill account"},null,2)+"\n");
  }finally{
    server.padlink.close();server.signals.close();await pad.close();server.closeAllConnections();
    await new Promise(r=>server.close(r));mem.stop();await rm(dir,{recursive:true,force:true});
  }
});
