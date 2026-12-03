// MIT · Copyright (c) 2026 Nivesh Gajengi
import {randomUUID} from "node:crypto";

// A knob click is valid only for the visible page on the same paired connection.
export function marketMenu(peer, {venue,network,headline,rows=[],actions,detail=""}, context) {
  const id=randomUUID();
  peer.marketMenu={id,context,commands:actions.map(([,cmd])=>cmd),expires:Date.now()+90000};
  return {type:"hardware",page:"market_tools",id,venue,network,headline,rows,actions,detail};
}
export function takeCommand(peer,{ticket,command}){
  const menu=peer.marketMenu;
  delete peer.marketMenu;
  if(!menu || menu.id!==ticket || menu.expires<=Date.now() || !menu.commands.includes(command))
    throw Error("Refresh market page");
  return menu.context;
}
export const dollars=n=>Number.isFinite(n)?"$"+Number(n.toFixed(4)):"—";
