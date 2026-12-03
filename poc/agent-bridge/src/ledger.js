// Dispatch ledger: the at-most-once guard for outbound requests.
//
// Neither the Claude routine fire endpoint nor a Codex @mention has an idempotency key: every
// accepted call starts a new session or task. The ledger is written BEFORE the network call. If
// the process dies between the call and the update, the entry stays "requested" and is never
// retried automatically; CoLaib shows it as "unknown" and leaves the decision to a person.

import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';

export class Ledger {
  constructor(path) {
    this.path = path;
    this.entries = path && existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
  }

  get(id) {
    return this.entries[id];
  }

  // Returns false when the id was already used (any state): the caller must not send again.
  claim(id, data) {
    if (this.entries[id]) return false;
    this.entries[id] = { ...data, state: 'requested', requestedAt: new Date().toISOString() };
    this.save();
    return true;
  }

  update(id, patch) {
    this.entries[id] = { ...this.entries[id], ...patch, updatedAt: new Date().toISOString() };
    this.save();
  }

  save() {
    if (!this.path) return;
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(this.entries, null, 2)}\n`);
    renameSync(tmp, this.path);
  }
}
