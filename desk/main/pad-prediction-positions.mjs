// MIT · Copyright (c) 2026 Nivesh Gajengi
import {PublicKey} from "@solana/web3.js";
import {getAssociatedTokenAddressSync} from "@solana/spl-token";
import * as pm from "./chains/pmamm.mjs";

// Use confirmed balance changes. A transfer, an unreadable transaction or
// incomplete history makes the acquisition cost unknown until the balance resets.
export function outcomeBasis(events,current){
  let balance=0n,basis=null;
  for(const {before,after,paid} of events){
    if(before!==balance)basis=null;
    if(before===0n)basis=0;
    if(after>before)basis=basis==null || paid==null?null:basis+paid;
    else if(after<before && basis!=null)basis=before?basis*Number(after)/Number(before):0;
    balance=after;
  }
  return balance===current && current>0n && basis!=null?basis/(Number(current)/1e6):null;
}
async function costBasis(c,owner,mint,market,balance){
  const ata=getAssociatedTokenAddressSync(new PublicKey(mint),new PublicKey(owner));
  const signatures=await c.getSignaturesForAddress(ata,{limit:48},"confirmed");
  const events=[];
  for(const s of signatures.reverse()){
    if(s.err)continue;
    const tx=await c.getTransaction(s.signature,{commitment:"confirmed",maxSupportedTransactionVersion:0});
    if(!tx?.meta)return null;
    const m=tx.transaction.message,keys=m.getAccountKeys({accountKeysFromLookups:tx.meta.loadedAddresses});
    const token=(rows,id)=>rows.filter(b=>b.owner===owner && b.mint===id).reduce((sum,b)=>sum+BigInt(b.uiTokenAmount.amount),0n);
    const before=token(tx.meta.preTokenBalances,mint),after=token(tx.meta.postTokenBalances,mint);
    const instructions=m.compiledInstructions.filter(i=>keys.get(i.programIdIndex).equals(pm.PROGRAM));
    const ix=instructions[0];
    let paid=null;
    if(instructions.length===1 && ix.data.length===25 && Buffer.from(ix.data).subarray(0,8).toString("hex")==="f8c69e91e17587c8" &&
       ix.data[8]<=1 && keys.get(ix.accountKeyIndexes[0]).toBase58()===owner && keys.get(ix.accountKeyIndexes[1]).toBase58()===market &&
       keys.get(ix.accountKeyIndexes[ix.data[8]===0?3:4]).toBase58()===mint){
      const actual=token(tx.meta.preTokenBalances,pm.COLLATERAL.toBase58())-token(tx.meta.postTokenBalances,pm.COLLATERAL.toBase58());
      if(actual===Buffer.from(ix.data).readBigUInt64LE(9))paid=Number(actual)/1e6;
    }
    events.push({before,after,paid});
  }
  return outcomeBasis(events,balance);
}
export async function keeperPositions(owner,creator){
  const [positions,owned,c]=await Promise.all([pm.positions(owner,{fresh:true}),pm.ours(creator),pm.devnetConnection()]);
  const out=[];
  for(const p of positions){
    const m=owned.find(m=>m.market===p.market);if(!m)continue;
    const yes=m.resolved?(m.winningSide==="yes"?1:m.winningSide==="no"?0:null):await pm.price(p.market,{fresh:true});
    for(const side of ["yes","no"]){
      const shares=p[side];if(!(shares>0))continue;
      const mark=yes==null?null:side==="yes"?yes:1-yes;
      const avg=await costBasis(c,owner,m[side+"Mint"],m.market,BigInt(p[side+"Raw"])).catch(()=>null);
      out.push({market:m.market,name:p.name,side,shares,avg,mark,pnl:avg!=null && mark!=null?shares*(mark-avg):null,
        resolved:m.resolved,claimable:m.resolved && m.winningSide===side});
    }
  }
  return out;
}
