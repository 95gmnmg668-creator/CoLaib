// The collaboration cycle of one pull request: who has to do what next?
//
//   review (Codex) -> repair (Claude) -> review ... -> full CI -> merge -> main CI -> done
//
// Codex accepts only reviews through GitHub, so it cannot merge. A repository with a merge gate
// passes `mergedBy: 'gate'`; without one a ready pull request waits for the owner.
//
// Everything is derived from GitHub, so any session can take over and two sessions reach the same
// answer. Nothing here writes. Each step that wakes an agent has a dispatch id that depends only on
// the pull request and its head: the same situation can never lead to a second request.
//
// Loop guard: at most `maxRepairs` automatic repairs for the same fault, and at most `maxRounds` for one
// pull request whatever the faults are. The same fault means the same finding title in the same file, or
// a red CI. A reviewer can word one fault in two ways; the total limit covers that.

import { CODEX_CONNECTOR_LOGIN, codexReviewExecution } from './adapters/legacy-github.js';
import { TRUSTED_ASSOCIATIONS } from './snapshot.js';

export const MAX_REPAIRS = 2;
export const MAX_ROUNDS = 5;
export const ALL_CHECKS = 'all';
const START_TIMEOUT_MS = 10 * 60_000; // Codex normally shows "running" within a minute
const RUN_TIMEOUT_MS = 60 * 60_000;
const DISPATCH_RE = /<!--\s*colaib-dispatch:([a-z0-9][a-z0-9._:-]{2,80})\s*-->/g;
const FINDINGS_RE = /<!--\s*codex-review-turn:[0-9a-f]+:findings\s*-->/;
const FINDING_RE = /<!--\s*codex-code-review-finding:/;
const GREEN = new Set(['success', 'neutral']);
const RED = new Set(['failure', 'timed_out', 'startup_failure', 'action_required']);

export const reviewDispatchId = (pr, headSha) => `review-${pr}-${headSha.slice(0, 12)}`;

const hasRole = (item) => TRUSTED_ASSOCIATIONS.has(item.author_association);
const isCodex = (item) => item.user?.login?.toLowerCase() === CODEX_CONNECTOR_LOGIN;

// `isTrusted` keeps an outsider from blocking a request by posting a marker first.
export function sentDispatches(comments, isTrusted = hasRole) {
  return new Set(comments.filter(isTrusted)
    .flatMap((c) => [...(c.body ?? '').matchAll(DISPATCH_RE)].map((m) => m[1])));
}

const findingTitle = (body) => (/\*\*(.+?)\*\*/s.exec(body)?.[1] ?? '').replace(/<[^>]+>|!\[[^\]]*\]\([^)]*\)/g, '').trim();

// Counts the heads that were sent back: in total, and for the most repeated fault that is still there on
// `headSha`. A fault that was fixed earlier must not use up the attempts of a new one.
export function repairRounds({ reviews = [], findings = [], runs = [] }, headSha) {
  const heads = new Set();
  const byFault = new Map();
  const add = (fault, head) => {
    heads.add(head);
    if (fault) byFault.set(fault, (byFault.get(fault) ?? new Set()).add(head));
  };
  for (const review of reviews) {
    if (isCodex(review) && FINDINGS_RE.test(review.body ?? '')) add(null, review.commit_id);
  }
  for (const finding of findings) {
    if (isCodex(finding) && FINDING_RE.test(finding.body ?? '')) {
      add(`${finding.path}: ${findingTitle(finding.body)}`, finding.original_commit_id);
    }
  }
  for (const run of runs) {
    if (run.status === 'completed' && RED.has(run.conclusion)) add('ci', run.head_sha);
  }
  const [outcome] = combineRuns(runs.filter((run) => run.head_sha === headSha));
  if (!RED.has(outcome?.conclusion)) byFault.get('ci')?.delete(headSha); // red first, repeated since
  const present = [...byFault.values()].filter((onHeads) => onHeads.has(headSha));
  return { total: heads.size, sameFault: Math.max(0, ...present.map((onHeads) => onHeads.size)) };
}

