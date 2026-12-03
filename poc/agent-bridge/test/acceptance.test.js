// Acceptance scenarios of issue #1, run against an in-memory channel with synthetic data.
// Each test name maps to one checkbox of the issue.

import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryChannel } from '../src/channel.js';
import { renderRecord } from '../src/protocol.js';
import { snapshotFromRecords } from '../src/view.js';
import { issueCommand, commandStatus, freshness, describeDeadline } from '../src/commands.js';
import { checkpoint } from '../src/inbox.js';

const COLAIB = 'colaib-bot';
const AGENT = 'claude';
const t = (iso) => new Date(iso);

function agentRun(channel, now, { handlers = {}, effects = [], crashAfterReceived = false } = {}) {
  return checkpoint({
    records: channel.records(),
    agent: AGENT,
    trusted: [COLAIB],
    now,
    post: async (body) => {
      channel.post('agent-account', body, now);
      if (crashAfterReceived && body.includes('"state":"received"')) throw new Error('crash');
    },
    handlers: {
      answer: async (cmd) => {
        if (!effects.includes(cmd.id)) effects.push(cmd.id); // idempotent per command id
        return `applied answer to ${cmd.answers}`;
      },
      start: async (cmd) => `started ${cmd.package}`,
      resume: async () => 'resumed from last status',
      ...handlers,
    },
    safeStop: async () => 'WIP pushed to task branch, nothing merged',
  });
}

test('AT1: an action with what/why/where/next, a result and a blocker coexist independently', () => {
  const channel = new MemoryChannel();
  const now = '2026-12-01T10:00:00Z';
  channel.post('agent-account', renderRecord({ kind: 'human_action', id: 'q-1', state: 'open', what: 'Choose A or B', why: 'Product choice', where: 'memory#1', next: 'Agent builds the chosen option' }), t(now));
  channel.post('agent-account', renderRecord({ kind: 'result', id: 'r-1', state: 'new', what: 'Draft ready' }), t(now));
  channel.post('agent-account', renderRecord({ kind: 'blocker', id: 'b-1', state: 'open', what: 'CI runner unavailable', related: ['q-1'] }), t(now));
  const snap = snapshotFromRecords(channel.records(), { now: t('2026-12-01T10:05:00Z') });
  assert.deepEqual([snap.humanActions.length, snap.results.length, snap.blockers.length], [1, 1, 1]);
  assert.equal(snap.humanActions[0].next, 'Agent builds the chosen option');
});

test('AT2: a human answer is acknowledged and processed exactly once, also after a crash and restart', async () => {
  const channel = new MemoryChannel();
  const effects = [];
  const { record, text } = issueCommand({ agent: AGENT, type: 'answer', answers: 'q-1', text: 'Option B', now: t('2026-12-01T10:00:00Z') });
  channel.post(COLAIB, text, t('2026-12-01T10:00:00Z'));

  await assert.rejects(agentRun(channel, t('2026-12-01T10:01:00Z'), { effects, crashAfterReceived: true }), /crash/);
  assert.equal(commandStatus(record, channel.records(), { now: t('2026-12-01T10:02:00Z') }).status, 'received');

  await agentRun(channel, t('2026-12-01T10:03:00Z'), { effects }); // restart
  await agentRun(channel, t('2026-12-01T10:04:00Z'), { effects }); // later checkpoint: nothing new
  channel.post(COLAIB, text, t('2026-12-01T10:05:00Z')); // CoLaib retry of the same command id
  await agentRun(channel, t('2026-12-01T10:06:00Z'), { effects });

  assert.deepEqual(effects, [record.id]);
  const acks = channel.records().filter((r) => r.kind === 'ack' && r.id === record.id);
  assert.deepEqual(acks.map((a) => a.state), ['received', 'done']);
  assert.equal(commandStatus(record, channel.records()).status, 'done');
});

test('AT3: stop distinguishes requested, received and actually stopped; in-flight work is made safe', async () => {
  const channel = new MemoryChannel();
  const { record, text } = issueCommand({ agent: AGENT, type: 'stop', now: t('2026-12-01T10:00:00Z') });
  channel.post(COLAIB, text, t('2026-12-01T10:00:00Z'));
  assert.equal(commandStatus(record, channel.records(), { now: t('2026-12-01T10:01:00Z') }).status, 'requested');

  // The agent sees it, but stopping takes a safe point: received is shown before stopped.
  let seenBetween;
  const result = await checkpoint({
    records: channel.records(),
    agent: AGENT,
    trusted: [COLAIB],
    now: t('2026-12-01T10:02:00Z'),
    post: async (body) => channel.post('agent-account', body, t('2026-12-01T10:02:00Z')),
    handlers: {},
    safeStop: async () => {
      seenBetween = commandStatus(record, channel.records()).status;
      return 'WIP pushed to task branch, nothing merged';
    },
  });
  assert.equal(seenBetween, 'received');
  assert.equal(result.stopped, true);
  const status = commandStatus(record, channel.records());
  assert.equal(status.status, 'stopped');
  assert.deepEqual(status.history.map((h) => h.split('@')[0]), ['received', 'stopped']);
});

