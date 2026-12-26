// Codex via a GitHub Actions workflow: dispatch, linking and read-back. Synthetic fixtures only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync, crc32 } from 'node:zlib';
import { GitHub } from '../src/github.js';
import { Ledger } from '../src/ledger.js';
import { snapshotFromCodexRun } from '../src/view.js';
import { readZip } from '../src/zip.js';
import { dispatchRun, readRunResult, runName, SMOKE } from '../src/workflow-run.js';

const REPO = 'example/sandbox';
const ID = 'cmd-codex-smoke-1';
const RUNS = `/repos/example/sandbox/actions/workflows/${SMOKE.workflow}/runs?event=workflow_dispatch&per_page=100`;
const DISPATCH = `/repos/example/sandbox/actions/workflows/${SMOKE.workflow}/dispatches`;
const tmpLedger = () => new Ledger(join(mkdtempSync(join(tmpdir(), 'colaib-wf-')), 'ledger'));

// Builds a real ZIP (deflate), like the artifact service returns.
export function makeZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text);
    const packed = deflateRawSync(data);
    const nameBuf = Buffer.from(name);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, packed);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + packed.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(Object.keys(files).length, 8); eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

function res(status, data, headers = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (h) => headers[h.toLowerCase()] ?? null },
    json: async () => data,
    body: new Response(Buffer.isBuffer(data) ? data : JSON.stringify(data)).body,
  };
}

function run(id, { status = 'completed', conclusion = 'success', dispatchId = ID } = {}) {
  return { id, name: SMOKE.runNamePrefix, display_title: runName(dispatchId), status, conclusion, run_attempt: 1, html_url: `https://github.com/example/sandbox/actions/runs/${id}` };
}

// Fake GitHub with mutable state: runs appear after a successful dispatch.
function fakeGitHub({ dispatchStatus = 200, dispatchResponse, existingRuns = [], artifact = { files: { [SMOKE.resultFile]: `${SMOKE.expected}\n`, [SMOKE.dispatchFile]: `${ID}\n` } }, runState = {} } = {}) {
  const state = { runs: [...existingRuns], posts: [], downloads: [] };
  const fetchImpl = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    if (url.startsWith('https://storage.example/')) {
      state.downloads.push({ url, auth: init.headers?.authorization });
      if (artifact.huge) return res(200, Buffer.alloc(3 * 1024 * 1024));
      if (artifact.corrupt) return res(200, Buffer.from('not a zip'));
      return res(200, makeZip(artifact.files));
    }
    const path = url.replace('https://api.github.com', '');
    if (method === 'POST' && path === DISPATCH) {
      state.posts.push(JSON.parse(init.body));
      if (dispatchResponse) return dispatchResponse();
      if (dispatchStatus === 'throw') throw new Error('socket hang up');
      if (dispatchStatus === 200) {
        state.runs.push(run(101, runState));
        return res(200, { workflow_run_id: 101, run_url: 'https://api.github.com/repos/example/sandbox/actions/runs/101', html_url: 'https://github.com/example/sandbox/actions/runs/101' });
      }
      if (dispatchStatus === 204) {
        state.runs.push(run(101, runState));
        return res(204, null);
      }
      return res(dispatchStatus, { message: 'nope' });
    }
    if (path === RUNS) return res(200, { workflow_runs: state.runs });
    const runMatch = /^\/repos\/example\/sandbox\/actions\/runs\/(\d+)$/.exec(path);
    if (runMatch) {
      const r = state.runs.find((x) => x.id === Number(runMatch[1]));
      return r ? res(200, r) : res(404, {});
    }
    const artMatch = /^\/repos\/example\/sandbox\/actions\/runs\/(\d+)\/artifacts\?per_page=100$/.exec(path);
    if (artMatch) {
      if (artifact.missing) return res(200, { artifacts: [] });
      return res(200, { artifacts: [{ id: 9, name: SMOKE.artifact, expired: Boolean(artifact.expired), archive_download_url: 'https://api.github.com/repos/example/sandbox/actions/artifacts/9/zip' }] });
    }
    if (path === '/repos/example/sandbox/actions/artifacts/9/zip') {
      state.downloads.push({ url, auth: init.headers?.authorization, redirect: init.redirect });
      return res(302, null, { location: artifact.location ?? 'https://storage.example/blob/9.zip?sig=abc' });
    }
    return res(404, {});
  };
  const github = new GitHub({ token: 'test-token', fetchImpl, allowWrite: true, writeAllowlist: [REPO] });
  return { github, state };
}

