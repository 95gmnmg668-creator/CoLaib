// Read-only adapter for an existing GitHub-based Claude/Codex workflow (the reference workflow).
// It derives CoLaib records from signals the workflow already produces, so that workflow does
// not have to change. Nothing here writes to GitHub.
//
// Signals used (all observed in the reference workflow, see docs/research/agent-communication.md):
//   - Codex connector comment marker:  <!-- codex-review-state:v1 {"code_review":{...}} -->
//   - Review labels on pull requests:   review: codex | review: klaar | review: wijzigingen
//   - A single pinned status comment:   <!-- claude-status:v1 --> with a "waiting on owner" section
//
// Every derived record carries `derived: true` and the source timestamp. CoLaib must present it as
// "last observed at", never as live status.

export const CODEX_CONNECTOR_LOGIN = 'chatgpt-codex-connector[bot]';
const CODEX_STATE_RE = /<!--\s*codex-review-state:v1\s+(\{[\s\S]*?\})\s*-->/;
// The connector posts this as a separate comment, next to a summary that only says "failed".
const CODEX_LIMIT_RE = /\breached your Codex usage limits?\b/i;
const CODEX_REQUEST_RE = /(^|\s)@codex review\b/i;

export const DEFAULT_LABELS = Object.freeze({
  reviewRequested: 'review: codex',
  approved: 'review: klaar',
  changesRequested: 'review: wijzigingen',
});

