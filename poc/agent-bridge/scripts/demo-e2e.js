#!/usr/bin/env node
// Reproducible end-to-end demonstration with synthetic data and simulated time.
// Prints the channel as a transcript plus the status CoLaib would show after each step.
//   node scripts/demo-e2e.js > evidence.md

import { MemoryChannel } from '../src/channel.js';
import { renderRecord } from '../src/protocol.js';
import { issueCommand } from '../src/commands.js';
import { checkpoint } from '../src/inbox.js';
import { snapshotFromRecords } from '../src/view.js';

const channel = new MemoryChannel();
const COLAIB = 'colaib-bot';
const out = [];
const log = (line = '') => out.push(line);
const at = (iso) => new Date(iso);

function show(now, title) {
  const s = snapshotFromRecords(channel.records(), { now, ackAuthors: { claude: ['agent'] } });
  log(`### ${now.toISOString()} — ${title}`);
  log(`- open human actions: ${s.humanActions.map((a) => a.id).join(', ') || '—'}`);
  log(`- new results: ${s.results.map((r) => r.id).join(', ') || '—'} · open blockers: ${s.blockers.map((b) => b.id).join(', ') || '—'}`);
  for (const c of s.commands) log(`- command ${c.type} → **${c.status}**${c.reason ? ` (${c.reason})` : ''}`);
  log();
}

const agent = (now) =>
  checkpoint({
    records: channel.records(),
    agent: 'claude',
    trusted: [COLAIB],
    ackAuthors: ['agent'],
    now,
    post: async (body) => channel.post('agent', body, now),
    handlers: {
      answer: async (c) => {
        channel.post('agent', renderRecord({ kind: 'human_action', id: c.answers, state: 'resolved', what: 'Choose A or B', why: 'Product choice', where: 'memory#1', next: 'Build B' }), now);
        return `answer applied: ${c.text}`;
      },
    },
    safeStop: async () => 'WIP pushed to task branch, nothing merged',
  });

log('# CoLaib agent bridge — simulated end-to-end exchange');
log();
let now = at('2026-12-01T09:00:00Z');
channel.post('agent', renderRecord({ kind: 'human_action', id: 'q-1', state: 'open', what: 'Choose A or B', why: 'Product choice is the owner’s', where: 'memory#1', next: 'Agent builds the chosen option' }), now);
channel.post('agent', renderRecord({ kind: 'result', id: 'r-1', state: 'new', what: 'Concept ready for review' }), now);
channel.post('agent', renderRecord({ kind: 'blocker', id: 'b-1', state: 'open', what: 'Test runner unavailable' }), now);
show(now, 'agent publishes an action, a result and a blocker');

now = at('2026-12-01T09:10:00Z');
channel.post(COLAIB, issueCommand({ agent: 'claude', type: 'answer', answers: 'q-1', text: 'B', now }).text, now);
channel.post(COLAIB, issueCommand({ agent: 'claude', type: 'deadline', deadline: '2026-12-01T18:00:00+01:00', timezone: 'Europe/Amsterdam', now }).text, now);
channel.post('someone-else', issueCommand({ agent: 'claude', type: 'start', package: 'not-allowed', now }).text, now);
show(now, 'owner answers via CoLaib, sets a deadline; a third party posts a command');

now = at('2026-12-01T09:20:00Z');
await agent(now);
show(now, 'agent checkpoint');

now = at('2026-12-01T17:00:00Z');
await agent(now);
show(now, 'agent checkpoint at 18:00 Amsterdam: deadline reached');

process.stdout.write(`${out.join('\n')}\n`);
