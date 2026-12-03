// A GitHub issue used as a dedicated test channel (the live counterpart of MemoryChannel).
// Writes go through GitHub.post, so the client's read-only default and write allowlist apply.

import { parseRecords } from './protocol.js';

export class GitHubChannel {
  constructor(github, repo, issue) {
    this.github = github;
    this.repo = repo;
    this.issue = issue;
    const [owner, name] = repo.split('/');
    this.path = `/repos/${owner}/${name}/issues/${issue}/comments`;
  }

  async records() {
    const { data } = await this.github.getAll(`${this.path}?per_page=100`);
    return data.flatMap((c) => parseRecords(c.body, { author: c.user?.login, updatedAt: c.updated_at, url: c.html_url }).records);
  }

  async post(body) {
    return this.github.post(this.repo, this.path, { body });
  }
}
