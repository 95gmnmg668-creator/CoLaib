import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshot } from '../src/snapshot.js';
import { snapshotFromRecords } from '../src/view.js';
import { GitHub } from '../src/github.js';
import { renderRecord } from '../src/protocol.js';
import { fakeFetch, comment, codexState, pull, SHA_NEW } from './fake-github.js';

const native = renderRecord({
  kind: 'human_action',
  id: 'approve-ux',
  state: 'open',
  what: 'Approve the mini window concept',
  why: 'Design first: owner approval required',
  where: 'https://github.com/example/demo/issues/1',
  next: 'Agent starts the MVP package',
});

function routes() {
  return {
    'GET /repos/example/demo/issues/1': { body: native, html_url: 'https://github.com/example/demo/issues/1', updated_at: '2026-12-01T09:00:00Z' },
    'GET /repos/example/demo/issues/1/comments?per_page=100': [
      comment(10, '<!-- claude-status:v1 -->\n## Wacht op Alex\n- Approve package B', '2026-12-01T10:00:00Z'),
    ],
    'GET /repos/example/demo/pulls?state=open&per_page=10': [pull(7, SHA_NEW, ['review: codex'])],
    'GET /repos/example/demo/issues/7/comments?per_page=100': [
      comment(20, '@codex review', '2026-12-01T10:00:00Z'),
      comment(21, codexState(SHA_NEW), '2026-12-01T10:05:00Z', 'chatgpt-codex-connector[bot]'),
    ],
  };
}

test('snapshot merges native and legacy signals into independent lists, never "live"', async () => {
  const github = new GitHub({ fetchImpl: fakeFetch(routes()) });
  const snap = await snapshot(github, { repo: 'example/demo', statusIssue: 1, ownerNames: ['Alex'] });
  assert.equal(snap.live, false);
  assert.deepEqual(snap.humanActions.map((a) => a.id).sort(), ['approve-ux', snap.humanActions.find((a) => a.derived).id].sort());
  assert.equal(snap.results.length, 1);
  assert.equal(snap.blockers.length, 0);
  assert.equal(snap.executions[0].state, 'completed');
  for (const item of [...snap.humanActions, ...snap.results, ...snap.executions]) assert.ok(item.source?.url, 'every item links to its source');
});

test('second poll of unchanged data is served by ETag 304s', async () => {
  const github = new GitHub({ fetchImpl: fakeFetch(routes()) });
  await snapshot(github, { repo: 'example/demo', statusIssue: 1 });
  const before = github.stats.notModified;
  const again = await snapshot(github, { repo: 'example/demo', statusIssue: 1 });
  assert.equal(github.stats.notModified - before, 4);
  assert.equal(again.results.length, 1);
});

test('comment reads follow pagination so the newest comments are not missed', async () => {
  const pages = {
    '/repos/example/demo/issues/1/comments?per_page=100': { data: [comment(1, 'old', '2026-11-01T00:00:00Z')], next: 'https://api.github.com/repos/example/demo/issues/1/comments?per_page=100&page=2' },
    '/repos/example/demo/issues/1/comments?per_page=100&page=2': { data: [comment(2, 'new', '2026-12-01T00:00:00Z')] },
  };
  const fetchImpl = async (url) => {
    const page = pages[url.replace('https://api.github.com', '')];
    return {
      status: 200,
      ok: true,
      headers: { get: (h) => (h === 'link' && page.next ? `<${page.next}>; rel="next"` : null) },
      json: async () => page.data,
    };
  };
  const github = new GitHub({ fetchImpl });
  const { data } = await github.getAll('/repos/example/demo/issues/1/comments?per_page=100');
  assert.deepEqual(data.map((c) => c.body), ['old', 'new']);
});

test('execution freshness uses the signal time and falls back to the source for legacy records', () => {
  const execution = {
    kind: 'execution', agent: 'claude', state: 'running',
    source: { updatedAt: '2026-12-01T10:59:00Z' },
  };
  const records = [
    { ...execution, id: 'older-signal', at: '2026-12-01T10:00:00Z' },
    { ...execution, id: 'legacy-signal' },
    { ...execution, id: 'future-signal', at: '2026-12-01T11:01:00Z' },
    { ...execution, id: 'invalid-signal', at: 'unknown' },
  ];
  const laterPoll = snapshotFromRecords(records, { now: new Date('2026-12-01T11:00:00Z') });
  assert.deepEqual(Object.fromEntries(laterPoll.executions.map(({ id, freshness }) => [id, freshness])), {
    'older-signal': 'stale',
    'legacy-signal': 'fresh',
    'future-signal': 'unknown',
    'invalid-signal': 'unknown',
  });
  assert.equal(laterPoll.live, false);
});
