/**
 * decide.mjs — where memory stops being a database and starts being the agent.
 *
 * Every signal passes through here before anything is signed. The verdict is
 * built ONLY from what Sibyl remembers: the risk limits you set, the tokens you
 * allowlisted, the positions you already hold, the rules you accepted, and how
 * much you have already spent today according to the journal.
 *
 * Wipe the store and this function keeps working — but it forgets your limits,
 * forgets the rules you taught it, and forgets what you already own. That
 * difference is the product, and loadbearing.test.mjs asserts it.
 */
import { NO_MEMORY_LIMITS } from "./memory.mjs";
import { Permissions, checkPolicy } from "./permissions.mjs";
import {isFlattenLeg} from './panic-flatten.mjs';

/** Sum today's executed USD out of the journal. */
export function spentToday(events = []) {
  const since = new Date(); since.setHours(0, 0, 0, 0);
  let total = 0;
  for (const e of events) {
    const acted = typeof e.acted === "string" ? safeParse(e.acted) : e.acted;
    if (!acted?.executed) continue;
    const ts = e.ts ? new Date(e.ts) : null;
    if (ts && ts < since) continue;
    total += Number(acted.usd) || 0;
  }
  return total;
}

function safeParse(s) { try { return JSON.parse(s); } catch { return null; } }

/**
 * @param signal  from agents.evaluate*
 * @param brief   memory.recallBrief()
 * @returns {{action:'EXECUTE'|'REJECT', sizeUsd:number, why:string[], memoryUsed:boolean}}
 */
/**
 * A price the operator can check against the screen.
 *
 * This was `Math.round()`, which is right for BTC and wrong for half the book:
 * AERO at $0.6154 was cited as "@ $1", and anything under 50 cents as "@ $0" —
 * in the very sentence the verdict rests on. Three of the six markets trade
 * under a dollar.
 */
function priceStr(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return "$?";
  if (n >= 1000) return "$" + Math.round(n).toLocaleString("en-US");
  if (n >= 1) return "$" + n.toFixed(2);
  return "$" + n.toFixed(4);
}

