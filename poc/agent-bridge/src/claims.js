// One claim per work package, stored as a branch: vakantie/claim-<issue>. No extra infrastructure.
//
// The newest commit on that branch says who holds the package. Every change is a normal push of one
// commit on top of the state that was read. GitHub refuses it when someone else was first, so two
// sessions can never both hold a package, and a session that lost it notices at its next step.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const PREFIX = 'vakantie/';
const STATES = new Set(['active', 'paused']);

export const claimBranch = (issue) => `${PREFIX}claim-${issue}`;
export const workBranch = (issue) => `${PREFIX}werk-${issue}`;

export function parseClaim(commit, issue) {
  let data = {};
  try {
    data = JSON.parse(commit.message);
  } catch {
    // Reported below: an unreadable claim still holds the package.
  }
  const readable = data?.issue === issue && Number.isInteger(data.attempt) && data.attempt > 0
    && STATES.has(data.state) && typeof data.session === 'string' && typeof data.agent === 'string';
  if (!readable) throw new Error(`the claim of #${issue} is unreadable; nothing starts until it is repaired`);
  return { ...data, sha: commit.sha, at: commit.committer.date };
}

export async function readClaims(github, repo) {
  const { data: refs } = await github.getAll(`/repos/${repo}/git/matching-refs/heads/${PREFIX}claim-?per_page=100`);
  const claims = new Map();
  for (const { ref, object } of refs) {
    const issue = Number(/claim-([1-9]\d*)$/.exec(ref)?.[1]);
    if (!issue) continue;
    const { data: commit } = await github.get(`/repos/${repo}/git/commits/${object.sha}`);
    claims.set(issue, parseClaim(commit, issue));
  }
  return claims;
}

// Decides the next claim, without writing.
export function nextClaim(current, { issue, agent, session, action, reason, resetAt }) {
  if (!session?.trim()) throw new Error('a claim needs a session name');
  const base = { issue, agent, session };
  if (action === 'take') {
    // A pause was announced, so resuming it is not a failed attempt.
    const attempt = !current ? 1 : current.attempt + (current.state === 'paused' ? 0 : 1);
    return { ...base, attempt, state: 'active' };
  }
  if (!current || current.session !== session) throw new Error(`#${issue} is not held by this session; stop working on it`);
  if (action === 'keep') return { ...base, attempt: current.attempt, state: 'active' };
  if (action === 'pause') {
    if (!reason?.trim()) throw new Error('a pause needs a reason');
    if (resetAt !== undefined && !/(Z|[+-]\d{2}:\d{2})$/.test(resetAt)) throw new Error('the reset time needs an explicit offset');
    if (resetAt !== undefined && !Number.isFinite(Date.parse(resetAt))) throw new Error('the reset time is not a valid time');
    return { ...base, attempt: current.attempt, state: 'paused', reason, ...(resetAt ? { resetAt } : {}) };
  }
  throw new Error(`unknown claim action: ${action}`);
}

// Returns { held: true, claim } or { held: false } when someone else was first.
export async function writeClaim({ repo, dir, current, claim, exec = run }) {
  const git = async (...args) => (await exec('git', ['-C', dir, ...args])).stdout.trim();
  const origin = await git('remote', 'get-url', 'origin');
  // Both https://host/owner/name.git and git@host:owner/name.git.
  if (/[/:]([^/:]+\/[^/]+?)(\.git)?\/?$/.exec(origin)?.[1]?.toLowerCase() !== repo.toLowerCase()) {
    throw new Error(`${dir} is not a clone of ${repo}`);
  }
  const ref = `refs/heads/${claimBranch(claim.issue)}`;
  await git('fetch', '--quiet', 'origin', current ? ref : 'HEAD');
  const parent = await git('rev-parse', 'FETCH_HEAD');
  if (current && parent !== current.sha) return { held: false };
  const commit = await git('commit-tree', `${parent}^{tree}`, '-p', parent, '-m', JSON.stringify(claim));
  try {
    // The lease names the state that was read; an empty one means the branch may not exist yet.
    await git('push', '--quiet', `--force-with-lease=${ref}:${current?.sha ?? ''}`, 'origin', `${commit}:${ref}`);
  } catch (error) {
    if (/\[(remote )?rejected\]|stale info|fetch first|non-fast-forward/.test(error.stderr ?? '')) return { held: false };
    throw error;
  }
  return { held: true, claim: { ...claim, sha: commit } };
}
