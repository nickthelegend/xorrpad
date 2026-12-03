// Phoenix's registered rehearsal trader. Only a pinned local genesis can enter this module.
import fs from "node:fs/promises";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {Connection, Keypair, PublicKey, TransactionInstruction} from "@solana/web3.js";
import * as rise from "@ellipsis-labs/rise";
import {PROGRAM} from "./chains/phoenix.mjs";
import {routeIntent} from "./venue-route.mjs";
import {web3, transaction} from "./chains/phoenix-trade.mjs";
import {isLocalForkGenesis} from "./localfork.mjs";
import {prepareClearSign} from "./clear-sign.mjs";

async function fork(){
  const rpc=process.env.SOLANA_RPC, dir=process.env.XORR_PHOENIX_FORK_DIR;
  if(!dir || !rpc || !isLocalForkGenesis(process.env.XORR_LOCALFORK_GENESIS,rpc))throw Error("Connect the Phoenix local fork");
  const c=new Connection(rpc,"confirmed");
  if(!isLocalForkGenesis(await c.getGenesisHash(),rpc))throw Error("Phoenix fork genesis changed");
  return {dir,c};
}
async function simulate(c,tx,pda){
  const sim=await c.simulateTransaction(tx,{sigVerify:false,commitment:"confirmed",accounts:{encoding:"base64",addresses:[pda]}});
  if(sim.value.err)throw Error("Phoenix refused order: "+(sim.value.logs?.findLast(line=>line.includes("Error:") || line.includes("Error Message:")) || JSON.stringify(sim.value.err)));
  const account=sim.value.accounts?.[0];
  if(!account || account.owner!==PROGRAM.toBase58())throw Error("Phoenix trader readback unavailable");
  return rise.decodeTrader(Buffer.from(account.data[0],"base64"));
}

