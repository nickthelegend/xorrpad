import { TOOLS, executeTool } from './agent-tools.mjs';
import { assemblePrompt } from './persona.mjs';
const json = v => JSON.stringify(v,(_k,x) => typeof x === 'bigint' ? x.toString() : x);
/** The desk's tool loop. Every call of one model message runs (in order) and its results go back together; thinking
 * blocks from this turn are passed back unchanged (llm.mjs thinkingFrom). A trade the voice confirm held is the end of
 * the turn: the desk says the held line word for word (server.mjs voiceAnswer), so no second model call is made. */
export class Agent {
  constructor({llm,request,signals,publish=()=>{},confirm=null,device='desk'}) { Object.assign(this,{llm,request,signals,publish,confirm,device}); }
  async reply({message,messages=[],system='All trades require the gate. Never claim execution without a confirmed signature.',onMessage=async()=>{}}) {
    if (typeof message !== 'string' || !message.trim() || message.length>16000) throw new Error('invalid chat message');
    const transcript = structuredClone(messages), added=[], thinkingFrom=transcript.length, timings={modelMs:[],tools:[]};
    const append = async m => { await onMessage(m); transcript.push(m); added.push(m); this.publish({type:'agent_message',message:m}); };
    await append({role:'user',content:message});
    let calls=0;
    for (let round=0;round<6;round++) {
      const response = await this.llm.chat({messages:transcript,system,tools:TOOLS,thinkingFrom});
      timings.modelMs.push(response.ms ?? null);
      await append(response);
      const done = {model:response.model,provider:response.provider,messages:added,stopReason:response.stopReason ?? null,timings};
      if (!response.toolCalls?.length) return {text:response.content,...done};
      // Finish every call in a message so provider tool/result pairs stay valid.
      let held=null;
      for (const call of response.toolCalls) {
        let result, isError=false; const started=Date.now();
        try {
          if (++calls>16) throw new Error('agent tool call limit reached');
          result = await executeTool(call.name,call.arguments,{...this,transcript}); // the transcript lets "turn it on" find the last backtest
        } catch (e) { result={error:e.message}; isError=true; }
        if (result?.held && typeof result.say === 'string') held=result;
        let content=json(result);
        if (content.length>100000) content=json({error:'tool result too large; narrow the query'});
        timings.tools.push({name:call.name,ms:Date.now()-started});
        await append({role:'tool',name:call.name,toolCallId:call.id,content,model:response.model,provider:response.provider,...(isError ? {isError} : {}),ms:Date.now()-started});
      }
      if (held) {
        // Held for the owner's spoken yes: the held line is what is said, so the turn ends here.
        await append({role:'assistant',content:held.say,model:response.model,provider:response.provider,spoken:'held'});
        return {text:held.say,...done};
      }
    }
    throw new Error('agent turn limit reached; tool calls and results are in the transcript');
  }
}
/** MIC is down: while the owner speaks, open the HTTPS connection to Claude and write (or refresh) the cache of the
 * voice agent's tools and rules with a max_tokens 0 request, so the first model turn after the transcript reads it.
 * Same model, effort, tools and system head as the turn. Never throws; resolves to the usage block or null. */
export function prewarmAgent(llm,{persona}={}) {
  return llm.prewarm({system:assemblePrompt({persona}),tools:TOOLS}).catch(() => null);
}
