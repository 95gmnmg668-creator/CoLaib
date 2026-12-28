import test from 'node:test';
import assert from 'node:assert/strict';
import { claimWork } from '../src/claim-work.js';

const pack = (issue, phase, extra) => ({ issue, phase, agents: ['claude'], areas: [`f${issue}`], ...(phase === 'ready' ? {} : { attempt: 1 }), ...extra });
const mine = { issue: 4, agent: 'claude', session: 'one', attempt: 1, state: 'active', sha: 'old' };

// Each read returns the next backlog; the last one repeats.
function run(backlogs, options) {
  const writes = [];
  const read = async () => (backlogs.length > 1 ? backlogs.shift() : backlogs[0]);
  const write = async (current, claim) => { writes.push([current?.sha, claim.state]); return { held: true, claim: { ...claim, sha: 'new' } }; };
  return claimWork({ read, write, issue: 4, session: 'one', maxParallel: 3, ...options }).then((result) => ({ result, writes }));
}
const backlog = (packages, { next = [], claims = [] } = {}) => ({ packages, plan: { next: next.map((issue) => ({ issue })), held: [] }, claims: new Map(claims) });

test('only a package from the plan can be taken, on the claim that plan has seen', async () => {
  const refused = await run([backlog([pack(4, 'ready')])], { action: 'take' });
  assert.deepEqual([refused.result.held, refused.writes], [false, []]);
  const later = backlog([pack(4, 'busy')], { claims: [[4, { ...mine, session: 'two' }]] });
  const taken = await run([backlog([pack(4, 'ready')], { next: [4] }), later], { action: 'take' });
  assert.deepEqual([taken.result.held, taken.writes], [true, [[undefined, 'active']]]);
});

test('a returning session gives its package back when its place was taken', async () => {
  const others = [1, 2, 3].map((n) => pack(n, 'busy'));
  const backlogs = [backlog([pack(4, 'stalled'), ...others], { claims: [[4, mine]] }), backlog([pack(4, 'busy'), ...others])];
  const { result, writes } = await run(backlogs, { action: 'keep' });
  assert.match(result.reason, /already 3/);
  assert.deepEqual(writes, [['old', 'active'], ['new', 'paused']]);
});

test('keeping a busy package costs one write; an open decision stops it without one', async () => {
  const busy = await run([backlog([pack(4, 'busy')], { claims: [[4, mine]] })], { action: 'keep' });
  assert.deepEqual([busy.result.held, busy.writes.length], [true, 1]);
  const stopped = await run([backlog([pack(4, 'decision', { reason: 'a decision is open' })], { claims: [[4, mine]] })], { action: 'keep' });
  assert.deepEqual([stopped.result.reason, stopped.writes.length], ['a decision is open', 0]);
});

test('when a blocked review resumes and its place is gone, only the last package in line steps back', async () => {
  const busy = (issue, priority) => pack(issue, 'busy', { priority });
  const last = [busy(4, 3), busy(1, 1), busy(2, 1), busy(3, 2)];
  const yields = await run([backlog(last, { claims: [[4, mine]] })], { action: 'keep' });
  assert.match(yields.result.reason, /already 3/);
  assert.deepEqual([yields.result.held, yields.writes], [false, [['old', 'paused']]]);
  const first = [busy(4, 1), busy(1, 1), busy(2, 1), busy(3, 2)];
  const stays = await run([backlog(first, { claims: [[4, mine]] })], { action: 'keep' });
  assert.deepEqual([stays.result.held, stays.writes], [true, [['old', 'active']]]);
});

test('when approved areas start to overlap, only the last of the two steps back', async () => {
  const busy = (issue, priority) => pack(issue, 'busy', { priority, areas: ['src'] });
  const last = await run([backlog([busy(4, 2), busy(1, 1)], { claims: [[4, mine]] })], { action: 'keep' });
  assert.match(last.result.reason, /same files as #1/);
  const first = await run([backlog([busy(4, 1), busy(1, 2)], { claims: [[4, mine]] })], { action: 'keep' });
  assert.equal(first.result.held, true);
});

test('a package that the owner gave to another agent is released', async () => {
  const { result, writes } = await run([backlog([pack(4, 'busy', { agents: ['codex'] })], { claims: [[4, mine]] })], { action: 'keep' });
  assert.deepEqual([result, writes], [{ held: false, reason: 'this package is now for codex' }, [['old', 'paused']]]);
});
