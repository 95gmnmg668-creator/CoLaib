// Usage limits: what is really known, and when may work resume?
//
// Codex reports a reached limit as a comment, without a reset time. After a limit exactly one pull
// request asks again, at the known reset time or after a fixed pause. Only when Codex answers do the
// others follow. The dispatch id contains the limit it follows, so every limit gives one new attempt.
// Claude cannot report its own limit: a stopped session writes nothing. That shows up as a stalled
// claim (work.js), and the next scheduled run resumes it.

import { CODEX_CONNECTOR_LOGIN } from './adapters/legacy-github.js';
import { TRUSTED_ASSOCIATIONS } from './snapshot.js';
import { reviewDispatchId, sentDispatches } from './cycle.js';

export const RETRY_MS = 3 * 60 * 60_000;
const LIMIT_RE = /\breached your Codex usage limits?\b/i;
const STATE_RE = /<!--\s*codex-review-state:v1\s+(\{[\s\S]*?\})\s*-->/;
const RESET_RE = /<!--\s*colaib-reset:v1\s+(\{[\s\S]*?\})\s*-->/g;

const time = (value) => Date.parse(value ?? '') || 0;
const isCodex = (c) => c.user?.login?.toLowerCase() === CODEX_CONNECTOR_LOGIN;

function json(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// `pulls`: [{ cycle, comments }] of all pull requests in view.
export function codexCapacity(pulls, { now = new Date(), retryMs = RETRY_MS } = {}) {
  const comments = pulls.flatMap((p) => p.comments);
  const limitAt = Math.max(0, ...comments.filter((c) => isCodex(c) && LIMIT_RE.test(c.body ?? '')).map((c) => time(c.created_at)));
  const answeredAt = Math.max(0, ...comments.filter((c) => isCodex(c)
    && ['running', 'completed'].includes(json(STATE_RE.exec(c.body ?? '')?.[1])?.code_review?.status)).map((c) => time(c.updated_at)));
  const iso = (ms) => new Date(ms).toISOString();
  const blocked = pulls.filter((p) => p.cycle.phase === 'blocked').sort((a, b) => a.cycle.pr - b.cycle.pr);
  if (!limitAt) return { state: answeredAt ? 'available' : 'unknown', ...(answeredAt ? { observedAt: iso(answeredAt) } : {}), retry: [] };

  const dispatch = ({ cycle }) => ({
    pr: cycle.pr, headSha: cycle.headSha, dispatchId: `${reviewDispatchId(cycle.pr, cycle.headSha)}-na-${Math.floor(limitAt / 1000)}`,
  });
  const notSent = ({ dispatchId }) => !sentDispatches(comments).has(dispatchId);
  if (answeredAt > limitAt) return { state: 'available', observedAt: iso(answeredAt), retry: blocked.map(dispatch).filter(notSent) };

  const resets = comments.filter((c) => TRUSTED_ASSOCIATIONS.has(c.author_association))
    .flatMap((c) => [...(c.body ?? '').matchAll(RESET_RE)].map((m) => json(m[1])))
    .filter((r) => r?.agent === 'codex').map((r) => time(r.resetAt)).filter((t) => t > limitAt);
  const resetKnown = resets.length > 0;
  const retryAt = resetKnown ? Math.max(...resets) : limitAt + retryMs;
  const sent = [...sentDispatches(comments)].some((id) => id.endsWith(`-na-${Math.floor(limitAt / 1000)}`));
  return {
    state: 'limited', limitAt: iso(limitAt), retryAt: iso(retryAt), resetKnown,
    retry: now.getTime() >= retryAt && !sent ? blocked.slice(0, 1).map(dispatch) : [],
  };
}

export async function readCapacity(github, { repo, cycles, now = new Date() }) {
  const pulls = [];
  for (const cycle of cycles) {
    const { data: comments } = await github.getAll(`/repos/${repo}/issues/${cycle.pr}/comments?per_page=100`);
    pulls.push({ cycle, comments });
  }
  return {
    codex: codexCapacity(pulls, { now }),
    // No GitHub signal exists for this; claiming "available" would be a guess.
    claude: { state: 'unknown' },
  };
}
