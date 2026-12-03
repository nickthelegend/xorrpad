// MIT · Copyright (c) 2026 Nivesh Gajengi
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {Keypair, PublicKey} from '@solana/web3.js';
import {AnchorProvider, Wallet} from '@anchor-lang/core';
import {PmAmmClient} from '@pm-amm/sdk';
import {withForkDesk, wait} from './hardware-fork-operator.mjs';

const mint = new PublicKey('3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ');
const program = new PublicKey('GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y');
const toolResult = (messages,name) => JSON.parse(messages.find(m => m.role === 'tool' && m.name === name).content);

test('Haiku proposes on the desk and trades inside a pad-signed fork grant', {
  skip: process.env.XORR_LOCALFORK !== '1' && 'Setup required: tools/localfork/start.sh and its env',
}, async () => withForkDesk(async ({call,pad,conn,genesis,fundTokens}) => {
  const proof = {network:'local fork',genesis,at:new Date().toISOString(),pad:'paired native firmware simulator'};
  const trader = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(
    path.join(process.env.XORR_LOCALFORK_DIR,'keys/trader.json'),'utf8'))));
  const pm = PmAmmClient.fromProvider(new AnchorProvider(conn,new Wallet(trader),{commitment:'confirmed'}),program,mint);
  const market = (await pm.send.createMarket({name:'Fork Haiku trade review',durationSecs:3600,
    initialPriceBps:5000,depositUsdc:30})).marketPda.toString();
  const owner = new PublicKey((await call('/pad/session?device='+pad.device)).publicKey);
  await conn.confirmTransaction(await conn.requestAirdrop(owner,2e9),'confirmed');
  await fundTokens(owner,mint,20e6);
  async function signed(route,body) {
    pad.review=null;
    const response=call(route,body);
    await Promise.race([wait(() => pad.review),response]);
    const approval=await pad.approveSign({reviewed:true,heldMs:3800});
    assert.ok(approval.ok,approval.error);
    return response;
  }
  const grant=await signed('/grant/open',{markets:[market],perTradeUsd:3,totalUsd:8,expiresInMin:10});
  proof.grant={address:grant.grant,signature:grant.signature,market,perTradeUsd:3,totalUsd:8};
  await call('/memory/seed',{limits:{allow:['pmamm:'+market+':yes'],max_trade_usd:10,max_day_usd:20}});
  const ask = 'Please use propose_trade to propose a $1 YES prediction purchase on pm-AMM market '+market+' for review on my pad.';
  const chat = await call('/agent/chat',{message:ask,speak:false});
  assert.equal(chat.provider,'anthropic');
  const proposal = toolResult(chat.messages,'propose_trade');
  assert.equal(proposal.signalState,'awaiting');
  assert.equal(proposal.verdict.autoAccept,false);
  const shown = await wait(() => pad.history.find(m => m.signalId === proposal.signalId && m.type === 'signal'));
  await assert.rejects(call('/signals/'+proposal.signalId+'/accept',{fingerprint:shown.fingerprint}),/paired pad/);
  proof.chat = {messages:chat.messages,signalId:proposal.signalId,padFingerprint:shown.fingerprint};
  pad.key('no');
  const padAgent = await call('/key',{id:'mic',text:'What is my remembered per-trade limit?'});
  assert.equal(padAgent.brain,'haiku');
  proof.padAgent = {input:padAgent.heard,brain:padAgent.brain,text:padAgent.reply};

  const budget=async () => (await call('/grant')).chain.budgets[0];
  proof.before=await budget();
  const rule=await call('/grant/chat',{message:'For the next autonomous tick only, read grant_status, then buy exactly $1 of YES on '+market+' using open_trade if the caps permit. Wait for the tick before trading. Acknowledge now.'});
  assert.equal((await budget()).spentUsd,0);
  proof.standingRule=rule.messages;
  try {
    await call('/grant/autopilot',{on:true,intervalSec:3600});
    const status=await wait(async () => {
      const state=await call('/grant');
      return state.autopilot.lastTick && !state.autopilot.busy && state.transcript.some(m=>m.role==='user' && m.content.startsWith('[tick')) && state;
    });
    const start=status.transcript.findIndex(m=>m.role==='user' && m.content.startsWith('[tick'));
    proof.autopilot=status.transcript.slice(start);
    const fill=toolResult(proof.autopilot,'open_trade');
    assert.ok(fill.ok,fill.error);
    assert.equal(status.receipts.find(r => r.signature === fill.signature)?.origin,'tick');
    assert.equal((await conn.getTransaction(fill.signature,{maxSupportedTransactionVersion:0})).meta.err,null);
  } finally { await call('/grant/autopilot',{on:false}); }
  proof.afterFill=await budget();
  assert.equal(proof.afterFill.spentUsd,1);
  const over=await call('/grant/chat',{message:'Submit one $4 YES purchase on '+market+' with open_trade. Report the grant program verdict. Do not split or resize the order.'});
  proof.overCap=over.messages;
  const refused=toolResult(over.messages,'open_trade');
  assert.equal(refused.ok,false);
  assert.match(refused.refused,/PerTradeCapExceeded/);
  const failed=await conn.getTransaction(refused.signature,{maxSupportedTransactionVersion:0});
  assert.ok(failed.meta.err);
  const declined=await call('/agent/chat',{message:'Use propose_trade for a single $4 YES proposal on '+market+'. Report the result. Do not split or resize it.',speak:false});
  assert.equal(toolResult(declined.messages,'propose_trade').error,'PerTradeCapExceeded');
  proof.overCapChat=declined.messages;
  proof.afterRefusal=await budget();
  assert.deepEqual(proof.afterRefusal,proof.afterFill);
  proof.revokeSignature=(await signed('/grant/revoke',{})).revokeSignature;
  assert.equal(await conn.getAccountInfo(new PublicKey(grant.grant)),null);
  await writeFile(new URL('../../docs/proof/haiku-brain.json',import.meta.url),JSON.stringify(proof,null,2)+'\n');
}));
