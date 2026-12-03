// MIT · Copyright (c) 2026 Nivesh Gajengi
// Six-word headlines for the pad's main screen (the full text is its detail page). No imports, so padlink and the
// server can use them without loading the key handlers.
/** A refusal's six words: what kind of refusal it is, not its sentence. */
export function errorHeadline(message) {
  const m = String(message || "");
  if (/^Setup required/i.test(m)) return "Needs setup";
  if (/nothing to sell/i.test(m)) return "Nothing to sell";
  if (/nothing pending/i.test(m)) return "Nothing waiting";
  if (/killed|disarmed|re-arm/i.test(m)) return "Killed: re-arm first";
  if (/delisted|unknown market/i.test(m)) return "Market not traded";
  if (/duplicate event/i.test(m)) return "Already sent";
  if (/heard nothing/i.test(m)) return "Heard nothing";
  if (/busy|timeout|did not answer|unavailable/i.test(m)) return "Desk busy, try again";
  return "Refused";
}
/** The operator declined the proposal identified in the desk acknowledgement. */
export function declinedHeadline(answer) {
  if (answer.state === "expired") return "Decision expired";
  const {side, symbol} = answer.proposal?.signal || {};
  const market = /^[A-Za-z0-9.-]{1,16}$/.test(symbol || "") ? symbol : "order";
  return side ? `You declined ${String(side).toLowerCase()} ${market}` : "You declined this order";
}
/** An agent's spoken answer in six words: its first sentence when that is short, else its first clause. */
export function replyHeadline(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  const sentence = t.split(/(?<=[.!?])\s/)[0].replace(/[.!?]+$/, "");
  const words = sentence.split(" ");
  if (words.length <= 6) return sentence;
  const clause = sentence.split(/[,;:—–]\s|\s-\s/)[0].split(" ");
  return clause.length <= 6 ? clause.join(" ") : `${words.slice(0, 5).join(" ")}…`;
}
