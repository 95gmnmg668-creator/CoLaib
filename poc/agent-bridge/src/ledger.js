// Dispatch ledger: the at-most-once guard for outbound requests.
//
// Neither the Claude routine fire endpoint nor a Codex @mention has an idempotency key: every
// accepted call starts a new session or task. The ledger claims an id BEFORE the network call. If
// the process dies between the call and the update, the entry stays "requested" and is never
// retried automatically; CoLaib shows it as "unknown" and leaves the decision to a person.
//
// One file per dispatch id in a ledger directory. A claim creates that file with O_CREAT|O_EXCL
// ("wx"), which the operating system makes atomic across processes: of two concurrent claims for the
// same id exactly one succeeds. Entries for different ids never share a file, so a stale instance
// cannot overwrite another id. Only the claiming instance updates its entry afterwards.

import { mkdirSync, openSync, writeSync, closeSync, readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export class Ledger {
  constructor(dir) {
    if (!dir) throw new Error('ledger directory is required');
    this.dir = dir;
    mkdirSync(dir, { recursive: true });
    this.owned = new Set();
  }

  file(id) {
    return join(this.dir, `${encodeURIComponent(id)}.json`);
  }

  get(id) {
    const path = this.file(id);
    return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined;
  }

  // Returns false when the id was already claimed by anyone (any state): the caller must not send.
  claim(id, data) {
    let fd;
    try {
      fd = openSync(this.file(id), 'wx');
    } catch (error) {
      if (error.code === 'EEXIST') return false;
      throw error;
    }
    try {
      writeSync(fd, `${JSON.stringify({ ...data, state: 'requested', requestedAt: new Date().toISOString() }, null, 2)}\n`);
    } finally {
      closeSync(fd);
    }
    this.owned.add(id);
    return true;
  }

  update(id, patch) {
    if (!this.owned.has(id)) throw new Error(`ledger entry ${id} is not owned by this instance`);
    const next = { ...this.get(id), ...patch, updatedAt: new Date().toISOString() };
    const tmp = `${this.file(id)}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
    renameSync(tmp, this.file(id));
  }
}
