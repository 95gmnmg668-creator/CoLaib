import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRecords, renderRecord, validateRecord, foldRecords } from '../src/protocol.js';

const action = {
  kind: 'human_action',
  id: 'grant-push',
  state: 'open',
  what: 'Grant push access',
  why: 'The agent cannot open pull requests',
  where: 'https://github.com/example/demo/settings/installations',
  next: 'The agent opens the draft PR',
};

test('render and parse round-trip, invisible in rendered Markdown', () => {
  const marker = renderRecord(action);
  assert.match(marker, /^<!-- colaib:v1 \{.*\} -->$/);
  const { records, invalid } = parseRecords(`Hello\n${marker}\nmore text`, { url: 'u' });
  assert.equal(invalid.length, 0);
  assert.deepEqual({ ...records[0], source: undefined }, { ...action, source: undefined });
});

test('a double dash in content cannot terminate the HTML comment early', () => {
  const marker = renderRecord({ ...action, what: 'run npm test -- --watch --> now' });
  assert.equal(marker.indexOf('-->'), marker.length - 3);
  assert.equal(parseRecords(marker).records[0].what, 'run npm test -- --watch --> now');
});

test('human action without why/where/next is rejected (attention contract)', () => {
  const errors = validateRecord({ kind: 'human_action', id: 'x', state: 'open', what: 'Do it' });
  assert.deepEqual(errors, ['human_action.why is required', 'human_action.where is required', 'human_action.next is required']);
});

test('invalid markers are reported, not silently dropped', () => {
  const text = '<!-- colaib:v1 {"kind":"result","id":"r1","state":"done","what":"x"} --> <!-- colaib:v1 {nope} -->';
  const { records, invalid } = parseRecords(text);
  assert.equal(records.length, 0);
  assert.equal(invalid.length, 2);
});

test('fold keeps the latest state per kind+id and keeps kinds independent', () => {
  const open = { ...action, source: { updatedAt: '2026-12-01T10:00:00Z' } };
  const resolved = { ...action, state: 'resolved', source: { updatedAt: '2026-12-01T11:00:00Z' } };
  const blocker = { kind: 'blocker', id: 'grant-push', state: 'open', what: 'No push', source: { updatedAt: '2026-12-01T09:00:00Z' } };
  const folded = foldRecords([resolved, open, blocker]);
  assert.equal(folded.find((r) => r.kind === 'human_action').state, 'resolved');
  assert.equal(folded.find((r) => r.kind === 'blocker').state, 'open');
});

test('command timestamps must represent actual calendar dates and times', () => {
  const valid = {
    kind: 'command',
    id: 'deadline-test',
    agent: 'claude',
    state: 'issued',
    type: 'deadline',
    issuedAt: '2028-02-27T09:00:00Z',
    expiresAt: '2028-02-29T18:00:00+01:00',
    deadline: '2028-02-29T18:00:00+01:00',
    timezone: 'Europe/Amsterdam',
  };
  assert.deepEqual(validateRecord(valid), []);
  for (const [field, stamp] of [
    ['issuedAt', '2028-13-01T10:00:00Z'],
    ['expiresAt', '2028-02-29T25:00:00Z'],
    ['deadline', '2027-02-29T10:00:00+01:00'],
    ['deadline', '2028-04-31T10:00:00+01:00'],
  ]) {
    const record = { ...valid, [field]: stamp };
    const parsed = parseRecords(`<!-- colaib:v1 ${JSON.stringify(record)} -->`);
    assert.equal(parsed.records.length, 0);
    assert.equal(parsed.invalid.length, 1);
    assert.match(validateRecord(record).join(' '), new RegExp(`command\\.${field}`));
  }
});

test('unrecognized record kinds are reported alongside valid records', () => {
  const valid = renderRecord({ kind: 'result', id: 'check-1', state: 'new', what: 'Check complete' });
  const unsupportedKinds = ['unrecognized', 'constructor', { label: 'result' }];
  const unsupported = unsupportedKinds.map(kind => `<!-- colaib:v1 ${JSON.stringify({ kind })} -->`);
  const result = parseRecords([...unsupported, valid].join('\n'));
  assert.deepEqual(result.records.map(record => record.id), ['check-1']);
  assert.deepEqual(result.invalid.map(({ errors }) => errors), [
    ['unknown kind: unrecognized'],
    ['unknown kind: constructor'],
    ['kind must be a string'],
  ]);
});
