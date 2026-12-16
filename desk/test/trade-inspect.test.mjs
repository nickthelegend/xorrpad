/** The desk's own decode of a trade before any wallet signs it (clear-sign.mjs inspectTrade), run on the real builder
 * bytes the firmware fixtures captured (Jupiter v6 route, pm-AMM swap, Phoenix order) and on tampered copies of them.
 * No network: the lookup tables are the captured mainnet table accounts. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Keypair,PublicKey,SystemProgram,TransactionInstruction,TransactionMessage,VersionedTransaction} from '@solana/web3.js';
import {getAssociatedTokenAddressSync,createApproveInstruction,createTransferCheckedInstruction,createCloseAccountInstruction,
  createSetAuthorityInstruction,AuthorityType} from '@solana/spl-token';
import {inspectTrade,approvedFill,assertVenuePrograms,VENUE_PROGRAMS} from '../main/clear-sign.mjs';
import {VersionedMessage} from '@solana/web3.js';

const fixture=name=>JSON.parse(readFileSync(new URL(`../../firmware/test/fixtures/${name}.json`,import.meta.url)));
const load=name=>{const f=fixture(name);return {f,tx:VersionedTransaction.deserialize(Buffer.from(f.unsignedTx,'base64'))};};
const owner=tx=>tx.message.staticAccountKeys[0].toBase58();
const refused=(fn,re)=>assert.throws(fn,e=>/^transaction refused: /.test(e.message) && re.test(e.message));
const USDC='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',WSOL='So11111111111111111111111111111111111111112';
const JUP='JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4',DLMM='LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo';
const jupIx=tx=>tx.message.compiledInstructions.find(ix=>tx.message.staticAccountKeys[ix.programIdIndex]?.toBase58()===JUP);
// The approved quote the fixture's route was built from, read back from its own bytes.
const routeExpect={inputMint:WSOL,outputMint:USDC,inAmount:'10000000',minOut:'826007',slippageBps:100};

test('real Jupiter v6 route bytes decode to the owner\'s own USDC account, the quoted amount and minimum',()=>{
 for(const name of ['jupiter-route','jupiter-known-route']){
  const {f,tx}=load(name),r=inspectTrade(tx,{owner:owner(tx),venue:'jupiter',tables:f.tables});
  const swap=r.rows.find(x=>x.what==='Jupiter swap');
  assert.equal(swap.outputMint,USDC);
  assert.equal(swap.to,getAssociatedTokenAddressSync(new PublicKey(USDC),new PublicKey(owner(tx))).toBase58());
  assert.equal(swap.inAmount,'10000000');
  assert.ok(r.priorityLamports<=10_000_000);
 }
 const {f,tx}=load('jupiter-route');
 assert.doesNotThrow(()=>inspectTrade(tx,{owner:owner(tx),venue:'jupiter',tables:f.tables,expect:routeExpect}));
 // Jupiter's otherAmountThreshold rounds up (mainnet Dec 16: floor 89566092, threshold 89566093): one unit passes, two do not.
 assert.doesNotThrow(()=>inspectTrade(tx,{owner:owner(tx),venue:'jupiter',tables:f.tables,expect:{...routeExpect,minOut:'826008'}}));
 refused(()=>inspectTrade(tx,{owner:owner(tx),venue:'jupiter',tables:f.tables,expect:{...routeExpect,minOut:'826009'}}),/below the approved 826009/);
 // The quoted output itself must not be lower than the approved quote's.
 const quoted=(()=>{const d=Buffer.from(jupIx(tx).data);return d.readBigUInt64LE(d.length-11);})();
 refused(()=>inspectTrade(tx,{owner:owner(tx),venue:'jupiter',tables:f.tables,expect:{...routeExpect,outAmount:String(quoted+1n)}}),/quotes \d+ out, approved/);
});

test('tampered Jupiter bytes are refused: other amount, lower minimum, output redirected, platform fee, other mint',()=>{
 const base=load('jupiter-route'),o=owner(base.tx),t=base.f.tables;
 // Amount: the in_amount field (19 bytes from the end of the route data).
 {const {tx}=load('jupiter-route'),ix=jupIx(tx),d=Buffer.from(ix.data);d.writeBigUInt64LE(20_000_000n,d.length-19);ix.data=new Uint8Array(d);
  refused(()=>inspectTrade(tx,{owner:o,venue:'jupiter',tables:t,expect:routeExpect}),/spends 20000000, approved 10000000/);}
 // Minimum: slippage raised to 50%.
 {const {tx}=load('jupiter-route'),ix=jupIx(tx),d=Buffer.from(ix.data);d.writeUInt16LE(5000,d.length-3);ix.data=new Uint8Array(d);
  refused(()=>inspectTrade(tx,{owner:o,venue:'jupiter',tables:t,expect:routeExpect}),/minimum \d+ is below the approved 826007/);}
 // Destination: the optional destination_token_account (slot 4) pointed at another account.
 {const {tx}=load('jupiter-route'),ix=jupIx(tx);ix.accountKeyIndexes[4]=ix.accountKeyIndexes[2];
  refused(()=>inspectTrade(tx,{owner:o,venue:'jupiter',tables:t}),/output redirected/);}
 // Destination: the user destination account (slot 3) swapped for the source account.
 {const {tx}=load('jupiter-route'),ix=jupIx(tx);ix.accountKeyIndexes[3]=ix.accountKeyIndexes[2];
  refused(()=>inspectTrade(tx,{owner:o,venue:'jupiter',tables:t}),/output goes to .*not your/);}
 // Platform fee byte.
 {const {tx}=load('jupiter-route'),ix=jupIx(tx),d=Buffer.from(ix.data);d[d.length-1]=50;ix.data=new Uint8Array(d);
  refused(()=>inspectTrade(tx,{owner:o,venue:'jupiter',tables:t}),/platform fee/);}
 // Swapped mint: the approval was for another output token.
 refused(()=>inspectTrade(base.tx,{owner:o,venue:'jupiter',tables:t,expect:{...routeExpect,outputMint:'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'}}),/buys EPjF.*approved Es9v/);
 refused(()=>inspectTrade(base.tx,{owner:o,venue:'jupiter',tables:t,expect:{...routeExpect,inputMint:USDC}}),/sells another mint/);
 // Higher slippage than approved.
 refused(()=>inspectTrade(base.tx,{owner:o,venue:'jupiter',tables:t,expect:{...routeExpect,slippageBps:10}}),/slippage 15 bps, approved 10/);
 // Another owner.
 refused(()=>inspectTrade(base.tx,{owner:Keypair.generate().publicKey.toBase58(),venue:'jupiter',tables:t}),/fee payer and the only signer/);
 // Missing lookup tables.
 refused(()=>inspectTrade(base.tx,{owner:o,venue:'jupiter',tables:[]}),/lookup tables do not resolve/);
});

test('programs outside the venue, token approvals, transfers, authority changes and foreign closes are refused',()=>{
 const pair=Keypair.generate(),me=pair.publicKey,thief=Keypair.generate().publicKey,usdc=new PublicKey(USDC);
 const myUsdc=getAssociatedTokenAddressSync(usdc,me),theirUsdc=getAssociatedTokenAddressSync(usdc,thief);
 const {tx:jt,f:jf}=load('jupiter-route');
 const phoenix=load('phoenix-long');
 refused(()=>inspectTrade(phoenix.tx,{owner:owner(phoenix.tx),venue:'jupiter',tables:[]}),/program EtrnLz.* is not part of a jupiter trade/);
 refused(()=>inspectTrade(jt,{owner:owner(jt),venue:'phoenix',tables:jf.tables}),/program JUP6.* is not part of a phoenix trade/);
 refused(()=>inspectTrade(jt,{owner:owner(jt),venue:'nowhere',tables:jf.tables}),/unknown venue/);
 const build=(...ixs)=>new VersionedTransaction(new TransactionMessage({payerKey:me,recentBlockhash:SystemProgram.programId.toBase58(),instructions:ixs}).compileToV0Message());
 // A pm-AMM style trade with one extra instruction each time.
 const pm=load('pmamm-yes'),pmIxs=pm.tx.message.compiledInstructions;
 assert.equal(pmIxs.length,7);
 const extra=[
  [createApproveInstruction(myUsdc,thief,me,1n),/Approve is not allowed/],
  [createTransferCheckedInstruction(myUsdc,usdc,theirUsdc,me,1n,6),/TransferChecked is not allowed/],
  [createSetAuthorityInstruction(myUsdc,me,AuthorityType.AccountOwner,thief),/SetAuthority is not allowed/],
  [createCloseAccountInstruction(myUsdc,thief,me),/closed to .*not to you/],
  [SystemProgram.transfer({fromPubkey:me,toPubkey:thief,lamports:1}),/SOL transfer to .*not your wrapped-SOL/],
  [new TransactionInstruction({programId:new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111'),keys:[],data:Buffer.alloc(4)}),/is not part of a jupiter trade/],
 ];
 for(const [ix,re] of extra)refused(()=>inspectTrade(build(ix),{owner:me.toBase58(),venue:'jupiter'}),re);
 // A second required signer.
 const two=new VersionedTransaction(new TransactionMessage({payerKey:me,recentBlockhash:SystemProgram.programId.toBase58(),
  instructions:[SystemProgram.transfer({fromPubkey:thief,toPubkey:me,lamports:1})]}).compileToV0Message());
 refused(()=>inspectTrade(two,{owner:me.toBase58(),venue:'jupiter'}),/only signer/);
 // A trade with no venue instruction at all.
 refused(()=>inspectTrade(build(createCloseAccountInstruction(myUsdc,me,me)),{owner:me.toBase58(),venue:'jupiter'}),/no jupiter instruction/);
 // A priority fee above 0.01 SOL.
 const {tx:fee,f:ff}=load('jupiter-route'),cu=fee.message.compiledInstructions[1],d=Buffer.from(cu.data);d.writeBigUInt64LE(10_000_000n,1);cu.data=new Uint8Array(d);
 refused(()=>inspectTrade(fee,{owner:owner(fee),venue:'jupiter',tables:ff.tables}),/priority fee .* above 10000000/);
 pair.secretKey.fill(0);
});

test('pm-AMM swap: the owner\'s own outcome accounts, the protocol DAO fee account, the approved amount and side',()=>{
 for(const [name,direction] of [['pmamm-yes',0],['pmamm-no',1]]){
  const {tx}=load(name),r=inspectTrade(tx,{owner:owner(tx),venue:'pmamm'});
  const swap=r.rows.find(x=>x.what==='pm-AMM swap');assert.equal(swap.direction,direction);
  assert.doesNotThrow(()=>inspectTrade(tx,{owner:owner(tx),venue:'pmamm',expect:{inAmount:swap.inAmount,direction}}));
  refused(()=>inspectTrade(tx,{owner:owner(tx),venue:'pmamm',expect:{inAmount:swap.inAmount,direction:1-direction}}),/other outcome/);
  refused(()=>inspectTrade(tx,{owner:owner(tx),venue:'pmamm',expect:{inAmount:'1',direction}}),/approved 1/);
 }
 // The DAO fee slot (9) pointed at the trader's own collateral account, and a user slot pointed at someone else's.
 {const {tx}=load('pmamm-yes'),ix=tx.message.compiledInstructions.at(-1);ix.accountKeyIndexes[9]=ix.accountKeyIndexes[6];
  refused(()=>inspectTrade(tx,{owner:owner(tx),venue:'pmamm'}),/not the protocol DAO/);}
 {const {tx}=load('pmamm-yes'),ix=tx.message.compiledInstructions.at(-1);ix.accountKeyIndexes[7]=ix.accountKeyIndexes[10];
  refused(()=>inspectTrade(tx,{owner:owner(tx),venue:'pmamm'}),/is not your own/);}
});

test('Meteora DLMM swap2: owner\'s own in/out accounts, no host fee, the approved amount and minimum',()=>{
 const me=Keypair.generate().publicKey,thief=Keypair.generate().publicKey,usdc=new PublicKey(USDC),sol=new PublicKey(WSOL);
 const T='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',pool=()=>Keypair.generate().publicKey;
 const swap2=({user=me,out=getAssociatedTokenAddressSync(sol,me),host=new PublicKey(DLMM),amount=5_000_000n,min=30_000_000n}={})=>{
  const data=Buffer.alloc(8+8+8+4);Buffer.from('414b3f4ceb5b5b88','hex').copy(data);data.writeBigUInt64LE(amount,8);data.writeBigUInt64LE(min,16);
  const keys=[pool(),new PublicKey(DLMM),pool(),pool(),getAssociatedTokenAddressSync(usdc,me),out,sol,usdc,pool(),host,user,new PublicKey(T),new PublicKey(T),
   new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'),pool(),new PublicKey(DLMM)].map((pubkey,i)=>({pubkey,isSigner:i===10,isWritable:[0,2,3,4,5,8].includes(i)}));
  return new VersionedTransaction(new TransactionMessage({payerKey:me,recentBlockhash:SystemProgram.programId.toBase58(),
   instructions:[new TransactionInstruction({programId:new PublicKey(DLMM),keys,data})]}).compileToV0Message());
 };
 const expect={inputMint:USDC,outputMint:WSOL,inAmount:'5000000',minOut:'30000000'};
 const r=inspectTrade(swap2(),{owner:me.toBase58(),venue:'meteora',expect});
 assert.deepEqual(r.rows.map(x=>[x.what,x.outputMint,x.inAmount,x.minOut]),[['Meteora swap',WSOL,'5000000','30000000']]);
 refused(()=>inspectTrade(swap2({host:getAssociatedTokenAddressSync(usdc,thief)}),{owner:me.toBase58(),venue:'meteora'}),/host fee/);
 refused(()=>inspectTrade(swap2({out:getAssociatedTokenAddressSync(sol,thief)}),{owner:me.toBase58(),venue:'meteora'}),/not your own/);
 refused(()=>inspectTrade(swap2({min:29_999_999n}),{owner:me.toBase58(),venue:'meteora',expect}),/minimum 29999999 is below the approved 30000000/);
 refused(()=>inspectTrade(swap2({amount:6_000_000n}),{owner:me.toBase58(),venue:'meteora',expect}),/spends 6000000/);
 refused(()=>inspectTrade(swap2(),{owner:me.toBase58(),venue:'meteora',expect:{...expect,outputMint:'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'}}),/approved/);
});

test('the approved fill comes from the proposal\'s own quote (Jupiter quoteResponse, Meteora raw quote, pm-AMM quote)',()=>{
 const jup={signal:{kind:'spot'},routing:{best:{venue:'jupiter',quote:{raw:{inputMint:USDC,outputMint:WSOL,inAmount:'5000000',outAmount:'40000000',otherAmountThreshold:'39600000',slippageBps:100}}}}};
 assert.deepEqual(approvedFill(jup),{inputMint:USDC,outputMint:WSOL,inAmount:'5000000',minOut:'39600000',outAmount:'40000000',slippageBps:100});
 const met={signal:{kind:'spot'},routing:{best:{venue:'meteora',quote:{raw:{inputMint:USDC,outputMint:WSOL,inAmount:'5000000',minOutAmount:'39600000'}}}}};
 assert.deepEqual(approvedFill(met),{inputMint:USDC,outputMint:WSOL,inAmount:'5000000',minOut:'39600000'});
 assert.deepEqual(approvedFill({signal:{kind:'predict'},routing:{best:{venue:'pmamm',quote:{amountInRaw:2000000,direction:'usdcToNo'}}}}),{inAmount:'2000000',direction:1});
 assert.equal(approvedFill({signal:{kind:'perp'},routing:{best:{venue:'phoenix'}}}),null);
 assert.equal(approvedFill({signal:{kind:'spot',reduceOnly:true},routing:jup.routing}),null);
 assert.deepEqual(Object.keys(VENUE_PROGRAMS).sort(),['jupiter','jupiter-prediction','jupperps','meteora','phoenix','pmamm']);
});

test('co-signed venue builds (Jupiter Perps, Prediction): venue programs only, no approval or transfer of the owner\'s funds',()=>{
 const f=fixture('jupiter-perps-replace'),tx=new VersionedTransaction(VersionedMessage.deserialize(Buffer.from(f.message,'hex')));
 assert.ok(tx.message.header.numRequiredSignatures>1);
 assert.equal(assertVenuePrograms(tx,'jupperps'),true);
 refused(()=>assertVenuePrograms(tx,'meteora'),/(Ed25519SigVerify|DoVEsk|PERPH).* is not part of a meteora trade/);
 const me=new PublicKey(owner(tx)),usdc=new PublicKey(USDC),mine=getAssociatedTokenAddressSync(usdc,me),thief=Keypair.generate().publicKey;
 const build=ix=>new VersionedTransaction(new TransactionMessage({payerKey:me,recentBlockhash:SystemProgram.programId.toBase58(),instructions:[ix]}).compileToV0Message());
 refused(()=>assertVenuePrograms(build(createApproveInstruction(mine,thief,me,1n)),'jupperps'),/Approve is not allowed/);
 refused(()=>assertVenuePrograms(build(createTransferCheckedInstruction(mine,usdc,getAssociatedTokenAddressSync(usdc,thief),me,1n,6)),'jupiter-prediction',[JUP]),/TransferChecked/);
 refused(()=>assertVenuePrograms(build(SystemProgram.assign({accountPubkey:me,programId:thief})),'jupperps'),/only a SOL transfer/);
 assert.equal(assertVenuePrograms(load('jupiter-route').tx,'jupiter-prediction',[JUP]),true);
});