test('AT4: start, resume and a deadline with explicit timezone are acknowledged and honoured after restart', async () => {
  const channel = new MemoryChannel();
  const start = issueCommand({ agent: AGENT, type: 'start', package: 'pkg-b', now: t('2026-12-01T08:00:00Z') });
  const deadline = issueCommand({ agent: AGENT, type: 'deadline', deadline: '2026-12-01T23:00:00+01:00', timezone: 'Europe/Amsterdam', now: t('2026-12-01T08:00:00Z') });
  channel.post(COLAIB, start.text, t('2026-12-01T08:00:00Z'));
  channel.post(COLAIB, deadline.text, t('2026-12-01T08:00:00Z'));
  assert.equal(describeDeadline(deadline.record), '1 dec 2026, 23:00 (Europe/Amsterdam)');

  const first = await agentRun(channel, t('2026-12-01T09:00:00Z'));
  assert.equal(first.stopped, false);
  assert.equal(commandStatus(start.record, channel.records()).status, 'done');
  assert.equal(commandStatus(deadline.record, channel.records()).status, 'received');

  // Restart (fresh session) before the deadline: still running, deadline still known from the channel.
  const resume = issueCommand({ agent: AGENT, type: 'resume', now: t('2026-12-01T21:00:00Z') });
  channel.post(COLAIB, resume.text, t('2026-12-01T21:00:00Z'));
  assert.equal((await agentRun(channel, t('2026-12-01T21:59:00Z'))).stopped, false);
  assert.equal(commandStatus(resume.record, channel.records()).status, 'done');

  // 22:00 UTC is 23:00 in Amsterdam: the deadline is honoured as a stop.
  const late = await agentRun(channel, t('2026-12-01T22:00:00Z'));
  assert.equal(late.stopped, true);
  assert.equal(commandStatus(deadline.record, channel.records()).status, 'stopped');
});

test('AT4: a deadline without offset or timezone is refused at issue time', () => {
  assert.throws(() => issueCommand({ agent: AGENT, type: 'deadline', deadline: '2026-12-01T23:00:00', timezone: 'Europe/Amsterdam' }), /offset/);
  assert.throws(() => issueCommand({ agent: AGENT, type: 'deadline', deadline: '2026-12-01T23:00:00+01:00', timezone: 'Amsterdam' }), /timezone/);
});

test('AT5: stale status, duplicates, retries, unauthorized commands and offline agents are visible', async () => {
  const channel = new MemoryChannel();
  // Unauthorized: same format, wrong author -> rejected with a reason, never executed.
  const forged = issueCommand({ agent: AGENT, type: 'start', package: 'evil', now: t('2026-12-01T10:00:00Z') });
  channel.post('someone-else', forged.text, t('2026-12-01T10:00:00Z'));
  const effects = [];
  await agentRun(channel, t('2026-12-01T10:01:00Z'), { handlers: { start: async () => effects.push('started') } });
  assert.deepEqual(effects, []);
  const s = commandStatus(forged.record, channel.records());
  assert.equal(s.status, 'rejected');
  assert.match(s.reason, /unauthorized/);

  // Duplicates: posted twice, counted, handled once.
  const once = issueCommand({ agent: AGENT, type: 'resume', now: t('2026-12-01T10:02:00Z') });
  channel.post(COLAIB, once.text, t('2026-12-01T10:02:00Z'));
  channel.post(COLAIB, once.text, t('2026-12-01T10:02:30Z'));
  const run = await agentRun(channel, t('2026-12-01T10:03:00Z'));
  assert.equal(run.plan.duplicates, 1);
  assert.equal(channel.records().filter((r) => r.kind === 'ack' && r.id === once.record.id && r.state === 'done').length, 1);

  // Offline agent: no ack after the timeout is shown as not acknowledged, not as pending forever.
  const silent = issueCommand({ agent: 'codex', type: 'resume', now: t('2026-12-01T10:00:00Z') });
  channel.post(COLAIB, silent.text, t('2026-12-01T10:00:00Z'));
  assert.equal(commandStatus(silent.record, channel.records(), { now: t('2026-12-01T10:30:00Z') }).status, 'not_acknowledged');

  // An ack written by another agent does not count for the target agent.
  channel.post('agent-account', renderRecord({ kind: 'ack', id: silent.record.id, agent: 'claude', state: 'done', at: '2026-12-01T10:31:00Z' }), t('2026-12-01T10:31:00Z'));
  const crossed = commandStatus(silent.record, channel.records(), { now: t('2026-12-01T10:32:00Z') });
  assert.equal(crossed.status, 'not_acknowledged');
  assert.match(crossed.warnings[0], /another agent/);

  // Expired commands are rejected, not executed late.
  const old = issueCommand({ agent: AGENT, type: 'start', package: 'x', expiresAt: '2026-12-01T10:10:00Z', now: t('2026-12-01T10:00:00Z') });
  channel.post(COLAIB, old.text, t('2026-12-01T10:00:00Z'));
  await agentRun(channel, t('2026-12-01T11:00:00Z'));
  assert.equal(commandStatus(old.record, channel.records()).reason, 'expired');

  // Stale and offline status.
  assert.equal(freshness('2026-12-01T10:00:00Z', { now: t('2026-12-01T10:10:00Z') }).state, 'fresh');
  assert.equal(freshness('2026-12-01T10:00:00Z', { now: t('2026-12-01T11:00:00Z') }).state, 'stale');
  assert.equal(freshness('2026-12-01T10:00:00Z', { now: t('2026-12-01T20:00:00Z') }).state, 'offline');
});
