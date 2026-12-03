// Turns parsed records into the three attention lists plus executions and commands,
// with a freshness label per item. Shared by the GitHub snapshot and the in-memory demo.

import { foldRecords } from './protocol.js';
import { commandStatus, freshness } from './commands.js';

export function snapshotFromRecords(records, { now = new Date(), ackTimeoutMs, ackAuthors = {} } = {}) {
  const folded = foldRecords(records.filter((r) => r.kind !== 'ack'));
  const label = (r) => ({ ...r, freshness: freshness(r.source?.updatedAt ?? r.at, { now }).state });
  const by = (kind) => folded.filter((r) => r.kind === kind);
  return {
    observedAt: now.toISOString(),
    live: false,
    humanActions: by('human_action').filter((r) => r.state === 'open').map(label),
    results: by('result').filter((r) => r.state === 'new').map(label),
    blockers: by('blocker').filter((r) => r.state === 'open').map(label),
    executions: by('execution').map(label),
    commands: by('command').map((c) => commandStatus(c, records, { now, ackTimeoutMs, ackAuthors })),
  };
}