test('zip reader: deflate entries round-trip, non-zip rejected', () => {
  const files = readZip(makeZip({ 'a.txt': 'hello', 'b.txt': 'world\n' }));
  assert.equal(files.get('a.txt').toString(), 'hello');
  assert.equal(files.get('b.txt').toString(), 'world\n');
  assert.throws(() => readZip(Buffer.from('nope')), /not a zip/);
});

test('dry-run sends nothing and shows the dispatch with the command id as input', async () => {
  const { github, state } = fakeGitHub();
  const out = await dispatchRun({ github, repo: REPO, dispatchId: ID, ledger: tmpLedger() });
  assert.equal(out.dryRun, true);
  assert.deepEqual(out.request.body, { ref: 'main', inputs: { dispatch_id: ID }, return_run_details: true });
  assert.equal(state.posts.length, 0);
});

test('one command starts exactly one run, also when it is processed again (same or new process)', async () => {
  const { github, state } = fakeGitHub();
  const ledger = tmpLedger();
  const first = await dispatchRun({ github, repo: REPO, dispatchId: ID, ledger, dryRun: false });
  assert.equal(first.state, 'accepted');
  assert.equal(first.entry.runId, 101);
  const again = await dispatchRun({ github, repo: REPO, dispatchId: ID, ledger, dryRun: false });
  assert.equal(again.state, 'linked');
  assert.equal(again.runs[0].id, 101);
  // A fresh process with an empty ledger still finds the run by its name and does not dispatch.
  const fresh = await dispatchRun({ github, repo: REPO, dispatchId: ID, ledger: tmpLedger(), dryRun: false });
  assert.equal(fresh.state, 'linked');
  assert.equal(state.posts.length, 1);
});

test('a claim without a visible run (crash or slow start) is linked, never dispatched again', async () => {
  const { github, state } = fakeGitHub({ dispatchStatus: 'throw' });
  const ledger = tmpLedger();
  const first = await dispatchRun({ github, repo: REPO, dispatchId: ID, ledger, dryRun: false });
  assert.equal(first.state, 'unknown');
  const second = await dispatchRun({ github, repo: REPO, dispatchId: ID, ledger, dryRun: false });
  assert.equal(second.state, 'linked');
  assert.equal(second.entry.state, 'unknown');
  assert.equal(state.posts.length, 1);
});

test('an unreadable success response keeps the claim and links the run when it appears', async () => {
  const cases = [
    () => new Response('{', { status: 200 }),
    () => res(200, {}),
    () => res(200, { workflow_run_id: -1 }),
  ];
  for (const dispatchResponse of cases) {
    const { github, state } = fakeGitHub({ dispatchResponse });
    const options = { github, repo: REPO, dispatchId: ID, ledger: tmpLedger(), dryRun: false };
    const first = await dispatchRun(options);
    assert.equal(first.state, 'unknown');
    assert.equal(first.entry.state, 'unknown');
    assert.match(first.entry.reason, /valid workflow run ID/);
    const beforeRun = await dispatchRun(options);
    assert.equal(beforeRun.state, 'linked');
    assert.equal(beforeRun.entry.state, 'unknown');
    state.runs.push(run(101, { status: 'queued', conclusion: null }));
    const found = await dispatchRun(options);
    assert.equal(found.runs[0].id, 101);
    assert.equal(state.posts.length, 1);
  }
});

test('dispatch errors are classified: 403/404/422 failed with the missing permission, 5xx unknown, 204 accepted without id', async () => {
  for (const [status, expected, hint] of [[403, 'failed', /Actions \(write\)/], [404, 'failed', /Actions: write/], [422, 'failed', /dispatch_id/], [502, 'unknown', undefined]]) {
    const { github } = fakeGitHub({ dispatchStatus: status });
    const out = await dispatchRun({ github, repo: REPO, dispatchId: ID, ledger: tmpLedger(), dryRun: false });
    assert.equal(out.state, expected, `status ${status}`);
    if (hint) assert.match(out.entry.reason, hint);
  }
  const { github } = fakeGitHub({ dispatchStatus: 204 });
  const out = await dispatchRun({ github, repo: REPO, dispatchId: ID, ledger: tmpLedger(), dryRun: false });
  assert.equal(out.state, 'accepted');
  assert.equal(out.entry.runId, null);
  const later = await readRunResult({ github, repo: REPO, dispatchId: ID });
  assert.equal(later.runId, 101); // found by its name
});

