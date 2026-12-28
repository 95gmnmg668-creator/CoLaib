import test from 'node:test';
import assert from 'node:assert/strict';
import { combineRuns, cycleStep, readCycles, repairRounds, reviewDispatchId } from '../src/cycle.js';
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
  assert.equal(step({ comments: reviewed, runs: [run(SHA_NEW, 'cancelled')] }).phase, 'repair');
  const ready = step({ comments: reviewed, runs: [run(SHA_NEW, 'failure', 3), run(SHA_NEW, 'success', 4)] });
  assert.deepEqual([ready.phase, ready.waitingOn, ready.action], ['ready', 'owner', 'merge']);
  assert.equal(step({ comments: reviewed, runs: [run(SHA_NEW, 'success')] }, { mergedBy: 'gate' }).waitingOn, 'gate');
});

test('the third time back stops the cycle and asks the owner', () => {
  const comments = [request(SHA_NEW, 1), state(SHA_NEW, 2, { findings: true, unresolved: true })];
  const two = [findings('1'.repeat(40)), findings(SHA_NEW)];
  assert.equal(step({ comments, reviews: two }).phase, 'repair');
  const three = step({ comments, reviews: two, runs: [run('2'.repeat(40), 'failure')] });
  assert.deepEqual([three.phase, three.waitingOn, three.action], ['stuck', 'owner', undefined]);
});

test('findings and a red CI on one head are one round', () => {
  assert.equal(repairRounds({ reviews: [findings(SHA_NEW), findings(SHA_NEW)], runs: [run(SHA_NEW, 'failure')] }), 1);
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
});

test('without one deciding workflow, the newest run of every workflow has to be green', () => {
  const of = (workflow, conclusion, minute) => ({ ...run(SHA_NEW, conclusion, minute), workflow_id: workflow });
  const outcome = (...runs) => step({ comments: reviewed, runs: combineRuns(runs) }, { ciStartsItself: true }).phase;
  assert.equal(outcome(of(1, 'success'), of(2, 'success')), 'ready');
  assert.equal(outcome(of(1, 'success'), of(2, 'failure')), 'repair');
  assert.equal(outcome(of(1, 'success'), of(2, null)), 'ci');
  assert.equal(outcome(of(1, 'failure', 2), of(1, 'success', 3)), 'ready');
  const none = step({ comments: reviewed }, { ciStartsItself: true });
  assert.deepEqual([none.phase, none.reason], ['ready', 'no CI ran for this change']);
});

const base = '/repos/example/demo';
const lists = (open) => ({
  [`GET ${base}/pulls?state=open&per_page=100`]: open,
  [`GET ${base}/pulls?state=closed&sort=updated&direction=desc&per_page=30`]: [],
});
const details = (number, comments = []) => ({
  [`GET ${base}/issues/${number}/comments?per_page=100`]: comments,
  [`GET ${base}/pulls/${number}/reviews?per_page=100`]: [],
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
  assert.equal(await phase([failed('1', 0, 1), failed('2', 3, 2)]), 'repair');
  assert.equal(await phase([failed('1', 2, 1), failed('2', 3, 1)]), 'stuck');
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
