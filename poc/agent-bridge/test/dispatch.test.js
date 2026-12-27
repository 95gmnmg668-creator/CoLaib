import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dispatchClaude, dispatchCodex } from '../src/dispatch.js';
import { GitHub } from '../src/github.js';
import { Ledger } from '../src/ledger.js';
import { fakeFetch, response, pull, SHA_NEW, SHA_OLD } from './fake-github.js';

const tmpLedger = () => new Ledger(join(mkdtempSync(join(tmpdir(), 'colaib-')), 'ledger'));
const routine = 'trig_01Example';

test('claude dry-run makes no network call and redacts the token', async () => {
  let called = false;
  const result = await dispatchClaude({ routineId: routine, token: 'sk-secret', text: 'Do package X', dispatchId: 'd-1', ledger: tmpLedger(), fetchImpl: () => (called = true) });
  assert.equal(called, false);
  assert.equal(result.request.headers.authorization, 'Bearer <redacted>');
  assert.match(result.request.body.text, /\[colaib-dispatch:d-1\]$/);
  assert.equal(result.request.headers['anthropic-beta'], 'experimental-cc-routine-2026-04-01');
});

test('claude live: accepted with session link, and the same dispatch id is never sent twice', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return response(200, { type: 'routine_fire', claude_code_session_id: 'session_X', claude_code_session_url: 'https://claude.ai/code/session_X' });
  };
  const ledger = tmpLedger();
  const first = await dispatchClaude({ routineId: routine, token: 't', text: 'go', dispatchId: 'd-2', ledger, dryRun: false, fetchImpl });
  const second = await dispatchClaude({ routineId: routine, token: 't', text: 'go', dispatchId: 'd-2', ledger, dryRun: false, fetchImpl });
  assert.equal(first.state, 'accepted');
  assert.equal(first.entry.sessionUrl, 'https://claude.ai/code/session_X');
  assert.equal(second.duplicate, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `https://api.anthropic.com/v1/claude_code/routines/${routine}/fire`);
});

test('claude live: network error and 5xx become "unknown" and are not retried; 4xx is "failed"', async () => {
  const ledger = tmpLedger();
  const boom = await dispatchClaude({ routineId: routine, token: 't', text: 'go', dispatchId: 'd-3', ledger, dryRun: false, fetchImpl: async () => { throw new Error('reset'); } });
  assert.equal(boom.state, 'unknown');
  const retry = await dispatchClaude({ routineId: routine, token: 't', text: 'go', dispatchId: 'd-3', ledger, dryRun: false, fetchImpl: async () => response(200, {}) });
  assert.equal(retry.duplicate, true);
  const five = await dispatchClaude({ routineId: routine, token: 't', text: 'go', dispatchId: 'd-4', ledger, dryRun: false, fetchImpl: async () => response(503, {}) });
  assert.equal(five.state, 'unknown');
  const four = await dispatchClaude({ routineId: routine, token: 't', text: 'go', dispatchId: 'd-5', ledger, dryRun: false, fetchImpl: async () => response(401, {}) });
  assert.equal(four.state, 'failed');
});

test('claude treats an unreadable or incomplete success response as unknown without retrying', async () => {
  const cases = [
    new Response('not json', { status: 200 }),
    response(200, {}),
    response(200, { claude_code_session_id: ' ' }),
  ];
  for (const result of cases) {
    const ledger = tmpLedger();
    let sends = 0;
    const options = {
      routineId: routine, token: 't', text: 'go', dispatchId: 'd-unknown-receipt', ledger,
      dryRun: false, fetchImpl: async () => { sends += 1; return result; },
    };
    const first = await dispatchClaude(options);
    assert.equal(first.state, 'unknown');
    assert.equal(first.entry.state, 'unknown');
    const retry = await dispatchClaude(options);
    assert.equal(retry.duplicate, true);
    assert.equal(retry.entry.state, 'unknown');
    assert.equal(sends, 1);
  }
});

test('claude rejects malformed routine and dispatch ids', async () => {
  await assert.rejects(dispatchClaude({ routineId: 'x', text: 'go', dispatchId: 'd-6', ledger: tmpLedger() }), /trig_/);
  await assert.rejects(dispatchClaude({ routineId: routine, text: 'go', dispatchId: 'A B', ledger: tmpLedger() }), /dispatchId/);
});

