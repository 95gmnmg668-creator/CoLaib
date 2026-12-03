// In-memory stand-in for a GitHub issue used as a dedicated test channel. Same contract as the
// real one: append-only comments with an author and a timestamp; records parsed from the bodies.
// Used by the acceptance scenarios and the demo; a GitHub-backed channel has the same two methods.

import { parseRecords } from './protocol.js';

export class MemoryChannel {
  constructor() {
    this.comments = [];
  }

  post(author, body, at = new Date()) {
    const comment = { id: this.comments.length + 1, author, body, at: at.toISOString() };
    this.comments.push(comment);
    return comment;
  }

  records() {
    return this.comments.flatMap((c) => parseRecords(c.body, { author: c.author, updatedAt: c.at, url: `memory#${c.id}` }).records);
  }
}
