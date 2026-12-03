// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Autopilot: a real LLM agent that trades by itself inside the owner's on-chain grant.
 *
 * There is no confirmation step. Its tools open and close trades through AgentTrader, which sends
 * every attempt to the chain; the grant program accepts or refuses it. The owner steers it by chat,
 * and every message, tool call and tool result is published so the desk and the pad show them. */
const json = v => JSON.stringify(v, (_k, x) => typeof x === "bigint" ? x.toString() : x);
const object = (properties = {}, required = []) => ({ type: "object", properties, required, additionalProperties: false });

export const TOOLS = [
  { name: "grant_status", description: "Read the owner's grant from chain: caps, spent, time left, markets and what the vault holds.", parameters: object() },
  { name: "markets", description: "Live prices for every market in the grant: meme tokens on Meteora DLMM (USD per token) and pm-AMM outcome markets (YES price, 0 to 1).", parameters: object() },
  { name: "open_trade", description: "Open a trade now, with no confirmation. venue meteora: buy a meme token with USDC (side buy). venue pmamm: buy YES or NO shares with mUSDC. usd is the stable amount to spend. The grant program on chain accepts or refuses it; the result says which, with the signature.",
    parameters: object({ venue: { enum: ["meteora", "pmamm"] }, market: { type: "string", minLength: 1 }, side: { enum: ["buy", "yes", "no"] }, usd: { type: "number", exclusiveMinimum: 0 } }, ["venue", "market", "side", "usd"]) },
  { name: "close_trade", description: "Close a position now. venue meteora: sell the vault's token (fraction 0-1, default all). venue pmamm: sell every YES or NO share on that market.",
    parameters: object({ venue: { enum: ["meteora", "pmamm"] }, market: { type: "string", minLength: 1 }, side: { enum: ["yes", "no"] }, fraction: { type: "number", exclusiveMinimum: 0, maximum: 1 } }, ["venue", "market"]) },
];

export const SYSTEM = [
  "You are XORR Autopilot, the owner's autonomous trading agent on Solana.",
  "The owner signed one grant on their pad: markets, an expiry, and per-trade and total caps. Inside it you trade by yourself: open_trade and close_trade execute immediately, with no confirmation.",
  "The grant program on chain enforces the caps, markets and expiry. Do not pre-check or refuse sizes yourself: if the owner asks for a size, send it and report exactly what the chain answered.",
  "Never say a trade filled unless the tool returned ok with a signature. Quote the first 8 characters of each signature.",
  "Markets are named by the token symbol (Meteora) or the pm-AMM market address. Use the markets and grant_status tools rather than guessing.",
  "Follow the owner's latest instructions. On a tick with nothing to do, reply with one short line. Keep every reply under 60 words, plain text, no markdown.",
].join(" ");

function validate(name, args) {
  const tool = TOOLS.find(t => t.name === name);
  if (!tool) throw new Error("unknown tool");
  if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("invalid tool arguments");
  const { properties, required } = tool.parameters;
  for (const k of required) if (!(k in args)) throw new Error(`tool requires ${k}`);
  for (const [k, v] of Object.entries(args)) {
    const p = properties[k];
    if (!p) throw new Error(`unknown argument ${k}`);
    if (p.enum && !p.enum.includes(v)) throw new Error(`invalid ${k}`);
    if (p.type === "number" && (!Number.isFinite(v) || v <= (p.exclusiveMinimum ?? -Infinity) || v > (p.maximum ?? Infinity))) throw new Error(`invalid ${k}`);
    if (p.type === "string" && (typeof v !== "string" || !v.trim() || v.length > 64)) throw new Error(`invalid ${k}`);
  }
}

