import test from 'node:test';
import assert from 'node:assert/strict';
import { combineRuns, cycleStep, readCycles, repairRounds, reviewDispatchId, repaired } from '../src/cycle.js';
import { GitHub } from '../src/github.js';
import { codexState, comment, fakeFetch, pull, SHA_NEW, SHA_OLD } from './fake-github.js';

const CODEX = 'chatgpt-codex-connector[bot]';
const at = (minute) => new Date(Date.UTC(2026, 11, 28, 17, minute)).toISOString();
const now = new Date(at(5));
const request = (sha, minute, login) =>
  comment(minute, `@codex review\n<!-- colaib-dispatch:${reviewDispatchId(7, sha)} -->`, at(minute), login);
const state = (sha, minute, options) => comment(100 + minute, codexState(sha, options), at(minute), CODEX);
const findings = (sha) => ({ user: { login: CODEX }, commit_id: sha, body: '<!-- codex-review-turn:ab12:findings -->' });
const run = (sha, conclusion, minute = 4) => ({
  head_sha: sha, conclusion, status: conclusion ? 'completed' : 'in_progress', created_at: at(minute), html_url: 'https://github.com/run',
});
const reviewed = [request(SHA_NEW, 1), state(SHA_NEW, 2)];
const step = (input, options) => cycleStep({ pr: pull(7, SHA_NEW), ...input }, { now, ...options });

test('a new pull request needs one review request for its exact head', () => {
  const result = step({});
  assert.equal(result.phase, 'review_needed');
  assert.equal(result.waitingOn, 'claude');
  assert.equal(result.dispatchId, `review-7-${'b'.repeat(12)}`);
});

test('after the request nobody has to act, so a second session does not ask again', () => {
  const result = step({ comments: [request(SHA_NEW, 1)] });
  assert.equal(result.phase, 'review');
  assert.equal(result.waitingOn, 'codex');
  assert.equal(result.action, undefined);
});

test('a marker from an outsider does not hold back the real request', () => {
  const outsider = comment(1, `<!-- colaib-dispatch:${reviewDispatchId(7, SHA_NEW)} -->`, at(1), 'stranger');
  assert.equal(step({ comments: [outsider] }).action, 'request_review');
});

test('a review request from an outsider changes nothing', () => {
  const outsider = comment(50, '@codex review', at(3), 'stranger');
  assert.equal(step({ comments: [outsider] }).action, 'request_review');
  assert.equal(step({ comments: [...reviewed, outsider] }).action, 'start_ci');
});

test('a request that is still pending for an older head does not cover the new one', () => {
  const result = step({ comments: [request(SHA_OLD, 1)] });
  assert.equal(result.action, 'request_review');
  assert.equal(result.dispatchId, reviewDispatchId(7, SHA_NEW));
});

test('findings wake Claude, a new head goes back to Codex', () => {
  const comments = [request(SHA_NEW, 1), state(SHA_NEW, 2, { findings: true, unresolved: true })];
  const repair = step({ comments, reviews: [findings(SHA_NEW)] });
  assert.deepEqual([repair.phase, repair.waitingOn, repair.repairs], ['repair', 'claude', 1]);

  const old = [request(SHA_OLD, 1), state(SHA_OLD, 2, { findings: true, unresolved: true })];
  const next = step({ comments: old, reviews: [findings(SHA_OLD)] });
  assert.equal(next.action, 'request_review');
});

test('unknown findings never count as approval', () => {
  const comments = [request(SHA_NEW, 1), state(SHA_NEW, 2, { unresolved: null })];
  assert.equal(step({ comments }).phase, 'repair');
});

test('the full CI starts only after a clean review of the current head', () => {
  assert.equal(step({ comments: reviewed }).action, 'start_ci');
  assert.equal(step({ comments: reviewed, runs: [run(SHA_OLD, 'success')] }).action, 'start_ci');
  assert.equal(step({ comments: reviewed, runs: [run(SHA_NEW, null)] }).phase, 'ci');
});

