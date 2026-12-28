// The collaboration cycle of one pull request: who has to do what next?
//
//   review (Codex) -> repair (Claude) -> review ... -> full CI -> merge -> main CI -> done
//
// Everything is derived from GitHub, so any session can take over and two sessions reach the same
// answer. Nothing here writes. Each step that wakes an agent has a dispatch id that depends only on
// the pull request and its head: the same situation can never lead to a second request.
//
// Loop guard: at most `maxRepairs` automatic repairs per pull request. Which finding is "the same
// fault" cannot be established reliably, so every repair counts. That stops earlier, never later.

import { CODEX_CONNECTOR_LOGIN, codexReviewExecution } from './adapters/legacy-github.js';
import { TRUSTED_ASSOCIATIONS } from './snapshot.js';

export const MAX_REPAIRS = 2;
export const DEFAULT_CI_WORKFLOW = 'volledige-ci.yml';
const START_TIMEOUT_MS = 10 * 60_000; // Codex normally shows "running" within a minute
const RUN_TIMEOUT_MS = 60 * 60_000;
const DISPATCH_RE = /<!--\s*colaib-dispatch:([a-z0-9][a-z0-9._:-]{2,80})\s*-->/g;
const FINDINGS_RE = /<!--\s*codex-review-turn:[0-9a-f]+:findings\s*-->/;
const RED = new Set(['failure', 'timed_out', 'startup_failure', 'action_required']);

export const reviewDispatchId = (pr, headSha) => `review-${pr}-${headSha.slice(0, 12)}`;

const hasRole = (item) => TRUSTED_ASSOCIATIONS.has(item.author_association);
const isCodex = (item) => item.user?.login?.toLowerCase() === CODEX_CONNECTOR_LOGIN;

// `isTrusted` keeps an outsider from blocking a request by posting a marker first.
export function sentDispatches(comments, isTrusted = hasRole) {
  return new Set(comments.filter(isTrusted)
    .flatMap((c) => [...(c.body ?? '').matchAll(DISPATCH_RE)].map((m) => m[1])));
}

// Distinct heads that were sent back: by Codex with findings, or by a red CI.
export function repairRounds({ reviews = [], runs = [] }) {
  const heads = new Set();
  for (const review of reviews) {
    if (isCodex(review) && FINDINGS_RE.test(review.body ?? '')) heads.add(review.commit_id);
  }
  for (const run of runs) {
    if (run.status === 'completed' && RED.has(run.conclusion)) heads.add(run.head_sha);
  }
  return heads.size;
}

