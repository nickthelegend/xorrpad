// Shared real fork desk and encrypted simulator for alert and outcome tickets.
import {readFile,mkdtemp,rm} from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {Connection,Keypair,PublicKey} from "@solana/web3.js";
import {getOrCreateAssociatedTokenAccount,mintTo} from "@solana/spl-token";
import {SessionPadSimulator} from "../../tools/padsim/session.mjs";
import {isLocalForkGenesis} from "../main/localfork.mjs";
import assert from "node:assert/strict";
export const wait=async fn=>{const end=Date.now()+60000;while(Date.now()<end){const result=await fn();if(result)return result;await delay(50);}throw Error("Timed out waiting for fork desk");};
export async function withForkDesk(run){
  const rpc=process.env.SOLANA_RPC, conn=new Connection(rpc,"confirmed"), genesis=await conn.getGenesisHash();
  assert.ok(isLocalForkGenesis(genesis,rpc));assert.equal(process.env.PMAMM_RPC,rpc);
  const dir=await mkdtemp(path.join(os.tmpdir(),"hardware-test-"));process.env.XORR_USER_DATA=dir;process.env.PAD_TOKEN="hardware-test";
  const {Memory}=await import("../main/memory.mjs"),{createServer}=await import("../main/server.mjs");
  const mem=new Memory({db:path.join(dir,"memory.db")}),server=createServer(mem);
  const pad=new SessionPadSimulator({device:"ticket-pad",serial:true,sessionStateFile:path.join(dir,"native-state")});
  try{
    await new Promise(r=>server.listen(0,"127.0.0.1",r));const address=await pad.listen(8714);
    const peer=server.padlink.attach(net.createConnection(address.port,"127.0.0.1"),"usb");
    await wait(()=>peer.candidate || server.padlink.pendingPairings.has(pad.device));server.padlink.pair(pad.pairing);
    await wait(()=>peer.verified && pad.verified);
    const call=async (path,body)=>{
      const res=await fetch("http://127.0.0.1:"+server.address().port+path,{method:body?"POST":"GET",
        headers:{authorization:"Bearer hardware-test","content-type":"application/json"},body:body?JSON.stringify(body):undefined});
      const result=await res.json();assert.ok(res.ok,result.error);return result;
    };
    await call("/memory/seed",{});
    const who=new PublicKey((await call("/session-wallet",{})).publicKey);process.env.SOLANA_ADDRESS=who.toBase58();
    await call("/wallet/mode",{mode:"session"});
    const authority=Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(path.join(process.env.XORR_LOCALFORK_DIR,"keys/mint-authority.json"),"utf8"))));
    await conn.confirmTransaction(await conn.requestAirdrop(who,2e9),"confirmed");
    const fundTokens=async(owner,address,raw)=>{
      const mint=new PublicKey(address),ata=await getOrCreateAssociatedTokenAccount(conn,authority,mint,owner);
      await mintTo(conn,authority,mint,ata.address,authority,raw);
    };
    for(const address of ["EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v","3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"]){
      await fundTokens(who,address,25000000);
    }
    let seq=0;
    const press=(action,fields={})=>pad.send({type:"key",id:"ticket-"+ ++seq,action,edge:"down",...fields});
    const next=async(start,fn)=>{try{return await wait(()=>{
      const rows=pad.history.slice(start), error=rows.find(m=>m.page==="error" || m.type==="error" || m.type==="result" && m.ok===false || m.type==="signal_state" && ["failed","rejected","expired"].includes(m.state));
      if(error)throw Error(error.detail || error.error || error.fix || error.state);
      return rows.find(fn);
    });}catch(e){
      const trail=pad.history.slice(start).filter(m=>m.type!=="status").slice(-10).map(m=>[m.type,m.page,m.state,m.code].filter(Boolean).join("/"));
      throw Error(e.message+" (pad records: "+trail.join(", ")+")");
    }};
    await run({call,press,next,pad,conn,genesis,who,fundTokens});
  }finally{
    server.padlink.close();server.signals.close();await pad.close();server.closeAllConnections();
    await new Promise(r=>server.close(r));mem.stop();await rm(dir,{recursive:true,force:true});
  }
}
