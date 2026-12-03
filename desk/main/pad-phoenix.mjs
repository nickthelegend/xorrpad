// Phoenix's registered rehearsal trader. Only a pinned local genesis can enter this module.
import fs from "node:fs/promises";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {Connection, Keypair, PublicKey} from "@solana/web3.js";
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
  if(sim.value.err)throw Error("Phoenix refused order: "+JSON.stringify(sim.value.err));
  const account=sim.value.accounts?.[0];
  if(!account || account.owner!==PROGRAM.toBase58())throw Error("Phoenix trader readback unavailable");
  return rise.decodeTrader(Buffer.from(account.data[0],"base64"));
}

export async function perpTicket(peer,{side="long",size=50,leverage=2}={}){
  delete peer.perpOrder;
  if(!["long","short"].includes(side) || !Number.isSafeInteger(size) || size<1 || size>1000 ||
      !Number.isSafeInteger(leverage) || leverage<1 || leverage>100)throw Error("Invalid Phoenix ticket");
  const {c,dir}=await fork();
  const [meta,flows]=await Promise.all(["meta.json","flows.json"].map(async f=>JSON.parse(await fs.readFile(path.join(dir,f),"utf8"))));
  // The fork snapshot stores the SDK-resolved order accounts, including the arena indexes.
  const keys=flows.open[0].keys.map(k=>k.pubkey);
  if(keys.length!==10 || keys[3]!==meta.trader || keys[4]!==meta.traderPda)throw Error("Refresh Phoenix fork order accounts");
  const accounts=await c.getMultipleAccountsInfo([keys[5],keys[8],meta.traderPda].map(k=>new PublicKey(k)));
  if(accounts.some(a=>!a?.owner.equals(PROGRAM)))throw Error("Register and deposit fork trader");
  const asset=rise.decodePerpAssetMap(accounts[0].data).metadata.entries.find(r=>r.key==="SOL")?.value;
  if(!asset || asset.staticMarketParams.marketAccount!==keys[8])throw Error("SOL market changed");
  const trader=rise.decodeTrader(accounts[2].data);
  if(trader.authority!==meta.trader || trader.positions.entries.length || trader.numMarketsWithSplines ||
      trader.spotCollaterals.some(a=>Number(a.balance ?? a.amount)!==0))throw Error("Use a flat USDC fork trader");
  if(Number(trader.state.quoteLotCollateral)<size*1e6)throw Error("Deposit requested collateral");
  const hdr=rise.decodeOrderbookHeader(accounts[1].data), params={tickSize:asset.staticMarketParams.tickSize,baseLotsDecimals:asset.staticMarketParams.baseLotDecimals};
  const mark=Number(rise.ticksToUsdWithMarketParams(asset.oraclePrice.markPrice.price.ticks,params)),
    risk=asset.riskParams,tiers=risk.leverageTiers.map(t=>({maxSizeBaseLots:t.upperBoundSize,maxLeverage:Number(t.maxLeverage)}));
  const route=routeIntent({asset:"SOL",kind:"perp",side,usd:size,leverage,venue:"phoenix-perp"},
    {phoenix:[{market:"SOL",status:hdr.marketStatus===1?"active":"inactive",isolatedOnly:!!risk.isolatedOnly,
      markPrice:mark,...params,leverageTiers:tiers,takerFeeRate:hdr.defaultTakerFeeMicro/1e6}]});
  if(route.venue!=="phoenix-perp")throw Error(route.reason);
  const units=Number(route.approxLots)/10**params.baseLotsDecimals;
  const packet=rise.buildMarketOrderPacketFromMarketParams({side:side==="long"?rise.Side.Bid:rise.Side.Ask,
    baseUnits:units.toFixed(params.baseLotsDecimals),priceLimitUsd:(mark*(side==="long"?1.01:0.99)).toFixed(6)},params);
  const ix=web3(rise.buildPlaceMarketOrderIx({trader:meta.trader,traderAccount:meta.traderPda,perpAssetMap:keys[5],
    globalTraderIndex:[keys[6]],activeTraderBuffer:[keys[7]],orderbook:keys[8],splineCollection:keys[9],orderPacket:packet}));
  const {tx,latest}=await transaction({connection:c,payer:meta.trader,instructions:[ix],cuLimit:1000000});
  const after=await simulate(c,tx,meta.traderPda),position=after.positions.entries.find(e=>Number(e.key)===asset.staticMarketParams.assetId)?.value;
  if(!position || Number(position.baseLotPosition)!==(side==="long"?1:-1)*Number(route.approxLots))throw Error("Fork book cannot fill this size");
  const positionSize=Number(position.baseLotPosition)/10**params.baseLotsDecimals;
  const inputs={positionSize,entryPriceUsd:-Number(position.virtualQuoteLotPosition)/1e6/positionSize,
    leverage:tiers.find(t=>BigInt(route.approxLots)<=t.maxSizeBaseLots).maxLeverage,
    maintenanceMarginBps:risk.riskFactors[0],upnlRiskFactorBps:Number(risk.upnlRiskFactor),
    collateralUsd:Number(after.state.quoteLotCollateral)/1e6};
  const liquidation=rise.calculateLiquidationPriceUsd(inputs);
  const id=randomUUID();
  peer.perpOrder={id,owner:meta.trader,pda:meta.traderPda,tx,latest,inputs,liquidation,expires:Date.now()+55000,
    baseLotPosition:String(position.baseLotPosition),quote:String(position.virtualQuoteLotPosition)};
  return {type:"hardware",page:"perp",network:"local fork",id,side,size,leverage,liquidation,
    detail:"Phoenix SDK liquidation after simulated fill. Cross-margin collateral $"+inputs.collateralUsd};
}

