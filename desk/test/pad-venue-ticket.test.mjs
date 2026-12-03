// MIT · Copyright (c) 2026 Nivesh Gajengi
import test from "node:test";
import assert from "node:assert/strict";
import {marketMenu,takeCommand} from "../main/pad-market-menu.mjs";
test("menu commands bind the displayed position, peer, expiry and one use",()=>{
  const peer={},data={actions:[["Close half","half"]]},context={position:"first"};
  const menu=marketMenu(peer,data,context);
  assert.throws(()=>takeCommand({}, {ticket:menu.id,command:"half"}));
  assert.throws(()=>takeCommand(peer,{ticket:menu.id,command:"full"}));
  const fresh=marketMenu(peer,data,context);
  assert.equal(takeCommand(peer,{ticket:fresh.id,command:"half"}),context);
  assert.throws(()=>takeCommand(peer,{ticket:fresh.id,command:"half"}));
  const stale=marketMenu(peer,data,context);peer.marketMenu.expires=Date.now()-1;
  assert.throws(()=>takeCommand(peer,{ticket:stale.id,command:"half"}));
});

import {outcomeBasis} from "../main/pad-prediction-positions.mjs";
test("confirmed outcome basis becomes unknown across a transfer and resets on a new position",()=>{
  const buy={before:0n,after:10000000n,paid:5},sale={before:10000000n,after:6000000n,paid:null};
  assert.equal(outcomeBasis([buy,sale],6000000n),.5);
  assert.equal(outcomeBasis([sale],6000000n),null);
  assert.equal(outcomeBasis([buy,{before:10000000n,after:12000000n,paid:null}],12000000n),null);
  assert.equal(outcomeBasis([sale,{before:6000000n,after:0n,paid:null},buy],10000000n),.5);
  assert.equal(outcomeBasis([buy],9000000n),null);
});
