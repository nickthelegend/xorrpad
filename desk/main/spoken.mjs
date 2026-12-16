// MIT · Copyright (c) 2026 Nivesh Gajengi
/** What the desk SAYS, kept apart from what it shows. Screen text may carry ids, signatures and exact
 * prices; the spoken line is plain words, rounded numbers and no ids, signatures, base58 or "PAD-SIGNED".
 * Every notify() call site builds its speech here; speechProblems() is the test's checker. */

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
  "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

/** A whole number 0-999 in words; larger numbers stay digits (TTS reads them fine). */
export function words(n) {
  n = Math.round(Math.abs(n));
  if (n >= 1000) return String(n);
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? " " + ONES[n % 10] : "");
  return ONES[Math.floor(n / 100)] + " hundred" + (n % 100 ? " " + words(n % 100) : "");
}
const plural = (n, one, many = one + "s") => `${words(n)} ${n === 1 ? one : many}`;

/** A stake or a fee: "two dollars", "five cents", "two dollars fifty". */
export function sayUsd(usd) {
  if (!Number.isFinite(usd)) return "an unknown amount";
  usd = Math.abs(usd);
  const cents = Math.round(usd * 100);
  if (cents === 0) return "less than a cent";
  if (cents < 100) return plural(cents, "cent");
  const d = Math.floor(cents / 100), c = cents % 100;
  if (d >= 1000) return `${Math.round(usd)} dollars`;
  return `${plural(d, "dollar")}${c ? " " + words(c) : ""}`;
}

/** A market price, rounded to what a person would say. */
export function sayPrice(p) {
  if (!Number.isFinite(p) || p <= 0) return "an unknown price";
  if (p >= 1000) return `${Math.round(p).toLocaleString("en-US")} dollars`;
  if (p >= 10) return plural(Math.round(p), "dollar");
  if (p >= 1) { const t = Math.round(p * 10) / 10; return Number.isInteger(t) ? plural(t, "dollar") : `${words(Math.floor(t))} point ${words(Math.round((t % 1) * 10))} dollars`; }
  return sayUsd(p);
}

/** "two point four percent" (one decimal at most). */
export function sayPct(pct) {
  if (!Number.isFinite(pct)) return "an unknown amount";
  const t = Math.round(Math.abs(pct) * 10) / 10, i = Math.floor(t), f = Math.round((t - i) * 10);
  return `${words(i)}${f ? " point " + words(f) : ""} percent`;
}

const VENUES = { meteora: "Meteora", phoenix: "Phoenix", jupperps: "Jupiter Perps", "jupiter-perps": "Jupiter Perps", jupiter: "Jupiter",
  pacifica: "Pacifica", pmamm: "XORR Markets", "xorr-markets": "XORR Markets", "jupiter-prediction": "Jupiter Prediction", jupprediction: "Jupiter Prediction" };
export const sayVenue = v => VENUES[String(v || "").toLowerCase()] || (v ? String(v).replace(/[-_]/g, " ") : "");
/** A symbol stays a symbol; a market address becomes "your market". */
export const sayAsset = a => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(a || "")) ? "your market" : String(a || "it").toUpperCase();

/** Why the chain or the desk refused, in words: "PerTradeCapExceeded: …" -> "per trade cap exceeded". */
export function sayRefusal(r) {
  const head = String(r || "").split(/[:.·]/)[0].trim();
  const spaced = head.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").toLowerCase();
  return plainSpeech(spaced) || "no reason given";
}

const BASE58_RUN = /[1-9A-HJ-NP-Za-km-z]{20,}/g;
const isKeyish = m => /\d/.test(m) || m.length >= 24;
// A key or signature the model shortened, e.g. "4R6g9C4m…G2G9g", "4R6g9C4m.G2G9g" or the 8-character prefix the pad's
// line shows: spoken on Dec 16 ("The transaction signature is 4R6g9C4m.G2G9g", VOICE audit). Two or more digits, both
// cases, and 8+ characters (7+ when joined by an ellipsis), so "$55.38", "SPYx", "B20" and "BTC15m" are kept.
const SHORT_KEY = /(?<![\w$])[1-9A-HJ-NP-Za-km-z]{3,}(?:(?:\.{1,3}|…)[1-9A-HJ-NP-Za-km-z]{3,})?(?![\w])/g;
const isShortKey = m => { const bare = m.replace(/\.{1,3}|…/, ""), joined = bare.length < m.length;
  return bare.length >= (joined ? 7 : 8) && (bare.match(/\d/g) || []).length >= 2 && /[A-Z]/.test(bare) && /[a-z]/.test(bare); };