export async function signPerp(peer,id,link,armed){
  const order=peer.perpOrder;delete peer.perpOrder;
  if(!order || order.id!==id || order.expires<=Date.now() || !armed())throw Error("Refresh perp ticket");
  const {dir,c}=await fork();
  const prepared=await prepareClearSign({unsignedTx:Buffer.from(order.tx.serialize()).toString("base64"),
    cluster:"mainnet-beta",signalId:id,remainingMs:order.expires-Date.now(),cosign:true});
  // The device signs the exact message hash after visiting every decoded row and holding YES.
  const approval=await link.approveCrew(peer.device,prepared,order.expires);
  if(!approval.ok || approval.messageHash!==prepared.messageHash)throw Error("Pad refused order");
  const after=await simulate(c,order.tx,order.pda),pos=after.positions.entries[0]?.value;
  if(String(pos?.baseLotPosition)!==order.baseLotPosition || String(pos?.virtualQuoteLotPosition)!==order.quote ||
      Number(after.state.quoteLotCollateral)/1e6!==order.inputs.collateralUsd)throw Error("Fill changed. Refresh ticket");
  const signer=Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await fs.readFile(path.join(dir,"trader.json"),"utf8"))));
  if(signer.publicKey.toBase58()!==order.owner || order.expires<=Date.now() || !armed() ||
      link.sessionPeer(peer.device)!==peer || !isLocalForkGenesis(await c.getGenesisHash(),c.rpcEndpoint))throw Error("Fork review expired");
  order.tx.sign([signer]);
  const signature=await c.sendRawTransaction(order.tx.serialize());
  const confirmed=await c.confirmTransaction({signature,...order.latest},"confirmed");
  if(confirmed.value.err)throw Error("Phoenix fill failed");
  return {type:"hardware",page:"perp_fill",headline:"Order filled",state:"Local fork",detail:"Phoenix slot "+confirmed.context.slot+" · "+signature.slice(0,6)+"…"+signature.slice(-4),
    signature,slot:confirmed.context.slot,liquidation:order.liquidation,inputs:order.inputs,messageHash:prepared.messageHash};
}
