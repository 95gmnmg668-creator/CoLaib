// Turns parsed records into the three attention lists plus executions and commands,
// with a freshness label per item. Shared by the GitHub snapshot and the in-memory demo.

import { foldRecords } from './protocol.js';
import { commandStatus, freshness } from './commands.js';

export function snapshotFromRecords(records, { now = new Date(), ackTimeoutMs, ackAuthors = {} } = {}) {
  const folded = foldRecords(records.filter((r) => r.kind !== 'ack'));
  const label = (record) => {
    const signalAt = record.kind === 'execution'
      ? record.at ?? record.source?.updatedAt
      : record.source?.updatedAt ?? record.at;
    return { ...record, freshness: freshness(signalAt, { now }).state };
  };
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

// Keep private run evidence in a local import file, separate from the public status publisher.
export function snapshotFromCodexRun(repo, execution) {
  const { runUrl, observedAt } = execution;
  const record = {
    ...execution,
    agent: 'Codex',
    at: observedAt,
    ...(runUrl ? { source: { url: runUrl } } : {}),
  };
  return { repo, ...snapshotFromRecords([record], { now: new Date(observedAt) }) };
}
