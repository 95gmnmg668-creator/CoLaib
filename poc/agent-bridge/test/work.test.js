import test from 'node:test';
import assert from 'node:assert/strict';
import { approvalState, areasOverlap, claimConflict, parseWork, planWork, readWork, renderApproval, stopReason, workDigest, workState } from '../src/work.js';
import { GitHub } from '../src/github.js';
import { comment, fakeFetch, SHA_NEW } from './fake-github.js';

const now = new Date('2026-12-28T18:00:00Z');
const ago = (minutes) => new Date(now.getTime() - minutes * 60_000).toISOString();
const issue = (number, data = {}, extra = {}) => ({
  number, title: `Package ${number}`, state: 'open', labels: [], author_association: 'OWNER',
  html_url: `https://github.com/example/demo/issues/${number}`,
  body: `Do it.\n<!-- colaib-work:v1 ${JSON.stringify(data)} -->`, ...extra,
});
const approve = (item, login) => comment(1, renderApproval(item, 'test'), ago(300), login);
const claim = (extra = {}) => ({ agent: 'claude', session: 's1', attempt: 1, state: 'active', at: ago(10), ...extra });

function state(item, facts = {}) {
  const work = parseWork(item);
  return workState(work, {
    issue: item, comments: [approve(item)], doneIssues: new Set(), packages: new Map([[item.number, work]]), ...facts,
  }, { now });
}

test('an ordinary issue is no work package, a broken marker is reported', () => {
  assert.equal(parseWork(issue(1, {}, { body: 'Just text' })), null);
  assert.match(parseWork(issue(1, {}, { body: '<!-- colaib-work:v1 {oops} -->' })).errors[0], /invalid JSON/);
  assert.equal(parseWork(issue(1, { priority: 9, agents: ['other'], needs: ['x'], areas: ['..'] })).errors.length, 4);
  assert.equal(state(issue(1, { priority: 9 })).phase, 'invalid');
});

test('nothing starts without an approval by someone with a role', () => {
  const item = issue(1);
  assert.equal(state(item).phase, 'ready');
  assert.equal(state(item, { comments: [] }).phase, 'proposed');
  assert.equal(state(item, { comments: [approve(item, 'stranger')] }).phase, 'proposed');
});

test('a package that changes after the approval has to be approved again', () => {
  const changed = issue(1, {}, { title: 'Something bigger' });
  assert.equal(approvalState(workDigest(changed), [approve(issue(1))]), 'changed');
  assert.equal(state(changed, { comments: [approve(issue(1))], claim: claim() }).phase, 'proposed');
});

test('an approval names its source and cannot break out of its marker', () => {
  assert.throws(() => renderApproval(issue(1), ' '), /source/);
  const body = renderApproval(issue(1), 'chat --> <!-- colaib-work:v1 {} -->');
  assert.equal(approvalState(workDigest(issue(1)), [comment(1, body, ago(1))]), 'approved');
  assert.equal(parseWork({ ...issue(1), body }), null);
});

test('dependencies, decisions and circles hold a package back', () => {
  const item = issue(2, { needs: [1] });
  assert.deepEqual([state(item).phase, state(item).reason], ['waiting', 'needs #1']);
  assert.equal(state(item, { doneIssues: new Set([1]) }).phase, 'ready');
  assert.equal(state(issue(2, {}, { labels: [{ name: 'besluit-nodig' }] })).phase, 'decision');
  const packages = new Map([[1, { needs: [2] }], [2, { needs: [1] }]]);
  assert.equal(state(item, { packages }).phase, 'invalid');
});

test('silence of the builder makes a package resumable, silence while Codex works does not', () => {
  const item = issue(1);
  const old = claim({ at: ago(300) });
  assert.equal(state(item, { claim: claim() }).phase, 'busy');
  assert.equal(state(item, { claim: old }).phase, 'stalled');
  assert.equal(state(item, { claim: old, branchAt: ago(20) }).phase, 'busy');
  assert.equal(state(item, { claim: old, cycle: { phase: 'review', waitingOn: 'codex' } }).phase, 'busy');
  assert.equal(state(item, { claim: old, cycle: { phase: 'repair', waitingOn: 'claude' } }).phase, 'stalled');
  assert.equal(state(item, { claim: old, cycle: { phase: 'blocked', waitingOn: 'codex' } }).phase, 'paused');
});

