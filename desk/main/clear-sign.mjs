import { genesisOk, isLocalForkGenesis } from './localfork.mjs';
/** Message bytes and public lookup evidence only. No signing or submission. */
import {createHash} from 'node:crypto';
import {Connection,PublicKey,VersionedTransaction,AddressLookupTableAccount} from '@solana/web3.js';
import {TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID,ASSOCIATED_TOKEN_PROGRAM_ID} from '@solana/spl-token';
import {base58} from './pad-v2.mjs';
const digest=bytes=>createHash('sha256').update(bytes).digest();
export function clearSignFrames(request) {
  if(typeof request.signalId!=='string' || !/^[\w-]{1,96}$/.test(request.signalId) ||
    !Number.isInteger(request.remainingMs) || request.remainingMs<1 || request.remainingMs>86400000 ||
    typeof request.message!=='string' || !/^(?:[0-9a-f]{2}){1,1232}$/.test(request.message) ||
    !Array.isArray(request.tables) || request.tables.length>32)throw Error('invalid clear-sign request');
  const bytes=Buffer.from(JSON.stringify(request));
  if(bytes.length>96000)throw Error('clear-sign evidence exceeds bounded upload');
  const hash=digest(Buffer.from(request.message,'hex'));
  const frames=[{type:'clear_begin',size:bytes.length,sha256:digest(bytes).toString('hex')}];
  for(let offset=0;offset<bytes.length;offset+=768)frames.push({type:'clear_chunk',offset,data:bytes.subarray(offset,offset+768).toString('hex')});
  frames.push({type:'clear_end'});
  return {frames,fingerprint:base58(hash).slice(0,6),messageHash:hash.toString('hex')};
}
export async function prepareClearSign({unsignedTx,cluster,signalId,remainingMs=120000,inputMint,sign=false,cosign=false,quoteRows,venueOwner=false,rpcEndpoint}) {
  if(!['devnet','mainnet-beta'].includes(cluster))throw Error('clear-sign cluster must be devnet or mainnet-beta');
  if(typeof unsignedTx!=='string' || unsignedTx.length>1644)throw Error('invalid unsigned transaction');
  const raw=Buffer.from(unsignedTx,'base64');
  if(raw.toString('base64')!==unsignedTx)throw Error('noncanonical unsigned transaction');
  const tx=VersionedTransaction.deserialize(raw);
  if((venueOwner?tx.signatures.slice(0,1):tx.signatures).some(s=>s.some(b=>b)))throw Error('clear-sign requires an unsigned transaction');
  const rpc=rpcEndpoint || (cluster==='devnet'?process.env.PMAMM_RPC||'https://api.devnet.solana.com':process.env.SOLANA_RPC||'https://api.mainnet-beta.solana.com');
  const c=new Connection(rpc,{commitment:'confirmed',disableRetryOnRateLimit:true,
    fetch:(url,options)=>fetch(url,{...options,signal:AbortSignal.timeout(20000)})});
  const genesis=await c.getGenesisHash();
  // The opted-in local fork (loopback RPC, declared genesis) is accepted; any other genesis is refused.
  if(!genesisOk(cluster,genesis,rpc))throw Error('clear-sign RPC cluster mismatch');
  const tables=[];
  for(const lookup of tx.message.addressTableLookups||[]){
    const account=await c.getAccountInfo(lookup.accountKey);
    if(!account || account.owner.toBase58()!=='AddressLookupTab1e1111111111111111111111111')throw Error('lookup table unavailable');
    const table=AddressLookupTableAccount.deserialize(account.data);
    tables.push({table:lookup.accountKey.toBase58(),owner:account.owner.toBase58(),data:account.data.toString('hex'),
      resolved:[...lookup.writableIndexes,...lookup.readonlyIndexes].map(i=>{if(!table.addresses[i])throw Error('lookup index out of bounds');return table.addresses[i].toBase58();})});
  }
  const mintProofs=[];
  if(inputMint){
    const mint=new PublicKey(inputMint),owner=tx.message.staticAccountKeys[0];
    for(const program of [TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID]){
      const [account,bump]=PublicKey.findProgramAddressSync([owner.toBuffer(),program.toBuffer(),mint.toBuffer()],ASSOCIATED_TOKEN_PROGRAM_ID);
      mintProofs.push({account:account.toBase58(),owner:owner.toBase58(),mint:mint.toBase58(),program:program.toBase58(),bump});
    }
  }
  const request={...(venueOwner?{venueOwner:true}:{}),...(quoteRows?{quoteRows}:{}),signalId,remainingMs,message:Buffer.from(tx.message.serialize()).toString('hex'),tables,mintProofs,...(isLocalForkGenesis(genesis,rpc)?{localFork:true}:{}),...(sign?{sign:true}:{}),...(cosign?{cosign:true}:{})};
  return {request,...clearSignFrames(request)};
}