function codexRoutes({ sha = SHA_NEW, checks = [{ name: 'verify', status: 'completed', conclusion: 'success' }] } = {}) {
  return {
    'GET /repos/example/demo/pulls/7': pull(7, sha),
    [`GET /repos/example/demo/commits/${sha}/check-runs?per_page=100`]: { total_count: checks.length, check_runs: checks },
    'POST /repos/example/demo/issues/7/comments': { id: 99, html_url: 'https://github.com/example/demo/pull/7#issuecomment-99' },
  };
}

test('codex: refuses when the head moved or checks are not green', async () => {
  const github = new GitHub({ fetchImpl: fakeFetch(codexRoutes()) });
  await assert.rejects(dispatchCodex({ github, repo: 'example/demo', pr: 7, expectedHeadSha: SHA_OLD, dispatchId: 'c-1', ledger: tmpLedger() }), /head moved/);
  const red = new GitHub({ fetchImpl: fakeFetch(codexRoutes({ checks: [{ name: 'verify', status: 'in_progress', conclusion: null }] })) });
  await assert.rejects(dispatchCodex({ github: red, repo: 'example/demo', pr: 7, expectedHeadSha: SHA_NEW, dispatchId: 'c-2', ledger: tmpLedger() }), /checks not green/);
});

test('codex: a changed or closed PR after the checks is refused before claiming the dispatch', async () => {
  for (const [updatedPull, error] of [
    [pull(7, SHA_OLD), /head moved/],
    [{ ...pull(7, SHA_NEW), state: 'closed' }, /not open/],
  ]) {
    const routes = codexRoutes();
    let lookups = 0;
    routes['GET /repos/example/demo/pulls/7'] = () => lookups++ === 0 ? pull(7, SHA_NEW) : updatedPull;
    const fetchImpl = fakeFetch(routes, { etags: false });
    const github = new GitHub({ fetchImpl, allowWrite: true, writeAllowlist: ['example/demo'] });
    const ledger = tmpLedger();
    const dispatchId = 'c-recheck';
    await assert.rejects(dispatchCodex({
      github, repo: 'example/demo', pr: 7, expectedHeadSha: SHA_NEW, dispatchId, ledger, dryRun: false,
    }), error);
    assert.deepEqual(fetchImpl.calls.map(({ method, path }) => [method, path]), [
      ['GET', '/repos/example/demo/pulls/7'],
      ['GET', `/repos/example/demo/commits/${SHA_NEW}/check-runs?per_page=100`],
      ['GET', '/repos/example/demo/pulls/7'],
    ]);
    assert.equal(ledger.get(dispatchId), undefined);
  }
});

test('codex: later check pages must be complete and green before posting', async () => {
  const checksPath = `/repos/example/demo/commits/${SHA_NEW}/check-runs?per_page=100`;
  const green = { name: 'verify', status: 'completed', conclusion: 'success' };
  const failed = { name: 'late-check', status: 'completed', conclusion: 'failure' };
  for (const [checks, expectedError] of [
    [[failed], /late-check/],
    [[], /incomplete check runs/],
    [[green], null],
  ]) {
    const routes = {
      ...codexRoutes(),
      [`GET ${checksPath}`]: { total_count: 101, check_runs: Array(100).fill(green) },
      [`GET ${checksPath}&page=2`]: { total_count: 101, check_runs: checks },
    };
    const fetchImpl = fakeFetch(routes);
    const github = new GitHub({ fetchImpl, allowWrite: true, writeAllowlist: ['example/demo'] });
    const ledger = tmpLedger();
    const dispatchId = 'c-paginated';
    const result = dispatchCodex({
      github, repo: 'example/demo', pr: 7, expectedHeadSha: SHA_NEW, dispatchId, ledger, dryRun: false,
    });
    if (expectedError) {
      await assert.rejects(result, expectedError);
      assert.equal(ledger.get(dispatchId), undefined);
    } else {
      assert.equal((await result).state, 'requested');
    }
    assert.equal(fetchImpl.calls.filter(({ method }) => method === 'POST').length, expectedError ? 0 : 1);
  }
});

test('codex: dry-run composes the exact trigger with head and dispatch id, without posting', async () => {
  const fetchImpl = fakeFetch(codexRoutes());
  const github = new GitHub({ fetchImpl });
  const result = await dispatchCodex({ github, repo: 'example/demo', pr: 7, expectedHeadSha: SHA_NEW, dispatchId: 'c-3', ledger: tmpLedger() });
  assert.match(result.request.body.body, /^@codex review\n/);
  assert.match(result.request.body.body, new RegExp(SHA_NEW));
  assert.match(result.request.body.body, /<!-- colaib-dispatch:c-3 -->/);
  assert.equal(fetchImpl.calls.filter((c) => c.method === 'POST').length, 0);
});

