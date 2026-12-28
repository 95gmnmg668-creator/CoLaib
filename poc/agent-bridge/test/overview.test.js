import test from 'node:test';
import assert from 'node:assert/strict';
import { overview, ownerAction, STOPS } from '../src/overview.js';
import { readFileSync } from 'node:fs';
import { GitHub } from '../src/github.js';
import { validateRecord } from '../src/protocol.js';
import { codexState, comment, fakeFetch, pull, SHA_NEW } from './fake-github.js';

const cycle = (extra) => ({ pr: 7, title: 'Demo', url: 'https://github.com/example/demo/pull/7', headSha: SHA_NEW, ...extra });

test('only a merge or a stopped cycle asks the owner something', () => {
  assert.equal(ownerAction(cycle({ phase: 'review', waitingOn: 'codex' })), null);
  assert.equal(ownerAction(cycle({ phase: 'ready', waitingOn: 'gate' })), null);
  for (const phase of ['ready', 'stuck']) {
    const action = ownerAction(cycle({ phase, waitingOn: 'owner' }));
    assert.deepEqual(validateRecord(action), []);
  }
});

test('a stopped cycle tells the owner what happened and what to do', () => {
  const stuck = (extra) => ownerAction(cycle({ phase: 'stuck', waitingOn: 'owner', ...extra }));
  assert.match(stuck({ stop: 'ci_stopped' }).why, /CI is gestopt/);
  assert.notEqual(stuck({ stop: 'ci_stopped' }).next, stuck({ stop: 'main_red' }).next);
  assert.match(stuck({ stop: 'new_kind', reason: 'something new' }).why, /something new/);
  // Every kind the cycle can report has its own explanation, and none is left over.
  const source = readFileSync(new URL('../src/cycle.js', import.meta.url), 'utf8');
  const kinds = [...source.matchAll(/stuck\('([a-z_]+)'/g)].map((match) => match[1]);
  assert.deepEqual([...new Set(kinds)].sort(), Object.keys(STOPS).sort());
});

test('a missing CI run is not presented as green', () => {
  assert.match(ownerAction(cycle({ phase: 'ready', waitingOn: 'owner' })).why, /CI is groen/);
  assert.match(ownerAction(cycle({ phase: 'ready', waitingOn: 'owner', reason: 'no CI ran for this change' })).why, /geen CI gedraaid/);
});

test('a reviewed pull request appears once: as an assignment, not also as a review record', async () => {
  const base = '/repos/example/demo';
  const comments = [comment(1, codexState(SHA_NEW), '2026-12-28T17:00:00Z', 'chatgpt-codex-connector[bot]')];
  const pr = { ...pull(7, SHA_NEW), head: { sha: SHA_NEW, ref: 'seven' } };
  const github = new GitHub({ fetchImpl: fakeFetch({
    [`GET ${base}/pulls?state=open&per_page=10`]: [pr],
    [`GET ${base}/pulls?state=open&per_page=100`]: [pr],
    [`GET ${base}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=1`]: [],
    [`GET ${base}/issues/7/comments?per_page=100`]: comments,
    [`GET ${base}/pulls/7/reviews?per_page=100`]: [],
    [`GET ${base}/pulls/7/comments?per_page=100`]: [],
    [`GET ${base}/actions/runs?event=pull_request&branch=seven&per_page=100`]: { workflow_runs: [] },
  }) });
  const result = await overview(github, { repo: 'example/demo' });
  assert.deepEqual([result.results, result.executions], [[], []]);
  assert.deepEqual(result.cycles.map((c) => c.phase), ['ready']);
  assert.equal(result.humanActions.length, 1);
});