test('a red CI goes back to the developer, a green one is ready to merge', () => {
  assert.equal(step({ comments: reviewed, runs: [run(SHA_NEW, 'failure')] }).phase, 'repair');
  const ready = step({ comments: reviewed, runs: [run(SHA_NEW, 'failure', 3), run(SHA_NEW, 'success', 4)] });
  assert.deepEqual([ready.phase, ready.waitingOn, ready.action], ['ready', 'owner', 'merge']);
  assert.equal(step({ comments: reviewed, runs: [run(SHA_NEW, 'success')] }, { mergedBy: 'gate' }).waitingOn, 'gate');
});

const finding = (sha, title, path = 'a.js') => ({
  user: { login: CODEX }, path, original_commit_id: sha,
  body: `**<sub>![P2 Badge](https://img.shields.io/badge/P2)</sub>  ${title}**\n\nText\n<!-- codex-code-review-finding:v1 -->`,
});
const sha = (digit) => String(digit).repeat(40);

test('the same fault is repaired twice at most, then the owner decides', () => {
  const comments = [request(SHA_NEW, 1), state(SHA_NEW, 2, { findings: true, unresolved: true })];
  const twice = [finding(sha(1), 'Off by one'), finding(SHA_NEW, 'Off by one')];
  assert.equal(step({ comments, findings: twice }).phase, 'repair');
  const again = step({ comments, findings: [...twice, finding(sha(2), 'Off by one')] });
  assert.deepEqual([again.phase, again.waitingOn, again.action], ['stuck', 'owner', undefined]);
  const red = [run(sha(1), 'failure'), run(sha(2), 'failure'), run(SHA_NEW, 'failure')];
  assert.equal(step({ comments: reviewed, runs: red }).phase, 'stuck');
});

test('different faults may continue, up to a total limit', () => {
  const comments = [request(SHA_NEW, 1), state(SHA_NEW, 2, { findings: true, unresolved: true })];
  const different = (count) => Array.from({ length: count }, (_, i) => finding(sha(i), `Fault ${i}`));
  assert.equal(step({ comments, findings: different(5) }).phase, 'repair');
  assert.equal(step({ comments, findings: different(6) }).phase, 'stuck');
});

test('a fault that was fixed earlier does not use up the attempts of a new one', () => {
  const comments = [request(SHA_NEW, 1), state(SHA_NEW, 2, { findings: true, unresolved: true })];
  const red = [run(sha(1), 'failure'), run(sha(2), 'failure'), run(sha(3), 'failure')];
  const fresh = [finding(SHA_NEW, 'New fault')];
  assert.equal(step({ comments, findings: fresh, runs: [...red, run(SHA_NEW, 'success')] }).phase, 'repair');
  const rerun = [run(sha(1), 'failure'), run(sha(2), 'failure'), run(SHA_NEW, 'failure', 2), run(SHA_NEW, 'success', 3)];
  assert.equal(step({ comments, findings: fresh, runs: rerun }).phase, 'repair');
  const fixed = [1, 2, 3].map((digit) => finding(sha(digit), 'Fixed fault'));
  assert.equal(step({ comments, findings: [...fixed, ...fresh] }).phase, 'repair');
});

test('a red CI that became green on the same head still counts as a round', () => {
  const comments = [request(SHA_NEW, 1), state(SHA_NEW, 2, { findings: true, unresolved: true })];
  const recovered = (count) => Array.from({ length: count }, (_, i) => [
    { ...run(sha(i), 'failure', 2), workflow_id: 1 }, { ...run(sha(i), 'success', 3), workflow_id: 1 },
  ]).flat();
  const last = { ...run(SHA_NEW, 'success'), workflow_id: 1 };
  const result = (count) => step({ comments, reviews: [findings(SHA_NEW)], runs: [...recovered(count), last] }, { ciStartsItself: true });
  assert.deepEqual([result(4).phase, result(4).repairs], ['repair', 5]);
  assert.deepEqual([result(5).phase, result(5).repairs], ['stuck', 6]);
});

test('a CI that starts by itself has to be green before the review request', () => {
  const next = (conclusion) => step({ runs: [run(SHA_NEW, conclusion)] }, { ciStartsItself: true });
  assert.deepEqual([next('failure').phase, next('failure').action], ['repair', 'repair']);
  assert.equal(next(null).phase, 'ci');
  assert.equal(next('success').action, 'request_review');
  assert.equal(step({ runs: [run(SHA_NEW, 'failure')] }).action, 'request_review', 'a CI after the review does not come first');
});

