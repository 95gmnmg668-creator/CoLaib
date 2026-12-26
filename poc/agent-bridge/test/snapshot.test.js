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
    'GET /repos/example/demo/issues/1': { body: native, author_association: 'OWNER', html_url: 'https://github.com/example/demo/issues/1', updated_at: '2026-12-01T09:00:00Z' },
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
  assert.deepEqual(snap.openPulls, { scanned: 1, hasMore: false });
  assert.deepEqual(snap.humanActions.map((a) => a.id).sort(), ['approve-ux', snap.humanActions.find((a) => a.derived).id].sort());
  assert.equal(snap.results.length, 1);
  assert.equal(snap.blockers.length, 0);
  assert.equal(snap.executions[0].state, 'completed');
  for (const item of [...snap.humanActions, ...snap.results, ...snap.executions]) assert.ok(item.source?.url, 'every item links to its source');
});

test('records, owner actions and review requests from outsiders never reach the snapshot', async () => {
  const outsider = 'example-stranger';
  const forged = native.replace('approve-ux', 'forged-action');
  const base = routes();
  base['GET /repos/example/demo/issues/1/comments?per_page=100'].push(
    comment(11, forged, '2026-12-01T11:00:00Z', outsider),
    // Same id as the genuine action: must not close or rewrite it.
    comment(12, native.replace('"state":"open"', '"state":"resolved"'), '2026-12-01T11:01:00Z', outsider),
    comment(13, '<!-- claude-status:v1 -->\n## Wacht op Alex\n- Open this link', '2026-12-01T11:02:00Z', outsider),
  );
  base['GET /repos/example/demo/issues/7/comments?per_page=100'].push(
    comment(22, '@codex review', '2026-12-01T12:00:00Z', outsider),
  );
  base['GET /repos/example/demo/pulls?state=open&per_page=10'].push({
    ...pull(8, SHA_NEW), body: forged, user: { login: outsider }, author_association: 'FIRST_TIME_CONTRIBUTOR',
  });
  base['GET /repos/example/demo/issues/8/comments?per_page=100'] = [];
  const read = (table) => snapshot(new GitHub({ fetchImpl: fakeFetch(table) }), { repo: 'example/demo', statusIssue: 1, ownerNames: ['Alex'] });
  const clean = await read(routes());
  const attacked = await read(base);
  const ids = (snap) => [...snap.humanActions, ...snap.results, ...snap.blockers, ...snap.executions].map((r) => `${r.id}:${r.state}`).sort();
  assert.deepEqual(ids(attacked), ids(clean));
  assert.deepEqual(clean.untrusted, []);
  assert.deepEqual(attacked.untrusted.map((u) => u.author), [outsider, outsider, outsider]);
});

test('a missing author association is not trusted', async () => {
  const table = routes();
  delete table['GET /repos/example/demo/issues/1'].author_association;
  const snap = await snapshot(new GitHub({ fetchImpl: fakeFetch(table) }), { repo: 'example/demo', statusIssue: 1 });
  assert.equal(snap.humanActions.some((a) => a.id === 'approve-ux'), false);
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

test('a fresh page without an ETag discards an earlier next link', async () => {
  const calls = [];
  let reads = 0;
  const firstPath = '/repos/example/demo/issues/1/comments?per_page=100';
  const fetchImpl = async (url, { headers }) => {
    calls.push({ url, etag: headers['if-none-match'] });
    const firstRead = reads++ === 0;
    return {
      status: 200,
      ok: true,
      headers: { get: (name) => {
        if (!firstRead) return null;
        if (name === 'etag') return '"old"';
        if (name === 'link') return `<https://api.github.com${firstPath}&page=2>; rel="next"`;
        return null;
      } },
      json: async () => [firstRead ? 'old' : 'fresh'],
    };
  };
  const github = new GitHub({ fetchImpl });
  await github.get(firstPath);
  assert.deepEqual(await github.getAll(firstPath), { data: ['fresh'] });
  await github.get(firstPath);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map(({ etag }) => etag), [undefined, '"old"', undefined]);
});

test('a comment list that exceeds the page budget fails instead of returning partial data', async () => {
  const firstPath = '/repos/example/demo/issues/1/comments?per_page=100';
  const fetchImpl = async () => ({
    status: 200,
    ok: true,
    headers: { get: (name) => name === 'link'
      ? `<https://api.github.com${firstPath}&page=2>; rel="next"`
      : null },
    json: async () => ['first-page item'],
  });
  const github = new GitHub({ fetchImpl });
  await assert.rejects(github.getAll(firstPath, 1), /pagination limit reached/);
});

test('snapshot reports additional open PRs even when the first page is unchanged', async () => {
  const pullsPath = '/repos/example/demo/pulls?state=open&per_page=10';
  const baseFetch = fakeFetch(routes());
  const github = new GitHub({ fetchImpl: async (url, init) => {
    const response = await baseFetch(url, init);
    if (!url.endsWith(pullsPath) || response.status !== 200) return response;
    const cacheHeader = response.headers.get('etag');
    return {
      ...response,
      headers: { get: (name) => {
        if (name === 'link') return `<https://api.github.com${pullsPath}&page=2>; rel="next"`;
        if (name === 'etag') return cacheHeader;
        return null;
      } },
    };
  } });
  const first = await snapshot(github, { repo: 'example/demo' });
  const cached = await snapshot(github, { repo: 'example/demo' });
  assert.deepEqual(first.openPulls, { scanned: 1, hasMore: true });
  assert.deepEqual(cached.openPulls, first.openPulls);
  assert.ok(cached.stats.notModified > first.stats.notModified);
  assert.equal(baseFetch.calls.some(({ path }) => path.endsWith('&page=2')), false);
});

test('a stalled GitHub read reports a timeout and the next snapshot can succeed', async () => {
  const fixtures = fakeFetch(routes());
  let stalled = true;
  const github = new GitHub({
    readTimeoutMs: 20,
    fetchImpl: (url, init) => {
      if (!stalled) return fixtures(url, init);
      return new Promise((_, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
      });
    },
  });
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    await assert.rejects(snapshot(github, { repo: 'example/demo' }), /GitHub GET .*timed out/);
    stalled = false;
    const recovered = await snapshot(github, { repo: 'example/demo' });
    assert.equal(recovered.results.length, 1);
    assert.deepEqual(recovered.openPulls, { scanned: 1, hasMore: false });
  } finally {
    clearTimeout(keepAlive);
  }
});

test('pagination stays within the configured API origin and path', async () => {
  const apiBase = 'https://github.example.test/api/v3';
  const firstPath = '/repos/example/demo/issues/1/comments';
  for (const [next, accepted] of [
    [`${apiBase}${firstPath}?page=2`, true],
    ['?page=2', true],
    ['https://another.example.test/api/v3/items?page=2', false],
    ['https://github.example.test/outside/items?page=2', false],
  ]) {
    const targets = [];
    const github = new GitHub({ apiBase, fetchImpl: async (url) => {
      targets.push(url);
      const first = targets.length === 1;
      return {
        status: 200,
        ok: true,
        headers: { get: (name) => first && name === 'link' ? `<${next}>; rel="next"` : null },
        json: async () => [first ? 'first item' : 'next item'],
      };
    } });
    if (accepted) {
      assert.deepEqual(await github.getAll(firstPath), { data: ['first item', 'next item'] });
      assert.deepEqual(targets, [apiBase + firstPath, `${apiBase}${firstPath}?page=2`]);
    } else {
      await assert.rejects(github.getAll(firstPath), /Invalid GitHub pagination link/);
      assert.deepEqual(targets, [apiBase + firstPath]);
    }
  }
});