/** Defence in depth for any line that reaches the speaker: no base58 runs, ids, PAD-SIGNED or URLs. */
export function plainSpeech(s) {
  return String(s || "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(BASE58_RUN, m => (isKeyish(m) ? "" : m))
    .replace(SHORT_KEY, m => (isShortKey(m) ? "" : m))
    .replace(/PAD-SIGNED/gi, "")
    .replace(/\bproposal\s+p\d+\b/gi, "this trade")
    .replace(/\b(hire|rule|alert|listing)\s+[harsn]\d+\b/gi, "$1")
    .replace(/\s*·\s*/g, ". ")
    .replace(/\s{2,}/g, " ").replace(/\s+([.,])/g, "$1").replace(/\.{2,}/g, ".").trim();
}

/** The checker the tests run over every spoken line. */
export function speechProblems(s) {
  const out = [], text = String(s || "");
  if (!text.trim()) out.push("empty");
  if ((text.match(BASE58_RUN) || []).some(isKeyish) || (text.match(SHORT_KEY) || []).some(isShortKey)) out.push("base58 run");
  if (/PAD-SIGNED/i.test(text)) out.push("PAD-SIGNED");
  if (/\bproposal p\d+/i.test(text)) out.push("proposal id");
  if (/\b[aharsnp]\d+\b/.test(text)) out.push("desk id");
  if (/https?:\/\//.test(text)) out.push("url");
  if (text.split(/\s+/).filter(Boolean).length > 25) out.push("over 25 words");
  return out;
}

const verb = (buy) => (buy ? "Bought" : "Sold");
/** Spoken lines for every desk notification. */
export const say = {
  filled: ({ buy = true, usd, asset }) => `Filled. ${verb(buy)} ${usd ? sayUsd(usd) + " of " : ""}${sayAsset(asset)}.`,
  outcome: (f, { buy, usd, asset }) => f.ok ? say.filled({ buy, usd, asset })
    : f.signature ? `The chain refused it: ${sayRefusal(f.refused || f.error)}.` : "Not sent. Check the desk.",
  rule: ({ mode, market, usd }, f) => `Rule fired: ${mode === "dip" ? "buy the dip" : "sell the high"} on ${sayAsset(market)}. ${say.outcome(f, { buy: mode === "dip", usd, asset: market })}`,
  bot: ({ name, market, usd }, side, f) => `Bot ${name} ${side === "buy" ? "is buying" : "is selling"} ${sayAsset(market)}. ${say.outcome(f, { buy: side === "buy", usd: side === "buy" ? usd : null, asset: market })}`,
  hireSignal: ({ author, side, asset, priceUsd }) => `${String(author).replace(/\s*\(.*\)\s*$/, "")}'s strategy says ${side} ${sayAsset(asset)}. Paid ${sayUsd(priceUsd)}.`,
  hirePayFailed: ({ author }) => `The payment to ${author} failed on chain. No signal this time.`,
  hireCapped: ({ author }) => `${author}'s strategy hit its spending cap. Nothing more is paid.`,
  hireSetup: () => "A hired strategy needs setup. Details are on the desk.",
  proposal: ({ side, asset, usd, leverage, venue, awaiting }) => awaiting
    ? `Take this trade: ${side} ${sayAsset(asset)}, ${sayUsd(usd)}${leverage > 1 ? ` at ${words(leverage)} x` : ""}, on ${sayVenue(venue)}. Hold YES on the pad.`
    : `That ${sayVenue(venue)} trade needs setup. Details are on the desk.`,
  kill: ({ bots, rules, hires }) => {
    const parts = [bots && plural(bots, "bot"), rules && plural(rules, "rule"), hires && plural(hires, "hire")].filter(Boolean);
    const list = parts.join(", ");
    return `Everything stopped.${list ? " " + list[0].toUpperCase() + list.slice(1) + "." : ""}`;
  },
  alertPrice: ({ asset, direction, level, price }) => `${sayAsset(asset)} ${direction === "above" ? "rose above" : "fell below"} ${sayPrice(level)}. Now ${sayPrice(price)}.`,
  alertTime: ({ asset, price }) => price ? `${sayAsset(asset)} is ${sayPrice(price)}.` : `${sayAsset(asset)} price is unavailable.`,
  declined: ({ side, asset }) => `Declined. No ${String(side).toLowerCase()} of ${sayAsset(asset)}.`,
};
