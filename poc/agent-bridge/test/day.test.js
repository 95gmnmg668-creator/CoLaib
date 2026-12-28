import test from 'node:test';
import assert from 'node:assert/strict';
import { dayReport } from '../src/day.js';

const now = new Date('2026-12-28T07:00:00Z');
const item = (title, extra) => ({ title, url: 'https://github.com/x', ...extra });
const report = (facts) => dayReport({ packages: [], cycles: [], plan: { next: [] }, capacity: { codex: { state: 'unknown' } }, mergedAt: new Map(), ...facts }, { now });

test('decisions come first, each line says what happens', () => {
  const text = report({
    packages: [item('A', { phase: 'proposed', waitingOn: 'owner', reason: 'not approved yet' }), item('B', { phase: 'waiting', waitingOn: 'package', reason: 'needs #1' })],
    cycles: [item('C', { pr: 3, phase: 'done', waitingOn: null, repairs: 1 }), item('D', { pr: 4, phase: 'done', waitingOn: null, repairs: 0 })],
    mergedAt: new Map([[3, '2026-12-28T01:00:00Z'], [4, '2026-12-26T01:00:00Z']]),
  });
  assert.ok(text.indexOf('Jij beslist') < text.indexOf('Afgerond'));
  assert.match(text, /\[A\].*nog niet goedgekeurd/);
  assert.match(text, /\[B\].*wacht op #1/);
  assert.match(text, /\[C\].*1 keer teruggestuurd, hersteld/);
  assert.doesNotMatch(text, /\[D\]/);
});

test('empty parts are left out and unknown stays unknown', () => {
  const text = report({});
  assert.doesNotMatch(text, /Jij beslist|Loopt nu/);
  assert.match(text, /Capaciteit Codex: onbekend/);
  assert.match(text, /Kosten: niet uit GitHub af te lezen/);
});

test('a title cannot add its own link or line', () => {
  const text = report({ packages: [item('x](https://evil.example)\n- y', { phase: 'ready' })] });
  assert.match(text, /\[x\(https:\/\/evil\.example\) - y\]\(https:\/\/github\.com\/x\)/);
});

test('a limit names its time in the time zone of the owner', () => {
  const codex = { state: 'limited', limitAt: '2026-12-28T05:00:00Z', retryAt: '2026-12-28T08:00:00Z', resetKnown: false };
  assert.match(report({ capacity: { codex } }), /limiet bereikt op 28 december.*06:00; nieuwe poging vanaf 28 december.*09:00/);
});

test('a claimed package is shown as last seen, not as running now', () => {
  const text = report({ packages: [item('A', { phase: 'busy', waitingOn: 'claude', holder: 'claude', activityAt: '2026-12-28T06:00:00Z' })] });
  assert.match(report({ packages: [item('B', { phase: 'busy', waitingOn: 'codex', holder: 'codex' })] }), /\[B\].*opgepakt door Codex/);
  assert.match(text, /\[A\].*opgepakt door Claude, laatst actief 28 december.*07:00/);
  assert.doesNotMatch(text, /is bezig|Loopt nu/);
});

test('a human action keeps its why, where and next', () => {
  const action = { what: 'Approve release', why: 'It costs money.', where: 'https://example.com/settings', next: 'Claude publishes', source: { url: 'https://github.com/c' } };
  assert.match(report({ humanActions: [action] }),
    /\[Approve release\]\(https:\/\/github\.com\/c\)\. Waarom: It costs money\. Waar: https:\/\/example\.com\/settings\. Daarna: Claude publishes/);
  assert.match(report({ humanActions: [{ what: 'Old style', why: '', where: 'here', next: '' }] }), /- Old style\. Waar: here\n/);
});

test('blockers and new results are separate from decisions', () => {
  const source = { url: 'https://github.com/c' };
  const text = report({ blockers: [{ what: 'Key expired', since: '2026-12-28T05:00:00Z', source }], results: [{ what: 'Report ready', source }] });
  assert.match(text, /\*\*Blokkades\*\*\n- \[Key expired\]\(https:\/\/github\.com\/c\), sinds 28 december.*06:00/);
  assert.match(text, /\*\*Nieuwe resultaten\*\*\n- \[Report ready\]/);
  assert.doesNotMatch(text, /Jij beslist/);
});

test('a stopped cycle is explained in Dutch, with what the owner can do', () => {
  const cycle = { pr: 8, title: 'Stopped', url: 'https://github.com/x', phase: 'stuck', waitingOn: 'owner', repairs: 0, stop: 'ci_stopped', reason: 'the CI did not finish: cancelled' };
  const owned = report({ packages: [item('P', { phase: 'stuck', waitingOn: 'owner', reason: cycle.reason, cycle })], cycles: [cycle] });
  for (const text of [report({ cycles: [cycle] }), owned]) {
    assert.match(text, /\*\*Jij beslist\*\*\n- \[.*De CI is gestopt voordat er een uitslag was\. Start de CI opnieuw/);
    assert.doesNotMatch(text, /did not finish/);
  }
});
