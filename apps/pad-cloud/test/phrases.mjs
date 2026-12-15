// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The spoken matrix: what an owner says to the pad, and the intents the brain must return, in order.
 * Expected fields are matched exactly (a RegExp tests the field as text); fields left out are not checked. */
export const PHRASES = [
  // open
  { id: "open-sol-messy", say: "uh go long sol twenty bucks five x", expect: [{ type: "open", market: "SOL", side: "long", usd: 20, leverage: 5 }] },
  { id: "open-eth-short", say: "short ethereum fifty dollars at ten x", expect: [{ type: "open", market: "ETH", side: "short", usd: 50, leverage: 10 }] },
  { id: "open-btc-long", say: "long bitcoin a hundred bucks two x", expect: [{ type: "open", market: "BTC", side: "long", usd: 100, leverage: 2 }] },
  { id: "open-sol-fillers", say: "uh, um, go long, uh, soul, fifteen bucks, four x", expect: [{ type: "open", market: "SOL", side: "long", usd: 15, leverage: 4 }] },
  { id: "open-ape-eth", say: "ape fifty into eth perps at ten x", expect: [{ type: "open", market: "ETH", side: "long", usd: 50, leverage: 10 }] },
  // close / close_all
  { id: "close-half", say: "close half", expect: [{ type: "close", market: null, fraction: 0.5 }] },
  { id: "close-sol", say: "close my sol position", expect: [{ type: "close", market: "SOL", fraction: 1 }] },
  { id: "close-quarter-eth", say: "close a quarter of my eth", expect: [{ type: "close", market: "ETH", fraction: 0.25 }] },
  { id: "close-everything", say: "close everything", expect: [{ type: "close_all" }] },
  { id: "close-all-flatten", say: "flatten me, get me out of everything", expect: [{ type: "close_all" }] },
  // predict
  { id: "predict-btc-15m", say: "btc up fifteen minutes five dollars", expect: [{ type: "predict", asset: "BTC", direction: "up", usd: 5, window: "15m" }] },
  { id: "predict-eth-down-1h", say: "bet ten bucks that eth goes down in the next hour", expect: [{ type: "predict", asset: "ETH", direction: "down", usd: 10, window: "1h" }] },
  { id: "predict-sol-5m", say: "sol up, five minutes, two dollars", expect: [{ type: "predict", asset: "SOL", direction: "up", usd: 2, window: "5m" }] },
  // buy / sell
  { id: "buy-trending", say: "buy five dollars of the top trending coin", expect: [{ type: "buy", token: "trending", usd: 5 }] },
  { id: "buy-trending-2", say: "buy three dollars of the second trending coin", expect: [{ type: "buy", token: "trending:2", usd: 3 }] },
  { id: "buy-bonk", say: "buy twenty bucks of bonk", expect: [{ type: "buy", token: "BONK", usd: 20 }] },
  { id: "sell-wif", say: "sell ten dollars of wif", expect: [{ type: "sell", token: "WIF", usd: 10 }] },
  // alert
  { id: "alert-sol-below", say: "alert me when sol drops below one twenty", expect: [{ type: "alert", market: "SOL", price: 120, condition: "below", then: null }] },
  { id: "alert-btc-above", say: "tell me if bitcoin goes above a hundred thousand", expect: [{ type: "alert", market: "BTC", price: 100000, condition: "above", then: null }] },
  { id: "alert-eth-then-long", say: "when eth crosses four thousand go long ten bucks three x", expect: [{ type: "alert", market: "ETH", price: 4000, condition: "above", then: { type: "open", side: "long", usd: 10, leverage: 3 } }] },
  { id: "alert-sol-then-short", say: "if sol falls below one hundred, short it twenty dollars two x", expect: [{ type: "alert", market: "SOL", price: 100, condition: "below", then: { type: "open", side: "short", usd: 20, leverage: 2 } }] },
  // strategy
  { id: "strategy-backtest", say: "backtest momentum on sol", expect: [{ type: "strategy", action: "backtest", name: /momentum/i, market: "SOL" }] },
  { id: "strategy-arm", say: "arm the breakout strategy on eth", expect: [{ type: "strategy", action: "arm", name: /breakout/i, market: "ETH" }] },
  { id: "strategy-arm-volume", say: "arm volume thrust on sol", expect: [{ type: "strategy", action: "arm", name: /volume/i, market: "SOL" }] },
  { id: "strategy-disarm", say: "disarm momentum", expect: [{ type: "strategy", action: "disarm", name: /momentum/i }] },
  { id: "strategy-turn-on", say: "that looks good, turn it on", expect: [{ type: "strategy", action: "turn_on" }] },
  // take_call / skip_call
  { id: "call-agree", say: "agree", expect: [{ type: "take_call", side: null, fade: false }] },
  { id: "call-take", say: "take the call", expect: [{ type: "take_call", side: null, fade: false }] },
  { id: "call-im-in", say: "yeah, I'm in", expect: [{ type: "take_call", side: null, fade: false }] },
  { id: "call-fade", say: "fade it", expect: [{ type: "take_call", fade: true }] },
  { id: "call-go-against", say: "go against the call", expect: [{ type: "take_call", fade: true }] },
  { id: "call-take-short", say: "take it short", expect: [{ type: "take_call", side: "down", fade: false }] },
  { id: "call-skip", say: "skip", expect: [{ type: "skip_call" }] },
  { id: "call-not-this-one", say: "nah, not this one", expect: [{ type: "skip_call" }] },
  // preset
  { id: "preset-10-3x", say: "make my preset ten dollars three x", expect: [{ type: "preset", usd: 10, leverage: 3 }] },
  { id: "preset-usd", say: "set my call size to twenty five dollars", expect: [{ type: "preset", usd: 25, leverage: null }] },
  // reads
  { id: "portfolio-show", say: "show my portfolio", expect: [{ type: "portfolio" }] },
  { id: "portfolio-hold", say: "what do I hold right now", expect: [{ type: "portfolio" }] },
  { id: "pnl", say: "what's my P and L", expect: [{ type: "pnl" }] },
  { id: "pnl-how", say: "how am I doing today", expect: [{ type: "pnl" }] },
  { id: "price-sol", say: "what's sol at", expect: [{ type: "price", market: "SOL" }] },
  { id: "price-btc", say: "price of bitcoin", expect: [{ type: "price", market: "BTC" }] },
  // badge / kill
  { id: "badge", say: "send that call to my badge", expect: [{ type: "send_to_badge" }] },
  { id: "kill-everything", say: "kill everything", expect: [{ type: "kill" }] },
  { id: "kill-emergency", say: "emergency stop, stop all trading", expect: [{ type: "kill" }] },
  // ask (answered on the VPS by the hosted pad agent)
  { id: "ask-trending", say: "what's trending on solana right now", expect: [{ type: "ask", question: /trend/i, answer: /\S{3}/ }] },
  { id: "ask-strategy", say: "how does the momentum strategy work", expect: [{ type: "ask", question: /momentum/i, answer: /\S{3}/ }] },
  // several intents in one breath
  { id: "multi-close-open", say: "close half my sol and go short eth ten bucks three x", expect: [{ type: "close", market: "SOL", fraction: 0.5 }, { type: "open", market: "ETH", side: "short", usd: 10, leverage: 3 }] },
  { id: "multi-take-badge", say: "take the call and send it to my badge", expect: [{ type: "take_call", fade: false }, { type: "send_to_badge" }] },
];

/** Does one actual intent match one expected intent? Returns a list of mismatches (empty = match). */
export function mismatches(actual, expected, path = "") {
  const out = [];
  for (const [k, want] of Object.entries(expected)) {
    const got = actual?.[k];
    if (want instanceof RegExp) { if (!want.test(String(got ?? ""))) out.push(`${path}${k}: ${JSON.stringify(got)} !~ ${want}`); }
    else if (want && typeof want === "object") { if (!got || typeof got !== "object") out.push(`${path}${k}: ${JSON.stringify(got)} (want an object)`); else out.push(...mismatches(got, want, `${path}${k}.`)); }
    else if (got !== want) out.push(`${path}${k}: ${JSON.stringify(got)} != ${JSON.stringify(want)}`);
  }
  return out;
}
export function check(intents, expect) {
  if (intents.length !== expect.length) return [`${intents.length} intents (${intents.map(i => i.type).join(",") || "none"}), want ${expect.length} (${expect.map(e => e.type).join(",")})`];
  return expect.flatMap((e, i) => mismatches(intents[i], e, `#${i} `));
}
