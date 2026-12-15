// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The hosted brain's one contract: what the owner said, as a list of intents the desk runs with its own key.
 *
 * Claude Haiku answers with JSON that must match SCHEMA (structured outputs, output_config.format json_schema). Every
 * field is present and nullable, so the schema stays inside what strict decoding supports; normalize() then checks
 * each intent by type and drops the fields that type does not use. The desk (desk/main/brain.mjs) imports this same
 * file, so the VPS and the desk can never disagree on an intent's shape. Nothing here signs or holds a key. */

export const INTENT_TYPES = ["open", "close", "close_all", "predict", "buy", "sell", "alert", "strategy", "take_call",
  "skip_call", "preset", "portfolio", "pnl", "price", "send_to_badge", "kill", "ask"];
export const PERP_MARKETS = ["SOL", "ETH", "BTC"];

const nullable = schema => ({ anyOf: [schema, { type: "null" }] });
const str = nullable({ type: "string" }), num = nullable({ type: "number" });
const oneOf = values => nullable({ type: "string", enum: values });
const FIELDS = {
  type: { type: "string", enum: INTENT_TYPES },
  market: str,               // SOL / ETH / BTC for perps, alerts and prices
  side: oneOf(["long", "short", "up", "down"]),
  usd: num,                  // dollars: collateral for perps, stake for predictions, spend for spot
  leverage: num,
  fraction: num,             // close: 0.5 = half, 1 = all
  token: str,                // spot: symbol, mint, or "trending" / "trending:2" for CoinGecko's trending list
  price: num,                // alert level
  condition: oneOf(["above", "below"]),
  then_side: oneOf(["long", "short"]), // alert: open this side when it fires
  then_usd: num, then_leverage: num,
  action: oneOf(["arm", "disarm", "backtest", "turn_on"]),
  name: str,                 // strategy name (momentum, breakout, volume thrust, ...)
  id: str,                   // strategy-call id when the owner names one
  window: str,               // prediction window: "5m", "15m", "1h"
  question: str,             // ask: the owner's question, as asked
};
export const SCHEMA = {
  type: "object", additionalProperties: false, required: ["intents", "say"],
  properties: {
    intents: { type: "array", items: { type: "object", additionalProperties: false, required: Object.keys(FIELDS), properties: FIELDS } },
    say: { type: "string" },
  },
};

export const SYSTEM = `You turn what the owner of a XORR pad said into trading intents. The pad is a 14-key hardware trading pad; the owner held MIC and spoke. The words come from speech-to-text, so expect filler ("uh", "um"), numbers as words ("twenty bucks", "five x"), and mis-hearings ("soul"/"sole" = SOL, "salana" = SOL, "bitcoin" = BTC, "ether"/"ethereum" = ETH, "wife"/"whiff" = WIF, "bunk" = BONK, "rise of"/"prize of" = "price of").

Speech-to-text formats numbers, and it often glues a size and a leverage together: "ten bucks three x" can arrive as "$10.03 x" or "$10, $3x", and "twenty bucks five x" as "$20, $5." Read "$A.0B x" (cents followed by x) as usd A and leverage B, and a second dollar amount said right after the size of a perp trade as the leverage. When the words are one mis-heard word away from a command, act on the command they were meant to be instead of returning nothing. You never execute anything: the owner's desktop builds each trade and the owner holds YES on the pad.

Return JSON: {"intents": [...], "say": "..."}. Every intent object has every field; set the ones the type does not use to null. One utterance can hold several intents, in the order said ("close half my SOL and go short ETH ten bucks" = close then open).

Types and their fields:
- open: market (SOL|ETH|BTC), side long|short, usd (collateral dollars), leverage (number, null if not said). "go long sol twenty bucks five x" = open SOL long usd 20 leverage 5. "ape" / "buy sol perps" = long; "short" / "fade sol" = short.
- close: market (null if not named), fraction (0.5 for half, 0.25 for a quarter, 1 for all of one market). "close half" = close fraction 0.5. "close my sol" = close SOL fraction 1.
- close_all: no fields. "close everything", "flatten", "get me out of everything".
- predict: market = the asset (BTC|ETH|SOL), side up|down, usd, window ("5m", "15m", "1h"; null if not said). "btc up fifteen minutes five dollars" = predict BTC up usd 5 window "15m". "bet ETH goes down" = predict ETH down.
- buy / sell: spot. token = symbol or mint as said (BONK, JUP, WIF, SOL, TSLAx...), usd. "buy five dollars of the top trending coin" = buy token "trending" usd 5; "the second trending coin" = token "trending:2".
- alert: market, price, condition above|below; then_side/then_usd/then_leverage only when they ask to open a trade when it fires ("when ETH crosses 4000 go long ten bucks three x" = alert ETH price 4000 condition above then_side long then_usd 10 then_leverage 3). "drops to"/"falls below" = below; "crosses"/"breaks"/"goes above" = above.
- strategy: action arm|disarm|backtest|turn_on, name (the strategy, e.g. "momentum", "breakout", "volume thrust"; null if not said), market. "backtest momentum on sol" = strategy backtest. "turn it on"/"run that live" = strategy turn_on. "stop the bot"/"disarm momentum" = disarm.
- take_call: act on the strategy call showing on the pad. "agree", "take it", "I'm in", "take the call" = take_call with side null and name null (the desk follows the call's own direction). "fade it", "fade the call", "go against it" = take_call with side null and name "fade". "take it long"/"take it up" = side up; "take it short"/"take it down" = side down. id only if they read an id out.
- skip_call: "skip", "pass", "not this one", "ignore the call".
- preset: usd and/or leverage for strategy calls. "make my preset ten dollars three x" = preset usd 10 leverage 3.
- portfolio: "what do I hold", "show my portfolio", "balances".
- pnl: "what's my P&L", "how am I doing", "am I up".
- price: market. "what's sol at", "price of bitcoin".
- send_to_badge: "send that to my badge", "send the call to my badge".
- kill: "kill", "kill everything", "stop all trading", "emergency stop".
- ask: any other question (market data, strategies, how something works, what's trending, order books). question = the question as asked. Never invent prices.

Numbers: "twenty bucks" = 20, "a hundred" = 100, "five x"/"5x"/"times five" = leverage 5, "half" = 0.5. Never invent a size: leave usd/leverage null when not said. If the words are empty, noise, or clearly not for the pad, return no intents and say "I didn't catch that."
"say": one short sentence the pad speaks back that states what you understood, plain words, no markdown (for example "Long SOL, twenty dollars at five x. Hold YES to place it."). Never claim anything is filled or placed.`;

