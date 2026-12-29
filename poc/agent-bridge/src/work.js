// The approved backlog: which work package may an agent start or resume now?
//
// A work package is a GitHub issue with one marker in its body:
//   <!-- colaib-work:v1 {"priority":1,"agents":["claude"],"needs":[12],"areas":["src/a.js"]} -->
// Nothing starts without the owner's approval. An approval is a comment that names a digest of the
// title and body, so a package that changes afterwards has to be approved again.
//
// This file only reads and decides. Claiming (claims.js) is the single write that starts work.

import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { TRUSTED_ASSOCIATIONS } from './snapshot.js';
import { readClaims, workBranch } from './claims.js';
import { ALL_CHECKS, combineRuns, cycleStep, mainFailures, readCycles, recovered } from './cycle.js';

export const AGENTS = Object.freeze(['claude', 'codex']);
export const DECISION_LABEL = 'besluit-nodig';
export const MAX_ATTEMPTS = 3;
export const MAX_PARALLEL = 3;
export const LEASE_MS = 2 * 60 * 60_000; // no commit, claim or pull request activity for this long: stalled
const MAIN_CI_START_MS = 30 * 60_000;

const WORK_RE = /<!--\s*colaib-work:v1\s+(\{[\s\S]*?\})\s*-->/g;
const APPROVAL_RE = /<!--\s*colaib-approval:v1\s+(\{[\s\S]*?\})\s*-->/g;
const isTrusted = (item) => TRUSTED_ASSOCIATIONS.has(item.author_association);
const isIssueNumber = (n) => Number.isInteger(n) && n > 0;

export function workDigest({ title, body }) {
  const text = `${title}\n${body ?? ''}`.replaceAll('\r\n', '\n').normalize('NFC');
  return createHash('sha256').update(text).digest('hex');
}

// Returns null for an ordinary issue, otherwise the package with a list of errors.
export function parseWork(issue) {
  const matches = [...(issue.body ?? '').matchAll(WORK_RE)];
  if (!matches.length) return null;
  const base = {
    issue: issue.number, title: issue.title, url: issue.html_url, digest: workDigest(issue),
    priority: 3, agents: ['claude'], needs: [], areas: [],
  };
  if (matches.length > 1) return { ...base, errors: ['more than one work marker'] };
  let data;
  try {
    data = JSON.parse(matches[0][1]);
  } catch (error) {
    return { ...base, errors: [`invalid JSON: ${error.message}`] };
  }
  const { priority = 3, agents = ['claude'], needs = [], areas = [] } = data;
  const errors = [];
  if (!Number.isInteger(priority) || priority < 1 || priority > 5) errors.push('priority must be 1 (first) to 5');
  if (!Array.isArray(agents) || !agents.length || !agents.every((a) => AGENTS.includes(a))) errors.push(`agents must list ${AGENTS.join(' or ')}`);
  if (!Array.isArray(needs) || !needs.every(isIssueNumber)) errors.push('needs must list issue numbers');
  if (!Array.isArray(areas) || !areas.every((a) => typeof a === 'string' && isArea(a))) errors.push('areas must list paths inside the repository, without wildcards');
  return errors.length ? { ...base, errors } : { ...base, priority, agents, needs, areas, errors };
}

export function renderApproval(issue, source) {
  if (typeof source !== 'string' || !source.trim()) throw new Error('an approval needs a source: where did the owner approve this?');
  const json = JSON.stringify({ digest: workDigest(issue), source }).replaceAll('--', '-\\u002d');
  return `Goedgekeurd om zelfstandig uit te voeren. Bron: ${source.replaceAll('<!--', '')}\n\n<!-- colaib-approval:v1 ${json} -->`;
}

// 'approved' | 'changed' (approved text was edited later) | 'none'
export function approvalState(digest, comments) {
  const digests = comments.filter(isTrusted).flatMap((c) => [...(c.body ?? '').matchAll(APPROVAL_RE)])
    .flatMap((m) => {
      try {
        return [JSON.parse(m[1]).digest];
      } catch {
        return [];
      }
    });
  if (digests.includes(digest)) return 'approved';
  return digests.length ? 'changed' : 'none';
}

// The root of the repository becomes an empty string.
const normalizeArea = (area) => posix.join('/', area.trim()).replace(/^\/|\/$/g, '');
// Comparing text cannot see what a wildcard matches, or where a path outside the repository leads.
const isArea = (area) => Boolean(area.trim()) && !/[*?\\]/.test(area) && !/^\.\.(\/|$)/.test(posix.normalize(area.trim().replace(/^\/+/, '') || '.'));