// Without one workflow that decides, all pull request workflows on a head count together: one red run
// makes the head red, and it is only green when every latest run is finished and green.
export function combineRuns(runs) {
  const byHead = Map.groupBy(runs, (run) => run.head_sha);
  return [...byHead.values()].map((onHead) => {
    const newest = [...Map.groupBy(onHead, (run) => run.workflow_id).values()].map(latest);
    return newest.find((run) => run.status === 'completed' && RED.has(run.conclusion))
      ?? newest.find((run) => run.status === 'completed' && !['success', 'skipped', 'neutral'].includes(run.conclusion))
      ?? newest.find((run) => run.status !== 'completed')
      ?? newest.find((run) => run.conclusion === 'success')
      ?? newest[0];
  });
}

export function cycleStep(
  { pr, comments = [], reviews = [], findings = [], runs = [], mainRuns = [] },
  {
    now = new Date(), maxRepairs = MAX_REPAIRS, maxRounds = MAX_ROUNDS,
    isTrusted = hasRole, mergedBy = 'owner', ciStartsItself = false,
  } = {},
) {
  const headSha = pr.head.sha;
  const rounds = repairRounds({ reviews, findings, runs }, headSha);
  const step = (phase, waitingOn, extra = {}) => ({
    pr: pr.number, title: pr.title, url: pr.html_url, headSha, phase, waitingOn, repairs: rounds.total, ...extra,
  });
  // `stop` says which kind of stop this is, so that an interface can explain it in its own words.
  const stuck = (stop, reason, evidence) => step('stuck', 'owner', { stop, reason, evidence });
  const repair = (reason) => {
    if (rounds.sameFault > maxRepairs) {
      return stuck('same_fault', `the same fault came back after ${maxRepairs} automatic repairs: ${reason}`);
    }
    if (rounds.total > maxRounds) return stuck('too_many_rounds', `not right after ${maxRounds} repair rounds: ${reason}`);
    return step('repair', 'claude', { action: 'repair', dispatchId: `repair-${pr.number}-${headSha.slice(0, 12)}`, reason });
  };
  // Only a red CI is a fault to repair, and `repairRounds` counts exactly those. A CI that was stopped says
  // nothing about the code, and whoever stopped it may have had a reason: no agent starts it again.
  const notGreen = (run) => (RED.has(run.conclusion)
    ? repair(`the CI ended with ${run.conclusion}`)
    : stuck('ci_stopped', `the CI did not finish: ${run.conclusion}`, run.html_url));

  if (pr.merged_at) {
    const run = latest(mainRuns.filter((r) => r.head_sha === pr.merge_commit_sha && r.conclusion !== 'skipped'));
    if (!run) return step('merged', null, { reason: 'no CI run on the merge commit' });
    if (run.status !== 'completed') return step('main_ci', 'ci', { since: run.created_at });
    if (run.conclusion === 'success') return step('done', null);
    // A newer push to main cancels this run and is checked itself. That needs nobody's attention.
    if (run.conclusion === 'cancelled') return step('merged', null, { reason: 'the CI on the merge commit was cancelled', evidence: run.html_url });
    return stuck('main_red', `main is not green after the merge: ${run.conclusion}`, run.html_url);
  }
  if (pr.state !== 'open') return step('closed', null);
  if (pr.draft) return step('building', 'claude');

  // An outsider's request must neither hold back ours nor make a finished review look outdated.
  const review = codexReviewExecution(pr, comments.filter((c) => isCodex(c) || isTrusted(c)));
  const dispatchId = reviewDispatchId(pr.number, headSha);
  const requested = sentDispatches(comments, isTrusted).has(dispatchId);
  const evidence = review?.source.url;

  // `runs` keeps every earlier failure for the repair count; only the outcome of this head is combined.
  const outcomes = ciStartsItself ? combineRuns(runs) : runs;
  const run = latest(outcomes.filter((r) => r.head_sha === headSha && r.conclusion !== 'skipped'));

  if (review?.state === 'failed') {
    return review.reason === 'usage_limit'
      ? step('blocked', 'codex', { reason: 'Codex reached its usage limit', evidence })
      : stuck('review_failed', 'the review failed', evidence);
  }
  if (review?.state === 'running') {
    return overdue(review.source.updatedAt, RUN_TIMEOUT_MS)
      ? stuck('review_unfinished', 'the review started but did not finish', evidence)
      : step('review', 'codex', { since: review.source.updatedAt, evidence });
  }
  if (review?.state !== 'completed') {
    // A pending request for an older head does not cover this one.
    if (!requested) {
      // A CI that starts by itself comes first: a review is only requested for a green head.
      if (ciStartsItself && run && run.status !== 'completed') return step('ci', 'ci', { since: run.created_at, evidence: run.html_url });
      if (ciStartsItself && run && !GREEN.has(run.conclusion)) return notGreen(run);
      return step('review_needed', 'claude', { action: 'request_review', dispatchId });
    }
    const since = review?.source.updatedAt;
    return overdue(since, START_TIMEOUT_MS)
      ? stuck('review_not_started', 'Codex did not start after the request', evidence)
      : step('review', 'codex', { since, evidence });
  }
  if (review.findings?.unresolved !== false) return repair('open findings from Codex');

  // Path filters can mean that no workflow applies to this change. Say so instead of claiming green.
  if (!run && ciStartsItself) return step('ready', mergedBy, { action: 'merge', reason: 'no CI ran for this change' });
  if (!run) return step('ci_needed', 'claude', { action: 'start_ci', dispatchId: `ci-${pr.number}-${headSha.slice(0, 12)}` });
  if (run.status !== 'completed') return step('ci', 'ci', { since: run.created_at, evidence: run.html_url });
  if (!GREEN.has(run.conclusion)) return notGreen(run);
  // The gate acts once the CI and the review are both ready. When it does not, waiting longer changes nothing.
  // Every workflow counts, not only the one that stands for the combined outcome.
  const readySince = [review.source.updatedAt, ...runs.filter((r) => r.head_sha === headSha).map((r) => r.updated_at)];
  const waiting = readySince.every((since) => overdue(since, START_TIMEOUT_MS));
  if (mergedBy === 'gate' && waiting) {
    return stuck('gate_silent', 'the merge gate did not merge a ready pull request', run.html_url);
  }
  return step('ready', mergedBy, { action: 'merge', dispatchId: `merge-${pr.number}-${headSha.slice(0, 12)}`, evidence: run.html_url });

  function overdue(since, limit) {
    const at = Date.parse(since ?? '');
    return Number.isFinite(at) && now.getTime() - at > limit;
  }
}

