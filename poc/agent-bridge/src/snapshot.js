// Inbound direction: agents -> CoLaib. Builds one project snapshot from GitHub, read-only.
// Native CoLaib records (protocol.js) and records derived from a legacy workflow are merged;
// every item keeps its source link and observed time.

import { parseRecords } from './protocol.js';
import { snapshotFromRecords } from './view.js';
import {
  CODEX_CONNECTOR_LOGIN, codexReviewExecution, reviewResult, ownerActionsFromStatus, ownerSection,
} from './adapters/legacy-github.js';

// On a public repository anyone can comment or open a pull request. Only people GitHub reports as
// having a role in the repository may publish status; a missing association is not trusted.
export const TRUSTED_ASSOCIATIONS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

export async function snapshot(github, { repo, statusIssue, ownerNames = ['owner'], ackAuthors = {}, maxPulls = 10 }) {
  const section = ownerSection(ownerNames);
  const [owner, name] = repo.split('/');
  const records = [];
  const invalid = [];
  const untrusted = [];
  const ackLogins = new Set(Object.values(ackAuthors).flat());
  const isTrusted = (item) => TRUSTED_ASSOCIATIONS.has(item.author_association) || ackLogins.has(item.user?.login);

  const collect = (item, extra = {}) => {
    const src = { url: item.html_url, updatedAt: item.updated_at, author: item.user?.login, ...extra };
    const parsed = parseRecords(item.body, src);
    if (!isTrusted(item)) {
      if (parsed.records.length || parsed.invalid.length) untrusted.push({ url: src.url, author: src.author });
      return;
    }
    records.push(...parsed.records);
    invalid.push(...parsed.invalid);
  };

  if (statusIssue) {
    const { data: issue } = await github.get(`/repos/${owner}/${name}/issues/${statusIssue}`);
    collect(issue);
    const { data: comments } = await github.getAll(`/repos/${owner}/${name}/issues/${statusIssue}/comments?per_page=100`);
    for (const comment of comments) {
      collect(comment);
      if (isTrusted(comment)) records.push(...ownerActionsFromStatus(comment, { section }));
    }
  }

  const { data: pulls, next: moreOpenPulls } = await github.get(`/repos/${owner}/${name}/pulls?state=open&per_page=${maxPulls}`);
  for (const pr of pulls) {
    collect(pr, { pr: pr.number });
    const { data: comments } = await github.getAll(`/repos/${owner}/${name}/issues/${pr.number}/comments?per_page=100`);
    for (const comment of comments) {
      collect(comment, { pr: pr.number });
    }
    // The connector has no role in the repository; only its review markers count, not CoLaib records.
    const reviewComments = comments.filter((c) => isTrusted(c) || c.user?.login?.toLowerCase() === CODEX_CONNECTOR_LOGIN);
    const execution = codexReviewExecution(pr, reviewComments);
    if (execution) records.push(execution);
    const derived = reviewResult(pr, execution);
    if (derived) records.push(derived);
  }

  return {
    repo,
    ...snapshotFromRecords(records, { ackAuthors }),
    openPulls: { scanned: pulls.length, hasMore: Boolean(moreOpenPulls) },
    invalid,
    untrusted,
    stats: { ...github.stats },
  };
}