test('an announced pause waits for its reset time', () => {
  const paused = (resetAt) => state(issue(1), { claim: claim({ state: 'paused', reason: 'usage_limit', resetAt }) }).phase;
  assert.equal(paused(ago(-60)), 'paused');
  assert.equal(paused(ago(1)), 'stalled');
  assert.equal(paused(undefined), 'stalled');
});

test('after three stops the owner is asked instead of trying forever', () => {
  const result = state(issue(1), { claim: claim({ attempt: 3, at: ago(300) }) });
  assert.deepEqual([result.phase, result.waitingOn], ['stuck', 'owner']);
});

test('areas overlap by path, and no areas means everything', () => {
  assert.equal(areasOverlap(['src/'], ['./src/a.js']), true);
  assert.equal(areasOverlap(['src/a'], ['src/ab']), false);
  assert.equal(areasOverlap([], ['src/a']), true);
  for (const root of ['.', './', '/', 'src/..']) assert.equal(areasOverlap([root], ['src/a.js']), true, root);
  assert.equal(areasOverlap(['src/../shared'], ['shared/x']), true);
  assert.equal(areasOverlap(['src//a/./b'], ['src/a']), true);
  for (const area of ['..', '../other', 'src/../../x', 'src/*', 'src\\a', ' ']) assert.equal(parseWork(issue(1, { areas: [area] })).errors.length, 1, area);
  for (const area of ['.', '/', 'src/..', '..a/b']) assert.deepEqual(parseWork(issue(1, { areas: [area] })).errors, [], area);
});

const s = (number, phase, extra = {}) => ({ issue: number, title: 't', url: 'u', phase, priority: 3, agents: ['claude'], areas: [`f${number}`], ...extra });
const chosen = (states, options) => planWork(states, { agent: 'claude', ...options }).next.map((n) => [n.issue, n.action]);

test('resuming goes first, then priority; other agents and other phases are skipped', () => {
  assert.deepEqual(chosen([s(1, 'ready'), s(2, 'ready', { priority: 1 }), s(3, 'stalled', { attempt: 1 }), s(4, 'ready', { agents: ['codex'] }), s(5, 'proposed')]),
    [[3, 'resume'], [2, 'start'], [1, 'start']]);
});

test('packages that touch the same files do not run together', () => {
  const plan = planWork([s(1, 'ready', { areas: ['src'] }), s(2, 'ready', { areas: ['src/x'] })], { agent: 'claude' });
  assert.deepEqual([plan.next.length, plan.held[0].reason], [1, 'touches the same files as #1']);
  assert.deepEqual(chosen([s(1, 'stuck', { attempt: 3, areas: ['src'] }), s(2, 'ready', { areas: ['src/x'] })]), []);
});

test('the number of packages at the same time is limited; a stuck one takes no place', () => {
  const busy = [s(1, 'busy', { attempt: 1 }), s(2, 'busy', { attempt: 1 })];
  assert.equal(chosen([...busy, s(3, 'ready'), s(4, 'ready')]).length, 1);
  assert.equal(chosen([...busy, s(5, 'stuck', { attempt: 3 }), s(3, 'ready')]).length, 1);
});

test('two sessions that stepped back for each other do not wait forever', () => {
  const both = [1, 2].map((n) => s(n, 'stalled', { attempt: 1, areas: ['src'] }));
  assert.deepEqual(chosen(both), [[1, 'resume']]);
});

// No pull requests and no CI runs, however the cycle rules ask for them.
const withoutPulls = (fetchImpl) => async (url, init) => {
  if (/\/pulls\?/.test(url)) return fakeFetch({ [`GET ${url.replace('https://api.github.com', '')}`]: [] })(url, init);
  return fetchImpl(url, init);
};

