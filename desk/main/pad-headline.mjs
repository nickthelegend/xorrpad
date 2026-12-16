// MIT · Copyright (c) 2026 Nivesh Gajengi
// Six-word headlines for the pad's main screen (the full text is its detail page). No imports, so padlink and the
// server can use them without loading the key handlers.
/** A refusal's six words: what kind of refusal it is, not its sentence. */
export function errorHeadline(message) {
  const m = String(message || "");
  if (/^Setup required/i.test(m)) return "Needs setup";
  if (/nothing to sell/i.test(m)) return "Nothing to sell";
  if (/nothing pending/i.test(m)) return "Nothing waiting";
  if (/^Tilt guard/i.test(m)) return "Tilt guard: cooling down";
  if (/^Decision expired/i.test(m)) return "Decision expired";
  if (/killed|disarmed|re-arm/i.test(m)) return "Killed: re-arm first";
  if (/delisted|unknown market/i.test(m)) return "Market not traded";
  if (/duplicate event/i.test(m)) return "Already sent";
  if (/heard nothing/i.test(m)) return "Heard nothing";
  if (/busy|timeout|did not answer|unavailable/i.test(m)) return "Desk busy, try again";
  return "Refused";
}
/** Desk action failures whose recovery fits on the pad. Keep provider diagnostics in Detail. */
export function hardwareErrorHeadline(message) {
  if (["Refresh prediction ticket", "Refresh perp ticket", "Refresh ticket"].includes(message)) return "Refresh ticket";
  const known = ["No grant to revoke", "Select grant owner pad", "Clear review refused",
    "Connect a pad venue owner", "Open this Jupiter position first"];
  return known.includes(message) ? message : "Action unavailable";
}
/** The operator declined the proposal identified in the desk acknowledgement. */
export function declinedHeadline(answer) {
  if (answer.state === "expired") return "Decision expired";
  const {side, symbol} = answer.proposal?.signal || {};
  const market = /^[A-Za-z0-9.-]{1,16}$/.test(symbol || "") ? symbol : "order";
  return side ? `You declined ${String(side).toLowerCase()} ${market}` : "You declined this order";
}
/** An agent's spoken answer in six words: its first sentence when that is short, else its first clause. */
export function replyHeadline(text, action) {
  // A spoken greeting can be its own clause. Use the answer that follows it.
  const t = String(text || "").replace(/\s+/g, " ").trim()
    .replace(/^(?:ser|sir|hey(?: ser)?|hello|sure|okay|ok)[,!:.—–]\s+(?=\S)/i, "")
    .replace(/^(?:short answer|quick answer|quick take):\s+(?=\S)/i, "");
  if (action === "REJECT") {
    const trade = /^(buy|sell) ([A-Z0-9][A-Z0-9.-]{0,15})[.!?](?:\s|$)/i.exec(t);
    if (!trade) return "Trade refused";
    const side = trade[1].toLowerCase() === "buy" ? "Buy" : "Sell";
    return side + " " + trade[2] + " refused";
  }
  if (!t) return "";
  const sentence = t.split(/(?<=[.!?])\s/)[0].replace(/[.!?]+$/, "");
  const lead = sentence.split(/[,;:—–]\s|\s-\s/)[0];
  const flat = lead.match(/^(?:you (?:don't|don’t|do not) have (?:an?|any)|there (?:is|are) no|you(?:'ve|’ve)? got no|no) open(?: ([a-z0-9]+))? positions?(?: (?:in|on) ([a-z0-9]+))?(.*)$/i);
  if (flat) {
    const market = [flat[1], flat[2]].find(word => word && /^[A-Z][A-Z0-9]{1,10}$/.test(word));
    if (market) return `No open ${market} position`;
    if (/(?:positions?)(?: on the desk)?(?: right now)?$/i.test(lead)) return "No open positions";
  }
  const words = sentence.split(" ");
  if (words.length <= 6) return sentence;
  const clause = lead.split(" ");
  if (clause.length <= 6) return clause.join(" ");
  return `${words.slice(0, 5).join(" ")}…`;
}
/** Who raised a decision or an automatic trade, in a word or two for the pad's source badge ("Momentum",
 * "Autopilot", "You"): a named source first, then the agent, else "Desk". */
const SOURCE_NAMES = {
  momentum: "Momentum", grid: "Grid", dca: "DCA", risk: "Risk", yield: "Yield", rebalance: "Rebalance", hedge: "Hedge",
  autopilot: "Autopilot", "session-autopilot": "Autopilot", voice: "Voice", "brain-voice": "Voice",
  agent: "Agent", "agent-proposal": "Agent", calls: "Strategy call", "strategy-call": "Strategy call",
  strategy: "Strategy", "strategy-file": "Strategy file", "pad-liq-guard": "Liquidation guard",
  "pad-predict": "Predict", "pad-outcome-close": "Predict", "pad-market-ticket": "Ticket", guest: "Guest pass", phone: "Phone",
};
export function signalSource(s = {}) {
  if (/ pressed on the pad$/.test(String(s.reason || ""))) return "You";   // BUY/SELL on the pad carry the baton's agent
  if (Object.hasOwn(SOURCE_NAMES, String(s.source))) return SOURCE_NAMES[s.source];
  // SIGNALS sends a display-ready source ("Momentum", "Bot dca-sol", "Rule r3", "XOR Live", a strategy file's title);
  // internal source ids are lowercase (pad-flatten, agent-proposal) and fall through.
  if (/^[A-Z]/.test(String(s.source || ""))) return String(s.source).replace(/\s+/g, " ").trim().slice(0, 24);
  if (Object.hasOwn(SOURCE_NAMES, String(s.agent))) return SOURCE_NAMES[s.agent];
  const a = String(s.agent || s.source || "").replace(/[^A-Za-z0-9 _-]/g, "").replace(/[_-]+/g, " ").trim();
  return a ? (a[0].toUpperCase() + a.slice(1)).slice(0, 24) : "Desk";
}
/** The strategy's one line for the pad's "Why" row. */
export function signalReason(s = {}) { return String(s.reason || "").replace(/\s+/g, " ").trim().slice(0, 160); }
