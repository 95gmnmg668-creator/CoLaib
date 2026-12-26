import test from 'node:test';
import assert from 'node:assert/strict';
import { analyse, median, renderAnalysis, staleShare } from '../src/analyse.js';
import { GitHub } from '../src/github.js';
import { comment, response } from './fake-github.js';

const now = new Date('2026-12-15T00:00:00Z');
const PUBLISH = '.github/workflows/publish-status.yml';
const CHECKS = '.github/workflows/checks.yml';
const LIMIT = 'You have reached your Codex usage limits for code reviews.';

const pr = (number, created, merged, extra = {}) => ({
  number, title: '<script>untrusted</script>', state: merged ? 'closed' : 'open', created_at: created,
  merged_at: merged, closed_at: merged, head: { sha: `sha-${number}` }, ...extra,
});
const run = (id, sha, conclusion, at, extra = {}) => ({
  id, path: CHECKS, event: 'pull_request', head_sha: sha, head_branch: 'work', conclusion,
  created_at: at, updated_at: at, html_url: `https://github.com/example/demo/actions/runs/${id}`, ...extra,
});

function client({ pulls = [], comments = [], runs = [], total = runs.length }) {
  const calls = [];
  const github = new GitHub({ fetchImpl: async (url, init = {}) => {
    calls.push(init.method ?? 'GET');
    if (url.includes('/pulls?')) return response(200, pulls);
    if (url.includes('/issues/comments?')) return response(200, comments);
    if (url.includes('/actions/runs?')) return response(200, { total_count: total, workflow_runs: runs });
    return response(404, {});
  } });
  return { github, calls };
}
const read = (data, options = {}) => analyse(client(data).github, { repo: 'example/demo', days: 7, now, ...options });
const said = (report, tone, pattern) => report.signals.some((s) => s.tone === tone && pattern.test(s.what));

test('median handles empty, odd and even lists', () => {
  assert.equal(median([]), null);
  assert.equal(median([9, 1, 5]), 5);
  assert.equal(median([4, 2]), 3);
});

test('stale share counts only time with evidence', () => {
  const at = (iso) => Date.parse(iso);
  const day = { from: at('2026-12-10T00:00:00Z'), to: at('2026-12-10T10:00:00Z') };
  assert.equal(staleShare([], day), null);
  // Published just before the period: fresh for its first 20 minutes only.
  assert.equal(staleShare([day.from - 10 * 60_000], day), (600 - 20) / 600);
  // First publication halfway: the hours before it are unknown, not stale.
  assert.equal(staleShare([at('2026-12-10T05:00:00Z')], day), 270 / 300);
  assert.equal(staleShare([day.from, day.from + 25 * 60_000], { ...day, to: day.from + 50 * 60_000 }), 0);
});

test('checks are judged on the merged head, using the latest run', async () => {
  const report = await read({
    pulls: [
      pr(1, '2026-12-10T00:00:00Z', '2026-12-10T02:00:00Z'),
      pr(2, '2026-12-10T00:00:00Z', '2026-12-10T02:00:00Z'),
      pr(3, '2026-12-10T00:00:00Z', '2026-12-13T00:00:00Z'),
    ],
    runs: [
      run(12, 'sha-1', 'success', '2026-12-10T01:30:00Z'),
      run(11, 'sha-1', 'failure', '2026-12-10T01:00:00Z'),
      run(21, 'sha-2', 'failure', '2026-12-10T01:45:00Z', { head_branch: 'other' }),
      run(20, 'sha-older', 'success', '2026-12-10T00:30:00Z', { head_branch: 'other' }),
    ],
  });
  assert.deepEqual(report.current.mergedGreen, [1]);
  assert.deepEqual(report.current.mergedNotGreen, [2]);
  assert.deepEqual(report.current.mergedWithoutChecks, [3]);
  assert.deepEqual(report.current.slowMerges, [3]);
  assert.deepEqual(report.current.failedRuns.map((r) => r.repaired), [true, false]);
  assert.ok(said(report, 'bad', /niet groen/));
  assert.ok(said(report, 'neutral', /te weinig eerdere data/), 'no trend without a comparable period');
});

test('only the Codex connector itself is evidence of a review that did not run', async () => {
  const on = (number, login) => ({
    ...comment(number, LIMIT, '2026-12-12T00:00:00Z', login),
    issue_url: `https://api.github.com/repos/example/demo/issues/${number}`,
  });
  const report = await read({
    pulls: [pr(1, '2026-12-12T00:00:00Z', null), pr(2, '2026-12-14T12:00:00Z', null)],
    comments: [on(1, 'chatgpt-codex-connector[bot]'), on(2, 'example-stranger')],
  });
  assert.deepEqual(report.current.reviewsNotRun, [1]);
  assert.deepEqual(report.signals.find((s) => /staan nu langer/.test(s.what)).pulls, [1]);
});

test('an empty project gives a readable report without invented results', async () => {
  const report = await read({});
  assert.equal(report.current.staleShare, null);
  assert.deepEqual(report.signals.map((s) => s.tone), ['neutral']);
  assert.match(renderAnalysis(report), /Gaat goed\n\n- Niets gevonden/);
});

test('the analysis only reads and keeps untrusted titles out of the text', async () => {
  const { github, calls } = client({
    pulls: [pr(1, '2026-12-10T00:00:00Z', '2026-12-13T00:00:00Z')],
    runs: [run(1, 'x', 'success', '2026-12-12T00:00:00Z', { path: PUBLISH, event: 'schedule' })],
  });
  const text = renderAnalysis(await analyse(github, { repo: 'example/demo', days: 7, now }));
  assert.ok(calls.every((method) => method === 'GET'));
  assert.doesNotMatch(text, /untrusted/);
  assert.match(text, /\[#1\]\(https:\/\/github\.com\/example\/demo\/pull\/1\)/);
  assert.match(text, /van de tijd ouder dan 30 minuten/);
});

test('duplicate runs count once; missing runs and invalid options are refused', async () => {
  const failed = run(1, 'x', 'failure', '2026-12-12T00:00:00Z');
  const report = await read({ runs: [failed, failed], total: 1 });
  assert.equal(report.current.failedRuns.length, 1);
  await assert.rejects(read({ runs: [failed], total: 2 }), /only 1 of 2/);
  await assert.rejects(read({}, { days: 0 }), /--days/);
  await assert.rejects(read({}, { days: Number.NaN }), /--days/);
  await assert.rejects(read({}, { repo: 'example/demo/../x' }), /--repo/);
});
