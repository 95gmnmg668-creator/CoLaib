// Agent side of the command channel. A routine or agent session calls this at its start and at
// every checkpoint (between work steps). There is no push channel into a running cloud session and
// no cancel API, so commands are honoured at the next checkpoint — never mid-step.
//
// Delivery is at-least-once (a crash after "received" means the command is seen again after a
// restart). Processing is made effectively exactly-once by keying every effect on the command id:
// the handler must be idempotent for a given id, and the "done" ack is written only once.
//
// Trust: commands count only from `trusted` authors (CoLaib's identity) and acks only from
// `ackAuthors` (the agent's own identity). Anything else is ignored as evidence.

import { renderRecord } from './protocol.js';

const FINAL = new Set(['done', 'stopped', 'rejected']);
const time = (r) => Date.parse(r.at ?? r.source?.updatedAt ?? '') || 0;

// Latest authenticated ack per command id for this agent.
export function latestAcks(records, { agent, ackAuthors }) {
  const acks = new Map();
  for (const r of records) {
    if (r.kind !== 'ack' || r.agent !== agent) continue;
    if (!ackAuthors.includes(r.source?.author)) continue; // forged or foreign receipt
    const prev = acks.get(r.id);
    if (!prev || time(r) >= time(prev)) acks.set(r.id, r);
  }
  return acks;
}

export function ack(command, state, { agent, now, reason, effect } = {}) {
  const record = { kind: 'ack', id: command.id, agent, state, at: now.toISOString() };
  if (reason) record.reason = reason;
  if (effect) record.effect = effect;
  return record;
}

// One entry per command id: the latest version from a trusted author decides its state, so a later
// "withdrawn" wins over the original. Versions from untrusted authors never change a trusted command.
function resolveCommands(records, { agent, trusted }) {
  const byId = new Map();
  records.forEach((r, order) => {
    if (r.kind !== 'command' || r.agent !== agent) return;
    const entry = byId.get(r.id) ?? { id: r.id, versions: [] };
    entry.versions.push({ record: r, order });
    byId.set(r.id, entry);
  });
  const resolved = [];
  for (const entry of byId.values()) {
    const trustedVersions = entry.versions.filter((v) => trusted.includes(v.record.source?.author));
    const pool = trustedVersions.length ? trustedVersions : entry.versions;
    const latest = pool.reduce((a, b) => (time(b.record) > time(a.record) || (time(b.record) === time(a.record) && b.order > a.order) ? b : a));
    resolved.push({ command: latest.record, authorized: trustedVersions.length > 0, duplicates: entry.versions.length - 1 });
  }
  return resolved.sort((a, b) => Date.parse(a.command.issuedAt) - Date.parse(b.command.issuedAt));
}

