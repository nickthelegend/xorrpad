// Paired encrypted simulator, production native signer and real accounts. Run only on the pinned loopback fork.
import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp, rm, readFile, writeFile} from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {createRequire} from "node:module";
import {SessionPadSimulator} from "../../tools/padsim/session.mjs";
import {isLocalForkGenesis} from "../main/localfork.mjs";
import {readGrant} from "../main/grant.mjs";
const require=createRequire(import.meta.url);
const {Connection,Keypair,PublicKey}=require("@solana/web3.js");
const {getOrCreateAssociatedTokenAccount,mintTo}=require("@solana/spl-token");
const {AnchorProvider,Wallet}=require("@anchor-lang/core");
const {PmAmmClient}=require("@pm-amm/sdk");
const musdc=new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const wait=async fn=>{
  const end=Date.now()+40000;
  while(Date.now()<end){const value=await fn();if(value)return value;await delay(30);}
  throw Error("Timed out waiting for pad record");
};

test("owner sets, updates and revokes the fork grant from hardware keys",{skip:process.env.XORR_LOCALFORK!=="1"},async()=>{
  const rpc=process.env.PMAMM_RPC;
  assert.equal(rpc,process.env.SOLANA_RPC);
  const conn=new Connection(rpc,"confirmed"), genesis=await conn.getGenesisHash();
  assert.ok(isLocalForkGenesis(genesis,rpc));
  const dir=await mkdtemp(path.join(os.tmpdir(),"pad-hardware-"));
  process.env.XORR_USER_DATA=dir;process.env.PAD_TOKEN="hardware-fork";
  const {createServer}=await import("../main/server.mjs");
  const {Memory}=await import("../main/memory.mjs");
  const mem=new Memory({db:path.join(dir,"memory.db")}), server=createServer(mem);
  const pad=new SessionPadSimulator({device:"hardware-fork",serial:true,sessionStateFile:path.join(dir,"accounting")});
  const proof={network:"local fork",genesis,at:new Date().toISOString(),steps:[],records:[]};
  const localKey=async name=>Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(path.join(process.env.XORR_LOCALFORK_DIR,"keys",name+".json"),"utf8"))));
  let seq=0;
  const press=(action,fields={})=>pad.send({type:"key",edge:"down",id:"hardware:"+ ++seq,action,...fields});
  const record=async (action,page,fields={})=>{
    const start=pad.history.length;press(action,fields);
    return wait(()=>{
      const r=pad.history.slice(start).find(m=>m.type==="hardware");
      if(r){assert.equal(r.page,page,r.detail);return r;}
    });
  };
  try{
    await new Promise(r=>server.listen(0,"127.0.0.1",r));
    const address=await pad.listen(8714);
    const peer=server.padlink.attach(net.createConnection(address.port,"127.0.0.1"),"usb");
    await wait(()=>peer.candidate || server.padlink.pendingPairings.has(pad.device));
    server.padlink.pair(pad.pairing);await wait(()=>peer.verified && pad.verified);
    const owner=new PublicKey((await server.padlink.sessionStatus(pad.device)).publicKey);
    const trader=await localKey("trader"),authority=await localKey("mint-authority");
    await conn.confirmTransaction(await conn.requestAirdrop(owner,2e9),"confirmed");
    const ata=await getOrCreateAssociatedTokenAccount(conn,authority,musdc,owner);
    await mintTo(conn,authority,musdc,ata.address,authority,50e6);
    const pm=PmAmmClient.fromProvider(new AnchorProvider(conn,new Wallet(trader),{commitment:"confirmed"}),
      new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"),musdc);
    await pm.send.createMarket({name:"Fork grant review",durationSecs:3600,initialPriceBps:5000,depositUsdc:30});
    proof.status=await wait(()=>pad.history.find(m=>m.type==="status"));
    proof.records.push(await record("desk:autopilot","autopilot"),await record("desk:limits","limits"));
    for(const [action,per,day] of [["set",1,5],["update",2,2],["revoke",0,0]]){
      pad.review=null;
      const start=pad.history.length;
      press(action==="revoke"?"desk:revoke":"desk:set",{per,day,minutes:45});
      await wait(()=>{
        const error=pad.history.slice(start).find(m=>m.page==="error" || m.type==="result" && !m.ok);
        if(error)throw Error(error.detail || error.error);
        return pad.review;
      });
      const gesture={reviewed:true,heldMs:3800};
      const review=await pad.approveSign(gesture);
      assert.ok(review.ok,review.error);assert.ok(review.grant);
      const result=await wait(()=>pad.history.slice(start).find(m=>m.type==="hardware"));assert.equal(result.page,"limits",result.detail);
      const meta=JSON.parse(await readFile(path.join(dir,"grant.json"),"utf8"));
      const signature=action==="revoke"?meta.revokeSignature:meta.limitsSignature;
      const tx=await conn.getTransaction(signature,{maxSupportedTransactionVersion:0});assert.ok(tx);assert.equal(tx.meta.err,null);
      const grant=await readGrant(conn,meta.grant);
      if(action==="revoke")assert.equal(grant,null);
      else {assert.equal(grant.daily.cap,day);assert.equal(Number(grant.budgets[0].perTrade)/1e6,per);assert.equal(grant.expiresAt,meta.expiresAt);}
      proof.steps.push({action,signature,slot:tx.slot,owner:meta.owner,grant:meta.grant,per,day,expiresAt:grant?.expiresAt??null,rows:pad.review.reviewRows});
      if(action==="set"){
        const paused=await record("desk:pause","autopilot");assert.equal(paused.state,"Paused");proof.records.push(paused);
        assert.equal((await record("desk:resume","autopilot")).state,"On duty");
        await record("desk:trade","autopilot");
        const executor=await server.agentDesk.grants().trader();
        proof.fills=[];
        for(const side of ["yes","no"]){
          const fill=await executor.buyOutcome({market:meta.markets[0].address,side,usd:1,reason:"Hardware grant daily cap validation"});
          assert.ok(fill.ok,fill.error);proof.fills.push({side,signature:fill.signature,slot:fill.slot});
        }
        const duty=await record("desk:autopilot","autopilot");
        assert.equal(duty.spent,2);
        assert.equal(duty.headline,"Bought NO $1");assert.deepEqual(duty.trades,["Bought YES $1"]);
        proof.records.push(duty);
        await record("desk:pause","autopilot");
      }
      if(action==="update"){
        proof.records.push(result);assert.equal(grant.daily.spent,2);
        const executor=await server.agentDesk.grants().trader();
        const attempt=await executor.buyOutcome({market:meta.markets[0].address,side:"yes",usd:1,reason:"Verify the updated daily cap"});
        assert.equal(attempt.ok,false);assert.match(attempt.refused || attempt.error || "",/daily/i);
        proof.capRefusal={signature:attempt.signature,slot:attempt.slot,reason:attempt.refused || attempt.error};
        assert.equal((await readGrant(conn,meta.grant)).daily.spent,2);
      }
      const rows=pad.review.reviewRows;
      if(action!=="revoke")assert.ok(rows.includes("per UTC day $"+day.toFixed(2)));
      proof.reviews??=[];
      proof.reviews.push({name:"grant_"+action,rows,fingerprint:review.fingerprint || (await import("../main/pad-v2.mjs")).base58(
        (await import("node:crypto")).createHash("sha256").update(Buffer.from(pad.request.message,"hex")).digest()).slice(0,6),
        remainingMs:pad.request.remainingMs,selected:Math.max(0,rows.findIndex(row=>action==="revoke"?row.startsWith("sweep "):row.startsWith("per UTC day ")))});
      const signed = proof.reviews.at(-1);
      proof.reviews.push({...signed,name:"grant_"+action+"_hold",reviewed:gesture.reviewed,
        heldMs:gesture.heldMs,selected:rows.length-1});

    }
    proof.frames=["autopilot_asleep","limits_new","autopilot_paused","autopilot","limits"].map(name=>({name}));
    await writeFile(new URL("../../docs/proof/pad-grant-fork.json",import.meta.url),JSON.stringify(proof,null,2)+"\n");
  }finally{
    server.padlink.close();server.signals.close();await pad.close();server.closeAllConnections();await new Promise(r=>server.close(r));mem.stop();
    await rm(dir,{recursive:true,force:true});
  }
});
