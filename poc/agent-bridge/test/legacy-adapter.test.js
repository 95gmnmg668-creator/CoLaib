import test from 'node:test';
import assert from 'node:assert/strict';
import { codexReviewExecution, reviewResult, ownerActionsFromStatus, ownerSection } from '../src/adapters/legacy-github.js';
import { comment, codexState, pull, SHA_OLD, SHA_NEW } from './fake-github.js';

test('request without receipt is "requested", never "running"', () => {
  const pr = pull(7, SHA_NEW);
  const exec = codexReviewExecution(pr, [comment(1, `@codex review\nHead: ${SHA_NEW}`, '2026-12-01T10:00:00Z')]);
  assert.equal(exec.state, 'requested');
  assert.equal(exec.derived, true);
});

test('receipt on the exact head after the request is "completed"', () => {
  const pr = pull(7, SHA_NEW);
  const exec = codexReviewExecution(pr, [
    comment(1, '@codex review', '2026-12-01T10:00:00Z'),
    comment(2, codexState(SHA_NEW), '2026-12-01T10:05:00Z', 'chatgpt-codex-connector[bot]'),
  ]);
  assert.equal(exec.state, 'completed');
  assert.deepEqual(exec.findings, { any: false, unresolved: false });
  assert.equal(reviewResult(pr, exec).kind, 'result');
});

test('a review of an older head does not count for the current head', () => {
  const pr = pull(7, SHA_NEW);
  const exec = codexReviewExecution(pr, [
    comment(1, '@codex review', '2026-12-01T10:00:00Z'),
    comment(2, codexState(SHA_OLD), '2026-12-01T10:05:00Z', 'chatgpt-codex-connector[bot]'),
  ]);
  assert.equal(exec.state, 'unknown');
  assert.match(exec.note, /older head/);
  assert.equal(reviewResult(pr, exec), null);
});

test('a new request after an old receipt is "requested" again', () => {
  const pr = pull(7, SHA_NEW);
  const exec = codexReviewExecution(pr, [
    comment(2, codexState(SHA_OLD), '2026-12-01T10:05:00Z', 'chatgpt-codex-connector[bot]'),
    comment(3, '@codex review', '2026-12-01T11:00:00Z'),
  ]);
  assert.equal(exec.state, 'requested');
});

test('unresolved findings are not a result; changes-requested label is a blocker, not a human action', () => {
  const pr = pull(7, SHA_NEW, ['review: wijzigingen']);
  const exec = codexReviewExecution(pr, [comment(2, codexState(SHA_NEW, { findings: true, unresolved: true }), '2026-12-01T10:05:00Z', 'chatgpt-codex-connector[bot]')]);
  const derived = reviewResult(pr, exec);
  assert.equal(derived.kind, 'blocker');
});

test('owner section of a pinned status comment yields incomplete, stable human actions', () => {
  const section = ownerSection(['Alex']);
  const body = ['<!-- claude-status:v1 -->', '## Nu', '- building', '## Wacht op Alex', '- Decide A', '- Approve package B', '## Daarna', '- later'].join('\n');
  const first = ownerActionsFromStatus(comment(9, body, '2026-12-01T10:00:00Z'), { section });
  const again = ownerActionsFromStatus(comment(9, body, '2026-12-01T12:00:00Z'), { section });
  assert.deepEqual(first.map((a) => a.what), ['Decide A', 'Approve package B']);
  assert.deepEqual(first.map((a) => a.id), again.map((a) => a.id));
  assert.deepEqual(first[0].incomplete, ['why', 'next']);
});

test('comments without the status marker are ignored', () => {
  assert.deepEqual(ownerActionsFromStatus(comment(9, '## Wacht op Alex\n- x', '2026-12-01T10:00:00Z')), []);
});

test('bold-line section titles are recognised and end at the next bold title', () => {
  const body = ['<!-- claude-status:v1 -->', '**Open PRs**', '- #1 building', '**Bij Alex**', '- Run the migration', '', '**Volgende stap:** merge'].join('\n');
  const actions = ownerActionsFromStatus(comment(9, body, '2026-12-01T10:00:00Z'), { section: ownerSection(['Alex']) });
  assert.deepEqual(actions.map((a) => a.what), ['Run the migration']);
});

test('connector summary with status "running" on the current head is "running"', () => {
  const pr = pull(7, SHA_NEW);
  const exec = codexReviewExecution(pr, [
    comment(1, '@codex review', '2026-12-01T10:00:00Z'),
    comment(2, codexState(SHA_NEW, { status: 'running' }), '2026-12-01T10:00:30Z', 'chatgpt-codex-connector[bot]'),
  ]);
  assert.equal(exec.state, 'running');
  assert.equal(reviewResult(pr, exec), null);
});

test('review fix: an old "running" summary does not count for a newer request on the same head', () => {
  const pr = pull(7, SHA_NEW);
  const exec = codexReviewExecution(pr, [
    comment(1, '@codex review', '2026-12-01T08:59:00Z'),
    comment(2, codexState(SHA_NEW, { status: 'running' }), '2026-12-01T09:00:00Z', 'chatgpt-codex-connector[bot]'),
    comment(3, '@codex review', '2026-12-01T10:00:00Z'),
  ]);
  assert.equal(exec.state, 'requested');
});

