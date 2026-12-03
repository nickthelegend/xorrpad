// MIT · Copyright (c) 2026 Nivesh Gajengi
import {createHash} from "node:crypto";
import {VersionedTransaction} from "@solana/web3.js";
import {attachPadSignature} from "./pad-signer.mjs";
import {assertSigningCluster} from "./session-wallet.mjs";
import {genesisOk} from "./localfork.mjs";

export async function signVenueOrder(peer,link,order,connection,armed){
  const {owner,expires,id,cluster,summary}=order;
  const check=async()=>{
    const genesisHash=await connection.getGenesisHash();
    if(!genesisOk(cluster,genesisHash,connection.rpcEndpoint))throw Error("Venue network changed");
    assertSigningCluster(cluster,{endpoint:connection.rpcEndpoint,genesisHash});
    if(expires<=Date.now() || !armed() || link.sessionPeer(peer.device)!==peer)throw Error("Venue review expired");
  };
  await check();
  if((await link.sessionStatus(peer.device)).venuePublicKey!==owner)throw Error("Fund the pad venue owner");
  const tx=order.tx;
  const signed=await link.signSession(peer.device,{unsignedTx:Buffer.from(tx.serialize()).toString("base64"),cluster,signalId:id,
    remainingMs:Math.max(1,expires-Date.now()),quoteRows:summary,venueOwner:true,rpcEndpoint:connection.rpcEndpoint});
  if(!signed.ok)throw Error(signed.error || "Pad refused order");
  attachPadSignature(tx,signed,owner,{venueOwner:true});await check();
  if(!(await connection.isBlockhashValid(tx.message.recentBlockhash,{commitment:"confirmed"})).value)throw Error("Blockhash expired. Refresh ticket");
  await check();
  return Buffer.from(tx.serialize()).toString("base64");
}

// Review a public owner's exact message without producing an owner signature.
export async function reviewSimulation(peer,link,order,connection){
  const tx=VersionedTransaction.deserialize(order.tx.serialize());tx.signatures=tx.signatures.map(()=>new Uint8Array(64));
  const hash=createHash("sha256").update(tx.message.serialize()).digest("hex");
  let listener,timer;
  const answer=new Promise((resolve,reject)=>{
    listener=r=>{if(r.device===peer.device && r.id===order.id && r.messageHash===hash)r.accepted && !r.blind?resolve():reject(Error("Clear review refused"));};
    timer=setTimeout(()=>reject(Error("Simulation review expired")),Math.max(1,order.expires-Date.now()));timer.unref();
    link.on("clear_approval",listener);
  });
  answer.catch(()=>{});
  try{
    await link.clearSign(peer.device,{unsignedTx:Buffer.from(tx.serialize()).toString("base64"),cluster:"mainnet-beta",rpcEndpoint:connection.rpcEndpoint,
      signalId:order.id,remainingMs:Math.max(1,order.expires-Date.now()),quoteRows:["Simulation only",...order.summary]});
    await answer;
  }finally{clearTimeout(timer);link.off("clear_approval",listener);}
}