test('writes outside the allowlist are refused before the id is claimed', async () => {
  const { github } = fakeGitHub();
  const readOnly = new GitHub({ fetchImpl: github.fetch });
  const ledger = tmpLedger();
  await assert.rejects(dispatchRun({ github: readOnly, repo: REPO, dispatchId: ID, ledger, dryRun: false }), /read-only/);
  assert.equal(ledger.get(ID), undefined);
});

test('invalid dispatch ids are rejected (no colon, no spaces)', async () => {
  const { github } = fakeGitHub();
  await assert.rejects(dispatchRun({ github, repo: REPO, dispatchId: 'cmd:x', ledger: tmpLedger() }), /dispatchId/);
  await assert.rejects(readRunResult({ github, repo: REPO, dispatchId: 'A B' }), /dispatchId/);
});

test('read-back distinguishes queued, running, failed and cancelled runs', async () => {
  for (const [r, expected] of [
    [{ status: 'queued', conclusion: null }, 'accepted'],
    [{ status: 'in_progress', conclusion: null }, 'running'],
    [{ status: 'completed', conclusion: 'failure' }, 'failed'],
    [{ status: 'completed', conclusion: 'timed_out' }, 'failed'],
    [{ status: 'completed', conclusion: 'cancelled' }, 'cancelled'],
  ]) {
    const { github } = fakeGitHub({ existingRuns: [run(7, r)] });
    const out = await readRunResult({ github, repo: REPO, dispatchId: ID, runId: 7 });
    assert.equal(out.state, expected, JSON.stringify(r));
    assert.equal(out.verified, undefined);
  }
});

test('success: artifact downloaded without forwarding the token, text and dispatch id verified', async () => {
  const { github, state } = fakeGitHub({ existingRuns: [run(7)] });
  const out = await readRunResult({ github, repo: REPO, dispatchId: ID, runId: 7 });
  assert.equal(out.state, 'completed');
  assert.equal(out.verified, true);
  assert.equal(out.boundToDispatch, true);
  assert.equal(out.runId, 7);
  const [api, storage] = state.downloads;
  assert.equal(api.auth, 'Bearer test-token');
  assert.equal(api.redirect, 'manual');
  assert.equal(storage.auth, undefined);
});

test('success without a verifiable result is never reported as completed', async () => {
  const cases = [
    [{ missing: true }, 'failed', /missing/],
    [{ expired: true, files: {} }, 'unknown', /expired/],
    [{ corrupt: true }, 'unknown', /could not be read/],
    [{ huge: true }, 'unknown', /larger than/],
    [{ location: 'http://storage.example/blob/9.zip' }, 'unknown', /not a secure address/],
    [{ location: 'not an address' }, 'unknown', /not a secure address/],
    [{ files: { [SMOKE.resultFile]: 'SOMETHING_ELSE\n', [SMOKE.dispatchFile]: `${ID}\n` } }, 'failed', /unexpected/],
    [{ files: { [SMOKE.resultFile]: `${SMOKE.expected}\n`, [SMOKE.dispatchFile]: 'cmd-other\n' } }, 'unknown', /another dispatch/],
    [{ files: { [SMOKE.dispatchFile]: `${ID}\n` } }, 'failed', /lacks/],
    // review fix: the binding file is required, not optional
    [{ files: { [SMOKE.resultFile]: `${SMOKE.expected}\n` } }, 'failed', /not bound/],
  ];
  for (const [artifact, expected, reason] of cases) {
    const { github } = fakeGitHub({ existingRuns: [run(7)], artifact });
    const out = await readRunResult({ github, repo: REPO, dispatchId: ID, runId: 7 });
    assert.equal(out.state, expected, JSON.stringify(artifact));
    assert.match(out.reason, reason);
  }
});