/* ---- What the desk lets a wallet sign (Dec 16 signing audit) ----
 * The pad decodes the bytes it signs on the device. The desk's session wallet (auto-accept, the session
 * Autopilot) and the phone handoff have no screen of their own, so before any of them sees a trade the
 * executor decodes the exact bytes here and refuses anything the approved trade does not explain: a
 * program outside the venue, a second signer, a token approval, transfer or authority change, an account
 * closed to someone else, SOL sent anywhere but the owner's own wrapped-SOL account, a swap whose output
 * goes to another wallet or carries a platform fee, a swap of another mint or amount, or a minimum below
 * the one the trade was approved with. */
const P = {
  system:'11111111111111111111111111111111', token:TOKEN_PROGRAM_ID.toBase58(), token2022:TOKEN_2022_PROGRAM_ID.toBase58(),
  ata:ASSOCIATED_TOKEN_PROGRAM_ID.toBase58(), budget:'ComputeBudget111111111111111111111111111111',
  memo:'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr', memo1:'Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo',
  jupiter:'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4', dlmm:'LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo',
  phoenix:'EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih', flight:'F1ightu9cujFYo34k9CabifLrJT8qzfDVM2Q7BqhJn2W',
  ember:'EMBERpYNE6ehWmXymZZS2skiFmCa9V5dp14e1iduM5qy', perps:'PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu',
  pmamm:'GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y', prediction:'3ZZuTbwC6aJbvteyVxXUS7gtFYdf7AuXeitx6VyvjvUp',
};
const WSOL='So11111111111111111111111111111111111111112', PMAMM_DAO='4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph';
/** The venue programs each desk venue may call (mainnet ids checked executable on Dec 16; pm-AMM is the devnet market). */
export const VENUE_PROGRAMS=Object.freeze({jupiter:[P.jupiter],meteora:[P.dlmm],phoenix:[P.phoenix,P.flight,P.ember],
  // Jupiter Perps TP/SL builds carry an Ed25519 precompile check and Jupiter's Doves oracle update (captured Dec 3).
  jupperps:[P.perps,'Ed25519SigVerify111111111111111111111111111','DoVEsk76QybCEHQGzkvYPWLQu9gzNoZZZt3TPiL597e'],pmamm:[P.pmamm],'jupiter-prediction':[P.prediction]});
const COMMON=[P.system,P.token,P.token2022,P.ata,P.budget,P.memo,P.memo1];
/** Most priority fee (lamports) a desk trade may carry: 0.01 SOL. */
export const MAX_PRIORITY_LAMPORTS=10_000_000;
const disc=name=>createHash('sha256').update(`global:${name}`).digest().subarray(0,8).toString('hex');
const JUP={route:disc('route'),shared:disc('shared_accounts_route'),v2:disc('route_v2'),sharedV2:disc('shared_accounts_route_v2')};
const DLMM={swap:'f8c69e91e17587c8',swap2:'414b3f4ceb5b5b88'}, PMAMM_SWAP='f8c69e91e17587c8';
const TOKEN_NAMES={0:'InitializeMint',3:'Transfer',4:'Approve',5:'Revoke',6:'SetAuthority',7:'MintTo',8:'Burn',10:'FreezeAccount',
  12:'TransferChecked',13:'ApproveChecked',14:'MintToChecked',15:'BurnChecked',26:'Reallocate'};
