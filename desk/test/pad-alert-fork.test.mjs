import test from "node:test";
import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {withForkDesk} from "./hardware-fork-operator.mjs";
import {pythPrice} from "../main/pyth.mjs";
test("a real SOL price alert enters the five-dollar BUY check on the fork",{skip:process.env.XORR_LOCALFORK!=="1"},
 async()=>withForkDesk(async({call,press,next,pad,conn,genesis})=>{
  const observed=await pythPrice("SOL"),level=Math.floor(observed.price*.99);
  const start=pad.history.length;
  const setup=await call("/autopilot/tool",{name:"set_alert",arguments:{kind:"price",asset:"SOL",direction:"above",level}});
  assert.ok(setup.ok,setup.error);await call("/autopilot/pass",{});
  const hit=await next(start,m=>m.page==="alert");assert.equal(hit.headline,"SOL above $"+level);
  const alarms=pad.earcons.filter(e=>e.kind==="alert");assert.equal(alarms.length,1);
  press("desk:alert_buy",{alert:hit.id});
  const signal=await next(start,m=>m.type==="signal");
  assert.equal(signal.market,"SOL");assert.equal(Number(signal.sizeUsd),5);assert.ok(signal.fingerprint);
  assert.equal(pad.history.slice(start).some(m=>m.type==="receipt"),false);
  pad.key("yes",{heldMs:800});
  const receipt=await next(start,m=>m.type==="receipt" && m.signature);
  const tx=await conn.getTransaction(receipt.signature,{maxSupportedTransactionVersion:0});assert.ok(tx);assert.equal(tx.meta.err,null);
  await writeFile(new URL("../../docs/proof/pad-alert-fork.json",import.meta.url),JSON.stringify({network:"local fork",genesis,
    at:new Date().toISOString(),observed,alert:setup.alert,records:[hit],status:pad.history.find(m=>m.type==="status"),
    simulatorEarcon:alarms[0],compareCode:signal.fingerprint,sizeUsd:signal.sizeUsd,signature:receipt.signature,slot:tx.slot},null,2)+"\n");
}));