function latest(runs) {
  return runs.reduce((a, b) => (!a || Date.parse(b.created_at) >= Date.parse(a.created_at) ? b : a), undefined);
}

// A branch name can be used again, or by a fork. Older or foreign runs are not repairs of this one.
function belongsTo(pr, run) {
  return run.head_repository?.id === pr.head.repo?.id && Date.parse(run.created_at) >= Date.parse(pr.created_at);
}

// A merge is also an update, so nothing after the first older update can have been merged since.
async function closedSince(github, base, cutoff) {
  const closed = [];
  for (let page = 1; ; page += 1) {
    const { data } = await github.get(`${base}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`);
    closed.push(...data);
    if (data.length < 100 || Date.parse(data.at(-1).updated_at) < cutoff) return closed;
  }
}

const RUN_PAGES = 10; // GitHub returns at most 1000 runs for a filtered list

// Which checks of the default branch are red now, however long ago that started? A pull request leaves the
// overview some time after its merge, but a red main has to stay visible until a newer run is green.
// `unknown` names the workflows without any outcome in the runs GitHub returns: that is not the same as green.
export async function mainFailures(github, { repo, ciWorkflow = ALL_CHECKS }) {
  const base = `/repos/${repo}`;
  const { data: { default_branch: branch } } = await github.get(base);
  const { data: workflows } = await github.getAll(`${base}/actions/workflows?per_page=100`, 20, (data) => data.workflows);
  const failures = [];
  const unknown = [];
  for (const workflow of workflows) {
    // A workflow that was removed or switched off can never become green again.
    if (workflow.state !== 'active') continue;
    if (ciWorkflow !== ALL_CHECKS && workflow.path !== `.github/workflows/${ciWorkflow}`) continue;
    const { run, complete } = await lastOutcome(github, `${base}/actions/workflows/${workflow.id}/runs?branch=${encodeURIComponent(branch)}`);
    if (!complete) unknown.push(workflow.name);
    if (RED.has(run?.conclusion)) failures.push({ workflow: workflow.name, runId: run.id, url: run.html_url, since: run.updated_at });
  }
  return { failures, unknown };
}