export class GrantAgent {
  /** desk: {trader(), markets(), resolve(venue, market)} from GrantDesk. */
  constructor({ llm, desk, publish = () => {}, maxMessages = 60 }) {
    Object.assign(this, { llm, desk, publish, maxMessages });
    this.transcript = []; this.queue = Promise.resolve(); this.pending = 0; this.timer = null; this.intervalSec = 0; this.lastTick = null;
    this.extension = null;
  }
  /** More tools (alerts, rules, bots, the strategy market: agent-desk.mjs), each a visible call. */
  extend(extension) { this.extension = extension; return this; }
  tools() { return [...TOOLS, ...(this.extension?.tools || [])]; }
  system() { return this.extension ? `${SYSTEM} ${this.extension.system()}` : SYSTEM; }
  async tool(name, args, reason = "") {
    if (this.extension?.tools.some(t => t.name === name)) return this.extension.call(name, args, reason);
    validate(name, args);
    if (name === "grant_status") return (await this.desk.trader()).status();
    if (name === "markets") return this.desk.markets();
    const trader = await this.desk.trader(), m = await this.desk.resolve(args.venue, args.market);
    if (name === "open_trade") {
      // KILL on the pad disarms the desk: no new exposure until it is re-armed (closing still works).
      if (this.desk.isArmed && !this.desk.isArmed()) throw new Error("disarmed on the pad (KILL): no new trades until it is re-armed");
      if (args.venue === "meteora") {
        if (args.side !== "buy") throw new Error("meteora trades open with side buy");
        return trader.buySpot({ token: m.mint, usd: args.usd, reason });
      }
      if (!["yes", "no"].includes(args.side)) throw new Error("pm-AMM trades open with side yes or no");
      return trader.buyOutcome({ market: m.address, side: args.side, usd: args.usd, reason });
    }
    if (args.venue === "meteora") return trader.sellSpot({ token: m.mint, fraction: args.fraction ?? 1, reason });
    if (!["yes", "no"].includes(args.side)) throw new Error("closing a pm-AMM position needs side yes or no");
    return trader.closeOutcome({ market: m.address, side: args.side, reason });
  }
  #trim() {
    // Drop whole turns from the front so tool calls and their results stay paired.
    while (this.transcript.length > this.maxMessages) {
      const next = this.transcript.findIndex((m, i) => i > 0 && m.role === "user" && typeof m.content === "string");
      if (next <= 0) break;
      this.transcript.splice(0, next);
    }
  }
  async #append(m, origin) {
    this.transcript.push(m);
    this.publish({ type: "autopilot", origin, message: { ...m, at: new Date().toISOString() } });
  }
  /** One turn: the owner's message or a tick. Turns run one at a time. */
  async turn(text, { origin = "owner" } = {}) {
    if (typeof text !== "string" || !text.trim() || text.length > 4000) throw new Error("invalid message");
    this.pending++;
    const run = this.queue.then(() => this.#turn(text, origin));
    this.queue = run.catch(() => {}).finally(() => { this.pending--; });
    return run;
  }
  async #turn(text, origin) {
    const added = [], start = this.transcript.length;
    this.origin = origin;
    await this.#append({ role: "user", content: text }, origin);
    let calls = 0;
    try {
      for (let round = 0; round < 6; round++) {
        const response = await this.llm.chat({ messages: this.transcript, system: this.system(), tools: this.tools() });
        await this.#append(response, origin);
        if (!response.toolCalls?.length) return { text: response.content, model: response.model, messages: this.transcript.slice(start) };
        for (const call of response.toolCalls) {
          let result;
          // The reason logged (hashed on chain) is the instruction this turn answered plus the model's own words.
          const reason = JSON.stringify({ instruction: text, said: response.content || "", call: { id: call.id, name: call.name, arguments: call.arguments } });
          try { if (++calls > 12) throw new Error("tool call limit for this turn"); result = await this.tool(call.name, call.arguments, reason); }
          catch (e) { result = { error: e.message }; }
          let content = json(result);
          if (content.length > 20000) content = json({ error: "tool result too large" });
          await this.#append({ role: "tool", name: call.name, toolCallId: call.id, content }, origin);
          added.push({ name: call.name, result });
        }
      }
      return { text: "Turn limit reached; the tool results above are what happened.", messages: this.transcript.slice(start) };
    } finally { this.#trim(); }
  }
  /** Autonomous mode: a tick every `intervalSec` while the grant is open. */
  start(intervalSec = 60) {
    if (!Number.isInteger(intervalSec) || intervalSec < 15 || intervalSec > 3600) throw new Error("interval must be 15 to 3600 seconds");
    this.stop(); this.intervalSec = intervalSec;
    const tick = async () => {
      if (this.pending) return;
      try {
        const s = await (await this.desk.trader()).status();
        if (!s.open || s.expired) { this.stop(); this.publish({ type: "autopilot_state", running: false, reason: s.open ? "grant expired" : "no open grant" }); return; }
        this.lastTick = new Date().toISOString();
        await this.turn(`[tick ${this.lastTick.slice(11, 19)} UTC] ${s.secondsLeft}s left on the grant. Check the markets and act on my instructions.`, { origin: "tick" });
        // Agent calls (agent-calls.mjs): a gated, spoken trade idea when an agent has a real reason.
        if (this.onTick) await this.onTick();
      } catch (e) { this.publish({ type: "autopilot_error", error: e.message }); }
    };
    this.timer = setInterval(tick, intervalSec * 1000); this.timer.unref?.();
    this.publish({ type: "autopilot_state", running: true, intervalSec });
    queueMicrotask(tick);
    return this.state();
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; this.publish({ type: "autopilot_state", running: false }); return this.state(); }
  state() { return { running: !!this.timer, intervalSec: this.intervalSec, lastTick: this.lastTick, busy: this.pending > 0 }; }
}
