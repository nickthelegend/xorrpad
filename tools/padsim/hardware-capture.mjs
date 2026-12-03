// Replay records received by the paired fork simulator through the firmware's own renderer.
import {readFileSync, mkdirSync} from "node:fs";
import {spawnSync} from "node:child_process";
import path from "node:path";
import {fileURLToPath} from "node:url";
export function captureHardware(files){
  const root=fileURLToPath(new URL("../../",import.meta.url)), out=path.join(root,"docs/screens/v5");
  mkdirSync(out,{recursive:true});
  for(const file of files){
    const fork=JSON.parse(readFileSync(file));
    for(const proof of [fork,...(fork.mainnet?.records?[{...fork.mainnet,network:"mainnet simulation"}]:[])]){
      if(!["local fork","mainnet simulation"].includes(proof.network) || !proof.genesis || proof.status?.type!=="status")throw Error("Expected captured fork pad records");
      const framesToDraw=[...proof.records.map((r,i)=>({name:proof.frames?.[i]?.name || r.page,view:r.page,cmd:{cmd:"record",record:r},choice:proof.frames?.[i]?.choice})),
        ...(proof.reviews || []).map(r=>({name:r.name,view:"decision",cmd:{cmd:"review",localFork:proof.network==="local fork",...r}}))];
      for(const {name,view,cmd,choice} of framesToDraw){
        if(!/^[a-z_]+$/.test(name))throw Error("Invalid hardware frame");
        const commands=[{cmd:"record",record:proof.status}];
        if(cmd.cmd==="review"){
          const parent=proof.records.find(r=>r.page==="limits" || r.page==="perp");
          if(parent)commands.push({cmd:"record",record:parent});
        }
        commands.push(cmd);
        if(Number.isInteger(choice))commands.push({cmd:"hardware_choice",choice});
        for(const scale of [1,2])commands.push({cmd:"render",scale,out:path.join(out,name+(scale===2?"@2x":"")+".png")});
        const run=spawnSync(path.join(root,"tools/uipreview/keyframes"),{input:commands.map(x=>JSON.stringify(x)).join("\n")+"\n",encoding:"utf8"});
        const frames=run.stdout.trim().split("\n").map(line=>JSON.parse(line));
        if(run.status || !frames.slice(-2).every(f=>f.ok && f.view===view))throw Error("Firmware did not render "+name);
      }
    }
  }
}