test('a cancelled CI is not a fault: nothing is repaired and no round is counted', () => {
  for (const ciStartsItself of [true, false]) {
    const result = step({ comments: reviewed, runs: [run(sha(1), 'cancelled'), run(SHA_NEW, 'cancelled')] }, { ciStartsItself });
    assert.deepEqual([result.phase, result.waitingOn, result.action, result.repairs], ['stuck', 'owner', undefined, 0]);
  }
  assert.equal(step({ runs: [run(SHA_NEW, 'cancelled')] }, { ciStartsItself: true }).phase, 'stuck');
  const afterPush = step({ comments: reviewed, runs: [run(sha(1), 'cancelled'), run(SHA_NEW, 'success')] });
  assert.deepEqual([afterPush.phase, afterPush.repairs], ['ready', 0]);
});

test('every CI outcome that asks for a repair counts as a round', () => {
  for (const conclusion of ['failure', 'timed_out', 'startup_failure', 'action_required']) {
    const result = step({ comments: reviewed, runs: [run(SHA_NEW, conclusion)] });
    assert.deepEqual([result.phase, result.repairs], ['repair', 1], conclusion);
  }
});

test('findings and a red CI on one head are one round', () => {
  const rounds = repairRounds({
    reviews: [findings(SHA_NEW)], findings: [finding(SHA_NEW, 'One'), finding(SHA_NEW, 'Two')], runs: [run(SHA_NEW, 'failure')],
  }, SHA_NEW);
  assert.deepEqual(rounds, { total: 1, sameFault: 1 });
});

test('silence is not progress: a review that does not start or finish becomes visible', () => {
  const later = { now: new Date(at(30)) };
  assert.equal(step({ comments: [request(SHA_NEW, 1)] }, later).phase, 'stuck');
  const running = [request(SHA_NEW, 1), state(SHA_NEW, 2, { status: 'running', unresolved: null })];
  assert.equal(step({ comments: running }, later).phase, 'review');
  assert.equal(step({ comments: running }, { now: new Date(at(120)) }).phase, 'stuck');
});

test('a usage limit blocks the cycle without a new request', () => {
  const limit = comment(9, 'You have reached your Codex usage limits for code reviews.', at(2), CODEX);
  const result = step({ comments: [request(SHA_NEW, 1), limit] });
  assert.deepEqual([result.phase, result.action], ['blocked', undefined]);
});

test('a merge is only done when the CI on the merge commit is green', () => {
  const pr = { ...pull(7, SHA_NEW), state: 'closed', merged_at: at(4), merge_commit_sha: 'c'.repeat(40) };
  const main = (conclusion) => cycleStep({ pr, mainRuns: [run('c'.repeat(40), conclusion)] }, { now }).phase;
  assert.equal(cycleStep({ pr }, { now }).phase, 'merged');
  assert.equal(main(null), 'main_ci');
  assert.equal(main('success'), 'done');
  assert.equal(main('failure'), 'stuck');
  assert.equal(main('cancelled'), 'merged');
});

test('a gate that does not merge becomes visible', () => {
  const runs = [{ ...run(SHA_NEW, 'success'), updated_at: at(4) }];
  const phase = (minute) => step({ comments: reviewed, runs }, { mergedBy: 'gate', now: new Date(at(minute)) }).phase;
  assert.equal(phase(5), 'ready');
  assert.equal(phase(20), 'stuck');
});

test('the gate gets its time from the last thing that became ready, also when that is the review', () => {
  const runs = [{ ...run(SHA_NEW, 'success', 4), updated_at: at(5) }];
  const comments = [request(SHA_NEW, 6), state(SHA_NEW, 20)];
  const phase = (minute) => step({ comments, runs }, { mergedBy: 'gate', ciStartsItself: true, now: new Date(at(minute)) }).phase;
  assert.equal(phase(21), 'ready');
  assert.equal(phase(31), 'stuck');
});

test('the gate gets its time from the slowest workflow', () => {
  const done = (workflow, minute) => ({ ...run(SHA_NEW, 'success', 0), workflow_id: workflow, updated_at: at(minute) });
  const comments = [request(SHA_NEW, 1), state(SHA_NEW, 2)];
  for (const runs of [[done(1, 1), done(2, 20)], [done(2, 20), done(1, 1)]]) {
    const phase = (minute) => step({ comments, runs }, { mergedBy: 'gate', ciStartsItself: true, now: new Date(at(minute)) }).phase;
    assert.equal(phase(21), 'ready');
    assert.equal(phase(31), 'stuck');
  }
});

