// Outbound direction: CoLaib -> agents. Dry-run is the default everywhere.
//
// Claude: an existing routine with an API trigger. POST /v1/claude_code/routines/{id}/fire with a
//   per-routine bearer token and {"text": ...}. The response only proves a session was CREATED
//   (execution state "accepted"), not that the work ran or finished.
// Codex: a PR comment "@codex review" (or "@codex <task>"). Acceptance is visible only through a
//   transient 👀 reaction; completion through the connector's codex-review-state marker.
//
// Each request carries a dispatch id (in the text / an HTML comment) so the resulting session or
// review can be correlated back, and the ledger prevents a second send of the same id.

export const ROUTINE_API_BASE = 'https://api.anthropic.com/v1/claude_code/routines';
export const ROUTINE_HEADERS = Object.freeze({
  'anthropic-version': '2023-06-01',
  'anthropic-beta': 'experimental-cc-routine-2026-04-01',
  'content-type': 'application/json',
});

const ROUTINE_ID_RE = /^trig_[A-Za-z0-9]+$/;
const DISPATCH_ID_RE = /^[a-z0-9][a-z0-9._:-]{2,80}$/;

function checkDispatchId(id) {
  if (!DISPATCH_ID_RE.test(id ?? '')) throw new Error('dispatchId must match [a-z0-9._:-], 3-81 chars');
}

export async function dispatchClaude({ routineId, token, text, dispatchId, ledger, dryRun = true, fetchImpl = globalThis.fetch, timeoutMs = 30_000 }) {
  checkDispatchId(dispatchId);
  if (!ROUTINE_ID_RE.test(routineId ?? '')) throw new Error('routineId must look like trig_...');
  if (!text?.trim()) throw new Error('text is required');
  const url = `${ROUTINE_API_BASE}/${routineId}/fire`;
  const body = { text: `${text.trim()}\n\n[colaib-dispatch:${dispatchId}]` };

  if (dryRun) {
    return { dryRun: true, request: { method: 'POST', url, headers: { ...ROUTINE_HEADERS, authorization: 'Bearer <redacted>' }, body } };
  }
  if (!token) throw new Error('token is required for a live dispatch');
  if (!ledger.claim(dispatchId, { agent: 'claude', routineId })) {
    return { duplicate: true, entry: ledger.get(dispatchId) };
  }
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { ...ROUTINE_HEADERS, authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    // Also after a timeout: the request may have reached the server. Do not retry automatically.
    ledger.update(dispatchId, { state: 'unknown', error: String(error.message ?? error) });
    return { state: 'unknown', entry: ledger.get(dispatchId) };
  }
  if (!response.ok) {
    // 4xx: not accepted, safe to report as failed. 5xx: unknown (may have been created).
    const state = response.status >= 500 ? 'unknown' : 'failed';
    ledger.update(dispatchId, { state, httpStatus: response.status });
    return { state, entry: ledger.get(dispatchId) };
  }
  const data = await response.json().catch(() => null);
  if (typeof data?.claude_code_session_id !== 'string' || !data.claude_code_session_id.trim()) {
    // The routine may already have fired. Keep the claim and preserve the uncertainty.
    ledger.update(dispatchId, { state: 'unknown', error: 'Response did not contain a session ID' });
    return { state: 'unknown', entry: ledger.get(dispatchId) };
  }
  ledger.update(dispatchId, {
    state: 'accepted',
    sessionId: data.claude_code_session_id,
    sessionUrl: data.claude_code_session_url,
  });
  return { state: 'accepted', entry: ledger.get(dispatchId) };
}

// Composes and (optionally) posts a Codex review request on a PR, with preconditions that mirror
// the reference workflow: exact head SHA and green checks on that head.
export async function dispatchCodex({ github, repo, pr, expectedHeadSha, note = '', dispatchId, ledger, dryRun = true, requireGreenChecks = true }) {
  checkDispatchId(dispatchId);
  const [owner, name] = repo.split('/');
  const pullPath = `/repos/${owner}/${name}/pulls/${pr}`;
  async function checkPull() {
    const { data: pull } = await github.get(pullPath);
    if (pull.state !== 'open') throw new Error(`PR #${pr} is not open`);
    if (pull.head.sha !== expectedHeadSha) {
      throw new Error(`head moved: expected ${expectedHeadSha}, PR is at ${pull.head.sha}`);
    }
  }

  await checkPull();
  if (requireGreenChecks) {
    const pageSize = 100;
    const checksPath = `/repos/${owner}/${name}/commits/${expectedHeadSha}/check-runs?per_page=${pageSize}`;
    const { data: firstPage } = await github.get(checksPath);
    const total = firstPage.total_count;
    if (!Number.isSafeInteger(total) || total < 0 ||
        !Array.isArray(firstPage.check_runs) || firstPage.check_runs.length !== Math.min(total, pageSize)) {
      throw new Error('incomplete check runs on the expected head');
    }
    const runs = [...firstPage.check_runs];
    for (let page = 2; runs.length < total; page += 1) {
      const { data: checks } = await github.get(`${checksPath}&page=${page}`);
      if (checks.total_count !== total || !Array.isArray(checks.check_runs) ||
          checks.check_runs.length !== Math.min(total - runs.length, pageSize)) {
        throw new Error('incomplete check runs on the expected head');
      }
      runs.push(...checks.check_runs);
    }
    const bad = runs.filter((r) => r.status !== 'completed' || !['success', 'skipped', 'neutral'].includes(r.conclusion));
    if (!runs.length || bad.length) {
      throw new Error(`checks not green on ${expectedHeadSha.slice(0, 7)} (${bad.map((r) => r.name).join(', ') || 'no runs'})`);
    }
  }
  const body = [`@codex review`, '', `Head: \`${expectedHeadSha}\``, note, `<!-- colaib-dispatch:${dispatchId} -->`]
    .filter((line) => line !== undefined)
    .join('\n')
    .trim();
  const path = `/repos/${owner}/${name}/issues/${pr}/comments`;
  if (dryRun) return { dryRun: true, request: { method: 'POST', path, body: { body } } };

  github.assertWritable(repo); // fail before claiming the id
  await checkPull(); // detect changes while checks were being fetched
  if (!ledger.claim(dispatchId, { agent: 'codex', repo, pr, headSha: expectedHeadSha })) {
    return { duplicate: true, entry: ledger.get(dispatchId) };
  }
  try {
    const comment = await github.post(repo, path, { body });
    ledger.update(dispatchId, { state: 'requested', commentUrl: comment.html_url, commentId: comment.id });
  } catch (error) {
    ledger.update(dispatchId, { state: 'unknown', error: String(error.message ?? error) });
  }
  return { state: ledger.get(dispatchId).state, entry: ledger.get(dispatchId) };
}