test('codex: live write is blocked outside the allowlist, and posts once inside it', async () => {
  const ledger = tmpLedger();
  const readOnly = new GitHub({ fetchImpl: fakeFetch(codexRoutes()) });
  await assert.rejects(dispatchCodex({ github: readOnly, repo: 'example/demo', pr: 7, expectedHeadSha: SHA_NEW, dispatchId: 'c-4', ledger, dryRun: false }), /read-only/);
  assert.equal(ledger.get('c-4'), undefined);

  const other = new GitHub({ fetchImpl: fakeFetch(codexRoutes()), allowWrite: true, writeAllowlist: ['example/sandbox'] });
  await assert.rejects(dispatchCodex({ github: other, repo: 'example/demo', pr: 7, expectedHeadSha: SHA_NEW, dispatchId: 'c-5', ledger, dryRun: false }), /allowlist/);

  const fetchImpl = fakeFetch(codexRoutes());
  const github = new GitHub({ fetchImpl, allowWrite: true, writeAllowlist: ['example/demo'] });
  const first = await dispatchCodex({ github, repo: 'example/demo', pr: 7, expectedHeadSha: SHA_NEW, dispatchId: 'c-6', ledger, dryRun: false });
  const second = await dispatchCodex({ github, repo: 'example/demo', pr: 7, expectedHeadSha: SHA_NEW, dispatchId: 'c-6', ledger, dryRun: false });
  assert.equal(first.state, 'requested');
  assert.equal(second.duplicate, true);
  assert.equal(fetchImpl.calls.filter((c) => c.method === 'POST').length, 1);
});

test('ledger claims are exclusive across instances sharing a directory, and never clobber other ids', async () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'colaib-')), 'ledger');
  const a = new Ledger(dir);
  const b = new Ledger(dir); // opened before either claims: the stale-snapshot case
  assert.equal(a.claim('x-1', { agent: 'claude' }), true);
  assert.equal(b.claim('x-1', { agent: 'claude' }), false);
  assert.equal(b.claim('x-2', { agent: 'codex' }), true);
  a.update('x-1', { state: 'accepted' });
  assert.equal(new Ledger(dir).get('x-1').state, 'accepted');
  assert.equal(new Ledger(dir).get('x-2').state, 'requested');
  assert.throws(() => b.update('x-1', { state: 'failed' }), /not owned/);
});

test('ledger claim is exclusive across processes', async () => {
  const { spawn } = await import('node:child_process');
  const dir = join(mkdtempSync(join(tmpdir(), 'colaib-')), 'ledger');
  const script = `import('${new URL('../src/ledger.js', import.meta.url).href}').then(({ Ledger }) => {
    const ledger = new Ledger(process.argv[1]);
    const won = ledger.claim('race-1', {});
    process.stdout.write(won ? 'true' : ledger.get('race-1')?.state);
  })`;
  const run = () => new Promise((resolve) => {
    const child = spawn(process.execPath, ['-e', script, dir]);
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.on('close', () => resolve(out));
  });
  const results = await Promise.all(Array.from({ length: 8 }, run));
  assert.equal(results.filter((r) => r === 'true').length, 1);
  assert.equal(results.filter((r) => r === 'requested').length, 7);
});

test('an incomplete legacy claim stays occupied and is readable as unknown', () => {
  const ledger = tmpLedger();
  writeFileSync(ledger.file('interrupted'), '{"state":');
  assert.equal(ledger.claim('interrupted', {}), false);
  assert.equal(ledger.get('interrupted').state, 'unknown');
});

test('a request that never answers stops as unknown and is not sent again', { timeout: 5_000 }, async () => {
  let calls = 0;
  const silent = (url, init) => new Promise((resolve, reject) => {
    calls += 1;
    const keepAlive = setTimeout(() => {}, 4_000);
    init.signal.addEventListener('abort', () => { clearTimeout(keepAlive); reject(init.signal.reason); });
  });
  const ledger = tmpLedger();
  const send = () => dispatchClaude({ routineId: routine, token: 't', text: 'go', dispatchId: 'd-silent', ledger, dryRun: false, fetchImpl: silent, timeoutMs: 20 });
  assert.equal((await send()).state, 'unknown');
  assert.equal((await send()).duplicate, true);
  assert.equal(calls, 1);
  const github = new GitHub({ fetchImpl: silent, allowWrite: true, writeAllowlist: ['example/demo'], writeTimeoutMs: 20 });
  await assert.rejects(github.post('example/demo', '/x', {}), /timeout|aborted/i);
});