async function marketState(){
  const {c,dir}=await fork();
  const [meta,flows]=await Promise.all(["meta.json","flows.json"].map(async f=>JSON.parse(await fs.readFile(path.join(dir,f),"utf8"))));
  const keys=flows.open[0].keys.map(k=>k.pubkey);
  if(keys.length!==10 || keys[3]!==meta.trader || keys[4]!==meta.traderPda)throw Error("Refresh Phoenix fork order accounts");
  const accounts=await c.getMultipleAccountsInfo([keys[5],keys[8],meta.traderPda].map(k=>new PublicKey(k)));
  if(accounts.some(a=>!a?.owner.equals(PROGRAM)))throw Error("Register and deposit fork trader");
  const asset=rise.decodePerpAssetMap(accounts[0].data).metadata.entries.find(r=>r.key==="SOL")?.value;
  if(!asset || asset.staticMarketParams.marketAccount!==keys[8])throw Error("SOL market changed");
  const trader=rise.decodeTrader(accounts[2].data);
  if(trader.authority!==meta.trader || trader.numMarketsWithSplines ||
    trader.positions.entries.some(p=>Number(p.key)!==asset.staticMarketParams.assetId) ||
    trader.spotCollaterals.some(a=>Number(a.balance ?? a.amount)!==0))throw Error("Use the SOL-only USDC fork trader");
  const hdr=rise.decodeOrderbookHeader(accounts[1].data);
  const params={tickSize:asset.staticMarketParams.tickSize,baseLotsDecimals:asset.staticMarketParams.baseLotDecimals};
  const mark=Number(rise.ticksToUsdWithMarketParams(asset.oraclePrice.markPrice.price.ticks,params));
  const tiers=asset.riskParams.leverageTiers.map(t=>({maxSizeBaseLots:t.upperBoundSize,maxLeverage:Number(t.maxLeverage)}));
  return {c,meta,flows,keys,asset,trader,hdr,params,mark,tiers};
}
function positionOf(s,trader){
  const p=trader.positions.entries.find(e=>Number(e.key)===s.asset.staticMarketParams.assetId)?.value;
  const lots=BigInt(p?.baseLotPosition || 0),quote=BigInt(p?.virtualQuoteLotPosition || 0);
  const collateralUsd=rise.quoteLotsToUsd(trader.state.quoteLotCollateral);
  const positionSize=Number(lots)/10**s.params.baseLotsDecimals;
  if(!lots)return {lots:"0",quote:"0",collateralUsd,positionSize:0,liquidation:null,entryPriceUsd:null,pnlUsd:0};
  const inputs={positionSize,entryPriceUsd:-rise.quoteLotsToUsd(quote)/positionSize,
    leverage:s.tiers.find(t=>(lots<0n?-lots:lots)<=t.maxSizeBaseLots).maxLeverage,
    maintenanceMarginBps:s.asset.riskParams.riskFactors[0],upnlRiskFactorBps:Number(s.asset.riskParams.upnlRiskFactor),collateralUsd};
  const markQuoteLots=lots*BigInt(s.asset.oraclePrice.markPrice.price.ticks)*BigInt(s.params.tickSize);
  return {...inputs,inputs,lots:String(lots),quote:String(quote),pnlUsd:rise.quoteLotsToUsd(markQuoteLots+quote),
    liquidation:rise.calculateLiquidationPriceUsd(inputs)};
}
export async function phoenixPosition(){
  const s=await marketState();
  return {...positionOf(s,s.trader),mark:s.mark};
}
const usd=n=>n==null?"—":"$"+Number(n.toFixed(6));
const operationName={open:"Open",half:"Close half",full:"Close all",deposit:"Add collateral",withdraw:"Remove collateral"};
export async function perpTicket(peer,{side="long",size=50,leverage=2,operation="open"}={}){
  delete peer.perpOrder;
  if(!Object.hasOwn(operationName,operation) || !["long","short"].includes(side) || !Number.isSafeInteger(size) || size<1 || size>1000 ||
      !Number.isSafeInteger(leverage) || leverage<1 || leverage>100)throw Error("Invalid Phoenix ticket");
  const s=await marketState(),{c,meta,flows,keys,asset,trader,hdr,params,mark,tiers}=s;
  const before=positionOf(s,trader),reduce=["half","full"].includes(operation),margin=["deposit","withdraw"].includes(operation);
  let instructions,lots=0n;
  if(margin){
    // Frozen SDK account resolution for THIS isolated fork. Change only the decoded amount in its known layouts.
    instructions=flows[operation].map(raw=>{
      const data=Buffer.from(raw.data,"base64"),programId=new PublicKey(raw.programId);
      if(!programId.toBase58().startsWith("AToken")){
        const original=BigInt(operation==="deposit"?50:45)*1000000n;
        if(data.length<9 || data.readBigUInt64LE(data.length-8)!==original)throw Error("Refresh Phoenix collateral instructions");
        data.writeBigUInt64LE(BigInt(size)*1000000n,data.length-8);
      }
      return new TransactionInstruction({programId,data,keys:raw.keys.map(k=>({...k,pubkey:new PublicKey(k.pubkey)}))});
    });
  }else{
    if(reduce){
      const current=BigInt(before.lots);side=current>0n?"short":"long";
      lots=(current<0n?-current:current)/(operation==="half"?2n:1n);
      if(!lots)throw Error("No reducible lots");
    }else{
      if(before.positionSize)throw Error("Manage the open SOL position");
      if(before.collateralUsd<size)throw Error("Deposit requested collateral");
      const route=routeIntent({asset:"SOL",kind:"perp",side,usd:size,leverage,venue:"phoenix-perp"},
        {phoenix:[{market:"SOL",status:hdr.marketStatus===1?"active":"inactive",isolatedOnly:!!asset.riskParams.isolatedOnly,
          markPrice:mark,...params,leverageTiers:tiers,takerFeeRate:hdr.defaultTakerFeeMicro/1e6}]});
      if(route.venue!=="phoenix-perp")throw Error(route.reason);
      lots=BigInt(route.approxLots);
    }
    const units=Number(lots)/10**params.baseLotsDecimals;
    const packet=rise.buildMarketOrderPacketFromMarketParams({side:side==="long"?rise.Side.Bid:rise.Side.Ask,
      orderFlags:reduce?rise.OrderFlags.ReduceOnly:rise.OrderFlags.None,
      baseUnits:units.toFixed(params.baseLotsDecimals),priceLimitUsd:(mark*(side==="long"?1.01:0.99)).toFixed(6)},params);
    instructions=[web3(rise.buildPlaceMarketOrderIx({trader:meta.trader,traderAccount:meta.traderPda,perpAssetMap:keys[5],
      globalTraderIndex:[keys[6]],activeTraderBuffer:[keys[7]],orderbook:keys[8],splineCollection:keys[9],orderPacket:packet}))];
  }
  const {tx,latest}=await transaction({connection:c,payer:meta.trader,instructions,cuLimit:1000000});
  const after=positionOf(s,await simulate(c,tx,meta.traderPda));
  if(BigInt(after.lots)!==BigInt(before.lots)+(side==="long"?lots:-lots))throw Error("Fork book cannot fill this size");
  if(margin && Math.abs(after.collateralUsd-before.collateralUsd-(operation==="deposit"?size:-size))>0.000001)throw Error("Collateral delta changed");
  const id=randomUUID(),fees=await c.getFeeForMessage(tx.message,"confirmed");
  if(fees.value==null)throw Error("Refresh network fee");
  const amount=margin?usd(size):reduce?String(lots)+" lots":usd(size)+" x "+leverage;
  const summary=["Phoenix SOL / "+operationName[operation],margin?operationName[operation]:side+" / "+String(lots)+" lots",
    "Size "+amount,"Liq "+(after.liquidation==null?"none":usd(after.liquidation)),
    "Taker "+(margin?"n/a":String(hdr.defaultTakerFeeMicro/100)+" bps"),"Network "+fees.value+" lamports"];
  peer.perpOrder={id,owner:meta.trader,pda:meta.traderPda,tx,latest,summary,operation,
    inputs:after.inputs??{collateralUsd:after.collateralUsd},liquidation:after.liquidation,expires:Date.now()+55000,
    baseLotPosition:after.lots,quote:after.quote};
  return {type:"hardware",page:"perp",network:"Local fork",venue:"Phoenix",symbol:"SOL",id,operation,headline:operationName[operation],
    side,size,leverage,liquidation:after.liquidation,detail:summary.join(" · "),summary};
}