test('without one deciding workflow, the newest run of every workflow has to be green', () => {
  const of = (workflow, conclusion, minute) => ({ ...run(SHA_NEW, conclusion, minute), workflow_id: workflow });
  const outcome = (...runs) => step({ comments: reviewed, runs: combineRuns(runs) }, { ciStartsItself: true }).phase;
  assert.equal(outcome(of(1, 'success'), of(2, 'success')), 'ready');
  assert.equal(outcome(of(1, 'success'), of(2, 'failure')), 'repair');
  assert.equal(outcome(of(1, 'success'), of(2, null)), 'ci');
  const [worst] = combineRuns([of(1, 'cancelled'), of(2, 'failure')]);
  assert.equal(worst.conclusion, 'failure');
  assert.equal(outcome(of(1, 'failure', 2), of(1, 'success', 3)), 'ready');
  const none = step({ comments: reviewed }, { ciStartsItself: true });
  assert.deepEqual([none.phase, none.reason], ['ready', 'no CI ran for this change']);
});

const base = '/repos/example/demo';
const lists = (open) => ({
  [`GET ${base}/pulls?state=open&per_page=100`]: open,
  [`GET ${base}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=1`]: [],
});
const details = (number, comments = []) => ({
  [`GET ${base}/issues/${number}/comments?per_page=100`]: comments,
  [`GET ${base}/pulls/${number}/reviews?per_page=100`]: [],
  [`GET ${base}/pulls/${number}/comments?per_page=100`]: [],
});

test('several pull requests are followed next to each other', async () => {
  const other = { ...pull(8, SHA_OLD), head: { sha: SHA_OLD, ref: 'eight' } };
  const seven = { ...pull(7, SHA_NEW), head: { sha: SHA_NEW, ref: 'claude/seven' } };
  const github = new GitHub({ fetchImpl: fakeFetch({
    ...lists([seven, other]), ...details(7, reviewed), ...details(8),
    [`GET ${base}/actions/runs?event=pull_request&branch=claude%2Fseven&per_page=100`]: {
      workflow_runs: [{ ...run(SHA_NEW, 'success'), workflow_id: 1 }],
    },
    [`GET ${base}/actions/runs?event=pull_request&branch=eight&per_page=100`]: { workflow_runs: [] },
  }) });
  const { cycles } = await readCycles(github, { repo: 'example/demo', now });
  assert.deepEqual(cycles.map((c) => [c.pr, c.phase]), [[7, 'ready'], [8, 'review_needed']]);
});

test('runs of an earlier pull request or a fork with the same branch name do not count', async () => {
  const pr = { ...pull(7, SHA_NEW), created_at: at(1), head: { sha: SHA_NEW, ref: 'seven', repo: { id: 1 } } };
  const failed = (digit, minute, repository) => ({
    ...run(digit.repeat(40), 'failure', minute), workflow_id: 1, head_repository: { id: repository },
  });
  const comments = [request(SHA_NEW, 1), state(SHA_NEW, 2, { findings: true, unresolved: true })];
  const routes = (runs) => ({
    ...lists([pr]), ...details(7, comments),
    [`GET ${base}/pulls/7/reviews?per_page=100`]: [findings(SHA_NEW)],
    [`GET ${base}/actions/runs?event=pull_request&branch=seven&per_page=100`]: { workflow_runs: runs },
  });
  const phase = async (runs) => (await readCycles(
    new GitHub({ fetchImpl: fakeFetch(routes(runs)) }), { repo: 'example/demo', now },
  )).cycles[0].phase;
  assert.equal(await phase([failed('1', 0, 1), failed('2', 3, 2), failed(SHA_NEW[0], 4, 1)]), 'repair');
  assert.equal(await phase([failed('1', 2, 1), failed('2', 3, 1), failed(SHA_NEW[0], 4, 1)]), 'stuck');
});