// A package that names no areas may touch anything, so it never runs next to another one.
export function areasOverlap(a, b) {
  if (!a.length || !b.length) return true;
  return a.some((x) => b.some((y) => {
    const [p, q] = [normalizeArea(x), normalizeArea(y)];
    return !p || !q || p === q || p.startsWith(`${q}/`) || q.startsWith(`${p}/`);
  }));
}

function inCircle(number, packages) {
  const seen = new Set();
  const queue = [...(packages.get(number)?.needs ?? [])];
  while (queue.length) {
    const next = queue.pop();
    if (next === number) return true;
    if (seen.has(next)) continue;
    seen.add(next);
    queue.push(...(packages.get(next)?.needs ?? []));
  }
  return false;
}

// Phases of one package:
//   proposed | decision | stuck  -> waits for the owner
//   invalid                      -> the text of the package must be repaired
//   waiting                      -> waits for another package
//   paused                       -> waits for capacity
//   ready | stalled              -> may be started or resumed
//   busy | done
export function workState(work, { issue, comments, claim, cycle, branchAt, prAt, doneIssues, packages }, { now, leaseMs = LEASE_MS, maxAttempts = MAX_ATTEMPTS }) {
  // `fromCycle` marks a state that only repeats what the cycle of the pull request already says.
  const state = (phase, waitingOn, extra = {}) => ({
    ...work, phase, waitingOn, ...(claim ? { attempt: claim.attempt, holder: claim.agent } : {}), ...(cycle ? { cycle } : {}), ...extra,
  });
  if (doneIssues.has(work.issue)) return state('done', null);
  if (work.errors.length) return state('invalid', 'claude', { reason: work.errors.join('; ') });
  if (inCircle(work.issue, packages)) return state('invalid', 'claude', { reason: 'this package needs itself through other packages' });

  // An edit, a decision or a missing approval stops new work, also on a package that already runs.
  const approval = approvalState(work.digest, comments);
  if (approval !== 'approved') {
    return state('proposed', 'owner', { reason: approval === 'changed' ? 'the text changed after the approval' : 'not approved yet' });
  }
  if (issue.labels.some((l) => (l.name ?? l) === DECISION_LABEL)) return state('decision', 'owner', { reason: 'a decision is open on the issue' });
  if (cycle?.phase === 'stuck') return state('stuck', 'owner', { reason: cycle.reason, fromCycle: true });

  // The owner can add a prerequisite to a package that already runs.
  const open = work.needs.filter((n) => !doneIssues.has(n));
  if (open.length) return state('waiting', 'package', { openNeeds: open, reason: `needs ${open.map((n) => `#${n}`).join(', ')}` });
  if (cycle?.phase === 'ready' && cycle.waitingOn === 'owner') return state('decision', 'owner', { reason: 'ready to merge', fromCycle: true });

  if (claim) {
    if (cycle?.phase === 'blocked') return state('paused', 'codex', { reason: cycle.reason, fromCycle: true });
    // While Codex, the CI or the merge gate is at work, silence of the builder is expected.
    if (cycle && cycle.waitingOn !== 'claude') return state('busy', cycle.waitingOn, { fromCycle: true });
    if (claim.state === 'paused') {
      return Date.parse(claim.resetAt ?? '') > now.getTime()
        ? state('paused', claim.agent, { reason: claim.reason, resetAt: claim.resetAt })
        : state('stalled', claim.agent, { reason: `paused: ${claim.reason}` });
    }
    const activity = Math.max(...[claim.at, branchAt, prAt].map((t) => Date.parse(t ?? '') || 0));
    if (now.getTime() - activity <= leaseMs) return state('busy', claim.agent, { activityAt: new Date(activity).toISOString() });
    if (claim.attempt >= maxAttempts) return state('stuck', 'owner', { reason: `stopped ${maxAttempts} times without finishing` });
    return state('stalled', claim.agent, { reason: 'no activity, probably a usage limit or a stopped session', activityAt: new Date(activity).toISOString() });
  }
  return state('ready', null);
}

// A package that was stopped for a prerequisite must not keep the files that this prerequisite needs.
function waitsFor(states, work, issue) {
  if (work.phase !== 'waiting') return false;
  const seen = new Set();
  const queue = [...work.needs];
  while (queue.length) {
    const next = queue.pop();
    if (next === issue) return true;
    if (seen.has(next)) continue;
    seen.add(next);
    queue.push(...(states.find((s) => s.issue === next)?.needs ?? []));
  }
  return false;
}

// Chooses what this agent may take now. Resuming goes before starting something new.
export function planWork(states, { agent, maxParallel = MAX_PARALLEL }) {
  const claimed = states.filter((s) => s.attempt && s.phase !== 'done');
  // Only packages someone works on take a place: a stuck one must not hold up the rest. Every
  // claimed package keeps its files reserved, because its branch may hold unfinished work.
  let free = maxParallel - claimed.filter((s) => s.phase === 'busy').length;
  const next = [];
  const held = [];
  const started = [];
  const candidates = states.filter((s) => ['stalled', 'ready'].includes(s.phase) && s.agents.includes(agent))
    .sort((a, b) => Number(b.phase === 'stalled') - Number(a.phase === 'stalled') || a.priority - b.priority || a.issue - b.issue);
  for (const work of candidates) {
    // Two sessions that stepped back for each other are both stalled; the first in line goes on.
    const others = work.phase === 'stalled' ? claimed.filter((s) => s.phase !== 'stalled' || next.some((n) => n.issue === s.issue)) : [...claimed, ...started];
    const clash = others.find((o) => o.issue !== work.issue && areasOverlap(o.areas, work.areas) && !waitsFor(states, o, work.issue));
    if (free <= 0) held.push({ issue: work.issue, reason: `already ${maxParallel} packages at the same time` });
    else if (clash) held.push({ issue: work.issue, reason: `touches the same files as #${clash.issue}` });
    else {
      next.push({ issue: work.issue, action: work.phase === 'stalled' ? 'resume' : 'start', title: work.title, url: work.url, branch: workBranch(work.issue) });
      if (work.phase === 'ready') started.push(work);
      free -= 1;
    }
  }
  return { agent, next, held };
}

// Why the holder of a package must stop, or null when it may go on.
export function stopReason(state) {
  if (!state) return 'this package is not in the backlog any more';
  return ['done', 'invalid', 'proposed', 'decision', 'stuck', 'waiting'].includes(state.phase) ? state.reason ?? `this package is ${state.phase}` : null;
}

// A busy package can lose its place without a new claim: Codex answers after its limit, the owner takes a
// decision, or the owner approves other areas. All sessions go through the same line, so of two that
// cannot run together only the last one steps back, at its next checkpoint.
export function mustYield(states, issue, { maxParallel = MAX_PARALLEL } = {}) {
  const line = states.filter((s) => s.phase === 'busy').sort((a, b) => a.priority - b.priority || a.issue - b.issue);
  const placed = [];
  for (const work of line) {
    const clash = placed.find((s) => areasOverlap(s.areas, work.areas));
    const reason = clash ? `touches the same files as #${clash.issue}` : placed.length >= maxParallel ? `already ${maxParallel} packages at the same time` : null;
    if (work.issue === issue) return reason;
    if (!reason) placed.push(work);
  }
  return null;
}

// Two plans made at the same moment can together give out too much. Checked again after a claim.
export function claimConflict(states, issue, { maxParallel = MAX_PARALLEL } = {}) {
  const mine = states.find((s) => s.issue === issue);
  const stop = stopReason(mine);
  if (stop) return stop;
  const clash = states.find((s) => s.issue !== issue && s.attempt && !['done', 'stalled'].includes(s.phase) && areasOverlap(s.areas, mine.areas) && !waitsFor(states, s, issue));
  if (clash) return `touches the same files as #${clash.issue}`;
  return states.filter((s) => s.phase === 'busy').length > maxParallel ? `already ${maxParallel} packages at the same time` : null;
}

// `read` is a result of readCycles that the caller already has, with the outcome of mainFailures as `main`;
// reading them twice would double the requests.
export async function readWork(github, { repo, agent = 'claude', ciWorkflow, mergedBy, now = new Date(), leaseMs, maxAttempts, maxParallel, read }) {
  const base = `/repos/${repo}`;
  const { data: items } = await github.getAll(`${base}/issues?state=all&per_page=100`);
  const issues = items.filter((i) => !i.pull_request && isTrusted(i));
  const works = issues.map((issue) => ({ issue, work: parseWork(issue) })).filter(({ work }) => work);
  const packages = new Map(works.map(({ work }) => [work.issue, work]));
  const { cycles: readings, ciWorkflowFound, main: knownMain } = read ?? await readCycles(github, { repo, ciWorkflow, mergedBy, now });
  const { data: pulls } = await github.getAll(`${base}/pulls?state=all&per_page=100`);
  const claims = await readClaims(github, repo);

  const prOf = (number) => pulls.filter((pr) => pr.head.ref === workBranch(number) && pr.head.repo?.full_name?.toLowerCase() === repo.toLowerCase())
    .sort((a, b) => b.number - a.number)[0];
  // readCycles leaves out merges from before its window. Their check on main still counts: a failure
  // that nobody repaired must not turn into finished work by getting old.
  const older = new Map();
  for (const number of packages.keys()) {
    const pr = prOf(number);
    if (!pr?.merged_at || readings.some((c) => c.pr === pr.number)) continue;
    older.set(pr.number, cycleStep({ pr, mainRuns: await mainRunsOf(github, base, pr, ciWorkflow) }, { now, mergedBy }));
  }
  // The run of the merge itself stays red after a repair, so the state of main now decides.
  const broke = [...readings, ...older.values()].some((c) => c.stop === 'main_red');
  const main = knownMain ?? (broke ? await mainFailures(github, { repo, ciWorkflow }) : undefined);
  const cycles = readings.map((c) => recovered(c, main));
  const cycleOf = (number) => {
    const pr = prOf(number)?.number;
    return cycles.find((c) => c.pr === pr) ?? recovered(older.get(pr), main);
  };
  // Finished means merged with a green main. Path filters can mean that no CI ever runs on main, so
  // after half an hour without a run a merge counts too. The issue itself may stay open: a merge by a
  // workflow does not close it.
  const isDone = (issue) => {
    const closed = issue.state === 'closed' && issue.state_reason === 'completed';
    if (!packages.has(issue.number)) return closed;
    const pr = prOf(issue.number);
    const cycle = cycleOf(issue.number);
    if (!cycle) return closed;
    return cycle.phase === 'done' || (cycle.phase === 'merged' && now.getTime() - Date.parse(pr.merged_at) > MAIN_CI_START_MS);
  };
  const doneIssues = new Set(issues.filter(isDone).map((issue) => issue.number));

  const states = [];
  for (const { issue, work } of works) {
    const number = issue.number;
    const cycle = cycleOf(number);
    // Closed without a merge means cancelled, also when a pull request is still open: the holder stops.
    // After a merge that broke main, "not planned" is how the owner drops the package and frees its files.
    const dropped = issue.state_reason === 'not_planned' || !prOf(number)?.merged_at;
    if (issue.state === 'closed' && !doneIssues.has(number) && dropped) continue;
    const { data: comments } = await github.getAll(`${base}/issues/${number}/comments?per_page=100`);
    const claim = claims.get(number);
    const branchAt = claim ? await branchDate(github, base, workBranch(number)) : undefined;
    states.push(workState(work, {
      issue, comments, claim, cycle, branchAt, prAt: prOf(number)?.updated_at, doneIssues, packages,
    }, { now, leaseMs, maxAttempts }));
  }
  return { repo, observedAt: now.toISOString(), ciWorkflowFound, packages: states, plan: planWork(states, { agent, maxParallel }), cycles, claims, mergedAt: new Map(pulls.map((pr) => [pr.number, pr.merged_at])) };
}

// The same runs that readCycles counts for a recent merge.
async function mainRunsOf(github, base, pr, ciWorkflow = ALL_CHECKS) {
  const all = ciWorkflow === ALL_CHECKS;
  const path = all ? `${base}/actions/runs` : `${base}/actions/workflows/${encodeURIComponent(ciWorkflow)}/runs`;
  try {
    const { data } = await github.getAll(`${path}?head_sha=${pr.merge_commit_sha}&per_page=100`, 20, (page) => page.workflow_runs);
    const runs = data.filter((run) => ['push', 'workflow_dispatch'].includes(run.event));
    return all ? combineRuns(runs) : runs;
  } catch (error) {
    // readCycles already reports a workflow that GitHub does not know.
    if (!all && error.status === 404) return [];
    throw error;
  }
}

async function branchDate(github, base, branch) {
  try {
    const { data } = await github.get(`${base}/commits/${encodeURIComponent(branch)}`);
    return data.commit.committer.date;
  } catch (error) {
    // GitHub answers 422 for a branch that does not exist yet.
    if (error.status === 404 || error.status === 422) return undefined;
    throw error;
  }
}
