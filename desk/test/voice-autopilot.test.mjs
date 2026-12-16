// The voice agent's autopilot_session tool against the real session Autopilot (autopilot-session.mjs) behind its real
// routes (agent-routes.mjs): status and stop at once, start and raised limits held for a spoken yes, the module's own
// caps, and its "Setup required" steps said back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { TOOLS, executeTool, validateTool, policyRaises, AUTOPILOT_POLICY_FIELDS } from '../main/agent-tools.mjs';
import { SessionAutopilot, validPolicy, DEFAULT_POLICY } from '../main/autopilot-session.mjs';
import { bindAgentDesk, route } from '../main/agent-routes.mjs';
import { VoiceConfirm, confirmPage, policyWords } from '../main/voice-confirm.mjs';

const tool = TOOLS.find(t => t.name === 'autopilot_session');

/** A desk with a real SessionAutopilot; request() goes through agent-routes like the desk server does. */
function desk({ mode = 'agent', perms = { autoAccept: { kinds: {}, venues: {} } }, key = 'test-key' } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'voice-autopilot-'));
  const session = new SessionAutopilot({ dir, executor: { mode: () => mode }, permissions: () => perms, llm: { getKey: async () => key } });
  bindAgentDesk({ session });
  const calls = [];
  const request = async (r, body) => {
    calls.push(r);
    let out;
    await route(new URL('http://desk' + r), (status, json) => { out = { status, json }; }, body);
    if (out.status >= 400) throw Object.assign(new Error(out.json.error), { status: out.status });
    return out.json;
  };
  const confirm = new VoiceConfirm({ threshold: () => 25 });
  const ctx = { request, confirm, device: 'pad-1', signals: null, transcript: [] };
  return { session, ctx, confirm, calls, done: () => { session.stop(); confirm.cancel('closed'); rmSync(dir, { recursive: true, force: true }); } };
}
const run = (args, ctx) => executeTool('autopilot_session', structuredClone(args), ctx);

test('the tool is one of the voice tools, and its limits are the module\'s own caps', () => {
  assert.equal(TOOLS.length, 39);
  const p = tool.parameters.properties;
  assert.deepEqual(p.action.enum, ['status', 'start', 'stop', 'set_policy']);
  assert.deepEqual(Object.keys(p).filter(k => k !== 'action'), AUTOPILOT_POLICY_FIELDS);
  for (const k of AUTOPILOT_POLICY_FIELDS) assert.ok(Object.hasOwn(DEFAULT_POLICY, k), `${k} is a module policy field`);
  // Each numeric bound in the schema is exactly where validPolicy starts refusing.
  for (const k of ['perTradeUsd', 'dailyUsd', 'maxLeverage', 'cooldownSec']) {
    const { minimum: lo, maximum: hi } = p[k];
    const base = k === 'perTradeUsd' ? { dailyUsd: 10000 } : k === 'dailyUsd' ? { perTradeUsd: 1 } : {};
    assert.equal(validPolicy({ ...base, [k]: hi })[k], hi);
    assert.equal(validPolicy({ ...base, [k]: lo })[k], lo);
    assert.throws(() => validPolicy({ ...base, [k]: hi + 1 }), new RegExp(`${k} must be ${lo} to ${hi}`));
    assert.throws(() => validateTool('autopilot_session', { action: 'set_policy', [k]: hi + 1 }), /invalid tool argument/);
  }
});

test('policyRaises names only the limits a change loosens', () => {
  const cur = { ...DEFAULT_POLICY };
  assert.deepEqual(policyRaises(cur, { ...cur, perTradeUsd: 3, dailyUsd: 10, cooldownSec: 120 }), []);
  assert.deepEqual(policyRaises(cur, { ...cur, perTradeUsd: 6, maxLeverage: 2, cooldownSec: 30 }), ['perTradeUsd', 'maxLeverage', 'cooldownSec']);
  assert.deepEqual(policyRaises(cur, { ...cur, markets: ['sol'], venues: ['meteora'] }), []);
  assert.deepEqual(policyRaises(cur, { ...cur, markets: ['SOL', 'BONK'], venues: ['meteora', 'orca'], dailyUsd: 50 }), ['dailyUsd', 'markets', 'venues']);
});