test('recent merges beyond the first page are followed, older pages are not read', async () => {
  const days = (count) => new Date(now.getTime() - count * 86_400_000).toISOString();
  const path = (page) => `${base}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`;
  const updated = (count, day) => Array.from({ length: count }, () => ({ merged_at: null, updated_at: days(day) }));
  const merge = 'c'.repeat(40);
  const pr = { ...pull(7, SHA_NEW), state: 'closed', merged_at: days(1), updated_at: days(1), merge_commit_sha: merge, head: { sha: SHA_NEW, ref: 'seven' } };
  const fetchImpl = fakeFetch({
    ...lists([]), ...details(7),
    [`GET ${path(1)}`]: updated(100, 0), [`GET ${path(2)}`]: [pr, ...updated(99, 30)],
    [`GET ${base}/actions/runs?event=pull_request&branch=seven&per_page=100`]: { workflow_runs: [] },
    [`GET ${base}/actions/runs?head_sha=${merge}&per_page=100`]: { workflow_runs: [] },
  });
  const { cycles } = await readCycles(new GitHub({ fetchImpl }), { repo: 'example/demo', now });
  assert.deepEqual(cycles.map((cycle) => cycle.pr), [7]);
  assert.equal(fetchImpl.calls.some((call) => call.path === path(3)), false);
});

test('an unknown CI workflow is reported, other errors are not hidden', async () => {
  const seven = { ...pull(7, SHA_NEW), head: { sha: SHA_NEW, ref: 'seven' } };
  const routes = { ...lists([seven]), ...details(7) };
  const options = { repo: 'example/demo', now, ciWorkflow: 'missing.yml' };
  assert.equal((await readCycles(new GitHub({ fetchImpl: fakeFetch(routes) }), options)).ciWorkflowFound, false);
  const failing = async (url) => (url.includes('/actions/')
    ? { ok: false, status: 500, headers: { get: () => null } } : fakeFetch(routes)(url));
  await assert.rejects(readCycles(new GitHub({ fetchImpl: failing }), options), /500/);
});

test('one named workflow counts however it was started', async () => {
  const pr = { ...pull(7, SHA_NEW), created_at: at(0), head: { sha: SHA_NEW, ref: 'seven', repo: { id: 1 } } };
  const dispatched = { ...run(SHA_NEW, 'success'), event: 'workflow_dispatch', head_repository: { id: 1 } };
  const github = new GitHub({ fetchImpl: fakeFetch({
    ...lists([pr]), ...details(7, reviewed),
    [`GET ${base}/actions/workflows/full.yml/runs?branch=seven&per_page=100`]: { workflow_runs: [dispatched] },
  }) });
  const { cycles } = await readCycles(github, { repo: 'example/demo', now, ciWorkflow: 'full.yml' });
  assert.equal(cycles[0].phase, 'ready');
});

test('after a merge the workflows on the merge commit count, scheduled runs do not', async () => {
  const merge = sha(9);
  const pr = { ...pull(7, SHA_NEW), state: 'closed', merged_at: at(3), merge_commit_sha: merge, head: { sha: SHA_NEW, ref: 'seven' } };
  const phase = async (...runs) => (await readCycles(new GitHub({ fetchImpl: fakeFetch({
    ...lists([]), ...details(7, reviewed),
    [`GET ${base}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=1`]: [pr],
    [`GET ${base}/actions/runs?event=pull_request&branch=seven&per_page=100`]: { workflow_runs: [] },
    [`GET ${base}/actions/runs?head_sha=${merge}&per_page=100`]: { workflow_runs: runs },
  }) }), { repo: 'example/demo', now })).cycles[0].phase;
  const on = (workflow, event, conclusion) => ({ ...run(merge, conclusion), workflow_id: workflow, event });
  assert.equal(await phase(on(1, 'push', 'success'), on(2, 'push', 'success')), 'done');
  assert.equal(await phase(on(1, 'push', 'success'), on(2, 'push', 'failure')), 'stuck');
  assert.equal(await phase(on(1, 'push', null)), 'main_ci');
  assert.equal(await phase(on(1, 'schedule', 'success')), 'merged');
});

test('what was sent back counts as repaired once the review is over', () => {
  assert.deepEqual(['repair', 'review', 'stuck', 'ci', 'ready', 'done'].map((phase) => repaired({ repairs: 1, phase })), [false, false, false, true, true, true]);
  assert.equal(repaired({ repairs: 0, phase: 'done' }), undefined);
});