function memoryDecision(signal, brief) {
  const why = [];
  let memoryUsed = false;

  // 1. Limits — remembered, or conservative defaults if memory is empty.
  let limits = brief?.limits;
  if (limits) {
    memoryUsed = true;
    why.push(`limits recalled from memory (max $${limits.max_trade_usd}/trade)`);
  } else {
    limits = NO_MEMORY_LIMITS;
    why.push(`NO remembered limits — falling back to a timid $${NO_MEMORY_LIMITS.max_trade_usd}/trade`);
  }

  if (!Number.isFinite(signal.sizeUsd) || signal.sizeUsd <= 0) {
    return {action:"REJECT",sizeUsd:0,why:[...why,"size must be positive and finite"],memoryUsed,ruleId:"memory.invalid_size"};
  }
  if (signal.kind === "perp" && (!Number.isFinite(signal.leverage) || signal.leverage < 1 || signal.leverage > (limits.max_leverage ?? 1))) {
    return {action:"REJECT",sizeUsd:0,why:[...why,`leverage exceeds permission cap (${limits.max_leverage ?? 1}) or is invalid`],memoryUsed,ruleId:"memory.leverage"};
  }
  if (signal.venue && limits.venues && !limits.venues.includes(signal.venue)) {
    return {action:"REJECT",sizeUsd:0,why:[...why,`${signal.venue} is not in the venue allowlist`],memoryUsed,ruleId:"memory.venue"};
  }
  if (limits.cooldown_seconds > 0 && (brief?.journal_recent || []).some(e => {
    const acted = typeof e.acted === "string" ? safeParse(e.acted) : e.acted;
    const age = Date.now() - Date.parse(e.ts);
    return acted?.executed && age >= 0 && age < limits.cooldown_seconds * 1000;
  })) {
    return {action:"REJECT",sizeUsd:0,why:[...why,"trade cooldown is active"],memoryUsed,ruleId:"memory.cooldown"};
  }

  // 2. Allowlist. A long-tail call (longtail/calls.mjs) names a token no list could hold in advance: it passes only when
  //    the operator opted in ("LONGTAIL" remembered in the allowlist), and only up to its own smaller cap.
  const allow = limits.allow || NO_MEMORY_LIMITS.allow;
  if (signal.longtail) {
    if (!allow.includes("LONGTAIL")) {
      why.push("long-tail calls are off: add LONGTAIL to the remembered allowlist to take them");
      return { action: "REJECT", sizeUsd: 0, why, memoryUsed, ruleId: "memory.longtail_off" };
    }
    const ltCap = limits.longtail_max_usd ?? 5;
    if (signal.side !== "SELL" && signal.sizeUsd > ltCap) {
      why.push(`long-tail cap is $${ltCap} a trade`);
      return { action: "REJECT", sizeUsd: 0, why, memoryUsed, ruleId: "memory.longtail_cap" };
    }
    why.push(`long-tail call allowed up to $${ltCap} (remembered)`);
  } else if (!allow.includes(signal.symbol)) {
    // Exact match on purpose: the catalog can hold two tokens whose symbols differ only by case. Spoken symbols are
    // re-spelled through /route first (agent-tools.mjs). The count, not the list: a 7,556-symbol list journaled with
    // every refusal filled the memory store (Dec 16 audit).
    why.push(`${signal.symbol} is not in the allowlist (${allow.length} symbols)`);
    return { action: "REJECT", sizeUsd: 0, why, memoryUsed, ruleId:"memory.allowlist" };
  }

  // 3. Rules you taught it (accepted proposals from reflection).
  for (const rule of brief?.rules || []) {
    memoryUsed = true;
    if (matches(rule, signal)) {
      why.push(`vetoed by remembered rule '${rule.id}': ${rule.text}`);
      // A rule is a claim about your own past behaviour, so it should be able
      // to show its working rather than just assert. The dates come off the
      // journal events the rule was mined from.
      if (rule.from?.length) {
        const days = [...new Set(rule.from.map((f) => String(f.ts).slice(0, 10)))];
        why.push(`mined from ${rule.from.length} of your own refusals on ` +
                 `${days.slice(0, 3).join(", ")}${days.length > 3 ? ` and ${days.length - 3} more` : ""}`);
      }
      return { action: "REJECT", sizeUsd: 0, why, memoryUsed, vetoedBy: rule.id, ruleId:`memory.rule.${rule.id}` };
    }
  }

  // 4. Daily budget. brief.spent_today comes from a bounded read_events(since
  //    midnight) — asking the store for the day rather than pulling the last N
  //    events and hoping the day fits inside them.
  const spent = Number.isFinite(brief?.spent_today)
    ? brief.spent_today
    : spentToday(brief?.journal_recent || []);
  if (spent > 0) {
    memoryUsed = true;
    why.push(`$${spent} already executed today (journal)`);
  }
  const dayLeft = (limits.max_day_usd ?? NO_MEMORY_LIMITS.max_day_usd) - spent;
  if (dayLeft <= 0) {
    why.push("daily budget exhausted");
    return { action: "REJECT", sizeUsd: 0, why, memoryUsed, ruleId:"memory.daily_budget" };
  }

  // 5. Position awareness — never treat a held bag as a fresh entry.
  const pos = brief?.positions?.[signal.symbol];
  if (pos) {
    memoryUsed = true;
    // These lines get spoken aloud, so a raw float would be read out to
    // seventeen digits. Round to something a person would actually say.
    why.push(`already holding ${Number(pos.qty).toFixed(4)} ${signal.symbol} @ ${priceStr(pos.avg_entry_usd)}`);
  }
  // A sell the desk sized from a live on-chain balance (outcome close: shares read before deciding;
  // spot: capped to the signing wallet's holdings) is a verified position even when memory has none.
  const chainHeld = (signal.kind === "predict" && signal.reduceOnly === true && /^[1-9]\d*$/.test(signal.sharesRaw || "")) ||
    (signal.kind === "spot" && Number.isFinite(signal.maxBaseQty) && signal.maxBaseQty > 0);
  if (signal.side === "SELL" && !pos && !isFlattenLeg(signal) && !chainHeld) {
    why.push(`refusing to sell ${signal.symbol} — no remembered position`);
    return { action: "REJECT", sizeUsd: 0, why, memoryUsed, ruleId:"memory.no_position" };
  }

  // 6. Size clamp.
  let size = signal.sizeUsd;
  const cap = Math.min(limits.max_trade_usd ?? NO_MEMORY_LIMITS.max_trade_usd, dayLeft);
  if (size > cap) {
    why.push(`clamped $${size} -> $${cap}`);
    size = cap;
  }

  return { action: "EXECUTE", sizeUsd: size, why, memoryUsed, ruleId:size < signal.sizeUsd ? "memory.size_clamp" : "memory.allowed" };
}

/** A rule vetoes a signal when its fields all match. */
function matches(rule, signal) {
  if (rule.symbol && rule.symbol !== signal.symbol) return false;
  if (rule.side && rule.side !== signal.side) return false;
  if (rule.agent && rule.agent !== signal.agent) return false;
  if (rule.above_usd != null && !(signal.sizeUsd > rule.above_usd)) return false;
  return Boolean(rule.symbol || rule.side || rule.agent || rule.above_usd != null);
}

/** Memory vetoes run first; the public permission policy can only restrict them. */
export function decide(signal, brief, { policy, ...context } = {}) {
  const memory = memoryDecision(signal, brief);
  if (memory.action !== 'EXECUTE') return { ...memory, autoAccept:false, rules:[memory.ruleId] };
  let permission;
  try { permission = checkPolicy({ ...signal, sizeUsd:memory.sizeUsd },
    { ...brief, spent_today:Number.isFinite(brief?.spent_today) ? brief.spent_today : spentToday(brief?.journal_recent) },
    policy || new Permissions().read(), context); }
  catch { permission = {action:'REJECT', ruleId:'permissions.invalid_policy', why:'permission policy is invalid', autoAccept:false}; }
  return { ...memory, action:permission.action, sizeUsd:permission.action === 'EXECUTE' ? memory.sizeUsd : 0,
    why:[...memory.why, permission.why], ruleId:permission.ruleId, rules:[memory.ruleId,permission.ruleId], autoAccept:permission.autoAccept };
}
