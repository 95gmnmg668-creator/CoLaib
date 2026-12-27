// Codex through a GitHub Actions workflow (openai/codex-action) in a private sandbox.
//
// Why this path: a review request posted by github-actions[bot] got no visible Codex reaction,
// while the same request from the owner's account did. A workflow run is started by CoLaib through
// the REST API, needs no human reaction or click, and has an id, a status and an artifact that
// CoLaib can read back.
//
// One command → at most one run:
//   1. The dispatch id is the CoLaib command id. It is passed as a workflow input and appears in the
//      run name, so a run can always be found again from the command, also after a restart.
//   2. Before dispatching, CoLaib looks for an existing run with that name. Found → link it, never
//      dispatch again (repeated processing).
//   3. The ledger claims the id before the POST (exclusive across processes). An uncertain outcome
//      is "unknown" and is never retried automatically: a retry could start a second paid run.
//   4. The workflow itself refuses to start Codex when another run with the same name exists
//      (defense in depth, see the sandbox workflow).
//
// Read-back: run status → execution state; on success the artifact is downloaded and both files are
// verified: the expected Codex text and the dispatch id (binds the artifact to this command).

import { readZip } from './zip.js';

export const SMOKE = Object.freeze({
  workflow: 'colaib-codex-smoke.yml',
  runNamePrefix: 'CoLaib Codex smoke',
  artifact: 'colaib-codex-result',
  resultFile: 'codex-result.txt',
  dispatchFile: 'colaib-dispatch.txt',
  expected: 'COLAIB_CODEX_SMOKE_OK',
});

const DISPATCH_ID_RE = /^[a-z0-9][a-z0-9._-]{2,80}$/; // no ':' so it is safe in run names and inputs

export const runName = (dispatchId, spec = SMOKE) => `${spec.runNamePrefix} ${dispatchId}`;

function split(repo) {
  const [owner, name] = repo.split('/');
  if (!owner || !name) throw new Error(`repo must be owner/name, got ${repo}`);
  return { owner, name };
}

function checkId(dispatchId) {
  if (!DISPATCH_ID_RE.test(dispatchId ?? '')) throw new Error('dispatchId must match [a-z0-9._-], 3-81 chars');
}

// All runs of the workflow whose name carries this dispatch id. Follows every page: a run beyond the
// first page must still block a new dispatch. If the search cannot be completed (page cap reached),
// it throws, so callers fail closed instead of dispatching again.
export const MAX_RUN_PAGES = 20; // 2,000 runs

export async function findRuns(github, { repo, dispatchId, spec = SMOKE, maxPages = MAX_RUN_PAGES }) {
  const { owner, name } = split(repo);
  const wanted = runName(dispatchId, spec);
  const matches = [];
  let path = `/repos/${owner}/${name}/actions/workflows/${spec.workflow}/runs?event=workflow_dispatch&per_page=100`;
  for (let page = 0; path; page += 1) {
    if (page >= maxPages) throw new Error(`run search incomplete after ${maxPages} pages; refusing to decide`);
    const { data, next } = await github.get(path);
    matches.push(...(data.workflow_runs ?? []).filter((run) => run.display_title === wanted || run.name === wanted));
    const nextUrl = next ?? github.cache.get(path)?.next;
    path = nextUrl ? nextUrl.replace(github.apiBase, '') : null;
  }
  return matches;
}

function permissionHint(status) {
  if (status === 403) return 'missing permission: Actions (write) on the sandbox repository, or the workflow is disabled';
  if (status === 404) return 'workflow not found, or no access to the repository (needs Actions: write and Contents: read)';
  if (status === 422) return 'workflow does not accept this ref or input (is dispatch_id declared and the ref correct?)';
  return undefined;
}

