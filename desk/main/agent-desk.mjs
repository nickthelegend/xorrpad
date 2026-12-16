// MIT · Copyright (c) 2026 Nivesh Gajengi
/** The Autopilot's desk: alerts, buy-the-dip / sell-the-high rules, bots with strategies, and the
 * strategy market (hire another agent's strategy, pay per signal in USDC).
 *
 * One scheduler interval evaluates everything on real prices (Pyth on-chain, Meteora pools, pm-AMM
 * markets). Notifications go to the desk UI, the pad screen and the pad speaker (Chatterbox). Rule
 * and bot trades take the same path as the Autopilot's open_trade / close_trade, so the grant program
 * accepts or refuses them on chain. KILL and /panic stop the scheduler, every bot and rule, and cancel
 * every hire. State lives in the desk data dir (agent-desk.json). */
import { readFileSync, existsSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import path from "node:path";
import { PublicKey } from "@solana/web3.js";
import { appDataDir } from "./permissions.mjs";
import { SessionWallet } from "./session-wallet.mjs";
import { pythPrice } from "./pyth.mjs";
import { tokenOf } from "./spot-book.mjs";
import * as meteora from "./chains/meteora.mjs";
import * as pmamm from "./chains/pmamm.mjs";
import { strategyHistory } from "./backtest.mjs";
import { regimeOf } from "./candles.mjs";
import { PRICE_ASSETS, newAlert, evalAlert, newRule, evalRule, rearmRule, parseStrategy, evalStrategy, strategyCatalog,
  capRefusal, fmtUsd, asset as assetName, BOOK_WIDE_KINDS, bookWideRefusal, exitPlan } from "./agent-rules.mjs";
import { payAuthor, paymentCluster } from "./strategy-market.mjs";
import { routeIntent, liveContext, buildRouted, mainnetConnection } from "./venue-route.mjs";
import { assertSigningCluster } from "./session-wallet.mjs";
import { attachPadSignature } from "./pad-signer.mjs";
import { VersionedTransaction } from "@solana/web3.js";
import { say, plainSpeech } from "./spoken.mjs";

const obj = (properties = {}, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const str = { type: "string", minLength: 1 }, pos = { type: "number", exclusiveMinimum: 0 };
const idArg = obj({ id: str }, ["id"]);
export const TOOLS = [
  { name: "set_alert", description: "Tell the owner (desk, pad screen, pad speaker) when a price crosses a level, or at a time. kind price: asset + direction above|below + level (USD). kind time: asset + at (ISO 8601 UTC, e.g. 2026-11-30T17:00:00Z); it reports the asset's price then. asset: SOL, BTC, ETH (Pyth), a Meteora token symbol, or a pm-AMM market address (YES price).",
    parameters: obj({ kind: { enum: ["price", "time"] }, asset: str, direction: { enum: ["above", "below"] }, level: pos, at: str, note: str }, ["kind", "asset"]) },
  { name: "list_alerts", description: "Every alert, active and fired.", parameters: obj() },
  { name: "cancel_alert", description: "Cancel an alert by id.", parameters: idArg },
  { name: "add_rule", description: "A standing trade rule, checked on every scheduler pass. mode dip = buy the dip: when the market falls pct% from its recent high, or to/below level, buy usd. mode high = sell the high: when it rises pct% from its recent low, or to/above level, sell fraction (0-1, default all) of the vault's holding. venue meteora (market = token symbol in the grant) or pmamm (market = address; side yes|no). Give exactly one of pct or level. cooldownMin (default 60) and maxFires (default 1) bound it. Trades execute inside the grant; the chain accepts or refuses. With no grant open, a meteora rule runs in signal mode (market = any token the desk trades): each fire is a call on the pad (YES/NO) or for the session Autopilot.",
    parameters: obj({ mode: { enum: ["dip", "high"] }, venue: { enum: ["meteora", "pmamm"] }, market: str, pct: pos, level: pos, usd: pos, fraction: { type: "number", exclusiveMinimum: 0, maximum: 1 },
      side: { enum: ["yes", "no"] }, cooldownMin: { type: "number", minimum: 0 }, maxFires: { type: "integer", minimum: 1, maximum: 100 } }, ["mode", "venue", "market"]) },
  { name: "list_rules", description: "Every rule with its fires (signatures).", parameters: obj() },
  { name: "cancel_rule", description: "Cancel a rule by id.", parameters: idArg },
  { name: "attach_strategy", description: `Put a strategy on a named bot (created if new). strategy: ${strategyCatalog().join(", ")}, or hire:<hire id> to run a hired strategy (each signal it delivers is paid). venue + market are what the bot trades inside the grant (meteora token symbol, or pmamm address with side). usd is the size per buy; a sell closes the holding. signalAsset is the price the strategy reads (default the market; book strategies read SOL, BTC or ETH hourly candles). cooldownMin default 60. The bot starts stopped. With no grant open, a meteora bot runs in signal mode (market = any token the desk trades): each fire is a call on the pad (YES/NO) or for the session Autopilot.`,
    parameters: obj({ bot: str, strategy: str, venue: { enum: ["meteora", "pmamm"] }, market: str, side: { enum: ["yes", "no"] }, usd: pos, signalAsset: str, cooldownMin: { type: "number", minimum: 0 } }, ["bot", "strategy", "venue", "market", "usd"]) },
  { name: "start_bot", description: "Start a bot: the scheduler runs its strategy and trades on its signals.", parameters: obj({ bot: str }, ["bot"]) },
  { name: "stop_bot", description: "Stop a bot.", parameters: obj({ bot: str }, ["bot"]) },
  { name: "list_bots", description: "Every bot, its strategy, state and trades.", parameters: obj() },
  { name: "strategy_market_list", description: "The strategy market: listings (author agent, author wallet, strategy, USDC price per signal, uses, earnings) and this agent's hires with every payment signature.", parameters: obj() },
  { name: "list_strategy", description: "Publish one of this agent's strategies on the market at a USDC price per signal, paid to this agent's wallet.",
    parameters: obj({ strategy: str, asset: str, priceUsd: { type: "number", exclusiveMinimum: 0, maximum: 100 }, title: str }, ["strategy", "asset", "priceUsd"]) },
  { name: "hire_strategy", description: "Hire a listed strategy from another agent. Every signal it delivers pays its author the listed USDC price from this agent's wallet (a real transfer), up to maxSpendUsd for this hire and the desk's daily cap. cooldownMin (default 60) spaces signals.",
    parameters: obj({ listing: str, maxSpendUsd: { type: "number", exclusiveMinimum: 0, maximum: 1000 }, cooldownMin: { type: "number", minimum: 0 } }, ["listing", "maxSpendUsd"]) },
  { name: "cancel_hire", description: "Cancel a hire by id; nothing more is paid.", parameters: idArg },
  { name: "route_trade", description: "Trade anything: the desk picks the venue. A grant market (a Meteora token in the grant, spot buy/sell) executes now inside the grant. Anything else is routed to Phoenix perps, Jupiter Perps, Jupiter spot, Pacifica perps or Jupiter Prediction (5/15-minute BTC/ETH Up/Down rounds), checked against the grant's per-trade and total caps and expiry, and offered to the owner as a PAD-SIGNED proposal (they hold YES on the pad); it is not executed by you. side long|short|buy|sell; usd is the stake (collateral for perps); kind perp|spot|prediction; minutes 5|15 for predictions; mint pins a spot token by its Solana mint (a long-tail token that is not Jupiter-verified).",
    parameters: obj({ asset: str, side: { enum: ["long", "short", "buy", "sell"] }, usd: pos, leverage: { type: "number", minimum: 1, maximum: 100 }, kind: { enum: ["perp", "spot", "prediction"] },
      minutes: { enum: [5, 15] }, mint: str }, ["asset", "side", "usd"]) },
];

export const SYSTEM_EXTRA = [
  "You also keep the owner's alerts, rules and bots, and trade on the strategy market.",
  "set_alert for 'tell me when' or 'remind me at'; add_rule for buy the dip or sell the high; attach_strategy then start_bot to put a strategy on a bot; hire_strategy to pay another agent per signal.",
  "A KILL on the pad stops the scheduler, every bot and rule, and cancels every hire; say so if the owner asks why something stopped.",
  "route_trade for any trade outside the grant's markets (perps, other tokens, predictions): it only offers a pad-signed proposal; say plainly that the owner must hold YES on the pad, and never call it filled.",
  "Quote ids and the first 8 characters of every payment or trade signature.",
].join(" ");

const today = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
const shortSig = s => s ? s.slice(0, 8) : "";
const SIGNAL_MODE = "No grant is open, so this runs in signal mode: each fire is a call on the pad (YES takes it through the same gate as the BUY/SELL keys, NO passes), or the session Autopilot trades it inside its limits.";
const fail = (m, status = 400) => { throw Object.assign(new Error(m), { status }); };
/** Strategies that read closed hourly candles: the book, the trained rules (rsi/ema/donchian…) and the momentum bot (24 h change). */
const needsCandles = st => st.type === "book" || st.type === "trained" || st.name === "momentum";

export class AgentDesk {
  /** grants: () => GrantDesk (lazy); speak: text => Promise (Chatterbox). */
  /** autostart: adding an alert, rule, hire or starting a bot starts the scheduler (tests drive passes by hand). */
  constructor({ grants, padlink = null, publish = () => {}, speak = async () => {}, isArmed = () => true, dir = appDataDir(), wallet, tickSec, autostart = true } = {}) {
    Object.assign(this, { grants, padlink, publish, speak, isArmed, dir, autostart });
    this.wallet = wallet || new SessionWallet({ dir });
    this.tickSec = tickSec ?? Number(process.env.XORR_AGENT_TICK_SEC || 15);
    this.file = path.join(dir, "agent-desk.json");
    this.timer = null; this.passing = null; this.epoch = 0; this.lastPass = null;
    this.state = this.#load();
  }
  #load() {
    const blank = { seq: 0, alerts: [], rules: [], bots: [], listings: [], hires: [], payments: [], proposals: [], notes: [], settings: { dailyMaxUsd: 5 }, killed: null };
    try { return existsSync(this.file) ? { ...blank, ...JSON.parse(readFileSync(this.file, "utf8")) } : blank; } catch { return blank; }
  }
  save() {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.state, null, 2) + "\n", { mode: 0o600 }); renameSync(tmp, this.file);
  }
  #id(prefix) { this.state.seq++; return `${prefix}${this.state.seq}`; }
  extension() { return { tools: TOOLS, system: () => `${SYSTEM_EXTRA} Now: ${new Date().toISOString()} (UTC).`, call: (n, a, r) => this.tool(n, a, r) }; }

  // ── Notifications: desk UI, pad screen, pad speaker ─────────────────────────────────────────
  /** text is what the desk and pad show; speech is what the speaker says (spoken.mjs: plain words, no ids). */
  notify(kind, text, extra = {}, speech = null) {
    const { pad = true, ...rest } = extra;
    const spoken = plainSpeech(speech ?? text);
    const note = { id: this.#id("n"), at: new Date().toISOString(), kind, text, speech: spoken, ...rest };
    extra = rest;
    this.state.notes.unshift(note); this.state.notes.length = Math.min(this.state.notes.length, 60);
    this.publish({ type: "agent_note", note });
    if (pad) for (const p of this.padlink?.peers || []) if (p.device && p.secure && p.verified) {
      if (extra.hit) {
        const hit={...extra.hit,id:note.id,until:Date.now()+120000};
        p.hardwareAlert=hit;
        this.padlink.send(p,{type:"hardware",page:"alert",id:hit.id,headline:hit.headline,
          detail:text,canBuy:true});
      } else this.padlink.send(p,{type:"reply",text:text.slice(0,200)});
    }
    Promise.resolve().then(() => this.speak(spoken)).catch(e => {
      note.voice = e.message;
      this.publish({ type: "agent_voice_error", noteId: note.id, error: e.message });
    });
    return note;
  }

  // ── Tools ───────────────────────────────────────────────────────────────────────────────────
  async tool(name, args = {}, reason = "") {
    if (!args || typeof args !== "object" || Array.isArray(args)) fail("invalid tool arguments");
    const t = TOOLS.find(x => x.name === name);
    if (!t) fail("unknown tool");
    for (const k of t.parameters.required) if (!(k in args)) fail(`tool requires ${k}`);
    for (const [k, v] of Object.entries(args)) {
      const p = t.parameters.properties[k];
      if (!p) fail(`unknown argument ${k}`);
      if (p.enum && !p.enum.includes(v)) fail(`invalid ${k}`);
      if (p.type === "string" && (typeof v !== "string" || !v.trim() || v.length > 200)) fail(`invalid ${k}`);
      if (["number", "integer"].includes(p.type) && (!Number.isFinite(v) || (p.type === "integer" && !Number.isInteger(v)) ||
        (p.minimum != null && v < p.minimum) || (p.exclusiveMinimum != null && v <= p.exclusiveMinimum) || (p.maximum != null && v > p.maximum))) fail(`invalid ${k}`);
    }
    return this.#dispatch(name, args, reason);
  }
  async #dispatch(name, a, reason) {
    const s = this.state;
    switch (name) {
      case "set_alert": {
        const alert = newAlert(a, { id: this.#id("a") });
        alert.price = await this.price(alert.asset).catch(e => fail(`no live price for ${alert.asset}: ${e.message}`));
        s.alerts.unshift(alert); this.save(); const sched = this.#autostart();
        return { ok: true, alert, nowPrice: alert.price, scheduler: sched };
      }
      case "list_alerts": return { alerts: s.alerts.slice(0, 40), scheduler: this.status().scheduler };
      case "cancel_alert": return this.#cancel(s.alerts, a.id, "alert");
      case "add_rule": {
        const rule = newRule(a, { id: this.#id("r") });
        const m = await this.#grantMarket(rule.venue, rule.market);
        rule.market = m.label; rule.priceAsset = m.priceAsset; rule.mode_ = m.mode || "grant";
        const price = await this.price(rule.priceAsset).catch(e => fail(`no live price for ${rule.market}: ${e.message}`));
        rule.ref = price; rule.priceAtSet = price;
        s.rules.unshift(rule); this.save(); const sched = this.#autostart();
        return { ok: true, rule, nowPrice: price, scheduler: sched, ...(m.mode === "signal" ? { note: SIGNAL_MODE } : {}) };
      }
      case "list_rules": return { rules: s.rules.slice(0, 40), scheduler: this.status().scheduler };
      case "cancel_rule": return this.#cancel(s.rules, a.id, "rule");
      case "attach_strategy": {
        if (!/^[\w-]{1,24}$/.test(a.bot)) fail("bot names are 1-24 letters, digits, - or _");
        if (!Number.isFinite(a.usd) || a.usd <= 0 || a.usd > 1e6) fail("invalid usd");
        let hire = null, strategy;
        if (/^hire:/.test(a.strategy)) {
          hire = s.hires.find(h => h.id === a.strategy.slice(5));
          if (!hire) fail(`no hire ${a.strategy.slice(5)}: hire_strategy first`);
          strategy = { type: "hire", spec: a.strategy, hire: hire.id };
        } else strategy = parseStrategy(a.strategy);
        if (strategy.type === "bot" && BOOK_WIDE_KINDS.includes(strategy.name)) fail(bookWideRefusal(strategy.name));
        const m = await this.#grantMarket(a.venue, a.market, a.side);
        const signalAsset = hire ? hire.asset : a.signalAsset ? assetName(a.signalAsset) : m.priceAsset;
        if (strategy.type === "book" && !PRICE_ASSETS.includes(signalAsset)) fail("book strategies read SOL, BTC or ETH hourly candles: set signalAsset");
        const prev = s.bots.find(b => b.name === a.bot);
        const bot = { name: a.bot, strategy: strategy.spec, venue: a.venue, market: m.label, side: m.side, usd: a.usd, signalAsset, mode: m.mode || "grant",
          cooldownMin: Math.min(a.cooldownMin ?? 60, 7 * 1440), running: false, state: prev?.state || {}, fires: prev?.fires || [], createdAt: prev?.createdAt || new Date().toISOString() };
        s.bots = [bot, ...s.bots.filter(b => b.name !== a.bot)]; this.save();
        return { ok: true, bot, ...(m.mode === "signal" ? { note: SIGNAL_MODE } : {}) };
      }
      case "start_bot": case "stop_bot": {
        const bot = s.bots.find(b => b.name === a.bot);
        if (!bot) fail(`no bot ${a.bot}: attach_strategy first`);
        if (name === "start_bot" && !this.isArmed()) fail("disarmed on the pad (KILL): re-arm before starting a bot");
        bot.running = name === "start_bot"; bot.stoppedBy = bot.running ? null : "owner"; this.save();
        const sched = bot.running ? this.#autostart() : this.status().scheduler;
        return { ok: true, bot: { name: bot.name, running: bot.running, strategy: bot.strategy }, scheduler: sched };
      }
      case "list_bots": return { bots: s.bots, scheduler: this.status().scheduler };
      case "strategy_market_list": return this.market();
      case "list_strategy": {
        const st = parseStrategy(a.strategy), asset = assetName(a.asset);
        if (st.type === "book" && !PRICE_ASSETS.includes(asset)) fail("book strategies read SOL, BTC or ETH hourly candles");
        let wallet;
        try { wallet = (await this.wallet.info()).publicKey; } catch { fail("Setup required: create the agent wallet (XOR Desktop · Agent wallet); listings are paid to it", 503); }
        return { ok: true, listing: this.publishListing({ author: "XORR Autopilot (this desk)", wallet, strategy: st.spec, asset, priceUsd: a.priceUsd, title: a.title }) };
      }
      case "hire_strategy": {
        const l = s.listings.find(x => x.id === a.listing);
        if (!l) fail(`no listing ${a.listing}`);
        const own = await this.wallet.info().then(w => w.publicKey).catch(() => null);
        if (!own) fail("Setup required: create the agent wallet (XOR Desktop · Agent wallet); hires are paid from it", 503);
        if (own === l.wallet) fail("that listing is this agent's own strategy");
        if (!(a.maxSpendUsd >= l.priceUsd)) fail(`maxSpendUsd must cover at least one signal ($${l.priceUsd})`);
        if (a.maxSpendUsd > s.settings.dailyMaxUsd * 30) fail("maxSpendUsd is above 30 days of the daily cap");
        const c = await paymentCluster();  // Setup required on mainnet, before any hire exists
        const hire = { id: this.#id("h"), listing: l.id, author: l.author, wallet: l.wallet, strategy: l.strategy, asset: l.asset, priceUsd: l.priceUsd,
          maxSpendUsd: a.maxSpendUsd, spentUsd: 0, cooldownMin: Math.min(a.cooldownMin ?? 60, 7 * 1440), status: "active", uses: [], payer: own, cluster: c.label, createdAt: new Date().toISOString() };
        s.hires.unshift(hire); this.save(); const sched = this.#autostart();
        return { ok: true, hire, dailyMaxUsd: s.settings.dailyMaxUsd, scheduler: sched };
      }
      case "cancel_hire": return this.#cancel(s.hires, a.id, "hire");
      case "route_trade": return this.routeTrade(a, reason);
    }
    fail("unknown tool");
  }
  #cancel(list, id, what) {
    const x = list.find(i => i.id === id);
    if (!x) fail(`no ${what} ${id}`);
    if (x.status === "active") { x.status = "cancelled"; x.cancelledAt = new Date().toISOString(); }
    this.save();
    return { ok: true, [what]: x };
  }
  /** Any agent may publish; payments go to `wallet` (a Solana public key). */
  publishListing({ author, wallet, strategy, asset, priceUsd, title }) {
    if (typeof author !== "string" || !author.trim() || author.length > 64) fail("invalid author");
    try { new PublicKey(wallet); } catch { fail("invalid author wallet"); }
    if (!Number.isFinite(priceUsd) || priceUsd <= 0 || priceUsd > 100) fail("price per signal must be $0 to $100");
    const st = parseStrategy(strategy);
    if (st.type === "bot" && BOOK_WIDE_KINDS.includes(st.name)) fail(bookWideRefusal(st.name));
    const listing = { id: this.#id("s"), author: author.trim(), wallet, strategy: st.spec, asset: assetName(asset), priceUsd,
      title: title ? String(title).slice(0, 80) : "", uses: 0, earningsUsd: 0, createdAt: new Date().toISOString() };
    this.state.listings.unshift(listing); this.save();
    this.publish({ type: "agent_market", listing });
    return listing;
  }
  market() {
    const s = this.state;
    return { listings: s.listings, hires: s.hires, payments: s.payments.slice(0, 50), dailyMaxUsd: s.settings.dailyMaxUsd, spentTodayUsd: this.spentToday() };
  }
  spentToday() { const d = today(); return this.state.payments.filter(p => p.ok && p.at.slice(0, 10) === d).reduce((n, p) => n + p.usd, 0); }
  setDailyMax(usd) { if (!Number.isFinite(usd) || usd <= 0 || usd > 1000) fail("daily max must be $0 to $1000"); this.state.settings.dailyMaxUsd = usd; this.save(); return this.state.settings; }

  /** A grant market by venue and name; its price source; the trade side for pm-AMM. */
  async #grantMarket(venue, market, side) {
    const desk = this.grants(), meta = desk.meta?.();
    // No grant open (none is deployed on mainnet): a spot bot or rule raises signals instead of trading inside a grant.
    if (venue === "meteora" && !side && (!meta || meta.revokedAt)) {
      let t; try { t = tokenOf(market); } catch (e) { fail(e.message); }
      return { label: t.symbol, priceAsset: t.symbol, mint: t.mint, mode: "signal" };
    }
    let m;
    try { m = await desk.resolve(venue, market); } catch (e) { fail(`${e.message}: sign a grant that includes it first`); }
    if (venue === "meteora") { if (side) fail("side is only for pm-AMM"); return { label: m.token, priceAsset: m.token, mint: m.mint }; }
    return { label: m.address, priceAsset: m.address, side: side || "yes", name: m.name };
  }

  // ── route_trade ─────────────────────────────────────────────────────────────────────────────
  /** Grant markets execute inside the grant; every other venue becomes a pad-signed proposal, checked
   * desk-side against the grant's per-trade cap, its total and its expiry before it is offered. */
  async routeTrade(a, reason = "") {
    const intent = { asset: String(a.asset).trim(), side: a.side, usd: a.usd, ...(a.leverage ? { leverage: a.leverage } : {}), ...(a.kind ? { kind: a.kind } : {}), ...(a.minutes ? { minutes: a.minutes } : {}), ...(a.mint ? { mint: a.mint } : {}) };
    const desk = this.grants(), meta = desk.meta?.();
    const spot = (!a.kind || a.kind === "spot") && ["buy", "sell"].includes(a.side) && !(a.leverage > 1) && !a.minutes;
    const want = intent.asset.toLowerCase();
    const inGrant = spot && meta && !meta.revokedAt ? meta.markets.find(m => m.venue === "meteora" && (intent.mint ? m.mint === intent.mint : (m.token?.toLowerCase() === want || m.mint === intent.asset))) : null;
    if (inGrant) {
      if (a.side === "buy") return { venue: "meteora", inGrant: true, receipt: await this.#trade({ venue: "meteora", market: inGrant.token, buy: true, usd: a.usd, origin: this.grants().autopilot.origin || "owner", reason }) };
      const held = (await (await desk.trader()).status()).holdings.find(h => h.mint === inGrant.mint)?.amount ?? 0;
      if (!(held > 0)) fail(`the vault holds no ${inGrant.token}`);
      const value = held * await this.price(inGrant.token);
      return { venue: "meteora", inGrant: true, receipt: await this.#trade({ venue: "meteora", market: inGrant.token, buy: false, fraction: Math.min(1, a.usd / value), origin: this.grants().autopilot.origin || "owner", reason }) };
    }
    const id = this.#id("p"), at = new Date().toISOString();
    const record = (p) => { this.state.proposals.unshift(p); this.state.proposals.length = Math.min(this.state.proposals.length, 40); this.save(); this.publish({ type: "agent_proposal", proposal: (({ unsignedTx, ...x }) => x)(p) }); return { proposal: (({ unsignedTx, ...x }) => x)(p) }; };
    const ctx = await liveContext();
    const route = routeIntent(intent, ctx);
    if (route.venue === "refuse") return record({ id, at, intent, venue: "refuse", status: "refused", reason: route.reason });
    const notionalUsd = route.notionalUsd ?? a.usd * (a.leverage || 1);
    const caps = await this.#grantCaps(notionalUsd);
    if (caps.refusal) return record({ id, at, intent, venue: route.venue, basis: route.basis, notionalUsd, status: "refused", reason: caps.refusal });
    let build;
    try { build = await buildRouted(route, { owner: meta.owner }); }
    catch (e) { return record({ id, at, intent, venue: route.venue, basis: route.basis, notionalUsd, status: "refused", reason: `build failed: ${e.message}` }); }
    const built = build.notionalUsd ?? notionalUsd;
    const caps2 = await this.#grantCaps(built);
    if (caps2.refusal) return record({ id, at, intent, venue: route.venue, basis: route.basis, notionalUsd: built, status: "refused", reason: caps2.refusal });
    const p = { id, at, intent, venue: route.venue, basis: route.basis, signing: "pad", submit: build.signing, owner: meta.owner, device: meta.device,
      notionalUsd: built, feeUsd: build.feeUsd ?? null, quote: build.quote ?? null, simulation: build.simulation ? { err: build.simulation.err ?? null, unitsConsumed: build.simulation.unitsConsumed ?? null } : null,
      setupRequired: build.setupRequired || (build.unsignedTx ? null : `Setup required: ${route.venue} takes a ${build.signing} order, not a pad-signed transaction`),
      unsignedTx: build.unsignedTx || null, grant: meta.grant, caps: caps2.caps, expiresAt: new Date(Math.min(Date.now() + 60000, meta.expiresAt * 1000)).toISOString() };
    p.status = p.setupRequired ? "setup" : "awaiting_pad";
    const out = record(p);
    const what = `${a.side.toUpperCase()} ${intent.asset.toUpperCase()} $${a.usd}${a.leverage > 1 ? ` ${a.leverage}x` : ""} · ${route.venue}`;
    this.notify("proposal", p.status === "awaiting_pad" ? `PAD-SIGNED proposal ${id}: ${what}. Hold YES on the pad to sign.` : `Proposal ${id}: ${what}. ${p.setupRequired}`, { proposal: id },
      say.proposal({ side: a.side, asset: intent.asset, usd: a.usd, leverage: a.leverage, venue: route.venue, awaiting: p.status === "awaiting_pad" }));
    return out;
  }
  /** The grant's caps applied to a pad-signed trade: per trade, what is left of the total (spent on chain
   * plus pad-signed proposals already offered), and the expiry. */
  async #grantCaps(notionalUsd) {
    const desk = this.grants(), meta = desk.meta?.();
    if (!meta || meta.revokedAt) return { refusal: "no open grant: sign one on your pad; pad-signed trades are checked against its caps" };
    let st;
    try { st = await (await desk.trader()).status(); } catch (e) { return { refusal: `grant unreadable: ${e.message}` }; }
    if (!st.open) return { refusal: "the grant is closed on chain" };
    if (st.expired || st.secondsLeft < 30) return { refusal: "the grant has expired" };
    const spent = Math.max(0, ...st.budgets.map(b => b.spentUsd));
    const offered = this.state.proposals.filter(p => p.grant === meta.grant && (["signed", "sent"].includes(p.status) || (p.status === "awaiting_pad" && Date.now() <= Date.parse(p.expiresAt)))).reduce((n, p) => n + p.notionalUsd, 0);
    const caps = { perTradeUsd: meta.perTradeUsd, totalUsd: meta.totalUsd, spentUsd: spent, offeredUsd: offered, leftUsd: Math.max(0, meta.totalUsd - spent - offered), expiresAt: meta.expiresAt };
    if (notionalUsd > meta.perTradeUsd + 1e-9) return { caps, refusal: `over the grant's per-trade cap: $${notionalUsd.toFixed(2)} notional, cap $${meta.perTradeUsd}` };
    if (notionalUsd > caps.leftUsd + 1e-9) return { caps, refusal: `over the grant's total: $${notionalUsd.toFixed(2)} notional, $${caps.leftUsd.toFixed(2)} left of $${meta.totalUsd}` };
    return { caps };
  }
  /** The owner holds YES on the pad. Mainnet signing needs XORR_ALLOW_MAINNET's real-funds
   * acknowledgement first, so without it nothing reaches the pad. */
  async signProposal(id) {
    const p = this.state.proposals.find(x => x.id === id);
    if (!p) fail(`no proposal ${id}`);
    if (p.status !== "awaiting_pad") fail(`proposal ${id} is ${p.status}`);
    if (Date.now() > Date.parse(p.expiresAt)) { p.status = "expired"; this.save(); fail(`proposal ${id} expired: route it again`); }
    if (!this.isArmed()) fail("disarmed on the pad (KILL): re-arm first");
    const conn = await mainnetConnection();
    assertSigningCluster("mainnet-beta", { endpoint: conn.rpcEndpoint, genesisHash: await conn.getGenesisHash() });
    const caps = await this.#grantCaps(0);
    if (caps.refusal) fail(caps.refusal);
    const peer = [...(this.padlink?.peers || [])].find(x => x.secure && x.verified && (!p.device || x.device === p.device));
    if (!peer) fail("Setup required: connect and pair your pad; it signs the proposal", 503);
    const tx = VersionedTransaction.deserialize(Buffer.from(p.unsignedTx, "base64"));
    p.status = "signing"; this.save();
    try {
      const result = await this.padlink.signSession(peer.device, { unsignedTx: p.unsignedTx, signalId: `route-${p.id}`, remainingMs: Math.max(5000, Date.parse(p.expiresAt) - Date.now()), cluster: "mainnet-beta" });
      if (!result?.ok) throw new Error(`pad refused: ${result?.error || "no signature"}`);
      attachPadSignature(tx, result, p.owner);
      p.status = "signed";
      if (p.submit !== "wallet") throw new Error(`Setup required: ${p.venue} submits through ${p.submit}; send the pad-signed transaction from the venue's own flow`);
      p.signature = await conn.sendRawTransaction(tx.serialize());
      p.status = "sent";
      return { ok: true, proposal: (({ unsignedTx, ...x }) => x)(p) };
    } catch (e) { if (p.status === "signing") p.status = "refused"; p.error = e.message; throw e; }
    finally { this.save(); }
  }

  // ── Prices ──────────────────────────────────────────────────────────────────────────────────
  async price(a) {
    if (PRICE_ASSETS.includes(a)) return (await pythPrice(a)).price;
    if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a)) {
      try { return await pmamm.price(a); } catch (e) { if (!/not found|invalid|account/i.test(e.message)) throw e; }
    }
    const t = tokenOf(a);
    const q = await meteora.quote("USDC", t.mint, 1, { slippageBps: 100 });
    if (!(q.amountOut > 0)) throw new Error(`no Meteora quote for ${a}`);
    return 1 / q.amountOut;
  }
  /** Closed hourly candles, the last 300 hours: SOL, BTC, ETH and JUP from their most-traded pools (backtest.mjs
   * strategyHistory, the same pools as the 1-minute calls), any other market from history.mjs. */
  async candles(asset) {
    const to = Math.floor(Date.now() / 3600000) * 3600;
    const h = await strategyHistory.get({ symbol: asset, from: to - 300 * 3600, to, resolution: "60" });
    return h.candles;
  }

  // ── Scheduler ───────────────────────────────────────────────────────────────────────────────
  #active() {
    const s = this.state;
    return s.alerts.some(a => a.status === "active") || s.rules.some(r => r.status === "active") || s.bots.some(b => b.running) || s.hires.some(h => h.status === "active");
  }
  #autostart() {
    if (this.timer || !this.autostart) return this.status().scheduler;
    if (!this.isArmed()) return { running: false, reason: "disarmed on the pad (KILL): saved, the scheduler starts when you re-arm and ask" };
    return this.start().scheduler;
  }
  start() {
    if (!this.isArmed()) fail("disarmed on the pad (KILL): re-arm before the scheduler runs");
    if (this.timer) return this.status();
    this.state.killed = null; this.save();
    this.timer = setInterval(() => this.pass().catch(e => this.publish({ type: "agent_error", error: e.message })), this.tickSec * 1000);
    this.timer.unref?.();
    this.publish({ type: "agent_scheduler", running: true, tickSec: this.tickSec });
    queueMicrotask(() => this.pass().catch(e => this.publish({ type: "agent_error", error: e.message })));
    return this.status();
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null; this.epoch++;
    this.publish({ type: "agent_scheduler", running: false });
    return this.status();
  }
  /** KILL / panic: the scheduler, every bot and rule, and every hire (in-flight payments are dropped before sending). */
  kill(by = "KILL") {
    this.stop();
    const pilot = this.session?.kill?.(by) || false;
    const at = new Date().toISOString(), s = this.state;
    const bots = s.bots.filter(b => b.running), rules = s.rules.filter(r => r.status === "active"), hires = s.hires.filter(h => h.status === "active");
    for (const b of bots) Object.assign(b, { running: false, stoppedBy: by, stoppedAt: at });
    for (const r of rules) Object.assign(r, { status: "stopped", stoppedBy: by, stoppedAt: at });
    for (const h of hires) Object.assign(h, { status: "cancelled", cancelledBy: by, cancelledAt: at });
    for (const p of s.proposals.filter(x => x.status === "awaiting_pad")) Object.assign(p, { status: "cancelled", cancelledBy: by, cancelledAt: at });
    s.killed = { by, at, bots: bots.length, rules: rules.length, hires: hires.length, ...(pilot ? { autopilot: true } : {}) };
    this.save();
    if (bots.length || rules.length || hires.length)
      this.notify("kill", `${by}: scheduler stopped · ${bots.length} bots stopped · ${rules.length} rules stopped · ${hires.length} hires cancelled.`, {},
        say.kill({ bots: bots.length, rules: rules.length, hires: hires.length }));
    return this.status();
  }
  status() {
    const s = this.state;
    return { scheduler: { running: !!this.timer, tickSec: this.tickSec, lastPass: this.lastPass, busy: !!this.passing, killed: s.killed },
      alerts: s.alerts.slice(0, 40), rules: s.rules.slice(0, 40), bots: s.bots, ...this.market(),
      proposals: s.proposals.slice(0, 20).map(({ unsignedTx, ...p }) => ({ ...p, status: p.status === "awaiting_pad" && Date.now() > Date.parse(p.expiresAt) ? "expired" : p.status })),
      notes: s.notes.slice(0, 30) };
  }

  /** One pass over everything. Passes never overlap. */
  pass() {
    if (this.passing) return this.passing;
    const epoch = this.epoch;
    this.passing = this.#pass(epoch).finally(() => { this.passing = null; });
    return this.passing;
  }
  async #pass(epoch) {
    const s = this.state, now = Date.now(), prices = new Map(), candles = new Map();
    const live = () => epoch === this.epoch;
    const priceOf = a => { if (!prices.has(a)) prices.set(a, this.price(a).then(v => ({ v }), e => ({ e: e.message }))); return prices.get(a); };
    const candlesOf = a => { if (!candles.has(a)) candles.set(a, this.candles(a).then(v => ({ v }), e => ({ e: e.message }))); return candles.get(a); };
    this.lastPass = new Date(now).toISOString();
    this.#settleSignals();

    for (const a of s.alerts.filter(x => x.status === "active")) {
      const p = await priceOf(a.asset);
      if (p.e && a.kind === "price") { a.lastError = p.e; continue; }
      const hit = evalAlert(a, p.v, Date.now());
      if (!hit || !live()) continue;
      Object.assign(a, { status: "fired", firedAt: new Date().toISOString(), firedPrice: p.v ?? null });
      const text = p.e ? `${a.note ? a.note + ". " : ""}${a.asset} price unavailable: ${p.e}` : hit.text;
      this.notify("alert", text, { alert: a.id, ...(a.kind==="price"?{hit:{asset:a.asset,
        headline:(a.asset.length>15?"Market":a.asset)+" "+a.direction+" $"+a.level}}:{}) },
        a.kind === "price" && !p.e ? say.alertPrice({ asset: a.asset, direction: a.direction, level: a.level, price: p.v }) : say.alertTime({ asset: a.asset, price: p.e ? null : p.v }));
    }
    for (const r of s.rules.filter(x => x.status === "active")) {
      if (!live()) return;
      const p = await priceOf(r.priceAsset);
      if (p.e) { r.lastError = p.e; continue; }
      const hit = evalRule(r, p.v, Date.now());
      if (!hit) continue;
      const threshold=r.level ?? r.ref*(1+(r.mode==="dip"?-1:1)*r.pct/100);
      const fire = { at: new Date().toISOString(), price: p.v, why: hit.why };
      r.fires.push(fire);
      Object.assign(fire, await this.#trade({ venue: r.venue, market: r.market, side: r.side, buy: r.mode === "dip", usd: r.usd, fraction: r.fraction,
        origin: "rule", reason: `rule ${r.id}: ${hit.why}`, mode: r.mode_, name: `Rule ${r.id} · ${r.mode === "dip" ? "buy the dip" : "sell the high"}` }));
      rearmRule(r, p.v);
      this.notify("rule", `Rule ${r.id} ${r.mode === "dip" ? "bought the dip" : "sold the high"}: ${hit.why}. ${this.#said(fire)}`, { rule:r.id,signature:fire.signature || null,
        hit:{asset:r.priceAsset,side:r.side,headline:(r.market.length>15?"Market":r.market)+" "+
          (r.mode==="dip"?"below $":"above $")+Number(threshold.toPrecision(7))} },
        say.rule(r, fire));
      this.save();
    }
    // Hires deliver signals (each one paid), then bots run (a bot on a hire trades on that delivery).
    const delivered = new Map();
    for (const h of s.hires.filter(x => x.status === "active")) {
      if (!live()) return;
      const last = h.uses.at(-1);
      if (last && Date.now() - Date.parse(last.at) < h.cooldownMin * 60000) continue;
      const st = parseStrategy(h.strategy), p = await priceOf(h.asset), c = needsCandles(st) ? await candlesOf(h.asset) : { v: null };
      if (p.e || c.e) { h.lastError = p.e || c.e; continue; }
      let sig;
      try { sig = evalStrategy(st, { assetName: h.asset, price: p.v, candles: c.v, state: h.evalState ||= {}, usd: 1 }); }
      catch (e) { h.lastError = e.message; continue; }
      if (sig?.bar !== undefined) h.evalState.lastBar = sig.bar;
      if (!sig || sig.none) continue;
      const cap = capRefusal({ priceUsd: h.priceUsd, sub: h, spentTodayUsd: this.spentToday(), dailyMaxUsd: s.settings.dailyMaxUsd });
      if (cap) { Object.assign(h, { status: "capped", cappedAt: new Date().toISOString(), cappedBy: cap }); this.notify("hire", `Hire ${h.id} stopped at its cap (${cap}); nothing more is paid.`, { hire: h.id }, say.hireCapped(h)); this.save(); continue; }
      const n = h.uses.length + 1, listing = s.listings.find(l => l.id === h.listing);
      let pay;
      try {
        pay = await payAuthor({ wallet: this.wallet, author: h.wallet, usd: h.priceUsd, memo: `xorr-strategy v1 listing=${h.listing} hire=${h.id} use=${n} ${sig.side} ${h.asset}`,
          beforeSend: () => { if (!live() || h.status !== "active") throw new Error("cancelled by KILL before sending"); } });
      } catch (e) { h.lastError = e.message; this.save(); if (/^Setup required/.test(e.message)) this.notify("hire", `Hire ${h.id}: ${e.message}`, { hire: h.id }, say.hireSetup()); continue; }
      const use = { n, at: new Date().toISOString(), signal: { side: sig.side, reason: sig.reason, price: p.v }, usd: h.priceUsd,
        signature: pay.signature, explorer: pay.explorer, ok: pay.ok, cluster: pay.cluster, error: pay.error };
      h.uses.push(use);
      this.state.payments.unshift({ ...use, hire: h.id, listing: h.listing, to: h.wallet, from: pay.from });
      if (pay.ok) { h.spentUsd = +(h.spentUsd + h.priceUsd).toFixed(6); if (listing) { listing.uses++; listing.earningsUsd = +(listing.earningsUsd + h.priceUsd).toFixed(6); } delivered.set(h.id, use); }
      this.save();
      this.notify("hire", pay.ok ? `Signal from ${h.author}: ${sig.side.toUpperCase()} ${h.asset} at ${fmtUsd(p.v)}. Paid $${h.priceUsd} USDC · ${shortSig(pay.signature)}.`
        : `Hire ${h.id}: payment failed on chain · ${shortSig(pay.signature)}; no signal delivered.`, { hire: h.id, signature: pay.signature },
        pay.ok ? say.hireSignal({ author: h.author, side: sig.side, asset: h.asset, priceUsd: h.priceUsd }) : say.hirePayFailed(h));
    }
    for (const b of s.bots.filter(x => x.running)) {
      if (!live()) return;
      const last = b.fires.at(-1);
      if (last && Date.now() - Date.parse(last.at) < b.cooldownMin * 60000) continue;
      let sig = null, price;
      if (b.strategy.startsWith("hire:")) {
        const use = delivered.get(b.strategy.slice(5));
        if (!use) continue;
        sig = { side: use.signal.side, reason: `hired ${b.strategy} use ${use.n} (paid ${shortSig(use.signature)}): ${use.signal.reason}` };
      } else {
        const st = parseStrategy(b.strategy), p = await priceOf(b.signalAsset);
        const c = needsCandles(st) ? await candlesOf(b.signalAsset) : { v: null };
        if (p.e || c.e) { b.lastError = p.e || c.e; continue; }
        price = p.v;
        if (st.type === "book" && c.v?.length) { b.state.regime = regimeOf(c.v); }
        try { sig = evalStrategy(st, { assetName: b.signalAsset, price: p.v, candles: c.v, state: b.state, usd: b.usd }); }
        catch (e) { b.lastError = e.message; continue; }
        if (sig?.bar !== undefined) b.state.lastBar = sig.bar;
        if (!sig || sig.none) continue;
        // A trained rule is long-only with one position, as the walk-forward test measured it (tools/train): it enters
        // only when the bot is flat and exits only what the bot holds. A buy while holding or a sell while flat is no signal.
        if (st.type === "trained" && (sig.side === "buy" ? b.state.qty > 0 : !(b.state.qty > 0))) continue;
      }
      const fire = { at: new Date().toISOString(), side: sig.side, reason: sig.reason, ...(price > 0 ? { price } : {}), ...(sig.plan ? { plan: sig.plan } : {}) };
      b.fires.push(fire); b.fires = b.fires.slice(-50);
      Object.assign(fire, await this.#trade({ venue: b.venue, market: b.market, side: b.side, buy: sig.side === "buy", usd: b.usd, fraction: 1, origin: "bot", reason: `bot ${b.name}: ${sig.reason}`,
        mode: b.mode, name: `Bot ${b.name} · ${b.strategy.replace(/^(bot|book):/, "")}` }));
      // Signal mode: an offered call is this bot's fire (a DCA bot raises its buy once per interval, taken or not);
      // the fill, when the pad or the session Autopilot takes it, is settled on a later pass (#settleSignals).
      if (fire.offered && fire.callState !== "dropped") b.state.lastFireMs = Date.now();
      if (fire.ok) {
        b.state.lastFireMs = Date.now();
        if (sig.side === "buy" && price) { const q = b.usd / price, qty = (b.state.qty || 0) + q; b.state.avgEntry = ((b.state.avgEntry || 0) * (b.state.qty || 0) + b.usd) / qty; b.state.qty = qty; }
        if (sig.side === "buy" && price && sig.plan) b.state.exit = exitPlan(sig.plan, price);
        if (sig.side === "sell") { b.state.qty = 0; b.state.avgEntry = null; b.state.exit = null; }
      }
      this.notify("bot", `Bot ${b.name} ${sig.side === "buy" ? "bought" : "sold"} ${b.market.length > 20 ? "outcome" : b.market}: ${sig.reason}. ${this.#said(fire)}`, { bot: b.name, signature: fire.signature || null },
        say.bot({ name: b.name, market: b.market, usd: b.usd }, sig.side, fire));
      this.save();
    }
    this.save();
  }
  /** Signal mode: how each offered call ended (YES/NO on the pad, expiry, or the session Autopilot), written on the fire.
   * A filled buy becomes the bot's remembered entry (quantity at the fire's price, average entry), a filled sell clears it,
   * exactly as a grant fill does; so grid, risk and the trained rules see the position the owner actually took. */
  #settleSignals() {
    const settle = (fires, bot) => {
      for (const f of fires || []) {
        if (!f.offered || f.settled) continue;
        const o = this.#callOutcome(f.callId);
        if (!o) { if (Date.now() - Date.parse(f.at) > 3_600_000) f.settled = "unknown"; continue; }
        f.settled = o.state;
        if (o.state !== "filled") continue;
        Object.assign(f, { signature: o.signature || null, filledUsd: o.usd ?? null });
        if (!bot) continue;
        if (f.side === "buy") {
          const usd = Number(o.usd) > 0 ? Number(o.usd) : bot.usd;
          if (f.price > 0) { const qty = (bot.state.qty || 0) + usd / f.price; bot.state.avgEntry = ((bot.state.avgEntry || 0) * (bot.state.qty || 0) + usd) / qty; bot.state.qty = qty; }
          if (f.price > 0 && f.plan) bot.state.exit = exitPlan(f.plan, f.price, Date.parse(f.at));
        } else { bot.state.qty = 0; bot.state.avgEntry = null; bot.state.exit = null; }
      }
    };
    for (const b of this.state.bots) if (b.mode === "signal") settle(b.fires, b);
    for (const r of this.state.rules) if (r.mode_ === "signal") settle(r.fires, null);
  }
  /** Where a call this desk offered ended: filled (signature, dollars), passed/skipped/expired/refused/failed/missed, or null while open. */
  #callOutcome(id) {
    const cd = this.callDesk;
    if (!cd || !id) return null;
    const c = cd.calls?.get(id) || cd.history?.find(h => h.id === id);
    if (!c) return null;
    if (c.state === "filled") return { state: "filled", signature: c.signature || null, usd: c.verdict?.sizeUsd ?? c.usd ?? null };
    if (["skipped", "passed", "expired", "refused", "failed", "missed"].includes(c.state)) return { state: c.state };
    if (c.state === "autopilot") {
      const r = (this.session?.recent || []).find(x => x.callId === id && ["filled", "pass", "refused", "failed"].includes(x.decision));
      if (r) return r.decision === "filled" ? { state: "filled", signature: r.signature || null, usd: r.usd ?? null } : { state: r.decision === "pass" ? "passed" : r.decision };
    }
    return null;
  }
  #said(f) {
    if (f.offered) return f.callState === "autopilot" ? "Signal handed to the Autopilot." : f.callState === "dropped" ? "Signal not offered (expired or invalid)." : "Signal on the pad: YES takes it, NO passes.";
    if (f.ok) return `Filled · ${shortSig(f.signature)}.`;
    if (f.signature) return `Refused on chain · ${(f.refused || f.error || "").split(":")[0]} · ${shortSig(f.signature)}.`;
    return `Not sent: ${f.error}.`;
  }
  /** Signal mode (no grant): the fire is offered as a call: the pad's CALL page (YES takes it through the BUY/SELL keys'
   * gate, NO passes), or the session Autopilot trades it inside its limits (call-subscriber.mjs offer()). */
  async #signal({ market, buy, usd, origin, reason, name }) {
    if (!this.callDesk) return { ok: false, error: "Setup required: the desk's call path (CallDesk) is not running" };
    const usdOk = buy && Number.isFinite(usd) && usd > 0, id = `${origin}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    await this.callDesk.offer({ id, asset: market, side: buy ? "buy" : "sell", ...(usdOk ? { usd } : {}), strategy: name, reason, source: origin === "rule" ? "rule" : "bot", agent: origin });
    const state = this.callDesk.calls?.get(id)?.state || (this.callDesk.queue?.some(q => q.id === id) ? "queued" : "dropped");
    return { ok: false, offered: true, callId: id, callState: state, mode: "signal" };
  }
  /** The Autopilot's own open_trade / close_trade: the grant program on chain decides. */
  async #trade({ venue, market, side, buy, usd, fraction, origin, reason, mode, name }) {
    if (mode === "signal") return this.#signal({ market, buy, usd, origin, reason, name });
    const ap = this.grants().autopilot, prev = ap.origin;
    ap.origin = origin;
    try {
      const r = buy
        ? await ap.tool("open_trade", { venue, market, side: venue === "meteora" ? "buy" : side, usd }, reason)
        : await ap.tool("close_trade", venue === "meteora" ? { venue, market, fraction: fraction ?? 1 } : { venue, market, side }, reason);
      return { ok: r.ok, signature: r.signature, explorer: r.explorer, refused: r.refused, error: r.error, label: r.label };
    } catch (e) { return { ok: false, error: e.message }; }
    finally { ap.origin = prev; }
  }
}