function backlogRoutes(items, extra = {}) {
  const base = '/repos/example/demo';
  return {
    [`GET ${base}/issues?state=all&per_page=100`]: items,
    [`GET ${base}/git/matching-refs/heads/vakantie/claim-?per_page=100`]: [],
    ...Object.fromEntries(items.map((i) => [`GET ${base}/issues/${i.number}/comments?per_page=100`, [approve(i)]])),
    ...extra,
  };
}

test('the backlog is read from GitHub; finished work releases what waited for it', async () => {
  const items = [
    issue(1, {}, { state: 'closed', state_reason: 'completed' }),
    issue(2, { needs: [1], areas: ['a'] }),
    issue(3, {}, { state: 'closed', state_reason: 'not_planned' }),
    issue(4, {}, { author_association: 'NONE' }),
    issue(5, { needs: [2] }),
  ];
  const result = await readWork(new GitHub({ fetchImpl: withoutPulls(fakeFetch(backlogRoutes(items))) }), { repo: 'example/demo', now });
  assert.deepEqual(result.packages.map((p) => [p.issue, p.phase]), [[1, 'done'], [2, 'ready'], [5, 'waiting']]);
  assert.deepEqual(result.plan.next.map((n) => n.branch), ['vakantie/werk-2']);
});

test('a claimed package without a work branch yet is busy; an unreadable claim stops everything', async () => {
  const base = '/repos/example/demo';
  const routes = (message) => backlogRoutes([issue(2)], {
    [`GET ${base}/git/matching-refs/heads/vakantie/claim-?per_page=100`]: [
      { ref: 'refs/heads/vakantie/claim-2', object: { sha: SHA_NEW } }, { ref: 'refs/heads/vakantie/claim-test', object: { sha: SHA_NEW } },
    ],
    [`GET ${base}/git/commits/${SHA_NEW}`]: { sha: SHA_NEW, message, committer: { date: ago(5) } },
  });
  const read = (message) => readWork(new GitHub({ fetchImpl: withoutPulls(fakeFetch(routes(message))) }), { repo: 'example/demo', now });
  const good = await read(JSON.stringify({ issue: 2, agent: 'claude', session: 's1', attempt: 1, state: 'active' }));
  assert.equal(good.packages[0].phase, 'busy');
  assert.deepEqual(good.plan.next, []);
  await assert.rejects(read('something else'), /claim of #2 is unreadable/);
});

test('the plan comes with the claims it was based on, so a claim made later is never taken over', async () => {
  let reads = 0;
  const path = 'GET /repos/example/demo/git/matching-refs/heads/vakantie/claim-?per_page=100';
  const routes = backlogRoutes([issue(2)], { [path]: () => { reads += 1; return []; } });
  const result = await readWork(new GitHub({ fetchImpl: withoutPulls(fakeFetch(routes)) }), { repo: 'example/demo', now });
  assert.equal(result.plan.next[0].issue, 2);
  assert.equal(result.claims.get(2), undefined);
  assert.equal(reads, 1);
});

test('a merge without a gate is the decision of the owner and does not hold up other work', () => {
  const result = state(issue(1), { claim: claim(), cycle: { phase: 'ready', waitingOn: 'owner' } });
  assert.deepEqual([result.phase, result.waitingOn, result.reason], ['decision', 'owner', 'ready to merge']);
  assert.equal(result.fromCycle, true);
  const question = state(issue(1, {}, { labels: [{ name: 'besluit-nodig' }] }), { claim: claim(), cycle: { phase: 'ready', waitingOn: 'owner' } });
  assert.deepEqual([question.phase, question.fromCycle], ['decision', undefined]);
  assert.equal(state(issue(1), { claim: claim(), cycle: { phase: 'ready', waitingOn: 'gate' } }).phase, 'busy');
});

test('the holder stops when the approval no longer fits or a decision is open', () => {
  const item = issue(1, {}, { title: 'Changed' });
  assert.match(stopReason(state(item, { comments: [approve(issue(1))], claim: claim() })), /changed after the approval/);
  assert.match(stopReason(state(issue(1, {}, { labels: [{ name: 'besluit-nodig' }] }), { claim: claim() })), /decision/);
  assert.equal(stopReason(state(issue(1), { claim: claim() })), null);
  assert.match(stopReason(undefined), /not in the backlog/);
});

test('after a claim, one package too many or one on the same files steps back', () => {
  const busy = (n, extra) => s(n, 'busy', { attempt: 1, ...extra });
  assert.equal(claimConflict([busy(1), busy(2), busy(3)], 3), null);
  assert.match(claimConflict([busy(1), busy(2), busy(3), busy(4)], 4), /already 3/);
  assert.match(claimConflict([busy(1, { areas: ['src'] }), busy(2, { areas: ['src/a'] })], 2), /same files as #1/);
  assert.equal(claimConflict([s(1, 'stalled', { attempt: 1, areas: ['src'] }), busy(2, { areas: ['src'] })], 2), null);
});

test('a cancelled package stops, also when its pull request is still open', async () => {
  const base = '/repos/example/demo';
  const closed = issue(2, {}, { state: 'closed', state_reason: 'not_planned' });
  const pr = {
    number: 7, title: 't', state: 'open', draft: true, html_url: 'u', created_at: ago(60), updated_at: ago(1), merged_at: null, labels: [],
    head: { sha: SHA_NEW, ref: 'vakantie/werk-2', repo: { id: 1, full_name: 'example/demo' } },
  };
  const backlog = fakeFetch(backlogRoutes([closed], {
    [`GET ${base}/git/matching-refs/heads/vakantie/claim-?per_page=100`]: [{ ref: 'refs/heads/vakantie/claim-2', object: { sha: SHA_NEW } }],
    [`GET ${base}/git/commits/${SHA_NEW}`]: {
      sha: SHA_NEW, message: JSON.stringify({ issue: 2, agent: 'claude', session: 's1', attempt: 1, state: 'active' }), committer: { date: ago(5) },
    },
  }));
  const fetchImpl = async (url, init) => {
    const path = url.replace('https://api.github.com', '');
    const data = /\/pulls\?state=(open|all)/.test(path) ? [pr]
      : /\/actions\//.test(path) ? { workflow_runs: [] }
        : /\/pulls|\/issues\/7\//.test(path) ? [] : undefined;
    return data ? fakeFetch({ [`GET ${path}`]: data })(url, init) : backlog(url, init);
  };
  const result = await readWork(new GitHub({ fetchImpl }), { repo: 'example/demo', now });
  assert.equal(result.cycles.length, 1);
  assert.deepEqual(result.packages, []);
  assert.match(stopReason(result.packages.find((p) => p.issue === 2)), /not in the backlog/);
});

// Package 2 was merged weeks ago and package 3 needs it.
// `nowOnMain` holds the runs of main today; without it the merge was the last one.
async function weeksAfterMerge(mainRuns, extra = {}, ciWorkflow = undefined, nowOnMain = mainRuns) {
  const base = '/repos/example/demo';
  const pr = {
    number: 7, title: 't', state: 'closed', html_url: 'u', created_at: ago(30000), updated_at: ago(29000), merged_at: ago(29000), merge_commit_sha: SHA_NEW, labels: [],
    head: { sha: SHA_NEW, ref: 'vakantie/werk-2', repo: { id: 1, full_name: 'example/demo' } },
  };
  const backlog = fakeFetch(backlogRoutes([issue(2, {}, extra), issue(3, { needs: [2] })], {
    [`GET ${base}/git/matching-refs/heads/vakantie/claim-?per_page=100`]: [{ ref: 'refs/heads/vakantie/claim-2', object: { sha: SHA_NEW } }],
    [`GET ${base}/git/commits/${SHA_NEW}`]: {
      sha: SHA_NEW, message: JSON.stringify({ issue: 2, agent: 'claude', session: 's1', attempt: 1, state: 'active' }), committer: { date: ago(30000) },
    },
  }));
  const fetchImpl = async (url, init) => {
    const path = url.replace('https://api.github.com', '');
    if (/\/pulls\?state=(all|closed)/.test(path)) return fakeFetch({ [`GET ${path}`]: [pr] })(url, init);
    if (/\/pulls\?/.test(path)) return fakeFetch({ [`GET ${path}`]: [] })(url, init);
    if (path === base) return fakeFetch({ [`GET ${path}`]: { default_branch: 'main' } })(url, init);
    if (/\/actions\/workflows\?/.test(path)) return fakeFetch({ [`GET ${path}`]: { workflows: [{ id: 1, name: 'Full', path: '.github/workflows/full.yml', state: 'active' }] } })(url, init);
    if (/\/actions\//.test(path)) return fakeFetch({ [`GET ${path}`]: { workflow_runs: /branch=main/.test(path) ? nowOnMain : mainRuns } })(url, init);
    return backlog(url, init);
  };
  return readWork(new GitHub({ fetchImpl }), { repo: 'example/demo', now, ciWorkflow });
}
const mainRun = (conclusion) => ({
  id: 1, workflow_id: 1, head_sha: SHA_NEW, event: 'push', status: 'completed', conclusion, created_at: ago(28999), html_url: 'run',
});

test('work that was merged weeks ago stays finished, also when its issue is still open', async () => {
  for (const runs of [[], [mainRun('success')]]) {
    const result = await weeksAfterMerge(runs);
    assert.equal(result.cycles.length, 0);
    assert.deepEqual(result.packages.map((p) => [p.issue, p.phase]), [[2, 'done'], [3, 'ready']]);
    assert.deepEqual(result.plan.next.map((n) => n.issue), [3]);
  }
});

test('a merge that broke main stays stuck, however old it is', async () => {
  for (const ciWorkflow of [undefined, 'full.yml']) {
    for (const extra of [{}, { state: 'closed', state_reason: 'completed' }]) {
      const result = await weeksAfterMerge([mainRun('failure')], extra, ciWorkflow);
      assert.deepEqual(result.packages.map((p) => [p.issue, p.phase]), [[2, 'stuck'], [3, 'waiting']]);
      assert.deepEqual(result.plan.next, []);
    }
  }
  const dropped = await weeksAfterMerge([mainRun('failure')], { state: 'closed', state_reason: 'not_planned' });
  assert.deepEqual(dropped.packages.map((p) => [p.issue, p.phase]), [[3, 'waiting']]);
});

test('a merge that broke main is finished once main is green again, and releases what needs it', async () => {
  const red = mainRun('failure');
  for (const ciWorkflow of [undefined, 'full.yml']) {
    const result = await weeksAfterMerge([red], {}, ciWorkflow, [{ ...mainRun('success'), id: 2 }, red]);
    assert.deepEqual(result.packages.map((p) => [p.issue, p.phase]), [[2, 'done'], [3, 'ready']]);
    assert.deepEqual(result.plan.next.map((n) => n.issue), [3]);
  }
  // Only cancelled runs say nothing about main.
  const unknown = await weeksAfterMerge([red], {}, undefined, Array.from({ length: 100 }, () => mainRun('cancelled')));
  assert.equal(unknown.packages[0].phase, 'stuck');
});

test('a prerequisite added to a claimed package stops its holder and may use the same files', () => {
  const item = issue(2, { needs: [9], areas: ['src'] });
  for (const at of [ago(10), ago(500)]) {
    const stopped = state(item, { claim: claim({ at }) });
    assert.equal(stopped.phase, 'waiting');
    assert.equal(stopReason(stopped), 'needs #9');
  }
  assert.equal(state(item, { claim: claim(), doneIssues: new Set([9]) }).phase, 'busy');
  assert.equal(state(item, { claim: claim(), cycle: { phase: 'ready', waitingOn: 'owner' } }).phase, 'waiting');

  const held = state(item, { claim: claim() });
  const between = state(issue(9, { needs: [8], areas: ['docs'] }));
  const first = state(issue(8, { areas: ['src/a'] }));
  const other = state(issue(7, { areas: ['src/b'] }));
  const plan = planWork([held, between, first, other], { agent: 'claude' });
  assert.deepEqual(plan.next.map((n) => n.issue), [8]);
  assert.deepEqual(plan.held.map((h) => h.issue), [7]);
  assert.equal(claimConflict([held, between, { ...first, phase: 'busy', attempt: 1 }], 8), null);
});
