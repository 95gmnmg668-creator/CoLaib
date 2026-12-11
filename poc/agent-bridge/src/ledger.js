// Dispatch ledger: the at-most-once guard for outbound requests.
//
// Neither the Claude routine fire endpoint nor a Codex @mention has an idempotency key: every
// accepted call starts a new session or task. The ledger claims an id BEFORE the network call. If
// the process dies between the call and the update, the entry stays "requested" and is never
// retried automatically; CoLaib shows it as "unknown" and leaves the decision to a person.
//
// Publish each complete claim using an exclusive hard link in the ledger directory. Competing
// processes can read the winning entry immediately, and only the owner can update it.

import { randomUUID } from 'node:crypto';
import { mkdirSync, linkSync, readFileSync, unlinkSync, writeFileSync, renameSync } from 'node:fs';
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
    try {
      return JSON.parse(readFileSync(this.file(id), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return undefined;
      // Older versions could leave a partial claim on interruption. The ID remains occupied.
      if (error instanceof SyntaxError) {
        return { state: 'unknown', error: 'Unreadable dispatch claim' };
      }
      throw error;
    }
  }

  // Returns false when the id was already claimed by anyone (any state): the caller must not send.
  claim(id, data) {
    const path = this.file(id);
    const temporary = `${path}.${randomUUID()}.tmp`;
    const entry = { ...data, state: 'requested', requestedAt: new Date().toISOString() };
    writeFileSync(temporary, `${JSON.stringify(entry, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    try {
      linkSync(temporary, path);
    } catch (error) {
      if (error.code === 'EEXIST') return false;
      throw error;
    } finally {
      unlinkSync(temporary);
    }
    this.owned.add(id);
    return true;
  }

  // Outcome read back from the provider (e.g. a workflow run). Derived from external evidence, so any
  // instance may record it; writing the same evidence twice is harmless. Atomic replace.
  recordResult(id, result) {
    const path = `${this.file(id)}.result`;
    const tmp = `${path}.${randomUUID()}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ ...result, recordedAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, path);
  }

  result(id) {
    try {
      return JSON.parse(readFileSync(`${this.file(id)}.result`, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    }
  }

  update(id, patch) {
    if (!this.owned.has(id)) throw new Error(`ledger entry ${id} is not owned by this instance`);
    const next = { ...this.get(id), ...patch, updatedAt: new Date().toISOString() };
    const tmp = `${this.file(id)}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, this.file(id));
  }
}