export async function dispatchRun({ github, repo, ref = 'main', dispatchId, ledger, dryRun = true, spec = SMOKE, fetchImpl }) {
  checkId(dispatchId);
  const { owner, name } = split(repo);
  const path = `/repos/${owner}/${name}/actions/workflows/${spec.workflow}/dispatches`;
  const body = { ref, inputs: { dispatch_id: dispatchId }, return_run_details: true };

  // Repeated processing: an earlier run (or claim) for this command wins.
  const existing = await findRuns(github, { repo, dispatchId, spec });
  if (existing.length) {
    return { state: 'linked', duplicate: true, runs: existing.map((r) => ({ id: r.id, url: r.html_url, status: r.status, conclusion: r.conclusion })), anomaly: existing.length > 1 ? `${existing.length} runs carry this dispatch id` : undefined };
  }
  if (dryRun) return { dryRun: true, request: { method: 'POST', path, body } };

  github.assertWritable(repo); // fail before claiming
  if (!ledger.claim(dispatchId, { agent: 'codex', transport: 'workflow_dispatch', repo, workflow: spec.workflow, ref })) {
    return { state: 'linked', duplicate: true, entry: ledger.get(dispatchId) };
  }
  let response;
  try {
    response = await (fetchImpl ?? github.fetch)(`${github.apiBase}${path}`, {
      method: 'POST',
      headers: github.headers({ 'content-type': 'application/json' }),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(github.writeTimeoutMs),
    });
  } catch (error) {
    ledger.update(dispatchId, { state: 'unknown', error: String(error.message ?? error) });
    return { state: 'unknown', entry: ledger.get(dispatchId) };
  }
  if (response.status === 200) {
    const data = await response.json().catch(() => null);
    if (!Number.isSafeInteger(data?.workflow_run_id) || data.workflow_run_id <= 0) {
      // GitHub may have started the run even though its response cannot identify it.
      ledger.update(dispatchId, { state: 'unknown', reason: 'GitHub response did not contain a valid workflow run ID' });
      return { state: 'unknown', entry: ledger.get(dispatchId) };
    }
    ledger.update(dispatchId, { state: 'accepted', runId: data.workflow_run_id, runUrl: data.html_url });
    return { state: 'accepted', entry: ledger.get(dispatchId) };
  }
  if (response.status === 204) {
    // Older API behaviour: accepted, but no run id. The run is found later by its name.
    ledger.update(dispatchId, { state: 'accepted', runId: null });
    return { state: 'accepted', entry: ledger.get(dispatchId) };
  }
  const state = response.status >= 500 ? 'unknown' : 'failed';
  ledger.update(dispatchId, { state, httpStatus: response.status, reason: permissionHint(response.status) });
  return { state, entry: ledger.get(dispatchId) };
}

const MAX_ARTIFACT_BYTES = 2 * 1024 * 1024; // expected: two tiny text files
const DOWNLOAD_TIMEOUT_MS = 30_000;

