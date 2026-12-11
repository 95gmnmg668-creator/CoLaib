// Inbound direction: agents -> CoLaib. Builds one project snapshot from GitHub, read-only.
// Native CoLaib records (protocol.js) and records derived from a legacy workflow are merged;
// every item keeps its source link and observed time.

import { parseRecords } from './protocol.js';
import { snapshotFromRecords } from './view.js';
import { codexReviewExecution, reviewResult, ownerActionsFromStatus, ownerSection } from './adapters/legacy-github.js';

export async function snapshot(github, { repo, statusIssue, ownerNames = ['owner'], ackAuthors = {}, maxPulls = 10 }) {
  const section = ownerSection(ownerNames);
  const [owner, name] = repo.split('/');
  const observedAt = new Date().toISOString();
  const records = [];
  const invalid = [];

  const collect = (text, src) => {
    const parsed = parseRecords(text, src);
    records.push(...parsed.records);
    invalid.push(...parsed.invalid);
  };

  if (statusIssue) {
    const { data: issue } = await github.get(`/repos/${owner}/${name}/issues/${statusIssue}`);
    collect(issue.body, { url: issue.html_url, updatedAt: issue.updated_at });
    const { data: comments } = await github.getAll(`/repos/${owner}/${name}/issues/${statusIssue}/comments?per_page=100`);
    for (const comment of comments) {
      collect(comment.body, { url: comment.html_url, updatedAt: comment.updated_at, author: comment.user?.login });
      records.push(...ownerActionsFromStatus(comment, { section }));
    }
  }

  const { data: pulls, next: moreOpenPulls } = await github.get(`/repos/${owner}/${name}/pulls?state=open&per_page=${maxPulls}`);
  for (const pr of pulls) {
    collect(pr.body, { url: pr.html_url, updatedAt: pr.updated_at, pr: pr.number });
    const { data: comments } = await github.getAll(`/repos/${owner}/${name}/issues/${pr.number}/comments?per_page=100`);
    for (const comment of comments) {
      collect(comment.body, { url: comment.html_url, updatedAt: comment.updated_at, author: comment.user?.login, pr: pr.number });
    }
    const execution = codexReviewExecution(pr, comments);
    if (execution) records.push(execution);
    const derived = reviewResult(pr, execution);
    if (derived) records.push(derived);
  }

  return {
    repo,
    ...snapshotFromRecords(records, { now: new Date(observedAt), ackAuthors }),
    openPulls: { scanned: pulls.length, hasMore: Boolean(moreOpenPulls) },
    invalid,
    stats: { ...github.stats },
  };
}