test('the run read back must belong to the command; ambiguity and absence are visible', async () => {
  const other = fakeGitHub({ existingRuns: [run(8, { dispatchId: 'cmd-other' })] });
  assert.match((await readRunResult({ github: other.github, repo: REPO, dispatchId: ID, runId: 8 })).reason, /does not carry/);
  const two = fakeGitHub({ existingRuns: [run(8), run(9)] });
  const amb = await readRunResult({ github: two.github, repo: REPO, dispatchId: ID });
  assert.equal(amb.state, 'unknown');
  assert.deepEqual(amb.runs, [8, 9]);
  const none = fakeGitHub();
  assert.equal((await readRunResult({ github: none.github, repo: REPO, dispatchId: ID })).state, 'requested');
});

test('the outcome is registered in the ledger and can be read by any instance', async () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'colaib-wf-')), 'ledger');
  const { github } = fakeGitHub({ existingRuns: [run(7)] });
  const out = await readRunResult({ github, repo: REPO, dispatchId: ID, runId: 7 });
  new Ledger(dir).recordResult(ID, out);
  const saved = new Ledger(dir).result(ID);
  assert.equal(saved.state, 'completed');
  assert.equal(saved.runId, 7);
  assert.ok(saved.recordedAt);
});

test('review fix: a matching run on a later page blocks a new dispatch', async () => {
  const later = { ...run(55) };
  const filler = Array.from({ length: 100 }, (_, i) => run(1000 + i, { dispatchId: `cmd-other-${i}` }));
  const posts = [];
  const page2 = `${RUNS}&page=2`;
  const fetchImpl = async (url, init = {}) => {
    const path = url.replace('https://api.github.com', '');
    if ((init.method ?? 'GET') === 'POST') { posts.push(path); return res(200, { workflow_run_id: 1 }); }
    if (path === RUNS) return res(200, { workflow_runs: filler }, { link: `<https://api.github.com${page2}>; rel="next"` });
    if (path === page2) return res(200, { workflow_runs: [later] });
    return res(404, {});
  };
  const github = new GitHub({ fetchImpl, allowWrite: true, writeAllowlist: [REPO] });
  const out = await dispatchRun({ github, repo: REPO, dispatchId: ID, ledger: tmpLedger(), dryRun: false });
  assert.equal(out.state, 'linked');
  assert.equal(out.runs[0].id, 55);
  assert.equal(posts.length, 0);
});

test('review fix: an incomplete run search fails closed (no dispatch)', async () => {
  const posts = [];
  const fetchImpl = async (url, init = {}) => {
    const path = url.replace('https://api.github.com', '');
    if ((init.method ?? 'GET') === 'POST') { posts.push(path); return res(200, { workflow_run_id: 1 }); }
    const n = Number(/page=(\d+)/.exec(path)?.[1] ?? 1);
    return res(200, { workflow_runs: [] }, { link: `<https://api.github.com${RUNS}&page=${n + 1}>; rel="next"` });
  };
  const github = new GitHub({ fetchImpl, allowWrite: true, writeAllowlist: [REPO] });
  const ledger = tmpLedger();
  await assert.rejects(dispatchRun({ github, repo: REPO, dispatchId: ID, ledger, dryRun: false }), /incomplete/);
  assert.equal(posts.length, 0);
  assert.equal(ledger.get(ID), undefined);
});

test('review fix: ZIP limits are archive-wide (total size and entry count)', () => {
  const big = 'A'.repeat(300 * 1024);
  const many = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`f${i}.txt`, big])); // 1.5 MiB in total
  assert.throws(() => readZip(makeZip(many)), /size budget/);
  const lots = Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`f${i}.txt`, 'x']));
  assert.throws(() => readZip(makeZip(lots)), /entries/);
});

test('a verified run exports a read-only project snapshot with its evidence link', async () => {
  const { github } = fakeGitHub({ existingRuns: [run(101)] });
  const result = await readRunResult({ github, repo: REPO, dispatchId: ID, runId: 101 });
  const exported = snapshotFromCodexRun(REPO, result);
  assert.equal(exported.repo, REPO);
  assert.equal(exported.live, false);
  assert.equal(exported.observedAt, result.observedAt);
  assert.deepEqual(exported.humanActions, []);
  assert.equal(exported.executions.length, 1);
  const [execution] = exported.executions;
  assert.equal(execution.agent, 'Codex');
  assert.equal(execution.state, 'completed');
  assert.equal(execution.verified, true);
  assert.equal(execution.boundToDispatch, true);
  assert.equal(execution.source.url, result.runUrl);
});