// Stops while downloading, so an unexpectedly large file never fills the memory.
async function readLimited(response, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new Error(`artifact is larger than ${limit} bytes`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function downloadArtifact(github, url, fetchImpl) {
  const doFetch = fetchImpl ?? github.fetch;
  // GitHub answers with a redirect to short-lived storage. Follow it manually and without the
  // Authorization header, so the token never leaves api.github.com.
  const signal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
  const first = await doFetch(url, { headers: github.headers(), redirect: 'manual', signal });
  let response = first;
  if (first.status >= 300 && first.status < 400) {
    const location = first.headers.get('location');
    if (!location) throw new Error('artifact redirect without location');
    if (!URL.canParse(location) || new URL(location).protocol !== 'https:') {
      throw new Error('artifact redirect is not a secure address');
    }
    response = await doFetch(location, { redirect: 'follow', signal });
  }
  if (!response.ok) throw new Error(`artifact download failed: ${response.status}`);
  return readLimited(response, MAX_ARTIFACT_BYTES);
}

const stripFinalNewline = (text) => text.replace(/\r?\n$/, '');

// Reads one run back and turns it into a CoLaib execution record. Never claims more than the
// evidence shows: "completed" requires a successful run AND a verified artifact.
export async function readRunResult({ github, repo, dispatchId, runId, spec = SMOKE, fetchImpl }) {
  checkId(dispatchId);
  const { owner, name } = split(repo);
  let run;
  if (runId) {
    ({ data: run } = await github.get(`/repos/${owner}/${name}/actions/runs/${runId}`));
  } else {
    const runs = await findRuns(github, { repo, dispatchId, spec });
    if (runs.length > 1) return record({ state: 'unknown', reason: `${runs.length} runs carry this dispatch id`, runs: runs.map((r) => r.id) });
    run = runs[0];
    if (!run) return record({ state: 'requested', reason: 'no run with this dispatch id is visible yet' });
  }
  // Binding: the run we read must belong to this command.
  if (run.display_title !== runName(dispatchId, spec) && run.name !== runName(dispatchId, spec)) {
    return record({ state: 'unknown', reason: `run ${run.id} does not carry dispatch id ${dispatchId}`, run });
  }
  if (run.status !== 'completed') {
    return record({ state: run.status === 'in_progress' ? 'running' : 'accepted', run });
  }
  if (run.conclusion !== 'success') {
    const state = run.conclusion === 'cancelled' ? 'cancelled' : 'failed';
    return record({ state, reason: `run concluded ${run.conclusion}`, run });
  }
  const { data: listing } = await github.get(`/repos/${owner}/${name}/actions/runs/${run.id}/artifacts?per_page=100`);
  const artifact = (listing.artifacts ?? []).find((a) => a.name === spec.artifact);
  if (!artifact) return record({ state: 'failed', reason: `run succeeded but artifact ${spec.artifact} is missing`, run });
  if (artifact.expired) return record({ state: 'unknown', reason: `artifact ${spec.artifact} has expired; result can no longer be verified`, run });
  let files;
  try {
    files = readZip(await downloadArtifact(github, artifact.archive_download_url, fetchImpl));
  } catch (error) {
    return record({ state: 'unknown', reason: `artifact could not be read: ${error.message}`, run });
  }
  const result = files.get(spec.resultFile);
  const boundId = files.get(spec.dispatchFile);
  if (!result) return record({ state: 'failed', reason: `artifact lacks ${spec.resultFile}`, run });
  // Both checks are required: without the binding file the artifact cannot be tied to this command.
  if (!boundId) return record({ state: 'failed', reason: `artifact lacks ${spec.dispatchFile}; result not bound to this command`, run, verified: false });
  if (stripFinalNewline(boundId.toString('utf8')) !== dispatchId) {
    return record({ state: 'unknown', reason: 'artifact belongs to another dispatch id', run });
  }
  const text = stripFinalNewline(result.toString('utf8'));
  if (text !== spec.expected) {
    return record({ state: 'failed', reason: 'unexpected Codex result text', run, verified: false });
  }
  return record({ state: 'completed', run, verified: true, artifactId: artifact.id, boundToDispatch: true });

  function record({ state, reason, run: r, verified, artifactId, runs, boundToDispatch }) {
    const rec = { kind: 'execution', id: `codex-run:${dispatchId}`, agent: 'codex', state, dispatch: dispatchId, observedAt: new Date().toISOString() };
    if (r) Object.assign(rec, { runId: r.id, runUrl: r.html_url, runAttempt: r.run_attempt, conclusion: r.conclusion ?? null });
    if (reason) rec.reason = reason;
    if (verified !== undefined) rec.verified = verified;
    if (artifactId) rec.artifactId = artifactId;
    if (boundToDispatch !== undefined) rec.boundToDispatch = boundToDispatch;
    if (runs) rec.runs = runs;
    return rec;
  }
}

export const FINAL_STATES = new Set(['completed', 'failed', 'cancelled']);
