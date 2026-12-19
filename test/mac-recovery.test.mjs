import test from 'node:test';
import assert from 'node:assert/strict';
import { MacRecovery } from '../src/core/mac-recovery.mjs';

const id = '11111111-1111-4111-8111-111111111111';
const turnId = '22222222-2222-4222-8222-222222222222';
const newId = '33333333-3333-4333-8333-333333333333';
function fixture({ goal = false } = {}) {
  let clock = 100000;
  const data = {};
  const calls = [];
  const state = { busy: false, settings: 'same-settings', turn: { id: turnId, status: goal ? 'completed' : 'failed',
    startedAt: 102, error: { codexErrorInfo: 'usageLimitExceeded' } }, goal: goal ? {
      objective: 'fixture objective', createdAt: 90, updatedAt: 102, tokensUsed: 20, tokenBudget: 100, status: 'usageLimited',
    } : null, turns: [] };
  const quota = { known: true, ready: true, remainingPercent: 90 };
  const policy = { autoResume: true, allowAutomaticStart: true, priority: 1 };
  const options = { store: { getSetting: (k, fallback) => structuredClone(data[k] ?? fallback),
    setSetting: (k, v) => { data[k] = structuredClone(v); } },
    now: () => clock, text: 'fixture continuation', policy: () => policy,
    settings: () => ({ reservePercent: 10, maxConcurrentResumes: 1 }), permitted: () => true,
    transport: { authority: () => ({ identity: 'fixture-owner' }), profile: () => 'fixture-profile',
      writer: () => 'fixture-window', connect: async () => {}, close: async () => {},
      inspect: async () => structuredClone(state), quota: async () => structuredClone(quota),
      activate: async threadId => { calls.push(['activate', threadId]); state.goal.status = 'active'; return { ...state.goal, threadId }; },
      enqueue: async (...args) => { calls.push(['enqueue', ...args]); return 'queue-ack'; } } };
  const recovery = new MacRecovery(options);
  recovery.probe(); recovery.setEnabled(true); clock = 103000;
  return { recovery, options, state, quota, policy, calls, advance: ms => { clock += ms; },
    tick: () => recovery.tick([{ threadId: id, updatedAt: clock }], quota) };
}
const sends = f => f.calls.filter(c => c[0] === 'enqueue');
test('structured error queues once; ACK stays pending until matching clientId new Turn', async () => {
  const f = fixture(); await f.tick(); await f.tick();
  assert.equal(sends(f).length, 1); assert.equal(f.recovery.status().pending, 1);
  f.state.turns = [{ id: newId, status: 'completed', clientIds: ['unrelated'] }];
  await f.tick(); assert.equal(f.recovery.status().confirmed, 0);
  f.state.turns = [{ id: turnId, status: 'completed', clientIds: [sends(f)[0][2]] }];
  await f.tick(); assert.equal(f.recovery.status().confirmed, 0);
  f.state.turns = [{ id: newId, status: 'completed', clientIds: [sends(f)[0][2]] }];
  await f.tick(); assert.equal(f.recovery.status().confirmed, 1); assert.equal(sends(f).length, 1);
});
test('Goal activation preserves budget then waits ten seconds and rechecks before enqueue', async () => {
  const f = fixture({ goal: true }); await f.tick();
  assert.equal(f.state.goal.tokenBudget, 100); assert.equal(f.state.goal.tokensUsed, 20);
  assert.equal(f.calls[0][0], 'activate'); assert.equal(sends(f).length, 0);
  f.advance(9999); await f.tick(); assert.equal(sends(f).length, 0);
  f.advance(1); await f.tick(); await f.tick(); assert.equal(sends(f).length, 1);
});
test('native Goal progress prevents supplemental enqueue', async () => {
  const f = fixture({ goal: true }); await f.tick();
  f.state.turn = { id: newId, status: 'inProgress' }; f.state.busy = true;
  f.advance(10000); await f.tick(); assert.equal(sends(f).length, 0);
  assert.equal(f.recovery.status().attention, 1);
});
for (const [name, change] of [
  ['non-quota error', f => { f.state.turn.error.codexErrorInfo = 'other'; }],
  ['manual pause', f => { f.policy.manualPaused = true; }],
  ['unknown compatibility', f => { f.options.permitted = () => false; f.recovery.permitted = f.options.permitted; }],
  ['unowned window', f => { f.options.transport.writer = () => { throw Error('no-owner'); }; }],
  ['multiple ambiguous windows', f => { f.options.transport.writer = () => { throw Error('ambiguous-owner'); }; }],
  ['quota reversal at final check', f => { f.options.transport.quota = async () => ({ known: true, ready: false }); }],
]) test(name + ' never sends', async () => {
  const f = fixture(); change(f); await f.tick(); assert.equal(sends(f).length, 0);
});
test('lost enqueue receipt is durable uncertain and restart never reissues', async () => {
  const f = fixture();
  f.options.transport.enqueue = async (...args) => { f.calls.push(['enqueue', ...args]); throw Error('receipt-lost'); };
  await f.tick(); assert.equal(f.recovery.status().attention, 1);
  const restarted = new MacRecovery(f.options); restarted.probe(); restarted.setEnabled(true);
  await restarted.tick([{ threadId: id, updatedAt: 103000 }], f.quota);
  assert.equal(sends(f).length, 1); assert.equal(restarted.status().attention, 1);
});
test('overlapping scans cannot enqueue twice', async () => {
  const f = fixture(); await Promise.all([f.tick(), f.tick(), f.tick()]);
  assert.equal(sends(f).length, 1);
});
test('manual pause arriving during final quota read prevents write', async () => {
  const f = fixture();
  f.options.transport.quota = async () => { f.policy.manualPaused = true; return f.quota; };
  await f.tick(); assert.equal(sends(f).length, 0);
});
test('Goal budget changed by activation is uncertain, never enqueued', async () => {
  const f = fixture({ goal: true });
  f.options.transport.activate = async threadId => {
    f.state.goal.status = 'active'; f.state.goal.tokenBudget = 200;
    return { ...f.state.goal, threadId };
  };
  await f.tick(); f.advance(10000); await f.tick();
  assert.equal(sends(f).length, 0); assert.equal(f.recovery.status().attention, 1);
});
test('acknowledged pending enqueue occupies the only concurrency slot', async () => {
  const f = fixture(); const other = '44444444-4444-4444-8444-444444444444';
  await f.recovery.tick([{ threadId: id, updatedAt: 103000 }, { threadId: other, updatedAt: 103000 }], f.quota);
  assert.equal(sends(f).length, 1);
  await f.recovery.tick([{ threadId: other, updatedAt: 103000 }], f.quota);
  assert.equal(sends(f).length, 1); assert.equal(f.recovery.status().waiting, 1);
});
test('ACK without observed new Turn ages to uncertain, not confirmed or retried', async () => {
  const f = fixture(); await f.tick(); f.advance(60001); await f.tick();
  assert.equal(f.recovery.status().attention, 1); assert.equal(f.recovery.status().confirmed, 0);
  assert.equal(sends(f).length, 1);
});

