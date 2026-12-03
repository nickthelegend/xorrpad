/** Real unsigned grant builder (desk/main/grant.mjs) with fixed public keys; no wallet, no network. */
import {createRequire} from 'node:module';
import {writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const require=createRequire(new URL('../../desk/package.json',import.meta.url));
const {PublicKey,Transaction,VersionedTransaction,SystemProgram}=require('@solana/web3.js');
const {createTransferCheckedInstruction,getAssociatedTokenAddressSync}=require('@solana/spl-token');
const {buildOpenGrant,buildRevoke,limitInstruction,grantAddress}=await import('../../desk/main/grant.mjs');
const owner=new PublicKey('5ZWj7a1f8tWkjBESHKgrLmXshuXxqeY9SYcfbshpAqPG');
const agent=new PublicKey('9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM');
const USDC='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',MUSDC='3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ';
const blockhash='GHtXQBsoZHVnNFa9YevAzFr17DJjgHXk3ycTKD5xD3Zi';
const base={owner,agent,expiresAt:1764460800,markets:['31p1hptjhFo6ZD8oBqkfutNXQKGGPyi7YcEAfsyKW777','Bv1RjuZ8M7RmrZbvPKy1VC3r6dDK1rKWyUbMjPh9h2Y8'],
 budgets:[{mint:USDC,perTrade:3000000,total:8000000,deposit:10000000},{mint:MUSDC,perTrade:3000000,total:8000000,deposit:10000000}],agentLamports:50000000};
function fixture(name,provenance,extra=[],opts={}){
 const {instructions}=buildOpenGrant({...base,...opts});
 const tx=new Transaction({feePayer:owner,recentBlockhash:blockhash}).add(...instructions,...extra);
 const unsignedTx=tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('base64');
 const bytes=Buffer.from(VersionedTransaction.deserialize(Buffer.from(unsignedTx,'base64')).message.serialize());
 return writeFile(new URL(`./fixtures/${name}.json`,import.meta.url),JSON.stringify({name,cluster:'mainnet-beta',provenance,
  unsignedTx,message:bytes.toString('hex'),sha256:createHash('sha256').update(bytes).digest('hex'),tables:[]},null,2)+'\n');
}
await fixture('grant-open','desk/main/grant.mjs buildOpenGrant: 2 markets, USDC + mUSDC budgets $3/$8, 10 each funded, 0.05 SOL agent float');
await fixture('grant-limits','Unsigned grant with owner-signed UTC daily cap',
 [limitInstruction(owner,grantAddress(owner,agent),2000000,5000000,base.expiresAt)],{budgets:[base.budgets[0]]});
await fixture('grant-open-drain','grant plus a hidden USDC transfer to a third party: must be refused',
 [createTransferCheckedInstruction(getAssociatedTokenAddressSync(new PublicKey(USDC),owner),new PublicKey(USDC),getAssociatedTokenAddressSync(new PublicKey(USDC),SystemProgram.programId,true),owner,5000000n,6)]);
await fixture('grant-open-float','grant whose agent fee float is 1 SOL: must be refused',[],{agentLamports:1000000000});
{
 const tx=new Transaction({feePayer:owner,recentBlockhash:blockhash}).add(...buildRevoke({owner,grant:grantAddress(owner,agent),mints:[USDC,MUSDC,'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263']}));
 const unsignedTx=tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('base64');
 const bytes=Buffer.from(VersionedTransaction.deserialize(Buffer.from(unsignedTx,'base64')).message.serialize());
 await writeFile(new URL('./fixtures/grant-revoke.json',import.meta.url),JSON.stringify({name:'grant-revoke',cluster:'mainnet-beta',
  provenance:'desk/main/grant.mjs buildRevoke: sweep USDC, mUSDC and BONK vault accounts back to the owner',
  unsignedTx,message:bytes.toString('hex'),sha256:createHash('sha256').update(bytes).digest('hex'),tables:[]},null,2)+'\n');
}
console.log('Wrote grant fixtures from the real builder.');
