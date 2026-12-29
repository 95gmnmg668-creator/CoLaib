import test from 'node:test';
import assert from 'node:assert/strict';
import { backlog, overview, ownerAction, packageActions, STOPS } from '../src/overview.js';
import { readFileSync } from 'node:fs';
import { GitHub } from '../src/github.js';
import { validateRecord } from '../src/protocol.js';
import { renderApproval } from '../src/work.js';
import { codexState, comment, fakeFetch, pull, SHA_NEW } from './fake-github.js';

// A repository without work packages.
const noBacklog = (base, pulls = []) => ({
  [`GET ${base}/issues?state=all&per_page=100`]: [],
  [`GET ${base}/pulls?state=all&per_page=100`]: pulls,
  [`GET ${base}/git/matching-refs/heads/vakantie/claim-?per_page=100`]: [],
});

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

// A repository without open pull requests; `main` holds the runs of its one workflow.
function mainOnly({ main, state = 'active', closed = [], extra = {} }) {
  const base = '/repos/example/demo';
  const pages = Array.from({ length: Math.max(1, Math.ceil(main.length / 100)) }, (_, index) => [
    `GET ${base}/actions/workflows/5/runs?branch=main&status=completed&per_page=100&page=${index + 1}`,
    { workflow_runs: main.slice(index * 100, (index + 1) * 100) },
  ]);
  return new GitHub({ fetchImpl: fakeFetch({
    [`GET ${base}`]: { default_branch: 'main' },
    [`GET ${base}/pulls?state=open&per_page=10`]: [], [`GET ${base}/pulls?state=open&per_page=100`]: [],
    [`GET ${base}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=1`]: closed,
    [`GET ${base}/actions/workflows?per_page=100`]: { workflows: [{ id: 5, name: 'Checks', path: '.github/workflows/checks.yml', state }] },
    ...Object.fromEntries(pages), ...noBacklog(base, closed), ...extra,
  }) });
}
const mainRun = (id, conclusion, day, event = 'push') => ({
  id, conclusion, status: 'completed', event, workflow_id: 5, head_sha: 'c'.repeat(40),
  created_at: `2026-12-${day}T10:00:00Z`, updated_at: `2026-12-${day}T10:05:00Z`, html_url: `https://github.com/example/demo/actions/runs/${id}`,
});

test('a red main stays an owner action until a newer run is green, however old it is', async () => {
  const actions = async (options) => (await overview(mainOnly(options), { repo: 'example/demo', ...options.ask })).humanActions;
  const red = mainRun(1, 'failure', '01');
  const [action, ...rest] = await actions({ main: [red] });
  assert.deepEqual([action.id, action.where, rest.length], ['main-red:1', red.html_url, 0]);
  assert.deepEqual(validateRecord(action), []);
  assert.equal((await actions({ main: [mainRun(2, 'cancelled', '02'), red] })).length, 1);
  assert.equal((await actions({ main: [mainRun(2, 'success', '02'), red] })).length, 0);
  for (const event of ['workflow_dispatch', 'schedule']) {
    assert.equal((await actions({ main: [mainRun(2, 'success', '02', event), red] })).length, 0, event);
  }
  // A fork's branch can also be called main, and a failed scheduled run says nothing about a merge.
  assert.equal((await actions({ main: [mainRun(2, 'success', '02', 'pull_request'), red] })).length, 1);
  assert.equal((await actions({ main: [mainRun(2, 'failure', '02', 'schedule'), mainRun(1, 'success', '01')] })).length, 0);
  assert.equal((await actions({ main: [...Array.from({ length: 130 }, () => mainRun(2, 'cancelled', '02')), red] })).length, 1);
  assert.equal((await actions({ main: [red], state: 'disabled_manually' })).length, 0);
  assert.equal((await actions({ main: [red], ask: { ciWorkflow: 'other.yml' } })).length, 0);
});

test('a merge that made main red gives one action, and is done once main is green again', async () => {
  const base = '/repos/example/demo';
  const day = new Date().toISOString();
  const pr = {
    ...pull(7, SHA_NEW), state: 'closed', merged_at: day, updated_at: day, merge_commit_sha: 'c'.repeat(40), head: { sha: SHA_NEW, ref: 'seven' },
  };
  const red = mainRun(1, 'failure', '01');
  const read = (main) => overview(mainOnly({ main, closed: [pr], extra: {
    [`GET ${base}/issues/7/comments?per_page=100`]: [], [`GET ${base}/pulls/7/reviews?per_page=100`]: [],
    [`GET ${base}/pulls/7/comments?per_page=100`]: [],
    [`GET ${base}/actions/runs?event=pull_request&branch=seven&per_page=100`]: { workflow_runs: [] },
    [`GET ${base}/actions/runs?head_sha=${pr.merge_commit_sha}&per_page=100`]: { workflow_runs: [red] },
  } }), { repo: 'example/demo' });
  const failing = await read([red]);
  // The merge time and what Codex reported are for the daily overview; without a signal its capacity is unknown.
  assert.deepEqual([failing.cycles[0].mergedAt, failing.cycles[0].repaired, failing.capacity.codex.state], [day, undefined, 'unknown']);
  assert.deepEqual([failing.cycles[0].phase, failing.humanActions.map(({ id }) => id)], ['stuck', ['main-red:1']]);
  const recovered = await read([mainRun(2, 'success', '02'), red]);
  assert.deepEqual([recovered.cycles[0].phase, recovered.cycles[0].waitingOn, recovered.humanActions], ['done', null, []]);
  // No outcome in everything GitHub returns is not a recovery: the action of the merge itself stays.
  const unknown = await read(Array.from({ length: 1000 }, () => mainRun(2, 'cancelled', '02')));
  assert.deepEqual([unknown.cycles[0].phase, unknown.humanActions.length, unknown.mainUnknown], ['stuck', 1, ['Checks']]);
});