export function cycleStep(
  { pr, comments = [], reviews = [], runs = [], mainRuns = [] },
  { now = new Date(), maxRepairs = MAX_REPAIRS, isTrusted = hasRole } = {},
) {
  const headSha = pr.head.sha;
  const rounds = repairRounds({ reviews, runs });
  const step = (phase, waitingOn, extra = {}) => ({
    pr: pr.number, title: pr.title, url: pr.html_url, headSha, phase, waitingOn, repairs: Math.min(rounds, maxRepairs), ...extra,
  });
  const repair = (reason) => (rounds > maxRepairs
    ? step('stuck', 'owner', { reason: `still not right after ${maxRepairs} automatic repairs: ${reason}` })
    : step('repair', 'claude', { action: 'repair', dispatchId: `repair-${pr.number}-${headSha.slice(0, 12)}`, reason }));

  if (pr.merged_at) {
    const run = latest(mainRuns.filter((r) => r.head_sha === pr.merge_commit_sha));
    if (!run) return step('merged', null, { reason: 'no CI run on the merge commit' });
    if (run.status !== 'completed') return step('main_ci', 'ci', { since: run.created_at });
    if (run.conclusion === 'success') return step('done', null);
    return step('stuck', 'owner', { reason: `main is not green after the merge: ${run.conclusion}`, evidence: run.html_url });
  }
  if (pr.state !== 'open') return step('closed', null);
  if (pr.draft) return step('building', 'claude');

  // An outsider's request must neither hold back ours nor make a finished review look outdated.
  const review = codexReviewExecution(pr, comments.filter((c) => isCodex(c) || isTrusted(c)));
  const dispatchId = reviewDispatchId(pr.number, headSha);
  const requested = sentDispatches(comments, isTrusted).has(dispatchId);
  const evidence = review?.source.url;

  if (review?.state === 'failed') {
    return review.reason === 'usage_limit'
      ? step('blocked', 'codex', { reason: 'Codex reached its usage limit', evidence })
      : step('stuck', 'owner', { reason: 'the review failed', evidence });
  }
  if (review?.state === 'running') {
    return overdue(review.source.updatedAt, RUN_TIMEOUT_MS)
      ? step('stuck', 'owner', { reason: 'the review started but did not finish', evidence })
      : step('review', 'codex', { since: review.source.updatedAt, evidence });
  }
  if (review?.state !== 'completed') {
    // A pending request for an older head does not cover this one.
    if (!requested) {
      return step('review_needed', 'claude', { action: 'request_review', dispatchId });
    }
    const since = review?.source.updatedAt;
    return overdue(since, START_TIMEOUT_MS)
      ? step('stuck', 'owner', { reason: 'Codex did not start after the request', evidence })
      : step('review', 'codex', { since, evidence });
  }
  if (review.findings?.unresolved !== false) return repair('open findings from Codex');

  const run = latest(runs.filter((r) => r.head_sha === headSha && r.conclusion !== 'skipped'));
  if (!run) return step('ci_needed', 'claude', { action: 'start_ci', dispatchId: `ci-${pr.number}-${headSha.slice(0, 12)}` });
  if (run.status !== 'completed') return step('ci', 'ci', { since: run.created_at, evidence: run.html_url });
  if (run.conclusion !== 'success') return repair(`the full CI ended with ${run.conclusion}`);
  return step('ready', 'codex', { action: 'merge', dispatchId: `merge-${pr.number}-${headSha.slice(0, 12)}`, evidence: run.html_url });

  function overdue(since, limit) {
    const at = Date.parse(since ?? '');
    return Number.isFinite(at) && now.getTime() - at > limit;
  }
}

function latest(runs) {
  return runs.reduce((a, b) => (!a || Date.parse(b.created_at) >= Date.parse(a.created_at) ? b : a), undefined);
}

// Reads every open pull request plus the recently merged ones.
export async function readCycles(github, { repo, ciWorkflow = DEFAULT_CI_WORKFLOW, now = new Date(), mergedWithinDays = 7, isTrusted }) {
  const base = `/repos/${repo}`;
  const { data: open } = await github.getAll(`${base}/pulls?state=open&per_page=100`);
  const { data: closed } = await github.get(`${base}/pulls?state=closed&sort=updated&direction=desc&per_page=30`);
  const cutoff = now.getTime() - mergedWithinDays * 86_400_000;
  const merged = closed.filter((pr) => Date.parse(pr.merged_at ?? '') >= cutoff);
  // A workflow GitHub does not know has no runs. Say so: a wrong name must not look like waiting.
  let ciWorkflowFound = true;
  const allRuns = await github.getAll(
    `${base}/actions/workflows/${encodeURIComponent(ciWorkflow)}/runs?per_page=100`, 20, (data) => data.workflow_runs,
  ).then(({ data }) => data, (error) => {
    if (error.status !== 404) throw error;
    ciWorkflowFound = false;
    return [];
  });
  const steps = [];
  for (const pr of [...open, ...merged]) {
    const { data: comments } = await github.getAll(`${base}/issues/${pr.number}/comments?per_page=100`);
    const { data: reviews } = await github.getAll(`${base}/pulls/${pr.number}/reviews?per_page=100`);
    const runs = allRuns.filter((run) => run.head_branch === pr.head.ref && run.event === 'pull_request');
    // A merge by a workflow starts no push run, so the merge gate starts this check itself.
    const mainRuns = allRuns.filter((run) => ['push', 'workflow_dispatch'].includes(run.event));
    steps.push(cycleStep({ pr, comments, reviews, runs, mainRuns }, { now, isTrusted }));
  }
  return { repo, observedAt: now.toISOString(), ciWorkflowFound, cycles: steps };
}
