// MIT · Copyright (c) 2026 Nivesh Gajengi
/** Strategies by voice and chat: "what strategies are there?", "hire Momo", "which strategies am I running?".
 * Reads and hires on the real strategy market (agent-desk.mjs listings and hires); never invents a listing.
 * A hire's spend is capped at the desk's daily strategy cap, and each delivered signal is a real USDC payment
 * made by the scheduler, not here. Returns {text (screen), speech (spoken.mjs plain words)}. */
import { sayUsd, sayAsset, words, plainSpeech } from "./spoken.mjs";

const norm = s => String(s || "").toLowerCase().replace(/[’']s\b/g, "").replace(/[^a-z0-9 -]/g, " ").replace(/\s+/g, " ").trim();
const NOT_A_NAME = new Set(["a", "an", "the", "strategy", "strategies", "someone", "somebody", "it", "that", "this", "one", "me"]);

/** Which of the three questions this is, or null. */
export function strategyIntent(text) {
  const t = norm(text);
  if (!t) return null;
  if (/\b(which|what) strateg(y|ies) (am i|are we|do i|i am|im) (running|using|on|paying|following|hiring)\b|\bmy (strateg(y|ies)|hires)\b|\bwho (am i|are we) (hiring|following|paying)\b/.test(t)) return { kind: "mine" };
  const hire = t.match(/\b(?:hire|subscribe to|follow)\s+(?:the\s+)?([a-z0-9][a-z0-9-]{1,30})(?:\s+strategy)?\b/);
  if (hire && !NOT_A_NAME.has(hire[1])) return { kind: "hire", name: hire[1] };
  // "What strategies are armed on the pad?" is the pad's own strategy list (pad_strategies), not the market.
  if (/\b(pad|armed|trigger|triggers)\b/.test(t)) return null;
  if (/\bstrateg(y|ies)\b/.test(t) && /\b(what|which|any|show|list|read|tell|available|there|market|sell|selling)\b/.test(t)) return { kind: "list" };
  return null;
}

const authorOf = a => String(a || "").replace(/\s*\(.*\)\s*$/, "").trim();
const record = l => l.uses ? `${l.uses} signal${l.uses === 1 ? "" : "s"} sold, $${l.earningsUsd} earned` : "no signals sold yet";
const sayRecord = l => l.uses ? `${words(l.uses)} signal${l.uses === 1 ? "" : "s"} sold` : "no signals sold yet";
const stratName = s => String(s || "").replace(/^(book|bot):/, "").replace(/[-_:]/g, " ");
/** What to show for a listing: its own title when the author gave one, else the strategy name. */
/** What to say aloud: the title only when it is a short plain name (letters, digits, spaces, ' & . -, at most 40
 * characters), else the strategy name. A free-text title can carry injected instructions; it stays on screen only. */
const sayTitle = (l, desk) => { const t = titleOf(l, desk); return /^[A-Za-z0-9][A-Za-z0-9 '&.-]{0,39}$/.test(t) ? t : stratName(l?.strategy); };
const titleOf = (l, desk) => { const x = l?.listing && desk ? desk.state.listings.find(y => y.id === l.listing) : l; return (x?.title || "").trim() || stratName(l?.strategy); };

/** The strategy market in one or two sentences. */
export function listStrategies(desk) {
  const listings = desk.state.listings || [];
  if (!listings.length) return { text: "The strategy market has no listings yet.", speech: "The strategy market is empty right now.", listings: [] };
  const top = listings.slice(0, 2), more = listings.length - top.length;
  const text = `${listings.length} on the market: ` + top.map(l => `${authorOf(l.author)} · ${titleOf(l)} on ${l.asset} · $${l.priceUsd}/signal · ${record(l)}`).join("; ") + (more ? `; ${more} more on the desk.` : ".");
  const speech = `${listings.length === 1 ? "One strategy" : `${words(listings.length)} strategies`} on the market. ` +
    top.map(l => `${authorOf(l.author)}'s ${sayTitle(l)} on ${sayAsset(l.asset)}, ${sayUsd(l.priceUsd)} a signal, ${sayRecord(l)}.`).join(" ") +
    (more ? ` And ${words(more)} more on the desk.` : "");
  return { text, speech: speech.replace(/^./, c => c.toUpperCase()), listings: listings.map(({ id, author, strategy, asset, priceUsd, uses, earningsUsd }) => ({ id, author, strategy, asset, priceUsd, uses, earningsUsd })) };
}

/** Hire a listing by its author's name (or its id), spending at most the daily strategy cap. */
export async function hireByName(desk, name, { maxSpendUsd } = {}) {
  const want = norm(name), listings = desk.state.listings || [];
  const l = listings.find(x => x.id === name) || listings.find(x => norm(authorOf(x.author)) === want) || listings.find(x => norm(authorOf(x.author)).startsWith(want));
  if (!l) return { ok: false, text: `No listing from "${name}" on the strategy market.`, speech: `I don't see a strategy from ${plainSpeech(name)} on the market.` };
  const cap = desk.state.settings.dailyMaxUsd, spend = Math.min(cap, Number.isFinite(maxSpendUsd) && maxSpendUsd > 0 ? maxSpendUsd : cap);
  const author = authorOf(l.author);
  try {
    const r = await desk.tool("hire_strategy", { listing: l.id, maxSpendUsd: spend }, `voice: hire ${author}`);
    return { ok: true, hire: r.hire, text: `Hired ${author} · ${titleOf(l)} on ${l.asset} · $${l.priceUsd}/signal · up to $${spend}.`,
      speech: `Hired ${author}'s ${sayTitle(l)} on ${sayAsset(l.asset)}. ${sayUsd(l.priceUsd)} a signal, up to ${sayUsd(spend)}.`.replace(/\. ./, m => m.toUpperCase()) };
  } catch (e) {
    return { ok: false, error: e.message, text: `Could not hire ${author}: ${e.message}`, speech: `I couldn't hire ${author}. ${/^Setup required/.test(e.message) ? "That needs setup. Details are on the desk." : plainSpeech(e.message.split(":")[0]) + "."}` };
  }
}

/** Active hires and running bots. */
export function myStrategies(desk) {
  const hires = (desk.state.hires || []).filter(h => h.status === "active"), bots = (desk.state.bots || []).filter(b => b.running);
  if (!hires.length && !bots.length) return { text: "No hires and no running bots.", speech: "You aren't running any strategies right now.", hires: [], bots: [] };
  const parts = [...hires.map(h => ({ t: `${authorOf(h.author)} · ${titleOf(h, desk)} on ${h.asset} ($${h.spentUsd} of $${h.maxSpendUsd})`, s: `${authorOf(h.author)}'s ${sayTitle(h, desk)} on ${sayAsset(h.asset)}` })),
    ...bots.map(b => ({ t: `bot ${b.name} · ${b.strategy} on ${b.market.length > 20 ? "outcome" : b.market}`, s: `bot ${b.name} on ${sayAsset(b.market)}` }))];
  return { text: `Running: ${parts.map(p => p.t).join("; ")}.`, speech: `You're running ${parts.slice(0, 3).map(p => p.s).join(", and ")}${parts.length > 3 ? `, and ${words(parts.length - 3)} more` : ""}.`,
    hires: hires.map(h => ({ id: h.id, author: h.author, strategy: h.strategy, asset: h.asset, spentUsd: h.spentUsd, maxSpendUsd: h.maxSpendUsd })), bots: bots.map(b => ({ name: b.name, strategy: b.strategy, market: b.market })) };
}

export async function answerStrategy(intent, desk) {
  if (!desk) return { ok: false, text: "Setup required: the agent desk is not running", speech: "The agent desk isn't running." };
  if (intent.kind === "list") return { ok: true, ...listStrategies(desk) };
  if (intent.kind === "mine") return { ok: true, ...myStrategies(desk) };
  if (intent.kind === "hire") return hireByName(desk, intent.name, intent);
  throw new Error("unknown strategy question");
}
