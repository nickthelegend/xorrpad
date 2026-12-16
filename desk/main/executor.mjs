import { genesisOk, clusterLabel, explorerTx } from './localfork.mjs';
import { inspectTrade, approvedFill, lookupTables } from './clear-sign.mjs';
import {CrewGate} from "./crew.mjs";
/** Shared executor. The venue adapters remain unsigned builders. */
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import path from 'node:path';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { Connection, VersionedTransaction } from '@solana/web3.js';
import { Permissions, appDataDir } from './permissions.mjs';
import { SessionWallet, authorizeSigning, assertSigningCluster } from './session-wallet.mjs';
import { decide } from './decide.mjs';
import { propose, buildRouted } from './propose.mjs';
import { walletHandoff } from './wallet-requests.mjs';
import {signVenueOrder} from './pad-venue-owner.mjs';
import { PadSigner } from './pad-signer.mjs';
import { withTradeLock } from './lock.mjs';
import { applyFill } from './trader.mjs';

const GENESIS = {devnet:'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
  'mainnet-beta':'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'};
const hash = tx => createHash('sha256').update(tx.message.serialize()).digest('hex');
const decode = text => VersionedTransaction.deserialize(Buffer.from(text,'base64'));
export function verifySignedTransaction(tx, {relaySlots = false} = {}) {
  const message = tx.message.serialize(), required = tx.message.header.numRequiredSignatures;
  if (tx.signatures.length !== required) throw new Error('missing transaction signatures');
  for (let i = 0; i < required; i++) {
    // Jupiter Perps: the venue's execute relay fills its own empty slot(s) after the owner signs; slot 0 never.
    if (relaySlots && i > 0 && tx.signatures[i].every(b => b === 0)) continue;
    const publicKey = createPublicKey({format:'der',type:'spki',key:Buffer.concat([
      Buffer.from('302a300506032b6570032100','hex'),tx.message.staticAccountKeys[i].toBuffer()])});
    if (!verify(null,message,publicKey,tx.signatures[i])) throw new Error('invalid transaction signature');
  }
}
function readJson(file, fallback) {
  try { return JSON.parse(readFileSync(file,'utf8')); } catch(e) { if (e.code === 'ENOENT') return fallback; throw e; }
}
function saveJson(file, value) {
  mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp,JSON.stringify(value,null,2)+'\n',{mode:0o600}); renameSync(tmp,file);
}
export class Executor {
  #pending = new Map(); #ledger; #file; #settings;
  constructor({mem,signals,dir = appDataDir(),isArmed = () => true,guard} = {}) {
    Object.assign(this,{mem,signals,isArmed,guard});this.dir=dir;this.crew=new CrewGate({dir,link:null,publish:e=>this.signals.publish(e)});
    this.permissions = new Permissions({dir}); this.wallet = new SessionWallet({dir});
    this.#file = path.join(dir,'execution-ledger.json'); this.#settings = path.join(dir,'wallet-mode.json');
    this.#ledger = readJson(this.#file,{});
    signals.on('event',e => {
      if (e.type === 'signal' && ['refused','expired'].includes(e.signal.state)) this.#pending.delete(e.signal.id);
    });
  }
  mode() { return readJson(this.#settings,{mode:'phone'}).mode; }
  /** Read-only: the desk's confirmed fills from the on-disk ledger, newest first (every source: calls, PERPS page, Autopilot). */
  fills(limit=10) {
    return Object.values(this.#ledger).filter(v => v.status === 'executed' && v.signature)
      .sort((a,b) => b.at-a.at).slice(0,limit).map(({symbol,side,usd,at,signature,cluster}) => ({symbol,side,usd,at,signature,cluster}));
  }
  async agentWalletIdentity({create = false} = {}) {
    if (this.mode() === 'pad') {
      if (!this.padSigner) throw Error('Setup required: paired pad signer');
      const state = await this.padSigner.link.sessionStatus(readJson(this.#settings,{}).device);
      if (!state.publicKey) throw Error('Setup required: pad session public key');
      return {address:state.publicKey,source:'pad'};
    }
    try { return {address:(await this.wallet.info()).publicKey,source:'desk'}; }
    catch (e) {
      if (e.message !== 'Setup required: create or import a session wallet') throw e;
      if (!create) throw Error('Create your agent wallet in XOR Desktop');
      try { return {address:(await this.wallet.create()).publicKey,source:'desk'}; }
      catch (e) { if (e.code !== 'EEXIST') throw e; return {address:(await this.wallet.info()).publicKey,source:'desk'}; }
    }
  }
  setMode(mode,device) {
    if (!['phone','session','pad'].includes(mode)) throw new Error('wallet mode must be phone, session or pad');
    if(device!==undefined && (typeof device!=="string" || !/^[\w-]{1,96}$/.test(device)))throw Error("invalid pad signer device");
    const settings={mode,...(device?{device}:{})};saveJson(this.#settings,settings);return settings;
  }
  setPadLink(link) { this.padSigner = new PadSigner(link); this.crew.link=link;link.crewStatus=()=>this.crew.status(); }
  async budgetStatus() {
    const {brief,context}=this.#budget(await this.mem.recallBrief());
    const policy=this.permissions.read();
    const memoryCap=brief.limits?.max_day_usd;
    return {spentTodayUsd:Number.isFinite(brief.spent_today)?brief.spent_today:null,
      dayCapUsd:Number.isFinite(memoryCap)?Math.min(memoryCap,policy.maxDayUsd):policy.maxDayUsd,
      reservedUsd:context.reservedUsd,
      autoAccept:{enabled:Object.values(policy.autoAccept.venues).some(Boolean)&&Object.values(policy.autoAccept.kinds).some(Boolean),...policy.autoAccept}};
  }
  #save() { saveJson(this.#file,this.#ledger); }
  #connection(cluster,venue) {
    if (!(cluster in GENESIS)) throw new Error('unsupported transaction cluster');
    const endpoint = cluster === 'devnet' ? process.env.PMAMM_RPC || 'https://api.devnet.solana.com'
      : (venue === 'phoenix' ? process.env.PHOENIX_RPC : process.env.SOLANA_RPC) || 'https://api.mainnet-beta.solana.com';
    return new Connection(endpoint,{commitment:'confirmed',disableRetryOnRateLimit:true,
      fetch:(url,options) => fetch(url,{...options,signal:AbortSignal.timeout(20000)})});
  }
  #budget(brief,id) {
    const today = new Date(); today.setHours(0,0,0,0);
    const records = Object.entries(this.#ledger).filter(([k]) => k !== id).map(([,v]) => v);
    const spent = records.filter(v => v.status === 'executed' && v.at >= +today).reduce((n,v) => n+v.usd,0);
    const reservedUsd = records.filter(v => v.status !== 'executed' && v.status !== 'released').reduce((n,v) => n+v.usd,0);
    const held = new Set(records.filter(v => v.status !== 'released' && v.side !== 'SELL' && !brief.positions?.[v.symbol]).map(v => v.symbol));
    return {brief:{...brief,spent_today:Math.max(brief.spent_today || 0,spent)},context:{reservedUsd,reservedPositions:held.size,
      lastTradeAt:Math.max(0,...records.filter(v => v.status !== 'released').map(v => v.at))}};
  }
  async #gate(id, proposal) {
    await this.signals.reviewAgent(proposal.signal);
    const entry = this.signals.get(id);
    if (!this.isArmed(id,proposal)) throw new Error('disarmed — re-arm before trading');
    if (entry?.state !== 'accepted' || Date.now() >= entry.expiresAt) throw new Error('signal is not accepted or has expired');
    const {brief,context} = this.#budget(await this.mem.recallBrief(),id), policy = this.permissions.read();
    const blocked = this.guard?.(proposal.signal);
    if (blocked) throw Error(blocked);
    const verdict = decide({...proposal.signal,sizeUsd:proposal.verdict.sizeUsd},brief,{policy,...context});
    if (verdict.action !== 'EXECUTE' || verdict.sizeUsd !== proposal.verdict.sizeUsd || (entry.automatic && !verdict.autoAccept))
      throw new Error(`execution gate refused: ${verdict.ruleId}: ${verdict.why.at(-1)}`);
    return {entry,brief,context,policy};
  }
  execute(id) { return withTradeLock(async () => {
    const entry = this.signals.get(id);
    if (!entry || entry.state !== 'accepted') return entry;
    if (this.#pending.has(id)) return this.#pending.get(id).public;
    try {
      await this.#gate(id,entry.proposal);
      const ticket=entry.proposal.signal.source==="pad-market-ticket" && entry.proposal.signal.venue==="pmamm";
      const mode = ticket?"venue-owner":this.mode(), cluster = entry.proposal.routing?.best?.network;
      if (mode === 'session' || mode === 'pad') assertSigningCluster(cluster,{endpoint:mode==='session'?this.#connection(cluster,entry.proposal.signal.venue).rpcEndpoint:undefined});
      if(mode==='pad' && !this.padSigner)throw Error('Setup required: paired pad signer');
      const padInfo=mode==='pad'?await this.padSigner.info(readJson(this.#settings,{}).device,id):null;
      const peer=ticket?this.padSigner.link.sessionPeer(entry.proposal.signal.device):null;
      if(ticket && !peer)throw Error("Reconnect the paired venue owner");
      const owner = peer?(await this.padSigner.link.sessionStatus(peer.device)).venuePublicKey:padInfo?.publicKey || (mode === 'session' ? (await this.wallet.info()).publicKey
        : entry.proposal.signal.owner || (entry.proposal.signal.kind === 'perp' ? (entry.proposal.signal.venue === 'phoenix' ? process.env.PHOENIX_AUTHORITY : process.env.JUPPERPS_AUTHORITY) || process.env.SOLANA_ADDRESS : process.env.SOLANA_ADDRESS));
      if (!owner) throw new Error('Setup required: SOLANA_ADDRESS (phone wallet public key)');
      const fresh = await propose({...entry.proposal.signal,sizeUsd:entry.proposal.verdict.sizeUsd},await this.mem.recallBrief());
      if (fresh.verdict.action !== 'EXECUTE' || fresh.verdict.sizeUsd !== entry.proposal.verdict.sizeUsd || fresh.signal.venue !== entry.proposal.signal.venue)
        throw new Error('accepted size or venue changed; create a fresh signal');
      const built = await buildRouted(fresh,{owner,request:false});
      const tx = decode(built.unsignedTx), connection = this.#connection(cluster,fresh.signal.venue);
      if (built.cluster && built.cluster !== cluster) throw new Error('builder returned a different cluster');
      // A Jupiter Perps order arrives with Jupiter's own co-signature (perpSnt…) and an empty slot for its execute relay:
      // only the owner's slot must be empty, the venue's signatures must be valid, and it is sent through that relay.
      const relay = built.submit === 'jupiter-execute' && fresh.signal.venue === 'jupperps';
      if (tx.message.staticAccountKeys[0].toBase58() !== owner || tx.signatures[0].some(b => b !== 0)
        || (!relay && tx.signatures.some(s => s.some(b => b !== 0)))) throw new Error('builder must return an unsigned transaction for the approved owner');
      if (relay) for (let i = 1; i < tx.signatures.length; i++) if (tx.signatures[i].some(b => b !== 0)) {
        const pub = createPublicKey({format:'der',type:'spki',key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),tx.message.staticAccountKeys[i].toBuffer()])});
        if (!verify(null,tx.message.serialize(),pub,tx.signatures[i])) throw new Error('Jupiter co-signature does not verify for this transaction');
      }
      const genesisHash = await connection.getGenesisHash();
      if (!genesisOk(cluster, genesisHash, connection.rpcEndpoint)) throw new Error('execution RPC genesis mismatch');
      if (mode === 'session' || mode === 'pad') assertSigningCluster(cluster,{endpoint:connection.rpcEndpoint,genesisHash});
      // Every wallet (session, pad, phone, venue owner) is handed only bytes that decode to the approved trade.
      const approved = approvedFill(entry.proposal), expect = approvedFill(fresh);
      if (approved && expect && (approved.inputMint !== expect.inputMint || approved.outputMint !== expect.outputMint))
        throw new Error('transaction refused: the re-quoted swap trades other mints than the approved one');
      const inspection = inspectTrade(tx,{owner,venue:fresh.signal.venue,expect,tables:await lookupTables(connection,tx)});
      const gated = await this.#gate(id,fresh);
      this.#ledger[id] = {usd:fresh.verdict.sizeUsd,symbol:fresh.signal.symbol,side:fresh.signal.side,at:Date.now(),status:'reserved',cluster}; this.#save();
      const record = {proposal:fresh,built,tx,inspection,connection,cluster,owner,mode,label:clusterLabel(cluster,connection.rpcEndpoint,genesisHash)}; this.#pending.set(id,record);
      if(this.crew)record.crew=await this.crew.collect(tx,{usd:fresh.verdict.sizeUsd,signalId:id,expiresAt:gated.entry.expiresAt,cluster,
        inputMint:fresh.routing?.best?.quote?.inputMint,recheck:()=>this.#gate(id,fresh)});
      if(ticket){
        const summary=["XORR Markets",fresh.signal.outcomeSide.toUpperCase(),"Buy "+fresh.verdict.sizeUsd+" mUSDC",
          "Minimum "+(built.minOutputRaw/1e6)+" shares","Fee "+built.quote.fee+" mUSDC"];
        await signVenueOrder(peer,this.padSigner.link,{id,tx,owner,cluster,expires:gated.entry.expiresAt,summary},connection,()=>this.isArmed(id,fresh));
        return await this.#submit(id,record,tx);
      }
      if(mode==='pad') {
        const signed=await this.padSigner.sign(tx,{device:padInfo.device,owner,signalId:id,expiresAt:gated.entry.expiresAt,cluster,
          inputMint:fresh.routing?.best?.quote?.inputMint,recheck:async()=>{await this.#gate(id,fresh);this.crew.assert(tx,fresh.verdict.sizeUsd,record.crew);}});
        return await this.#submit(id,record,signed);
      }
      if (mode === 'session') {
        const permit = authorizeSigning(tx,{...gated.entry,proposal:fresh,cluster},gated.brief,gated.policy,gated.context);
        const signed = await this.wallet.sign(tx,{permit,cluster,connection,recheck:async() => {await this.#gate(id,fresh);this.crew.assert(tx,fresh.verdict.sizeUsd,record.crew);}});
        return await this.#submit(id,record,signed);
      }
      const variable = fresh.signal.venue === 'pmamm' ? 'PMAMM_PUBLIC_URL' : fresh.signal.venue === 'phoenix' ? 'PHOENIX_PUBLIC_URL' : 'SOLANA_PAY_PUBLIC_URL';
      const handoff = walletHandoff(owner,async () => withTradeLock(async () => {
        await this.#gate(id,fresh);
        this.crew?.assert(tx,fresh.verdict.sizeUsd,record.crew);
        // Keep the exact message so a submitted phone signature can be bound to it.
        if (!this.#pending.has(id)) throw new Error('signal handoff is no longer active');
        return built;
      }),{label:`xorrpad ${fresh.signal.venue} · ${cluster}`,variable});
      record.public = {ok:true,handoff:true,signalId:id,quote:fresh.routing.best.quote,routing:fresh.routing,
        transaction:{unsignedTx:built.unsignedTx,signWith:owner,...handoff},setupRequired:handoff.setupRequired || null,
        note:'Sign with the phone wallet; POST signedTx or its submitted signature to /signals/:id/sign.'};
      this.signals.publish({type:'wallet_request',id,...record.public});
      return record.public;
    } catch(error) { return this.#fail(id,error); }
  }); }
  completePhone(id,{signedTx,signature} = {}) { return withTradeLock(async () => {
    const record = this.#pending.get(id);
    if (!record || record.mode !== 'phone') throw new Error('no pending phone wallet transaction');
    try {
      await this.#gate(id,record.proposal);
      this.crew?.assert(record.tx,record.proposal.verdict.sizeUsd,record.crew);
      if (signedTx) {
        const tx = decode(signedTx);
        if (hash(tx) !== hash(record.tx)) throw new Error('signed message differs from the accepted transaction');
        verifySignedTransaction(tx);
        return await this.#submit(id,record,tx);
      }
      if (typeof signature !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature)) throw new Error('provide signedTx or a submitted Solana signature');
      const chain = await record.connection.getTransaction(signature,{commitment:'confirmed',maxSupportedTransactionVersion:0});
      if (!chain) throw new Error('submitted transaction is not confirmed yet');
      if (chain.transaction.signatures[0] !== signature || hash({message:chain.transaction.message}) !== hash(record.tx)) throw new Error('confirmed signature does not match the accepted transaction');
      if (!chain.meta || chain.meta.err !== null) throw new Error(`transaction failed or success is unverified: ${JSON.stringify(chain.meta?.err)}`);
      await this.signals.transition(id,'signed',{signature});
      return this.#receipt(id,record,signature);
    } catch(error) { return this.#fail(id,error); }
  }); }
  async #submit(id,record,tx) {
    this.crew?.assert(tx,record.proposal.verdict.sizeUsd,record.crew);
    const relay = record.built?.submit === 'jupiter-execute' && record.proposal.signal.venue === 'jupperps';
    verifySignedTransaction(tx,{relaySlots:relay});
    await this.#gate(id,record.proposal);
    this.crew.assert(tx,record.proposal.verdict.sizeUsd,record.crew);
    // Record signed before the network call: an ambiguous timeout must retain its reservation.
    await this.signals.transition(id,'signed');
    this.#ledger[id].status = 'signed'; this.#save();
    if(!this.isArmed(id,record.proposal))throw Error('disarmed — transaction not submitted');
    const blocked = this.guard?.(record.proposal.signal);
    if (blocked) throw Error(blocked);
    const signature = relay
      ? await (await import('./chains/jupperps.mjs')).execute(record.built.action,Buffer.from(tx.serialize()).toString('base64'))
      : await record.connection.sendRawTransaction(tx.serialize(),{skipPreflight:false,maxRetries:3});
    this.#ledger[id].signature = signature; this.#save();
    this.signals.publish({type:'submitted',id,signature});
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(),60000);
    try {
      const result = await record.connection.confirmTransaction({signature,blockhash:tx.message.recentBlockhash,
        lastValidBlockHeight:record.built.lastValidBlockHeight ?? await record.connection.getBlockHeight()+150,abortSignal:controller.signal},'confirmed');
      if (result.value.err) throw new Error(`transaction failed: ${JSON.stringify(result.value.err)}`);
    } finally { clearTimeout(timer); }
    return this.#receipt(id,record,signature);
  }
  async #receipt(id,record,signature) {
    if (Object.entries(this.#ledger).some(([key,v]) => key !== id && v.signature === signature)) throw new Error('signature already belongs to another signal');
    const label = record.label || record.cluster, explorer = explorerTx(signature,label,record.connection?.rpcEndpoint);
    const receipt = {signalId:id,signature,explorer,cluster:label,venue:record.proposal.signal.venue,usd:record.proposal.verdict.sizeUsd,confirmedAt:new Date().toISOString()};
    Object.assign(this.#ledger[id],{status:'executed',signature,receipt,at:Date.now()}); this.#save();
    await this.mem.journal({evaluated:{signal:record.proposal.signal,verdict:record.proposal.verdict},
      acted:{action:'EXECUTED',executed:true,usd:receipt.usd,signature,explorer,ruleId:record.proposal.verdict.ruleId},forward:{receipt}});
    await this.mem.setEntity('receipt',id,receipt);
    // A confirmed spot fill is remembered as a position (qty and cost basis), so RISK, GRID, REBALANCE and
    // PORTFOLIO see what the wallet now holds. Amounts are the accepted quote's (the transaction was built from it
    // with its slippage bound); a memory failure never turns a confirmed fill into an error.
    const sig = record.proposal.signal, q = record.proposal.routing?.best?.quote;
    if (sig.kind === 'spot' && ['BUY','SELL'].includes(sig.side) && q && Number(q.amountOut) > 0)
      await applyFill(this.mem,{symbol:sig.symbol,side:sig.side,usd:receipt.usd,price:q.price,agent:sig.agent,
        fill:{received:String(q.amountOut),sold:`${q.amountIn} ${sig.side === 'BUY' ? (q.sell || 'USDC') : sig.symbol}`}})
        .catch(e => console.error('[executor] fill not remembered:',e.message));
    await this.signals.transition(id,'executed',{receipt});
    this.signals.publish({type:'receipt',receipt}); this.#pending.delete(id);
    return {ok:true,receipt};
  }
  async #fail(id,error) {
    const entry = this.signals.get(id);
    if (this.#ledger[id]?.status === 'executed') {
      const receipt = this.#ledger[id].receipt;
      this.signals.publish({type:'receipt',receipt,memoryError:error.message});
      return {ok:true,receipt,memoryError:error.message};
    }
    if (entry && ['accepted','signed'].includes(entry.state)) await this.signals.transition(id,'failed',{error:error.message,ruleId:'executor.failed'});
    this.#pending.delete(id);
    return {ok:false,error:error.message,signature:this.#ledger[id]?.signature || null};
  }
}