// A merge that broke main is finished once main is green again. An unknown outcome is not a recovery.
export const recovered = (cycle, main) => (cycle?.stop === 'main_red' && main && !main.failures.length && !main.unknown.length
  ? { ...cycle, phase: 'done', waitingOn: null, stop: undefined, reason: 'main is green again' } : cycle);

// Whether what was sent back is repaired by now; undefined when nothing was sent back.
const REPAIRED = new Set(['ci_needed', 'ci', 'ready', 'merged', 'main_ci', 'done']);
export const repaired = ({ repairs, phase }) => (repairs > 0 ? REPAIRED.has(phase) : undefined);

// The newest run that says something about the branch. A cancelled or skipped run has no outcome. Any run of the
// same workflow can show that it works again, but only a push or a dispatched check can report the branch as red.
async function lastOutcome(github, path) {
  for (let page = 1; page <= RUN_PAGES; page += 1) {
    const { data: { workflow_runs: runs } } = await github.get(`${path}&status=completed&per_page=100&page=${page}`);
    const run = runs.find(({ event, conclusion }) => !event.startsWith('pull_request') // a fork can use the same branch name
      && (GREEN.has(conclusion) || (RED.has(conclusion) && ['push', 'workflow_dispatch'].includes(event))));
    if (run || runs.length < 100) return { run, complete: true };
  }
  return { complete: false };
}

// Reads every open pull request plus the recently merged ones.
//
// `ciWorkflow` names the workflow that decides, for a project that runs its full CI after the review.
// With 'all' every pull request workflow counts, for a project whose CI starts by itself.
export async function readCycles(github, {
  repo, ciWorkflow = ALL_CHECKS, mergedBy, now = new Date(), mergedWithinDays = 7, isTrusted,
}) {
  const base = `/repos/${repo}`;
  const { data: open } = await github.getAll(`${base}/pulls?state=open&per_page=100`);
  const cutoff = now.getTime() - mergedWithinDays * 86_400_000;
  const closed = await closedSince(github, base, cutoff);
  const merged = closed.filter((pr) => Date.parse(pr.merged_at ?? '') >= cutoff);
  const all = ciWorkflow === ALL_CHECKS;
  const runsPath = all ? `${base}/actions/runs` : `${base}/actions/workflows/${encodeURIComponent(ciWorkflow)}/runs`;
  // A workflow GitHub does not know has no runs. Say so: a wrong name must not look like waiting.
  let ciWorkflowFound = true;
  const readRuns = async (query) => {
    try {
      return (await github.getAll(`${runsPath}?${query}&per_page=100`, 20, (data) => data.workflow_runs)).data;
    } catch (error) {
      if (all || error.status !== 404) throw error;
      ciWorkflowFound = false;
      return [];
    }
  };
  const steps = [];
  for (const pr of [...open, ...merged]) {
    const { data: comments } = await github.getAll(`${base}/issues/${pr.number}/comments?per_page=100`);
    const { data: reviews } = await github.getAll(`${base}/pulls/${pr.number}/reviews?per_page=100`);
    const { data: findings } = await github.getAll(`${base}/pulls/${pr.number}/comments?per_page=100`);
    // One named workflow counts however it was started; otherwise only what the pull request started.
    const branch = `branch=${encodeURIComponent(pr.head.ref)}`;
    const runs = (await readRuns(all ? `event=pull_request&${branch}` : branch)).filter((run) => belongsTo(pr, run));
    // Scheduled and comment runs also carry the newest main commit, but say nothing about this merge.
    // A merge by a workflow starts no push run, so the merge gate dispatches the check itself.
    const onMain = pr.merged_at
      ? (await readRuns(`head_sha=${pr.merge_commit_sha}`)).filter((run) => ['push', 'workflow_dispatch'].includes(run.event))
      : [];
    const mainRuns = all ? combineRuns(onMain) : onMain;
    steps.push(cycleStep({ pr, comments, reviews, findings, runs, mainRuns }, {
      now, isTrusted, mergedBy, ciStartsItself: all,
    }));
  }
  return { repo, observedAt: now.toISOString(), ciWorkflowFound, cycles: steps };
}
