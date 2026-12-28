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
const AGENT_LOGIN = 'agent-account';
const ACK = { claude: [AGENT_LOGIN], codex: ['codex-account'] };
const t = (iso) => new Date(iso);

function agentRun(channel, now, {
  handlers = {},
  effects = [],
  crashAfterReceived = false,
  safeStop = async () => 'WIP pushed to task branch, nothing merged',
} = {}) {
  return checkpoint({
    records: channel.records(),
    agent: AGENT,
    trusted: [COLAIB],
    ackAuthors: [AGENT_LOGIN],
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
    safeStop,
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
  assert.equal(commandStatus(record, channel.records(), { ackAuthors: ACK, now: t('2026-12-01T10:02:00Z') }).status, 'received');

  await agentRun(channel, t('2026-12-01T10:03:00Z'), { effects }); // restart
  await agentRun(channel, t('2026-12-01T10:04:00Z'), { effects }); // later checkpoint: nothing new
  channel.post(COLAIB, text, t('2026-12-01T10:05:00Z')); // CoLaib retry of the same command id
  await agentRun(channel, t('2026-12-01T10:06:00Z'), { effects });

  assert.deepEqual(effects, [record.id]);
  const acks = channel.records().filter((r) => r.kind === 'ack' && r.id === record.id);
  assert.deepEqual(acks.map((a) => a.state), ['received', 'done']);
  assert.equal(commandStatus(record, channel.records(), { ackAuthors: ACK }).status, 'done');
});

test('AT3: stop distinguishes requested, received and actually stopped; in-flight work is made safe', async () => {
  const channel = new MemoryChannel();
  const { record, text } = issueCommand({ agent: AGENT, type: 'stop', now: t('2026-12-01T10:00:00Z') });
  channel.post(COLAIB, text, t('2026-12-01T10:00:00Z'));
  assert.equal(commandStatus(record, channel.records(), { ackAuthors: ACK, now: t('2026-12-01T10:01:00Z') }).status, 'requested');

  // The agent sees it, but stopping takes a safe point: received is shown before stopped.
  let seenBetween;
  const result = await checkpoint({
    records: channel.records(),
    agent: AGENT,
    trusted: [COLAIB],
    ackAuthors: [AGENT_LOGIN],
    now: t('2026-12-01T10:02:00Z'),
    post: async (body) => channel.post('agent-account', body, t('2026-12-01T10:02:00Z')),
    handlers: {},
    safeStop: async () => {
      seenBetween = commandStatus(record, channel.records(), { ackAuthors: ACK }).status;
      return 'WIP pushed to task branch, nothing merged';
    },
  });
  assert.equal(seenBetween, 'received');
  assert.equal(result.stopped, true);
  const status = commandStatus(record, channel.records(), { ackAuthors: ACK });
  assert.equal(status.status, 'stopped');
  assert.deepEqual(status.history.map((h) => h.split('@')[0]), ['received', 'stopped']);
});

test('AT3: one successful checkpoint stop confirms every pending explicit stop', async () => {
  const channel = new MemoryChannel();
  const firstTime = t('2026-12-01T10:00:00Z');
  const secondTime = t('2026-12-01T10:01:00Z');
  const first = issueCommand({ agent: AGENT, type: 'stop', now: firstTime });
  const second = issueCommand({ agent: AGENT, type: 'stop', now: secondTime });
  channel.post(COLAIB, first.text, firstTime);
  channel.post(COLAIB, second.text, secondTime);

  const statuses = () => [first, second].map(({ record }) =>
    commandStatus(record, channel.records(), { ackAuthors: ACK }).status);
  await assert.rejects(agentRun(channel, t('2026-12-01T10:02:00Z'), {
    safeStop: async () => { throw new Error('checkpoint unavailable'); },
  }), /checkpoint unavailable/);
  assert.deepEqual(statuses(), ['received', 'received']);

  let stops = 0;
  const stopped = await agentRun(channel, t('2026-12-01T10:03:00Z'), {
    safeStop: async () => {
      stops += 1;
      return 'WIP saved';
    },
  });
  assert.equal(stopped.stopped, true);
  assert.equal(stops, 1);
  assert.deepEqual(statuses(), ['stopped', 'stopped']);
  const next = await agentRun(channel, t('2026-12-01T10:04:00Z'), {
    safeStop: async () => assert.fail('no stop remains pending'),
  });
  assert.equal(next.stopped, false);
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
  assert.equal(commandStatus(start.record, channel.records(), { ackAuthors: ACK }).status, 'done');
  assert.equal(commandStatus(deadline.record, channel.records(), { ackAuthors: ACK }).status, 'received');

  // Restart (fresh session) before the deadline: still running, deadline still known from the channel.
  const resume = issueCommand({ agent: AGENT, type: 'resume', now: t('2026-12-01T21:00:00Z') });
  channel.post(COLAIB, resume.text, t('2026-12-01T21:00:00Z'));
  assert.equal((await agentRun(channel, t('2026-12-01T21:59:00Z'))).stopped, false);
  assert.equal(commandStatus(resume.record, channel.records(), { ackAuthors: ACK }).status, 'done');

  // 22:00 UTC is 23:00 in Amsterdam: the deadline is honoured as a stop.
  const late = await agentRun(channel, t('2026-12-01T22:00:00Z'));
  assert.equal(late.stopped, true);
  assert.equal(commandStatus(deadline.record, channel.records(), { ackAuthors: ACK }).status, 'stopped');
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
  const s = commandStatus(forged.record, channel.records(), { ackAuthors: ACK });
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
  assert.equal(commandStatus(silent.record, channel.records(), { ackAuthors: ACK, now: t('2026-12-01T10:30:00Z') }).status, 'not_acknowledged');

  // An ack written by another agent does not count for the target agent.
  channel.post('agent-account', renderRecord({ kind: 'ack', id: silent.record.id, agent: 'claude', state: 'done', at: '2026-12-01T10:31:00Z' }), t('2026-12-01T10:31:00Z'));
  const crossed = commandStatus(silent.record, channel.records(), { ackAuthors: ACK, now: t('2026-12-01T10:32:00Z') });
  assert.equal(crossed.status, 'not_acknowledged');
  assert.match(crossed.warnings[0], /not written by codex/);

  // Expired commands are rejected, not executed late.
  const old = issueCommand({ agent: AGENT, type: 'start', package: 'x', expiresAt: '2026-12-01T10:10:00Z', now: t('2026-12-01T10:00:00Z') });
  channel.post(COLAIB, old.text, t('2026-12-01T10:00:00Z'));
  await agentRun(channel, t('2026-12-01T11:00:00Z'));
  assert.equal(commandStatus(old.record, channel.records(), { ackAuthors: ACK }).reason, 'expired');

  // Stale and offline status.
  assert.equal(freshness('2026-12-01T10:00:00Z', { now: t('2026-12-01T10:10:00Z') }).state, 'fresh');
  assert.equal(freshness('2026-12-01T10:00:00Z', { now: t('2026-12-01T11:00:00Z') }).state, 'stale');
  assert.equal(freshness('2026-12-01T10:00:00Z', { now: t('2026-12-01T20:00:00Z') }).state, 'offline');
});

test('review fix: a forged ack from an untrusted commenter neither suppresses a stop nor shows as stopped', async () => {
  const channel = new MemoryChannel();
  const stop = issueCommand({ agent: AGENT, type: 'stop', now: t('2026-12-01T10:00:00Z') });
  channel.post(COLAIB, stop.text, t('2026-12-01T10:00:00Z'));
  channel.post('someone-else', renderRecord({ kind: 'ack', id: stop.record.id, agent: AGENT, state: 'stopped', at: '2026-12-01T10:00:30Z' }), t('2026-12-01T10:00:30Z'));
  const before = commandStatus(stop.record, channel.records(), { ackAuthors: ACK, now: t('2026-12-01T10:01:00Z') });
  assert.equal(before.status, 'requested');
  assert.match(before.warnings[0], /ignored 1 ack/);
  const run = await agentRun(channel, t('2026-12-01T10:02:00Z'));
  assert.equal(run.stopped, true);
  assert.equal(commandStatus(stop.record, channel.records(), { ackAuthors: ACK }).status, 'stopped');
});

test('review fix: a later withdrawal wins over the original command (append-only channel)', async () => {
  const channel = new MemoryChannel();
  const effects = [];
  const start = issueCommand({ agent: AGENT, type: 'start', package: 'pkg-x', now: t('2026-12-01T10:00:00Z') });
  channel.post(COLAIB, start.text, t('2026-12-01T10:00:00Z'));
  channel.post(COLAIB, renderRecord({ ...start.record, state: 'withdrawn' }), t('2026-12-01T10:01:00Z'));
  // an untrusted "re-issue" of the same id must not revive it
  channel.post('someone-else', start.text, t('2026-12-01T10:01:30Z'));
  await agentRun(channel, t('2026-12-01T10:02:00Z'), { handlers: { start: async () => effects.push('started') } });
  assert.deepEqual(effects, []);
  const status = commandStatus(start.record, channel.records(), { ackAuthors: ACK });
  assert.equal(status.status, 'rejected');
  assert.equal(status.reason, 'withdrawn');
});

test('review fix: a superseded deadline never becomes active again', async () => {
  const channel = new MemoryChannel();
  const older = issueCommand({ agent: AGENT, type: 'deadline', deadline: '2026-12-01T12:00:00+01:00', timezone: 'Europe/Amsterdam', now: t('2026-12-01T08:00:00Z') });
  const newer = issueCommand({ agent: AGENT, type: 'deadline', deadline: '2026-12-01T13:00:00+01:00', timezone: 'Europe/Amsterdam', now: t('2026-12-01T09:00:00Z') });
  channel.post(COLAIB, older.text, t('2026-12-01T08:00:00Z'));
  channel.post(COLAIB, newer.text, t('2026-12-01T09:00:00Z'));
  await agentRun(channel, t('2026-12-01T09:30:00Z'));
  assert.match(commandStatus(older.record, channel.records(), { ackAuthors: ACK }).reason, /superseded/);
  assert.equal((await agentRun(channel, t('2026-12-01T12:00:00Z'))).stopped, true); // 13:00 Amsterdam
  // After the newer deadline stopped the work and a resume arrives, the old window must not stop it again.
  const resume = issueCommand({ agent: AGENT, type: 'resume', now: t('2026-12-01T12:05:00Z') });
  channel.post(COLAIB, resume.text, t('2026-12-01T12:05:00Z'));
  const later = await agentRun(channel, t('2026-12-01T12:10:00Z'));
  assert.equal(later.stopped, false);
  assert.equal(commandStatus(resume.record, channel.records(), { ackAuthors: ACK }).status, 'done');
});

test('review fix: an untrusted look-alike with the same id does not block the genuine command', async () => {
  const channel = new MemoryChannel();
  const real = issueCommand({ agent: AGENT, type: 'resume', id: 'cmd-fixed-1', now: t('2026-12-01T10:05:00Z') });
  channel.post('someone-else', issueCommand({ agent: AGENT, type: 'resume', id: 'cmd-fixed-1', now: t('2026-12-01T10:00:00Z') }).text, t('2026-12-01T10:00:00Z'));
  await agentRun(channel, t('2026-12-01T10:01:00Z'));
  assert.match(commandStatus(real.record, channel.records(), { ackAuthors: ACK }).reason, /unauthorized/);
  channel.post(COLAIB, real.text, t('2026-12-01T10:05:00Z'));
  await agentRun(channel, t('2026-12-01T10:06:00Z'));
  assert.equal(commandStatus(real.record, channel.records(), { ackAuthors: ACK }).status, 'done');
});

// Two commands wait. While the first one runs, something changes in the channel.
async function changedMeanwhile(change, options = {}) {
  const channel = new MemoryChannel();
  const at = (minute) => t(`2026-12-01T10:0${minute}:00Z`);
  const issued = ['first', 'second'].map((id, i) => ({ kind: 'command', id, agent: AGENT, type: 'start', state: 'issued', issuedAt: at(i).toISOString(), package: id, ...(id === 'second' ? options : {}) }));
  issued.forEach((record, i) => channel.post(COLAIB, renderRecord(record), at(i)));
  const started = [];
  const packages = [];
  const result = await checkpoint({
    records: channel.records(), agent: AGENT, trusted: [COLAIB], ackAuthors: [AGENT_LOGIN], now: at(2), clock: () => at(5),
    refresh: async () => channel.records(),
    post: async (body) => channel.post(AGENT_LOGIN, body, at(3)),
    safeStop: async () => 'WIP saved',
    handlers: { start: async (command) => { started.push(command.id); packages.push(command.package); change(channel, issued, at); } },
  });
  const states = (id) => channel.records().filter((r) => r.kind === 'ack' && r.id === id).map((r) => r.state);
  return { started, packages, result, states };
}

test('a command withdrawn while an earlier one runs is not started', async () => {
  const { started, states } = await changedMeanwhile((channel, issued, at) => channel.post(COLAIB, renderRecord({ ...issued[1], state: 'withdrawn' }), at(4)));
  assert.deepEqual(started, ['first']);
  assert.deepEqual(states('second'), ['received', 'rejected']);
});

test('a stop that arrives while a command runs prevents the next one', async () => {
  const { started, result, states } = await changedMeanwhile((channel, issued, at) => channel.post(COLAIB, renderRecord({ kind: 'command', id: 'halt', agent: AGENT, type: 'stop', state: 'issued', issuedAt: at(4).toISOString() }), at(4)));
  assert.deepEqual(started, ['first']);
  assert.equal(result.stopped, true);
  assert.deepEqual(states('halt'), ['received', 'stopped']);
});

test('a command that expires while an earlier one runs is not started', async () => {
  const { started, states } = await changedMeanwhile(() => {}, { expiresAt: '2026-12-01T10:04:00Z' });
  assert.deepEqual(started, ['first']);
  assert.deepEqual(states('second'), ['received', 'rejected']);
});

test('a command changed while an earlier one runs is started in its latest version', async () => {
  const { packages, states } = await changedMeanwhile((channel, issued, at) => channel.post(COLAIB, renderRecord({ ...issued[1], package: 'changed' }), at(4)));
  assert.deepEqual(packages, ['first', 'changed']);
  assert.deepEqual(states('second'), ['received', 'done']);
});

test('a change by someone else while an earlier command runs is ignored', async () => {
  const { packages } = await changedMeanwhile((channel, issued, at) => channel.post('someone-else', renderRecord({ ...issued[1], package: 'forged' }), at(4)));
  assert.deepEqual(packages, ['first', 'second']);
});

test('unchanged commands still run one after another', async () => {
  assert.deepEqual((await changedMeanwhile(() => {})).started, ['first', 'second']);
});
