import test from 'node:test';
import assert from 'node:assert/strict';
import { codexCapacity } from '../src/capacity.js';
import { codexState, comment, SHA_NEW } from './fake-github.js';

const CODEX = 'chatgpt-codex-connector[bot]';
const at = (hour, minute = 0) => new Date(Date.UTC(2026, 11, 28, hour, minute)).toISOString();
const limit = (hour) => comment(hour, 'You have reached your Codex usage limits for code reviews.', at(hour), CODEX);
const pr = (number, comments, phase = 'blocked') => ({ cycle: { pr: number, headSha: SHA_NEW, phase }, comments });
const capacity = (pulls, hour) => codexCapacity(pulls, { now: new Date(at(hour)) });

test('without any signal the capacity is unknown, not available', () => {
  assert.equal(capacity([pr(1, [], 'review')], 12).state, 'unknown');
});

test('after a limit one pull request tries again, three hours later', () => {
  const pulls = [pr(8, [limit(10)]), pr(7, [limit(9)])];
  assert.deepEqual([capacity(pulls, 12).state, capacity(pulls, 12).retry.length], ['limited', 0]);
  assert.deepEqual(capacity(pulls, 13).retry.map((r) => r.pr), [7]);
});

test('one limit gives one attempt; a new limit starts a new pause', () => {
  const pulls = [pr(7, [limit(10)])];
  const [retry] = capacity(pulls, 13).retry;
  const asked = comment(50, `@codex review\n<!-- colaib-dispatch:${retry.dispatchId} -->`, at(13));
  assert.deepEqual(capacity([pr(7, [limit(10), asked], 'review'), pr(8, [])], 14).retry, []);
  const again = capacity([pr(7, [limit(10), asked, limit(14)])], 15);
  assert.deepEqual([again.retryAt, again.retry.length], [at(17), 0]);
});

test('a known reset time replaces the pause, but only from someone with a role', () => {
  const reset = (login) => comment(60, `<!-- colaib-reset:v1 {"agent":"codex","resetAt":"${at(20)}"} -->`, at(11), login);
  assert.equal(capacity([pr(7, [limit(10), reset()])], 14).retryAt, at(20));
  assert.equal(capacity([pr(7, [limit(10), reset('stranger')])], 14).retryAt, at(13));
});

test('as soon as Codex answers, the other blocked pull requests follow', () => {
  const answered = comment(70, codexState(SHA_NEW), at(14), CODEX);
  const result = capacity([pr(7, [limit(10), answered], 'ci'), pr(8, [limit(10)]), pr(9, [limit(10)])], 14);
  assert.deepEqual([result.state, result.retry.map((r) => r.pr)], ['available', [8, 9]]);
});