// A section title is a Markdown heading or a line that is bold only ("**Bij Alex**"); both
// styles occur in the reference workflow. The owner's name is configuration, not code.
const TITLE_RE = /^\s*(?:#{1,4}\s+(.+?)|\*\*(.+?)\*\*:?)\s*$/;

export function ownerSection(names = ['owner']) {
  const who = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return new RegExp(`^(wacht op|bij|waiting (on|for)|for)\\s+(the\\s+)?(${who})\\b`, 'i');
}

export const DEFAULT_OWNER_SECTION = ownerSection();

function sectionTitle(line) {
  const m = TITLE_RE.exec(line);
  return m ? (m[1] ?? m[2]).trim() : null;
}

function source(item, extra = {}) {
  return { url: item.html_url, updatedAt: item.updated_at ?? item.created_at, author: item.user?.login, ...extra };
}

// True when the connector itself reported that a review did not run (usage limit or failure).
export function codexReviewRefused(comments) {
  return comments.some((c) => {
    if (c.user?.login?.toLowerCase() !== CODEX_CONNECTOR_LOGIN) return false;
    if (CODEX_LIMIT_RE.test(c.body ?? '')) return true;
    try {
      return JSON.parse(CODEX_STATE_RE.exec(c.body ?? '')?.[1] ?? '{}').code_review?.status === 'failed';
    } catch {
      return false;
    }
  });
}

// Codex review execution for one PR, from issue comments. Returns an execution record or null.
export function codexReviewExecution(pr, comments) {
  const sorted = [...comments].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const lastRequest = sorted.filter((c) => CODEX_REQUEST_RE.test(c.body ?? '')).at(-1);
  let lastState = null;
  const lastLimit = sorted.filter((c) => c.user?.login?.toLowerCase() === CODEX_CONNECTOR_LOGIN
    && CODEX_LIMIT_RE.test(c.body ?? '')).at(-1);
  for (const comment of sorted) {
    if (comment.user?.login?.toLowerCase() !== CODEX_CONNECTOR_LOGIN) continue;
    const match = CODEX_STATE_RE.exec(comment.body ?? '');
    if (!match) continue;
    const updatedAt = Date.parse(comment.updated_at ?? comment.created_at);
    if (!Number.isFinite(updatedAt) || (lastState && updatedAt < lastState.updatedAt)) continue;
    try {
      lastState = { comment, updatedAt, state: JSON.parse(match[1]).code_review ?? {} };
    } catch {
      // Malformed marker: ignore, but keep the previous valid one.
    }
  }
  if (!lastRequest && !lastState) return null;

  const headSha = pr.head?.sha;
  const reviewedSha = lastState?.state.commit_sha;
  const requestedAt = lastRequest ? Date.parse(lastRequest.created_at) : 0;
  const stateAt = lastState?.updatedAt ?? 0;

  let state = 'unknown';
  let note;
  if (lastState && lastState.state.status === 'completed' && reviewedSha === headSha && stateAt >= requestedAt) {
    state = 'completed';
  } else if (lastState && lastState.state.status === 'running' && reviewedSha === headSha && stateAt >= requestedAt) {
    // The connector edits its summary comment in place and reports "running" while it works.
    state = 'running';
  } else if (lastState && lastState.state.status === 'failed' && reviewedSha === headSha && stateAt >= requestedAt) {
    state = 'failed';
  } else if (lastRequest && (!lastState || stateAt < requestedAt)) {
    // A request exists without a later receipt. The connector's 👀 reaction is transient, so the
    // only durable evidence is the request itself: it is "requested", not "running".
    state = 'requested';
  } else if (lastState && reviewedSha !== headSha) {
    state = 'unknown';
    note = 'last Codex review is for an older head; current head not reviewed';
  }
  let evidence = state === 'requested' ? lastRequest : (lastState?.comment ?? lastRequest);
  // The limit message names no commit, so it only explains a failure or an unanswered request.
  const limitReached = Boolean(lastLimit) && Date.parse(lastLimit.created_at) >= requestedAt
    && (state === 'failed' || state === 'requested');
  if (limitReached) {
    state = 'failed';
    note = 'Codex usage limit reached';
    evidence = lastLimit;
  }
  const anyFindings = lastState?.state.has_any_findings;
  const unresolvedFindings = lastState?.state.has_unresolved_findings;
  return {
    kind: 'execution',
    id: `codex-review:${pr.number}`,
    agent: 'codex',
    state,
    headSha,
    reviewedSha,
    // A failed review reports findings flags too, but it did not produce a judgement.
    findings: lastState && state !== 'failed'
      ? {
        any: typeof anyFindings === 'boolean' ? anyFindings : null,
        unresolved: typeof unresolvedFindings === 'boolean' ? unresolvedFindings : null,
      }
      : undefined,
    note,
    ...(limitReached ? { reason: 'usage_limit' } : {}),
    derived: true,
    source: source(evidence, { pr: pr.number }),
  };
}

// A completed review on the current head with no unresolved findings is a new result.
// A review that did not run is a blocker: nobody has judged the current head.
export function reviewResult(pr, execution, labels = DEFAULT_LABELS) {
  const names = (pr.labels ?? []).map((l) => l.name);
  if (execution?.state === 'completed' && execution.findings?.unresolved === false) {
    return {
      kind: 'result',
      id: `review-ok:${pr.number}:${pr.head.sha.slice(0, 12)}`,
      state: 'new',
      what: `Review passed on #${pr.number} (${pr.title})`,
      derived: true,
      related: [execution.id],
      source: execution.source,
    };
  }
  if (execution?.state === 'failed') {
    return {
      kind: 'blocker',
      id: `review-failed:${pr.number}`,
      state: 'open',
      what: execution.reason === 'usage_limit'
        ? `Review of #${pr.number} did not run: Codex usage limit reached`
        : `Review of #${pr.number} failed; the current head is not reviewed`,
      ...(execution.source.updatedAt ? { since: execution.source.updatedAt } : {}),
      derived: true,
      related: [execution.id],
      source: execution.source,
    };
  }
  if (names.includes(labels.changesRequested)) {
    // Changes requested are routine work for the builder: a blocker, not a human action.
    return {
      kind: 'blocker',
      id: `review-changes:${pr.number}`,
      state: 'open',
      what: `Review requested changes on #${pr.number}`,
      derived: true,
      source: source(pr, { pr: pr.number }),
    };
  }
  return null;
}

// Bullets under a "waiting on owner" heading of a pinned status comment become human actions.
// The legacy text does not carry why/next in a structured way, so these are marked incomplete:
// CoLaib shows them but asks the producing agent to adopt the protocol for full records.
export function ownerActionsFromStatus(comment, { section = DEFAULT_OWNER_SECTION, marker = 'claude-status:v1' } = {}) {
  const body = comment.body ?? '';
  if (!body.includes(marker)) return [];
  const lines = body.split('\n');
  const start = lines.findIndex((line) => {
    const title = sectionTitle(line);
    return title !== null && section.test(title);
  });
  if (start === -1) return [];
  const actions = [];
  for (const line of lines.slice(start + 1)) {
    if (sectionTitle(line) !== null) break;
    const bullet = /^\s*[-*]\s+(.*\S)\s*$/.exec(line);
    if (!bullet) continue;
    const what = bullet[1];
    actions.push({
      kind: 'human_action',
      id: `legacy:${hash(what)}`,
      state: 'open',
      what,
      why: '',
      where: comment.html_url,
      next: '',
      incomplete: ['why', 'next'],
      derived: true,
      source: source(comment),
    });
  }
  return actions;
}

// Small stable hash so the same legacy line keeps the same id across observations (dedupe).
export function hash(text) {
  let h = 2166136261;
  for (const ch of text.normalize('NFC')) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