test('status and stop run at once; start is held, said back, and reports every Setup required step on yes', async () => {
  const d = desk();
  try {
    const status = await run({ action: 'status' }, d.ctx);
    assert.equal(status.running, false);
    assert.deepEqual(status.policy, DEFAULT_POLICY);
    assert.equal(d.confirm.pending(), null);

    // "turn on autopilot with five dollars a trade, twenty a day, SOL only"
    const held = await run({ action: 'start', perTradeUsd: 5, dailyUsd: 20, markets: ['sol'] }, d.ctx);
    assert.equal(held.held, true);
    assert.equal(held.say, 'That starts Autopilot trading by itself with the session wallet: up to $5 a trade and $20 a day, SOL only, on Meteora or Jupiter, no leverage, at most one trade a minute. Say yes, or press Confirm on the pad.');
    assert.equal(d.session.policy.dailyUsd, 25, 'nothing changes before the yes');
    assert.ok(!d.calls.includes('/autopilot/session/start'));
    const h = d.confirm.pending();
    assert.equal(h.name, 'autopilot_session');
    const page = confirmPage(h);
    assert.equal(page.venue, 'Autopilot');
    assert.equal(page.headline, 'Start Autopilot?');
    assert.deepEqual(page.rows, [['Limits', '$5 a trade, $20/day'], ['Markets', 'SOL'], ['Expires', '60 s']]);

    // The pad's YES (or a spoken yes): the module refuses to start and names each missing step.
    const yes = await d.confirm.answer('yes');
    assert.equal(yes.ok, false);
    assert.match(yes.result.error, /^Setup required: wallet mode "session"/);
    assert.match(yes.result.error, /Setup required: Permissions auto-accept for spot trades/);
    assert.equal(yes.reply, 'Autopilot did not start. Setup required: wallet mode "session". Setup required: Permissions auto-accept for spot trades. Setup required: Permissions auto-accept for one of the Autopilot\'s venues.');
    assert.equal(yes.result.policySaved, true);
    assert.equal(d.session.policy.dailyUsd, 20);
    assert.equal(d.session.running(), false);

    const stop = await run({ action: 'stop' }, d.ctx);
    assert.equal(stop.stopped, true);
    assert.equal(d.confirm.pending(), null, 'stop is never held');
  } finally { d.done(); }
});

test('with the setup done, yes starts it; stop turns it off at once; lower limits apply at once, higher ones wait', async () => {
  const d = desk({ mode: 'session', perms: { autoAccept: { kinds: { spot: true }, venues: { meteora: true } } } });
  try {
    await run({ action: 'start', perTradeUsd: 5, dailyUsd: 20, markets: ['SOL'] }, d.ctx);
    const on = await d.confirm.answer('yes');
    assert.equal(on.ok, true);
    assert.equal(on.result.started, true);
    assert.equal(on.reply, `Autopilot is on: ${policyWords({ ...DEFAULT_POLICY, perTradeUsd: 5, dailyUsd: 20, markets: ['SOL'] })}. It trades open signals by itself with the session wallet, and KILL stops it.`);
    assert.equal(d.session.running(), true);

    // A lower per-trade limit only narrows: no hold, applied now, and it keeps running.
    const lower = await run({ action: 'set_policy', perTradeUsd: 3 }, d.ctx);
    assert.equal(lower.held, undefined);
    assert.equal(d.session.policy.perTradeUsd, 3);
    assert.equal(lower.running, true);
    // start on a running Autopilot with nothing raised is not held either.
    assert.equal((await run({ action: 'start' }, d.ctx)).held, undefined);

    // A higher daily limit, or a new market, waits for the yes; no drops it and nothing changes.
    const raise = await run({ action: 'set_policy', dailyUsd: 100, markets: ['SOL', 'BONK'] }, d.ctx);
    assert.equal(raise.held, true);
    assert.match(raise.say, /^That raises Autopilot's limits to up to \$3 a trade and \$100 a day, SOL and BONK, on Meteora or Jupiter/);
    const no = await d.confirm.answer('no');
    assert.equal(no.reply, 'Cancelled. Autopilot is unchanged.');
    assert.equal(d.session.policy.dailyUsd, 20);
    assert.deepEqual(d.session.policy.markets, ['SOL']);
    await run({ action: 'set_policy', dailyUsd: 100 }, d.ctx);
    const yes = await d.confirm.answer('yes');
    assert.equal(yes.ok, true);
    assert.match(yes.reply, /^Done\. Autopilot's limits are now up to \$3 a trade and \$100 a day/);
    assert.equal(d.session.policy.dailyUsd, 100);

    // "stop autopilot": at once.
    const stop = await run({ action: 'stop' }, d.ctx);
    assert.equal(stop.running, false);
    assert.equal(d.session.running(), false);
  } finally { d.done(); }
});

test('limits outside the module\'s caps, and starts with no one to say yes, are refused before anything is held', async () => {
  const d = desk();
  try {
    await assert.rejects(run({ action: 'set_policy', perTradeUsd: 50, dailyUsd: 20 }, d.ctx), /dailyUsd must be at least perTradeUsd/);
    await assert.rejects(run({ action: 'set_policy', perTradeUsd: 5000 }, d.ctx), /invalid tool argument perTradeUsd/);
    await assert.rejects(run({ action: 'set_policy', venues: ['meteora; drop'] }, d.ctx), /venues must be a non-empty list of names/);
    await assert.rejects(run({ action: 'set_policy' }, d.ctx), /set_policy needs at least one limit/);
    assert.equal(d.confirm.pending(), null);
    // The desk's typed chat has no spoken confirm: starting or raising there is refused, not run unconfirmed.
    await assert.rejects(run({ action: 'start' }, { ...d.ctx, confirm: null }), /needs the owner's spoken yes/);
    await assert.rejects(run({ action: 'set_policy', dailyUsd: 50 }, { ...d.ctx, confirm: null }), /needs the owner's spoken yes/);
    assert.equal(d.session.running(), false);
  } finally { d.done(); }
  // A desk without the session Autopilot says so.
  bindAgentDesk({ session: null });
  await assert.rejects(run({ action: 'status' }, d.ctx), /Setup required: the session Autopilot is not running on this desk/);
});
