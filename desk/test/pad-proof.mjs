// MIT · Copyright (c) 2026 Nivesh Gajengi
import {readFile,rename,writeFile,rm,link} from "node:fs/promises";
import {setTimeout as delay} from "node:timers/promises";
import {randomUUID} from "node:crypto";

// The fork and public RPC rehearse independently. Preserve the other chain's evidence on reruns.
export async function savePadProof(out,section,evidence){
  const temp=new URL(out.href+"."+randomUUID()), lock=new URL(out.href+".lock");
  await writeFile(temp,String(process.pid),{flag:"wx"});
  let held=false;
  try{
    for(let i=0;i<200 && !held;i++){
      try{await link(temp,lock);held=true;}catch(e){if(e.code!=="EEXIST")throw e;else await delay(50);}
    }
    if(!held)throw Error("Proof file is busy. Inspect "+lock.pathname+" before retrying.");
    const prior=await readFile(out,"utf8").then(JSON.parse).catch(e=>{if(e.code==="ENOENT")return {};throw e;});
    const next=section==="mainnet"?{...prior,mainnet:evidence}:{...evidence,...(prior.mainnet?{mainnet:prior.mainnet}:{})};
    // Unlink the private name first so the lock file keeps its owner PID during serialization.
    await rm(temp);
    await writeFile(temp,JSON.stringify(next,null,2)+"\n",{flag:"wx"});await rename(temp,out);
  }finally{
    if(held)await rm(lock,{force:true});
    await rm(temp,{force:true});
  }
}