function ataOf(owner,mint,program){
  return PublicKey.findProgramAddressSync([new PublicKey(owner).toBuffer(),new PublicKey(program).toBuffer(),new PublicKey(mint).toBuffer()],ASSOCIATED_TOKEN_PROGRAM_ID)[0].toBase58();
}
const ownAta=(owner,mint,account)=>[P.token,P.token2022].some(program=>ataOf(owner,mint,program)===account);
/** The lookup tables a v0 transaction names, read from `connection` (owner checked). Legacy transactions need none. */
export async function lookupTables(connection,tx){
  const out=[];
  for(const lookup of tx.message.addressTableLookups||[]){
    const account=await connection.getAccountInfo(lookup.accountKey);
    if(!account || account.owner.toBase58()!=='AddressLookupTab1e1111111111111111111111111')throw Error('transaction refused: lookup table unavailable');
    out.push(new AddressLookupTableAccount({key:lookup.accountKey,state:AddressLookupTableAccount.deserialize(account.data)}));
  }
  return out;
}
/** The approved fill a built trade must match, from the proposal's own quote (Jupiter's quoteResponse or Meteora's raw quote). */
export function approvedFill(proposal){
  const s=proposal?.signal||{},q=proposal?.routing?.best?.quote;
  if(s.kind==='spot' && !s.reduceOnly && q?.raw){
    const r=q.raw,min=r.otherAmountThreshold??r.minOutAmount;
    if(r.inputMint && r.outputMint && /^\d+$/.test(String(r.inAmount)) && /^\d+$/.test(String(min)))
      return {inputMint:r.inputMint,outputMint:r.outputMint,inAmount:String(r.inAmount),minOut:String(min),
        ...(/^\d+$/.test(String(r.outAmount)) && r.otherAmountThreshold!=null?{outAmount:String(r.outAmount)}:{}),
        ...(r.slippageBps!=null?{slippageBps:Number(r.slippageBps)}:{})};
  }
  if(s.kind==='predict' && !s.reduceOnly && proposal?.routing?.best?.venue==='pmamm' && Number.isSafeInteger(q?.amountInRaw))
    return {inAmount:String(q.amountInRaw),direction:q.direction==='usdcToNo'?1:q.direction==='usdcToYes'?0:null};
  return null;
}
/** Decodes every instruction of `tx` and throws `transaction refused: …` unless it is the trade described.
 * `tables` are AddressLookupTableAccount objects (lookupTables()) or {table,data} hex evidence. Returns the rows. */