// Decides what an agent must do with the commands addressed to it. Pure function: no I/O.
export function planInbox(records, { agent, trusted, ackAuthors, now = new Date() }) {
  if (!Array.isArray(ackAuthors) || !ackAuthors.length) throw new Error('ackAuthors is required: acks are only evidence from known authors');
  const acks = latestAcks(records, { agent, ackAuthors });
  const plan = { process: [], acks: [], stop: null, explicitStops: [], deadline: null, duplicates: 0 };
  const commands = resolveCommands(records, { agent, trusted });

  // Only the most recently issued, authorized, not-withdrawn deadline is the work window.
  const deadlines = commands.filter((c) => c.authorized && c.command.type === 'deadline' && c.command.state !== 'withdrawn');
  const activeDeadline = deadlines.at(-1)?.command ?? null;

  for (const { command, authorized, duplicates } of commands) {
    plan.duplicates += duplicates;
    let previous = acks.get(command.id);
    // A rejection of an untrusted look-alike must not block the genuine command with the same id.
    if (authorized && previous?.state === 'rejected' && previous.reason?.startsWith('unauthorized')) previous = undefined;
    if (previous && FINAL.has(previous.state)) continue;
    if (!authorized) {
      plan.acks.push(ack(command, 'rejected', { agent, now, reason: `unauthorized author ${command.source?.author ?? 'unknown'}` }));
      continue;
    }
    if (command.state === 'withdrawn') {
      plan.acks.push(ack(command, 'rejected', { agent, now, reason: 'withdrawn' }));
      continue;
    }
    if (command.expiresAt && Date.parse(command.expiresAt) <= now.getTime()) {
      plan.acks.push(ack(command, 'rejected', { agent, now, reason: 'expired' }));
      continue;
    }
    if (command.type === 'deadline' && command !== activeDeadline) {
      plan.acks.push(ack(command, 'rejected', { agent, now, reason: `superseded by ${activeDeadline.id}` }));
      continue;
    }
    // "received" is written before acting, so CoLaib can show that the agent saw the command.
    if (!previous) plan.acks.push(ack(command, 'received', { agent, now }));
    if (command.type === 'stop') {
      plan.stop = command;
      plan.explicitStops.push(command);
    } else if (command.type === 'deadline') plan.deadline = command;
    else plan.process.push(command);
  }

  // A deadline that has passed acts as a stop. It is stored in the channel, so it survives restarts.
  if (!plan.stop && plan.deadline && Date.parse(plan.deadline.deadline) <= now.getTime()) {
    plan.stop = plan.deadline;
  }
  return plan;
}

// Runs one checkpoint: plan, persist acks, apply handlers, persist final acks.
//   post(text) writes a comment to the channel (GitHub in production, in-memory in tests).
//   handlers[type](command) performs the work idempotently and returns an effect description.
//   refresh() reads the channel again. An earlier command can take long; without it only the expiry
//     time is checked again before the next one starts.
//   safeStop() brings in-flight work to a safe state (e.g. push WIP to the task branch, no merge).
export async function checkpoint({ records, agent, trusted, ackAuthors, now = new Date(), post, handlers, safeStop, refresh, clock = () => new Date() }) {
  const plan = planInbox(records, { agent, trusted, ackAuthors, now });
  const writes = [];
  const write = async (record, text = '') => {
    writes.push(record);
    await post(`${text}${text ? '\n\n' : ''}${renderRecord(record)}`);
  };
  for (const a of plan.acks) await write(a);

  const stop = async (current, at) => {
    const effect = await safeStop(current.stop);
    const stoppedCommands = current.explicitStops.length ? current.explicitStops : [current.stop];
    for (const command of stoppedCommands) {
      await write(ack(command, 'stopped', {
        agent, now: at, effect, reason: command.type === 'deadline' ? 'deadline passed' : undefined,
      }));
    }
    return { stopped: true, plan: current, writes };
  };

  if (plan.stop) return stop(plan, now);
  for (const [index, planned] of plan.process.entries()) {
    let command = planned;
    // Permission can change while the previous command ran: decide again just before acting.
    if (index > 0) {
      const at = clock();
      const latest = planInbox(refresh ? await refresh() : records, { agent, trusted, ackAuthors, now: at });
      if (latest.stop) {
        const stopIds = [latest.stop, ...latest.explicitStops].map((c) => c.id);
        for (const a of latest.acks.filter((a) => stopIds.includes(a.id))) await write(a);
        return stop(latest, at);
      }
      // The latest version counts: it may have been changed as well as withdrawn.
      command = latest.process.find((c) => c.id === planned.id);
      if (!command) {
        for (const a of latest.acks.filter((a) => a.id === planned.id)) await write(a);
        continue;
      }
    }
    const handler = handlers[command.type];
    if (!handler) {
      await write(ack(command, 'rejected', { agent, now, reason: `unsupported command type ${command.type}` }));
      continue;
    }
    const effect = await handler(command);
    await write(ack(command, 'done', { agent, now, effect }));
  }
  return { stopped: false, plan, writes };
}
