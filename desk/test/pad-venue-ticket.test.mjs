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