export async function signPerp(peer,id,link,armed){
  const order=peer.perpOrder;delete peer.perpOrder;
  if(!order || order.id!==id || order.expires<=Date.now() || !armed())throw Error("Refresh perp ticket");
  const {dir,c}=await fork();
  const prepared=await prepareClearSign({unsignedTx:Buffer.from(order.tx.serialize()).toString("base64"),
    cluster:"mainnet-beta",signalId:id,remainingMs:order.expires-Date.now(),cosign:true,quoteRows:order.summary});
  // The device signs the exact message hash after visiting every decoded row and holding YES.
  const approval=await link.approveCrew(peer.device,prepared,order.expires);
  if(!approval.ok || approval.messageHash!==prepared.messageHash)throw Error("Pad refused order");
  const after=await simulate(c,order.tx,order.pda),pos=after.positions.entries[0]?.value;
  if(String(pos?.baseLotPosition || 0)!==order.baseLotPosition || String(pos?.virtualQuoteLotPosition || 0)!==order.quote ||
      Number(after.state.quoteLotCollateral)/1e6!==order.inputs.collateralUsd)throw Error("Fill changed. Refresh ticket");
  const signer=Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await fs.readFile(path.join(dir,"trader.json"),"utf8"))));
  if(signer.publicKey.toBase58()!==order.owner || order.expires<=Date.now() || !armed() ||
      link.sessionPeer(peer.device)!==peer || !isLocalForkGenesis(await c.getGenesisHash(),c.rpcEndpoint))throw Error("Fork review expired");
  order.tx.sign([signer]);
  const signature=await c.sendRawTransaction(order.tx.serialize());
  const confirmed=await c.confirmTransaction({signature,...order.latest},"confirmed");
  if(confirmed.value.err)throw Error("Phoenix fill failed");
  return {type:"hardware",page:"perp_fill",headline:order.operation==="open"?"Order filled":operationName[order.operation]+" confirmed",state:"Local fork",network:"Local fork",venue:"Phoenix",detail:"Phoenix slot "+confirmed.context.slot+" · "+signature.slice(0,6)+"…"+signature.slice(-4),
    signature,slot:confirmed.context.slot,liquidation:order.liquidation,inputs:order.inputs,messageHash:prepared.messageHash};
}