test('only a connector-authored summary counts as review evidence', () => {
  const pr = pull(7, SHA_NEW);
  const request = comment(1, '@codex review', '2026-12-01T10:00:00Z');
  const unrelated = comment(3, codexState(SHA_NEW), '2026-12-01T10:05:00Z', 'example-contributor');
  const authentic = comment(2, codexState(SHA_NEW, { findings: true, unresolved: true }),
    '2026-12-01T10:04:00Z', 'chatgpt-codex-connector[bot]');
  assert.equal(codexReviewExecution(pr, [unrelated]), null);
  const requested = codexReviewExecution(pr, [request, unrelated]);
  assert.equal(requested.state, 'requested');
  assert.equal(reviewResult(pr, requested), null);
  const completed = codexReviewExecution(pr, [request, authentic, unrelated]);
  assert.equal(completed.source.url, authentic.html_url);
  assert.equal(completed.findings.unresolved, true);
  assert.equal(reviewResult(pr, completed), null);
});

test('a completed review needs an explicit false unresolved flag to yield a passed result', () => {
  const pr = pull(7, SHA_NEW);
  const at = '2026-12-01T10:05:00Z';
  for (const body of [
    codexState(SHA_NEW).replace(',"has_unresolved_findings":false', ''),
    codexState(SHA_NEW, { unresolved: null }),
    codexState(SHA_NEW, { unresolved: 0 }),
  ]) {
    const execution = codexReviewExecution(pr, [comment(2, body, at, 'chatgpt-codex-connector[bot]')]);
    assert.equal(execution.state, 'completed');
    assert.equal(execution.findings.unresolved, null);
    assert.equal(reviewResult(pr, execution), null);
  }
  const confirmed = codexReviewExecution(pr, [
    comment(2, codexState(SHA_NEW), at, 'chatgpt-codex-connector[bot]'),
  ]);
  assert.equal(confirmed.findings.unresolved, false);
  assert.equal(reviewResult(pr, confirmed).kind, 'result');
});

test('the most recently updated connector summary takes precedence over a later-created comment', () => {
  const pr = pull(7, SHA_NEW);
  const connector = 'chatgpt-codex-connector[bot]';
  const running = comment(1, codexState(SHA_NEW, { status: 'running' }), '2026-12-01T10:00:00Z', connector);
  running.updated_at = '2026-12-01T10:15:00Z';
  const completed = comment(2, codexState(SHA_NEW), '2026-12-01T10:05:00Z', connector);
  const execution = codexReviewExecution(pr, [completed, running]);
  assert.equal(execution.state, 'running');
  assert.equal(execution.source.url, running.html_url);
  assert.equal(reviewResult(pr, execution), null);
});

const CONNECTOR = 'chatgpt-codex-connector[bot]';
const LIMIT = 'You have reached your Codex usage limits for code reviews.';
const failedReview = (sha = SHA_NEW) => codexState(sha, { findings: true, unresolved: true, status: 'failed' });

test('a failed review is a blocker and its findings flags are not a judgement', () => {
  const pr = pull(7, SHA_NEW);
  const execution = codexReviewExecution(pr, [
    comment(1, '@codex review', '2026-12-01T10:00:00Z'),
    comment(2, failedReview(), '2026-12-01T10:00:07Z', CONNECTOR),
  ]);
  assert.equal(execution.state, 'failed');
  assert.equal(execution.findings, undefined);
  const blocker = reviewResult(pr, execution);
  assert.equal(blocker.kind, 'blocker');
  assert.match(blocker.what, /failed; the current head is not reviewed/);
  assert.equal(blocker.since, '2026-12-01T10:00:07Z');
});

test('a Codex usage limit is named as the cause, with or without a failed summary', () => {
  const pr = pull(7, SHA_NEW);
  const request = comment(1, '@codex review', '2026-12-01T10:00:00Z');
  const limit = comment(3, LIMIT, '2026-12-01T10:00:09Z', CONNECTOR);
  for (const comments of [
    [request, comment(2, failedReview(), '2026-12-01T10:00:07Z', CONNECTOR), limit],
    [request, limit],
  ]) {
    const execution = codexReviewExecution(pr, comments);
    assert.equal(execution.state, 'failed');
    assert.equal(execution.source.url, limit.html_url);
    const blocker = reviewResult(pr, execution);
    assert.equal(blocker.what, 'Review of #7 did not run: Codex usage limit reached');
  }
});

test('an old, foreign or superseded limit message does not create a blocker', () => {
  const pr = pull(7, SHA_NEW);
  const request = comment(1, '@codex review', '2026-12-01T10:00:00Z');
  const limit = comment(2, LIMIT, '2026-12-01T10:00:09Z', CONNECTOR);
  const retried = codexReviewExecution(pr, [request, limit, comment(3, '@codex review', '2026-12-01T12:00:00Z')]);
  assert.equal(retried.state, 'requested');
  assert.equal(reviewResult(pr, retried), null);
  const foreign = codexReviewExecution(pr, [request, comment(2, LIMIT, '2026-12-01T10:00:09Z', 'example-contributor')]);
  assert.equal(foreign.state, 'requested');
  const passed = codexReviewExecution(pr, [request, limit, comment(4, codexState(SHA_NEW), '2026-12-01T12:05:00Z', CONNECTOR)]);
  assert.equal(passed.state, 'completed');
  assert.equal(reviewResult(pr, passed).kind, 'result');
  const olderHead = codexReviewExecution(pr, [request, comment(2, failedReview(SHA_OLD), '2026-12-01T10:00:07Z', CONNECTOR), limit]);
  assert.equal(olderHead.state, 'unknown');
  assert.equal(reviewResult(pr, olderHead), null);
});
