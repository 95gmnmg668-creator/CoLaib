// Agent side of the command channel. A routine or agent session calls this at its start and at
// every checkpoint (between work steps). There is no push channel into a running cloud session and
// no cancel API, so commands are honoured at the next checkpoint — never mid-step.
//
// Delivery is at-least-once (a crash after "received" means the command is seen again after a
// restart). Processing is made effectively exactly-once by keying every effect on the command id:
// the handler must be idempotent for a given id, and the "done" ack is written only once.

import { renderRecord } from './protocol.js';

const FINAL = new Set(['done', 'stopped', 'rejected']);

function latestAcks(records, agent) {
  const acks = new Map();
  for (const r of records) {
    if (r.kind !== 'ack' || r.agent !== agent) continue;
    const prev = acks.get(r.id);
    const at = Date.parse(r.at ?? r.source?.updatedAt ?? '') || 0;
    const prevAt = prev ? Date.parse(prev.at ?? prev.source?.updatedAt ?? '') || 0 : -1;
    if (!prev || at >= prevAt) acks.set(r.id, r);
  }
  return acks;
}

export function ack(command, state, { agent, now, reason, effect } = {}) {
  const record = { kind: 'ack', id: command.id, agent, state, at: now.toISOString() };
  if (reason) record.reason = reason;
  if (effect) record.effect = effect;
  return record;
}

// Decides what an agent must do with the commands addressed to it. Pure function: no I/O.
//   records:  all parsed CoLaib records of the channel (commands + acks), with source.author
//   trusted:  logins allowed to issue commands (CoLaib's identity)
export function planInbox(records, { agent, trusted, now = new Date() }) {
  const acks = latestAcks(records, agent);
  const seen = new Set();
  const plan = { process: [], acks: [], stop: null, deadline: null, duplicates: 0 };

  const commands = records
    .filter((r) => r.kind === 'command' && r.agent === agent)
    .sort((a, b) => Date.parse(a.issuedAt) - Date.parse(b.issuedAt));

  for (const command of commands) {
    if (seen.has(command.id)) {
      plan.duplicates += 1; // same id posted twice (retry, copy): handled once
      continue;
    }
    seen.add(command.id);
    const previous = acks.get(command.id);
    if (previous && FINAL.has(previous.state)) continue;
    if (command.state === 'withdrawn') {
      if (!previous) plan.acks.push(ack(command, 'rejected', { agent, now, reason: 'withdrawn' }));
      continue;
    }
    if (!trusted.includes(command.source?.author)) {
      plan.acks.push(ack(command, 'rejected', { agent, now, reason: `unauthorized author ${command.source?.author ?? 'unknown'}` }));
      continue;
    }
    if (command.expiresAt && Date.parse(command.expiresAt) <= now.getTime()) {
      plan.acks.push(ack(command, 'rejected', { agent, now, reason: 'expired' }));
      continue;
    }
    // "received" is written before acting, so CoLaib can show that the agent saw the command.
    if (!previous) plan.acks.push(ack(command, 'received', { agent, now }));
    if (command.type === 'stop') plan.stop = command;
    else if (command.type === 'deadline') {
      if (!plan.deadline || Date.parse(command.issuedAt) > Date.parse(plan.deadline.issuedAt)) plan.deadline = command;
    } else plan.process.push(command);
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
//   safeStop() brings in-flight work to a safe state (e.g. push WIP to the task branch, no merge).
export async function checkpoint({ records, agent, trusted, now = new Date(), post, handlers, safeStop }) {
  const plan = planInbox(records, { agent, trusted, now });
  const writes = [];
  const write = async (record, text = '') => {
    writes.push(record);
    await post(`${text}${text ? '\n\n' : ''}${renderRecord(record)}`);
  };
  for (const a of plan.acks) await write(a);

  if (plan.stop) {
    const effect = await safeStop(plan.stop);
    // A passed deadline closes the deadline command; a stop command closes itself.
    await write(ack(plan.stop, 'stopped', { agent, now, effect, reason: plan.stop.type === 'deadline' ? 'deadline passed' : undefined }));
    return { stopped: true, plan, writes };
  }
  for (const command of plan.process) {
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
