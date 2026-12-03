// Replay records received by the paired fork simulator through the firmware's own renderer.
import {readFileSync, mkdirSync} from "node:fs";
import {spawnSync} from "node:child_process";
import path from "node:path";
import {fileURLToPath} from "node:url";
export function captureHardware(files){
  const root=fileURLToPath(new URL("../../",import.meta.url)), out=path.join(root,"docs/screens/v5");
  mkdirSync(out,{recursive:true});
  for(const file of files){
    const proof=JSON.parse(readFileSync(file));
    if(proof.network!=="local fork" || !proof.genesis || proof.status?.type!=="status")throw Error("Expected captured fork pad records");
    const framesToDraw=[...proof.records.map(r=>({name:r.page,view:r.page,cmd:{cmd:"record",record:r}})),
      ...(proof.reviews || []).map(r=>({name:r.name,view:"decision",cmd:{cmd:"review",...r}}))];
    for(const {name,view,cmd} of framesToDraw){
      if(!/^[a-z_]+$/.test(name))throw Error("Invalid hardware frame");
      const commands=[{cmd:"record",record:proof.status},cmd];
      for(const scale of [1,2])commands.push({cmd:"render",scale,out:path.join(out,name+(scale===2?"@2x":"")+".png")});
      const run=spawnSync(path.join(root,"tools/uipreview/keyframes"),{input:commands.map(x=>JSON.stringify(x)).join("\n")+"\n",encoding:"utf8"});
      const frames=run.stdout.trim().split("\n").map(line=>JSON.parse(line));
      if(run.status || !frames.slice(-2).every(f=>f.ok && f.view===view))throw Error("Firmware did not render "+name);
    }
  }
}
