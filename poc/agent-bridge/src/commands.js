// CoLaib side of the command channel: issuing commands and showing their true status.
//
// Status is derived only from evidence in the channel:
//   requested        command posted, no ack yet, within the ack timeout
//   not_acknowledged no ack after the timeout: agent offline, not running, or not reading the channel
//   received         agent saw it (and for stop: has not yet reached a safe point)
//   done | stopped | rejected   final, as reported by the agent
// Nothing is ever shown as done or stopped without an ack from the target agent.

import { renderRecord, validateRecord } from './protocol.js';

let counter = 0;

export function newCommandId(type, now = new Date()) {
  counter += 1;
  return `cmd-${type}-${now.getTime().toString(36)}-${counter.toString(36)}`;
}

export function issueCommand({ agent, type, now = new Date(), id = newCommandId(type, now), ...fields }) {
  const record = { kind: 'command', id, agent, type, state: 'issued', issuedAt: now.toISOString(), ...fields };
  const errors = validateRecord(record);
  if (errors.length) throw new Error(`invalid command: ${errors.join('; ')}`);
  return { record, text: renderRecord(record) };
}

// ackAuthors maps an agent name to the logins allowed to write its acks, e.g. { claude: ['claude-bot'] }.
// Acks from anyone else are not evidence: they are counted in `warnings` and otherwise ignored.
export function commandStatus(command, records, { now = new Date(), ackTimeoutMs = 15 * 60 * 1000, ackAuthors = {} } = {}) {
  const allowed = ackAuthors[command.agent] ?? [];
  const acks = records
    .filter((r) => r.kind === 'ack' && r.id === command.id)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const own = acks.filter((a) => a.agent === command.agent && allowed.includes(a.source?.author));
  const ignored = acks.length - own.length;
  const latest = own.at(-1);
  const base = { id: command.id, type: command.type, agent: command.agent, issuedAt: command.issuedAt, history: own.map((a) => `${a.state}@${a.at}`) };
  if (ignored) base.warnings = [`ignored ${ignored} ack(s) not written by ${command.agent}'s own identity`];
  if (!allowed.length) base.warnings = [...(base.warnings ?? []), `no ack authors configured for ${command.agent}`];
  if (latest) return { ...base, status: latest.state, reason: latest.reason, at: latest.at };
  const waited = now.getTime() - Date.parse(command.issuedAt);
  return { ...base, status: waited > ackTimeoutMs ? 'not_acknowledged' : 'requested', waitedMs: waited };
}

// Freshness of any agent-written status: CoLaib never presents an old observation as current.
export function freshness(updatedAt, { now = new Date(), staleAfterMs = 30 * 60 * 1000, offlineAfterMs = 6 * 60 * 60 * 1000 } = {}) {
  const age = now.getTime() - Date.parse(updatedAt);
  if (!Number.isFinite(age) || age < 0) return { state: 'unknown' };
  if (age > offlineAfterMs) return { state: 'offline', ageMs: age };
  if (age > staleAfterMs) return { state: 'stale', ageMs: age };
  return { state: 'fresh', ageMs: age };
}

// Human-readable deadline in the command's own timezone, so "18:00" is never ambiguous.
export function describeDeadline(command) {
  const local = new Intl.DateTimeFormat('nl-NL', { timeZone: command.timezone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(command.deadline));
  return `${local} (${command.timezone})`;
}