test('temporary interrupted projection without completedAt keeps its slot until an actual end', async()=>{
 const f=fixture();await f.tick();
 const ack={id:newId,status:'interrupted',completedAt:null,clientIds:[sends(f)[0][2]]};
 f.state.turns=[ack];await f.tick();
 const entry=Object.values(f.recovery.entries)[0];
 assert.equal(entry.phase,'running');
 assert.equal(entry.outcome,'awaiting-terminal');
 ack.status='completed';ack.completedAt=106;await f.tick();
 assert.equal(entry.phase,'confirmed');assert.equal(entry.outcome,'completed');
 assert.equal(sends(f).length,1);
});

test('a goal paused and reactivated by the user is not the original activation',async()=>{
 const f=fixture({goal:true});await f.tick(); f.advance(11000);f.state.goal.updatedAt+=5;
 await f.tick();assert.equal(sends(f).length,0);
});

test('consecutive fresh quota failures obey the per-thread retry budget',async()=>{
 const f=fixture();f.policy.maxRetries=1;f.policy.cooldownSeconds=0;
 await f.tick();
 f.state.turns=[{id:newId,status:'failed',completedAt:108,clientIds:[sends(f)[0][2]]}];
 f.state.turn.id=newId;f.state.turn.startedAt=107;f.advance(9000);await f.tick();
 assert.equal(sends(f).length,1);assert.equal(f.recovery.status().attention,1);
});
