/** One normalized message/tool interface; provider responses never reach logs.
 *
 * Anthropic (Claude Haiku 5.5, `claude-haiku-5-5`, by default): no temperature/top_p/top_k/budget_tokens (400 on
 * Haiku 5.5); thinking is adaptive by default and `effort` (output_config) is set only when the caller names one.
 * stop_reason is read before content: `refusal` becomes a plain spoken decline with no tool calls, and `max_tokens`
 * is retried once with more room, then never runs a tool call that may have been cut off. Tool results of one
 * assistant turn go back in one user message. Thinking blocks are passed back unchanged within the current turn
 * (`thinkingFrom`), never across turns whose system prompt changed (Haiku 5.5's history-editing check).
 * Caching: one breakpoint on the last tool, one on the stable head of the system prompt (persona.mjs
 * SYSTEM_DATA_MARKER), and top-level automatic caching for the growing conversation. */
import { randomUUID } from 'node:crypto';
import { SYSTEM_DATA_MARKER } from './persona.mjs';
export const PROVIDERS = Object.freeze({
  ollama:{baseUrl:'http://localhost:11434',model:''},
  anthropic:{baseUrl:'https://api.anthropic.com/v1',model:'claude-haiku-5-5'},
  openai:{baseUrl:'https://openrouter.ai/api/v1',model:''},
});
export const EFFORTS = Object.freeze(['low','medium','high','xhigh','max']);
export const DEFAULT_MAX_TOKENS = 4096, RETRY_MAX_TOKENS = 16000;
/** What the owner hears when Claude's safety check declines a request (stop_reason "refusal"). */
export const REFUSAL_TEXT = "I can't help with that one.";
export function providerConfig(input = {}) {
  const provider = input.provider || 'anthropic', defaults = PROVIDERS[provider];
  if (!defaults) throw new Error('invalid provider');
  const baseUrl = String(input.baseUrl || defaults.baseUrl).replace(/\/+$/,'');
  const url = new URL(baseUrl);
  if (!['http:','https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
    throw new Error('invalid provider URL; credentials belong in the API key field');
  // Anthropic credentials are never sent to a user-supplied URL.
  if (provider === 'anthropic' && baseUrl !== defaults.baseUrl) throw new Error('invalid Anthropic URL');
  if (input.model != null && (typeof input.model !== 'string' || input.model.length > 256)) throw new Error('invalid model');
  if (input.effort != null && input.effort !== '' && !EFFORTS.includes(input.effort)) throw new Error('invalid effort');
  const model = input.model?.trim() || (provider === 'anthropic' ? process.env.XORR_AGENT_MODEL || defaults.model : defaults.model);
  return {provider,baseUrl,model,...(provider === 'anthropic' && input.effort ? {effort:input.effort} : {})};
}
const serialize = v => JSON.stringify(v,(_k,x) => typeof x === 'bigint' ? x.toString() : x);
const EPHEMERAL = Object.freeze({type:'ephemeral'});

/** The system prompt as text blocks: the stable head (rules + persona) carries a cache breakpoint; the per-turn desk
 * data and clock after SYSTEM_DATA_MARKER follow it uncached. A prompt without the marker is one cached block. */
export function anthropicSystem(system) {
  const text = String(system || '');
  if (!text.trim()) return undefined;
  const cut = text.indexOf(SYSTEM_DATA_MARKER);
  if (cut <= 0) return [{type:'text',text,cache_control:EPHEMERAL}];
  return [{type:'text',text:text.slice(0,cut),cache_control:EPHEMERAL},{type:'text',text:text.slice(cut)}];
}
/** Tool definitions in a fixed order, with a cache breakpoint on the last one (tools never change between turns). */
export function anthropicTools(tools) {
  return tools.map((t,i) => ({name:t.name,description:t.description,input_schema:t.parameters,...(i === tools.length-1 ? {cache_control:EPHEMERAL} : {})}));
}
/** Normalized messages -> Anthropic messages. Consecutive tool results become one user message (one per assistant
 * turn); assistant messages at index >= thinkingFrom are sent back as the exact blocks Claude returned (thinking
 * included); earlier ones are rebuilt from text and tool calls. An assistant message with nothing in it is skipped. */
export function anthropicMessages(messages, thinkingFrom = Infinity) {
  const out = [];
  messages.forEach((m,i) => {
    if (m.role === 'tool') {
      const block = {type:'tool_result',tool_use_id:m.toolCallId,content:m.content,...(m.isError ? {is_error:true} : {})};
      const last = out.at(-1);
      if (last?.role === 'user' && Array.isArray(last.content) && last.content.length && last.content.every(b => b.type === 'tool_result')) last.content.push(block);
      else out.push({role:'user',content:[block]});
      return;
    }
    if (m.role === 'assistant') {
      if (i >= thinkingFrom && Array.isArray(m.blocks) && m.blocks.length) return out.push({role:'assistant',content:m.blocks});
      if (m.toolCalls?.length) return out.push({role:'assistant',content:[
        ...(m.content ? [{type:'text',text:m.content}] : []),
        ...m.toolCalls.map(t => ({type:'tool_use',id:t.id,name:t.name,input:t.arguments}))]});
      if (typeof m.content === 'string' ? !m.content.trim() : !m.content?.length) return;
      return out.push({role:'assistant',content:m.content});
    }
    out.push({role:m.role,content:m.content});
  });
  return out;
}
function wireMessages(messages, provider) {
  return messages.map(m => {
    if (m.role === 'tool') return provider === 'ollama'
      ? {role:'tool',tool_name:m.name,content:m.content}
      : {role:'tool',tool_call_id:m.toolCallId,content:m.content};
    return {role:m.role,content:m.content,...(m.toolCalls?.length ? {tool_calls:m.toolCalls.map(t => ({
      id:t.id,type:'function',function:{name:t.name,arguments:provider === 'ollama' ? t.arguments : serialize(t.arguments)},
    }))} : {})};
  });
}
export class LLM {
  constructor(config = {}, {getKey = async () => ''} = {}) { this.config=providerConfig(config); this.getKey=getKey; }
  async request(endpoint, body) {
    const {provider,baseUrl} = this.config, headers = {'content-type':'application/json'};
    if (provider !== 'ollama') {
      const key = await this.getKey(provider);
      if (!key) throw new Error(provider === 'anthropic' ? 'Setup required: ANTHROPIC_API_KEY' : `Setup required: ${provider} API key`);
      if (provider === 'anthropic') Object.assign(headers,{'x-api-key':key,'anthropic-version':'2023-06-01'});
      else headers.authorization = `Bearer ${key}`;
    }
    let response;
    try { response = await fetch(baseUrl+endpoint,{method:body?'POST':'GET',headers,
      ...(body?{body:serialize(body)}:{}),signal:AbortSignal.timeout(60000),redirect:'error'}); }
    catch { throw new Error(`${provider} request failed; check provider URL and connection`); }
    // Do not echo upstream bodies: they can contain a credential or request text.
    if (!response.ok) throw new Error(`${provider} HTTP ${response.status}`);
    return response.json();
  }
  async models() {
    const {provider} = this.config, rows = []; let after;
    do {
      const j = await this.request(provider === 'ollama' ? '/api/tags' : '/models'+(after?`?after_id=${encodeURIComponent(after)}`:''));
      rows.push(...(provider === 'ollama' ? j.models || [] : j.data || []).map(m => ({id:m.id || m.name,name:m.display_name || m.name || m.id})));
      after = provider === 'anthropic' && j.has_more ? j.last_id : null;
      if (rows.length > 10000) throw new Error('provider model list too large');
    } while (after);
    return rows;
  }
  /** The Anthropic request body. Nothing sampling-related is sent; effort only when configured. The desk data and
   * clock stay in the top-level system, after the cached rules and persona. (Moving them into a system message after
   * the question kept the history cached, but on Dec 16 it made Haiku comment on the journal every turn and answer
   * slower: first model turn 1.1-3.3 s against 0.7-2.2 s, so it was measured and reverted.) */
  anthropicBody({messages,system = '',tools = [],thinkingFrom = Infinity,maxTokens = DEFAULT_MAX_TOKENS}) {
    const wired = anthropicSystem(system);
    return {model:this.config.model,max_tokens:maxTokens,messages:anthropicMessages(messages,thinkingFrom),
      ...(wired ? {system:wired} : {}),
      ...(tools.length ? {tools:anthropicTools(tools)} : {}),
      ...(this.config.effort ? {output_config:{effort:this.config.effort}} : {}),
      cache_control:EPHEMERAL};
  }
  /** Before a turn the owner is waiting on (MIC held): open the HTTPS connection and write the tools + stable system
   * cache with a max_tokens 0 request (prefill only, nothing generated), using the same tools, system head and effort
   * as the real turn. Returns the usage block; null for other providers. */
  async prewarm({system = '',tools = []} = {}) {
    if (this.config.provider !== 'anthropic') return null;
    const head = anthropicSystem(system)?.[0];
    const j = await this.request('/messages',{model:this.config.model,max_tokens:0,
      ...(head ? {system:[head]} : {}),...(tools.length ? {tools:anthropicTools(tools)} : {}),
      ...(this.config.effort ? {output_config:{effort:this.config.effort}} : {}),
      messages:[{role:'user',content:'warm'}]});
    return j.usage || null;
  }
  async chat({messages,system = '',tools = [],thinkingFrom = Infinity,maxTokens}) {
    const {provider} = this.config;
    let model = this.config.model;
    if (!model) {
      if (provider !== 'ollama') throw new Error('Setup required: select a model');
      model = (await this.models())[0]?.id;
      if (!model) throw new Error('Setup required: pull an Ollama model');
    }
    if (provider === 'anthropic') return this.anthropicChat({messages,system,tools,thinkingFrom,maxTokens});
    const wire = wireMessages(messages,provider);
    const body = {model,messages:[...(system?[{role:'system',content:system}]:[]),...wire],stream:false,
      ...(tools.length ? {tools:tools.map(t => ({type:'function',function:t}))} : {})};
    const started = Date.now();
    const j = await this.request(provider === 'ollama' ? '/api/chat' : '/chat/completions',body);
    const m = provider === 'ollama' ? j.message : j.choices?.[0]?.message;
    if (!m) throw new Error(`${provider} returned no assistant message`);
    const calls = (m.tool_calls || []).map(t => ({id:t.id || randomUUID(),name:t.function.name,
      arguments:typeof t.function.arguments === 'string' ? JSON.parse(t.function.arguments) : t.function.arguments}));
    return {role:'assistant',content:m.content || '',toolCalls:calls,model:j.model || model,provider,ms:Date.now()-started};
  }
  async anthropicChat({messages,system,tools,thinkingFrom,maxTokens = DEFAULT_MAX_TOKENS}) {
    const started = Date.now();
    let j = await this.request('/messages',this.anthropicBody({messages,system,tools,thinkingFrom,maxTokens}));
    // Thinking counts toward max_tokens: give a cut-off turn one more try with room to finish.
    if (j.stop_reason === 'max_tokens' && maxTokens < RETRY_MAX_TOKENS)
      j = await this.request('/messages',this.anthropicBody({messages,system,tools,thinkingFrom,maxTokens:RETRY_MAX_TOKENS}));
    const blocks = Array.isArray(j.content) ? j.content : [], stopReason = j.stop_reason || null;
    const base = {role:'assistant',model:j.model || this.config.model,provider:'anthropic',stopReason,usage:j.usage || null,ms:Date.now()-started};
    if (stopReason === 'refusal') {
      // Declined by Claude's safety classifiers (HTTP 200): nothing it wrote is used, and no tool runs.
      return {...base,content:REFUSAL_TEXT,toolCalls:[],refusal:{category:j.stop_details?.category ?? null}};
    }
    let content = blocks.filter(b => b.type === 'text').map(b => b.text).join('\n');
    let toolCalls = blocks.filter(b => b.type === 'tool_use').map(b => ({id:b.id,name:b.name,arguments:b.input}));
    if (stopReason === 'max_tokens') {
      // Still cut off: a tool call's input may be incomplete, so none runs; say what was written, if anything.
      toolCalls = [];
      if (!content.trim()) throw new Error('Claude ran out of output tokens before answering (max_tokens)');
    }
    const message = {...base,content,toolCalls};
    // The exact blocks (thinking included) for replay later in this turn; not enumerable, so never persisted or published.
    Object.defineProperty(message,'blocks',{value:blocks,enumerable:false});
    return message;
  }
}