export function inspectTrade(tx,{owner,venue,expect=null,tables=[]}={}){
  const fail=why=>{throw Error(`transaction refused: ${why}`);};
  if(!VENUE_PROGRAMS[venue])fail(`unknown venue ${venue}`);
  const lookups=tables.map(t=>t instanceof AddressLookupTableAccount?t:new AddressLookupTableAccount({key:new PublicKey(t.table),
    state:AddressLookupTableAccount.deserialize(Buffer.from(t.data,'hex'))}));
  let keys;
  try{keys=tx.message.version===undefined||tx.message.version==='legacy'?tx.message.getAccountKeys():tx.message.getAccountKeys({addressLookupTableAccounts:lookups});}
  catch(e){fail(`lookup tables do not resolve (${e.message})`);}
  const key=i=>{const k=keys.get(i);if(!k)fail('account index out of range');return k.toBase58();};
  // Jupiter Perps orders carry Jupiter's own co-signer (perpSnt…) and its execute relay's slot; the owner still pays,
  // signs only slot 0, and every instruction below is checked the same. No other venue may add signers.
  const signers=tx.message.header.numRequiredSignatures;
  if(key(0)!==owner)fail('the owner must be the fee payer');
  if(signers!==1 && !(venue==='jupperps' && signers<=3))fail('the owner must be the fee payer and the only signer');
  for(let i=1;i<signers;i++)if(key(i)===owner)fail('the owner may sign only once');
  const allowed=new Set([...COMMON,...VENUE_PROGRAMS[venue]]),rows=[];
  let limit=null,price=0n,venueCalls=0,swaps=0,nonBudget=0;
  for(const ix of tx.message.compiledInstructions){
    const program=key(ix.programIdIndex),a=i=>{if(i>=ix.accountKeyIndexes.length)fail(`${program.slice(0,8)} instruction is missing accounts`);return key(ix.accountKeyIndexes[i]);};
    const d=Buffer.from(ix.data);
    if(!allowed.has(program))fail(`program ${program} is not part of a ${venue} trade`);
    if(program!==P.budget)nonBudget++;
    if(program===P.budget){
      if(d[0]===2 && d.length===5){limit=d.readUInt32LE(1);if(limit>1_400_000)fail('compute limit above 1,400,000');}
      else if(d[0]===3 && d.length===9)price=d.readBigUInt64LE(1);
      else if(!((d[0]===1 && d.length===5) || (d[0]===4 && d.length===5)))fail('unknown compute budget instruction');
      continue;
    }
    if(program===P.memo || program===P.memo1){rows.push({program,what:'memo'});continue;}
    if(program===P.system){
      if(d.length!==12 || d.readUInt32LE(0)!==2)fail('only a SOL transfer into your own wrapped-SOL account is allowed');
      if(a(0)!==owner || !ownAta(owner,WSOL,a(1)))fail(`SOL transfer to ${a(1)}, not your wrapped-SOL account`);
      rows.push({program,what:'wrap SOL',lamports:d.readBigUInt64LE(4).toString()});continue;
    }
    if(program===P.ata){
      if(!(d.length===0 || (d.length===1 && d[0]<=1)))fail('only creating an associated token account is allowed');
      if(a(0)!==owner)fail('a token account must be paid for by the owner');
      rows.push({program,what:'create token account',account:a(1),wallet:a(2),mint:a(3)});continue;
    }
    if(program===P.token || program===P.token2022){
      const t=d[0];
      if(t===17){rows.push({program,what:'sync wrapped SOL',account:a(0)});continue;}
      if(t===9){if(a(1)!==owner || a(2)!==owner)fail(`token account closed to ${a(1)}, not to you`);rows.push({program,what:'close token account',account:a(0)});continue;}
      if(t===18){if(new PublicKey(d.subarray(1,33)).toBase58()!==owner)fail('token account initialised for another owner');continue;}
      fail(`token instruction ${TOKEN_NAMES[t]||t} is not allowed in a trade`);
    }
    venueCalls++;
    const head=d.subarray(0,8).toString('hex');
    if(program===P.jupiter){
      let authority,source,dest,destOpt,sourceMint,destMint,fee,feeAccount,inAmount,quoted,slip;
      if(head===JUP.route || head===JUP.shared){
        if(d.length<8+4+19)fail('short Jupiter route');
        const tail=d.length-19;inAmount=d.readBigUInt64LE(tail);quoted=d.readBigUInt64LE(tail+8);slip=d.readUInt16LE(tail+16);fee=d[tail+18];
        if(head===JUP.route){authority=a(1);source=a(2);dest=a(3);destOpt=a(4);destMint=a(5);feeAccount=a(6);}
        else{authority=a(2);source=a(3);dest=a(6);sourceMint=a(7);destMint=a(8);feeAccount=a(9);}
      } else if(head===JUP.v2 || head===JUP.sharedV2){
        const o=head===JUP.v2?8:9;if(d.length<o+22)fail('short Jupiter route');
        inAmount=d.readBigUInt64LE(o);quoted=d.readBigUInt64LE(o+8);slip=d.readUInt16LE(o+16);fee=d.readUInt16LE(o+18);
        if(head===JUP.v2){authority=a(0);source=a(1);dest=a(2);sourceMint=a(3);destMint=a(4);destOpt=a(7);}
        else{authority=a(1);source=a(2);dest=a(5);sourceMint=a(6);destMint=a(7);}
      } else fail('Jupiter instruction is not an exact-in route');
      if(authority!==owner)fail('Jupiter swap authority is not the owner');
      if(destOpt!==undefined && destOpt!==P.jupiter)fail(`Jupiter swap output redirected to ${destOpt}`);
      if(!ownAta(owner,destMint,dest))fail(`Jupiter swap output goes to ${dest}, not your ${destMint} account`);
      if(fee!==0 || (feeAccount!==undefined && feeAccount!==P.jupiter))fail('Jupiter swap carries a platform fee');
      if(slip>10000)fail('Jupiter slippage above 100%');
      const minOut=(quoted*BigInt(10000-slip))/10000n;
      if(expect){
        if(destMint!==expect.outputMint)fail(`swap buys ${destMint}, approved ${expect.outputMint}`);
        if(sourceMint!==undefined?sourceMint!==expect.inputMint:!ownAta(owner,expect.inputMint,source))fail(`swap sells another mint than the approved ${expect.inputMint}`);
        if(inAmount.toString()!==expect.inAmount)fail(`swap spends ${inAmount}, approved ${expect.inAmount}`);
        // Jupiter's otherAmountThreshold rounds up where this floor rounds down: one unit is rounding, not a looser minimum.
        if(minOut+1n<BigInt(expect.minOut))fail(`swap minimum ${minOut} is below the approved ${expect.minOut}`);
        if(expect.outAmount!=null && quoted<BigInt(expect.outAmount))fail(`swap quotes ${quoted} out, approved ${expect.outAmount}`);
        if(expect.slippageBps!=null && slip>expect.slippageBps)fail(`swap slippage ${slip} bps, approved ${expect.slippageBps}`);
      }
      swaps++;rows.push({program,what:'Jupiter swap',inAmount:inAmount.toString(),minOut:minOut.toString(),slippageBps:slip,outputMint:destMint,to:dest});continue;
    }
    if(program===P.dlmm){
      if(head!==DLMM.swap && head!==DLMM.swap2)fail('Meteora instruction is not an exact-in swap');
      const inAcc=a(4),outAcc=a(5),mx=a(6),my=a(7),user=a(10);
      if(user!==owner)fail('Meteora swap user is not the owner');
      if(a(9)!==P.dlmm)fail(`Meteora swap pays a host fee to ${a(9)}`);
      const inMint=ownAta(owner,mx,inAcc)?mx:ownAta(owner,my,inAcc)?my:null,outMint=ownAta(owner,mx,outAcc)?mx:ownAta(owner,my,outAcc)?my:null;
      if(!inMint || !outMint || inMint===outMint)fail('Meteora swap token accounts are not your own');
      const inAmount=d.readBigUInt64LE(8),minOut=d.readBigUInt64LE(16);
      if(expect){
        if(inMint!==expect.inputMint || outMint!==expect.outputMint)fail(`swap ${inMint} -> ${outMint}, approved ${expect.inputMint} -> ${expect.outputMint}`);
        if(inAmount.toString()!==expect.inAmount)fail(`swap spends ${inAmount}, approved ${expect.inAmount}`);
        if(minOut<BigInt(expect.minOut))fail(`swap minimum ${minOut} is below the approved ${expect.minOut}`);
      }
      swaps++;rows.push({program,what:'Meteora swap',inAmount:inAmount.toString(),minOut:minOut.toString(),outputMint:outMint,to:outAcc});continue;
    }
    if(program===P.pmamm){
      if(head!==PMAMM_SWAP || d.length<25)fail('pm-AMM instruction is not a swap');
      if(a(0)!==owner)fail('pm-AMM swap signer is not the owner');
      for(const [slot,mint] of [[6,2],[7,3],[8,4]])if(ataOf(owner,a(mint),a(11))!==a(slot))fail(`pm-AMM swap account ${a(slot)} is not your own`);
      if(ataOf(PMAMM_DAO,a(2),a(11))!==a(9))fail('pm-AMM fee account is not the protocol DAO');
      const direction=d[8],inAmount=d.readBigUInt64LE(9),minOut=d.readBigUInt64LE(17);
      if(minOut===0n)fail('pm-AMM swap has no minimum output');
      if(expect){
        if(inAmount.toString()!==expect.inAmount)fail(`swap spends ${inAmount}, approved ${expect.inAmount}`);
        if(expect.direction!=null && direction!==expect.direction)fail('pm-AMM swap buys the other outcome');
      }
      swaps++;rows.push({program,what:'pm-AMM swap',direction,inAmount:inAmount.toString(),minOut:minOut.toString()});continue;
    }
    rows.push({program,what:`${venue} instruction`,discriminator:head});
  }
  if(!venueCalls)fail(`no ${venue} instruction`);
  if(expect && swaps!==1)fail(`expected one swap, found ${swaps}`);
  const units=BigInt(limit ?? Math.min(1_400_000,200_000*nonBudget)),priority=(units*price+999_999n)/1_000_000n;
  if(priority>BigInt(MAX_PRIORITY_LAMPORTS))fail(`priority fee ${priority} lamports is above ${MAX_PRIORITY_LAMPORTS}`);
  return {rows,priorityLamports:Number(priority),venue};
}
/** For venue-built transactions that a venue co-signs or relays (Jupiter Perps, Jupiter Prediction): every program must
 * be the venue's or a common one, and no top-level token or SOL instruction may approve, transfer, burn or re-assign
 * the owner's funds. Program ids are always static keys, so this needs no lookup table. */
export function assertVenuePrograms(tx,venue,extra=[]){
  const fail=why=>{throw Error(`transaction refused: ${why}`);};
  if(!VENUE_PROGRAMS[venue])fail(`unknown venue ${venue}`);
  const allowed=new Set([...COMMON,...VENUE_PROGRAMS[venue],...extra]),keys=tx.message.staticAccountKeys;
  for(const ix of tx.message.compiledInstructions){
    const program=keys[ix.programIdIndex]?.toBase58(),d=Buffer.from(ix.data);
    if(!allowed.has(program))fail(`program ${program} is not part of a ${venue} trade`);
    if((program===P.token || program===P.token2022) && ![9,17,18].includes(d[0]))fail(`token instruction ${TOKEN_NAMES[d[0]]||d[0]} is not allowed in a trade`);
    if(program===P.system && !(d.length===12 && d.readUInt32LE(0)===2))fail('only a SOL transfer into your own wrapped-SOL account is allowed');
    if(program===P.ata && !(d.length===0 || (d.length===1 && d[0]<=1)))fail('only creating an associated token account is allowed');
  }
  return true;
}