test('the backlog follows the recovery of main, for a merge of today and one of last week', async () => {
  const base = '/repos/example/demo';
  for (const age of [0, 7]) {
    const day = new Date(Date.now() - age * 86_400_000).toISOString();
    const pr = {
      ...pull(7, SHA_NEW), state: 'closed', merged_at: day, updated_at: day, merge_commit_sha: 'c'.repeat(40),
      head: { sha: SHA_NEW, ref: 'vakantie/werk-1', repo: { full_name: 'example/demo' } },
    };
    const items = [[1, {}], [2, { needs: [1] }]].map(([number, data]) => ({
      number, title: `Package ${number}`, state: 'open', labels: [], author_association: 'OWNER', html_url: 'u', body: `<!-- colaib-work:v1 ${JSON.stringify(data)} -->`,
    }));
    const red = mainRun(1, 'failure', '01');
    const read = (main) => overview(mainOnly({ main, closed: [pr], extra: {
      [`GET ${base}/issues?state=all&per_page=100`]: items,
      ...Object.fromEntries(items.map((item) => [`GET ${base}/issues/${item.number}/comments?per_page=100`, [comment(1, renderApproval(item, 'test'), '2026-12-01T10:00:00Z')]])),
      [`GET ${base}/issues/7/comments?per_page=100`]: [], [`GET ${base}/pulls/7/reviews?per_page=100`]: [], [`GET ${base}/pulls/7/comments?per_page=100`]: [],
      [`GET ${base}/actions/runs?event=pull_request&branch=vakantie%2Fwerk-1&per_page=100`]: { workflow_runs: [] },
      [`GET ${base}/actions/runs?head_sha=${pr.merge_commit_sha}&per_page=100`]: { workflow_runs: [red] },
    } }), { repo: 'example/demo' });
    const phases = async (main) => (await read(main)).packages.map((p) => [p.issue, p.phase]);
    assert.deepEqual(await phases([red]), [[1, 'stuck'], [2, 'waiting']], `${age} days`);
    assert.deepEqual(await phases([mainRun(2, 'success', '02'), red]), [[2, 'ready']], `${age} days`);
  }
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
    [`GET ${base}`]: { default_branch: 'main' }, [`GET ${base}/actions/workflows?per_page=100`]: { workflows: [] },
    ...noBacklog(base, [pr]),
  }) });
  const result = await overview(github, { repo: 'example/demo' });
  assert.deepEqual([result.results, result.executions], [[], []]);
  assert.deepEqual(result.cycles.map((c) => c.phase), ['ready']);
  assert.equal(result.humanActions.length, 1);
});

test('the overview holds the approved backlog and asks once about all proposals', async () => {
  const base = '/repos/example/demo';
  const issue = (number, data) => ({
    number, title: `Package ${number}`, state: 'open', labels: [], author_association: 'OWNER',
    html_url: `https://github.com/example/demo/issues/${number}`, body: `<!-- colaib-work:v1 ${JSON.stringify(data)} -->`,
  });
  const items = [issue(1, { priority: 2 }), issue(2, { needs: [1] }), issue(3, {}), issue(4, {})];
  const result = await overview(mainOnly({ main: [], extra: {
    [`GET ${base}/issues?state=all&per_page=100`]: items,
    ...Object.fromEntries(items.map((item) => [`GET ${base}/issues/${item.number}/comments?per_page=100`,
      item.number < 3 ? [comment(1, renderApproval(item, 'test'), '2026-12-01T10:00:00Z')] : []])),
  } }), { repo: 'example/demo' });
  assert.deepEqual(result.packages.map((p) => [p.issue, p.phase, p.needs]), [[3, 'proposed', []], [4, 'proposed', []], [1, 'ready', []], [2, 'waiting', [1]]]);
  const [action, ...rest] = result.humanActions;
  assert.deepEqual([action.id, rest.length], ['work-proposed:3-4', 0]);
  assert.match(action.what, /2 voorgestelde pakketten: #3, #4/);
  assert.deepEqual(validateRecord(action), []);
});

test('a package asks the owner only what its pull request does not ask already', () => {
  const work = (extra) => ({ issue: 5, title: 'P', url: 'https://github.com/example/demo/issues/5', priority: 1, ...extra });
  const ids = (extra) => packageActions([work(extra)], 'example/demo').map((a) => a.id);
  assert.deepEqual(ids({ phase: 'decision' }), ['work-decision:5']);
  const cycle = { phase: 'ready', waitingOn: 'owner' };
  assert.deepEqual(ids({ phase: 'decision', cycle, fromCycle: true }), []);
  // A question on the issue stays, also when the pull request asks the same person for a merge.
  assert.deepEqual(ids({ phase: 'decision', cycle }), ['work-decision:5']);
  assert.deepEqual(backlog([work({ phase: 'decision', cycle })]).map((p) => p.fromCycle), [false]);
  assert.deepEqual(ids({ phase: 'stuck', cycle: { phase: 'repair', waitingOn: 'claude' } }), ['work-stuck:5']);
  assert.deepEqual(ids({ phase: 'busy' }), []);
  for (const phase of ['decision', 'stuck', 'proposed']) assert.deepEqual(validateRecord(packageActions([work({ phase })], 'example/demo')[0]), []);
  assert.deepEqual(backlog([work({ phase: 'done' })]), []);
});