const upper = v => typeof v === "string" ? v.trim().toUpperCase() : v;
const ALIAS = { BITCOIN: "BTC", XBT: "BTC", ETHER: "ETH", ETHEREUM: "ETH", SOLANA: "SOL", SOUL: "SOL", SOLE: "SOL", SALANA: "SOL" };
const market = v => { const m = upper(v); return m ? (ALIAS[m] || m) : null; };
const pos = v => Number.isFinite(v) && v > 0 ? v : null;

/** One raw intent from the model to its canonical shape, or throw with what is wrong. */
export function normalizeIntent(input) {
  if (!input || typeof input !== "object" || !INTENT_TYPES.includes(input.type)) throw Error("unknown intent type");
  // Canonical intents read back the same (the desk re-checks what the brain sent): asset/direction, then{}, fade.
  const raw = { ...input, market: input.market ?? input.asset ?? null, side: input.side ?? input.direction ?? null,
    then_side: input.then_side ?? input.then?.side ?? null, then_usd: input.then_usd ?? input.then?.usd ?? null,
    then_leverage: input.then_leverage ?? input.then?.leverage ?? null, name: input.name ?? (input.fade === true ? "fade" : null) };
  const t = raw.type, mk = market(raw.market);
  switch (t) {
    case "open": {
      if (!PERP_MARKETS.includes(mk)) throw Error("open needs SOL, ETH or BTC");
      if (!["long", "short"].includes(raw.side)) throw Error("open needs long or short");
      return { type: t, market: mk, side: raw.side, usd: pos(raw.usd), leverage: pos(raw.leverage) };
    }
    case "close": {
      const f = pos(raw.fraction) ?? 1;
      return { type: t, market: PERP_MARKETS.includes(mk) ? mk : null, fraction: Math.min(f, 1) };
    }
    case "predict": {
      if (!PERP_MARKETS.includes(mk)) throw Error("predict needs BTC, ETH or SOL");
      if (!["up", "down"].includes(raw.side)) throw Error("predict needs up or down");
      return { type: t, asset: mk, direction: raw.side, usd: pos(raw.usd), window: raw.window || null };
    }
    case "buy": case "sell": {
      if (!raw.token) throw Error(`${t} needs a token`);
      const token = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(raw.token.trim()) ? raw.token.trim() : raw.token.trim().toLowerCase().startsWith("trending") ? raw.token.trim().toLowerCase() : market(raw.token);
      return { type: t, token, usd: pos(raw.usd) };
    }
    case "alert": {
      if (!mk) throw Error("alert needs a market");
      if (!pos(raw.price)) throw Error("alert needs a price");
      const condition = raw.condition === "below" ? "below" : "above";
      const then = ["long", "short"].includes(raw.then_side) ? { type: "open", side: raw.then_side, usd: pos(raw.then_usd), leverage: pos(raw.then_leverage) } : null;
      return { type: t, market: mk, price: raw.price, condition, then };
    }
    case "strategy": {
      if (!["arm", "disarm", "backtest", "turn_on"].includes(raw.action)) throw Error("strategy needs arm, disarm, backtest or turn_on");
      return { type: t, action: raw.action, name: raw.name || null, market: mk };
    }
    case "take_call": {
      const fade = /fade/i.test(raw.name || "");
      const side = { up: "up", long: "up", down: "down", short: "down" }[raw.side] ?? null;
      return { type: t, id: raw.id || null, side, fade };
    }
    case "preset": {
      const usd = pos(raw.usd), leverage = pos(raw.leverage);
      if (usd == null && leverage == null) throw Error("preset needs dollars or leverage");
      return { type: t, usd, leverage };
    }
    case "price": return { type: t, market: mk || "SOL" };
    case "ask": return { type: t, question: String(raw.question || "").trim() || null };
    default: return { type: t };
  }
}

/** The model's whole answer: canonical intents (bad ones reported, not guessed) and the line to speak. */
export function normalize(out) {
  const intents = [], rejected = [];
  for (const raw of Array.isArray(out?.intents) ? out.intents : []) {
    try { intents.push(normalizeIntent(raw)); } catch (e) { rejected.push({ type: raw?.type ?? null, error: e.message }); }
  }
  return { intents, rejected, say: typeof out?.say === "string" ? out.say.slice(0, 400) : "" };
}
