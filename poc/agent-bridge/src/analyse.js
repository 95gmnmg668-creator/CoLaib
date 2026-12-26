// Read-only analysis of how the work went: what goes well, what goes wrong, with evidence.
// It reports observations only. Causes and lessons are a judgement for people and agents to make
// (docs/LEARNING.md). Agent usage and credits are deliberately not measured.

import { codexReviewRefused } from './adapters/legacy-github.js';

const HOUR = 3600_000;
const DAY = 24 * HOUR;
export const SLOW_MERGE_HOURS = 48;
export const STALE_AFTER_MINUTES = 30; // Same limit as "Verouderd" in the prototype.
const MIN_SAMPLE = 3; // Fewer merges than this say nothing about a trend.
const FAILED = new Set(['failure', 'timed_out', 'startup_failure']);

const time = (value) => Date.parse(value ?? '');
const within = (at, { from, to }) => at >= from && at < to;

export function median(numbers) {
  if (!numbers.length) return null;
  const sorted = [...numbers].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// Share of the period in which the last successful publication was older than the limit.
// Time before the first known publication is not counted: there is no evidence about it.
export function staleShare(publishedAt, { from, to }) {
  const times = publishedAt.filter((at) => at < to).sort((a, b) => a - b);
  if (!times.length) return null;
  const start = Math.max(from, times[0]);
  let stale = 0;
  times.forEach((at, index) => {
    const staleFrom = Math.max(at + STALE_AFTER_MINUTES * 60_000, start);
    stale += Math.max(0, (times[index + 1] ?? to) - staleFrom);
  });
  return to > start ? stale / (to - start) : null;
}

function analysePeriod(period, { pulls, runs, commentsByPull, statusWorkflow }) {
  const merged = pulls.filter((pr) => pr.merged_at && within(time(pr.merged_at), period));
  const hours = (pr) => (time(pr.merged_at) - time(pr.created_at)) / HOUR;
  const byNumber = (list) => list.map((pr) => pr.number).sort((a, b) => a - b);

  // Latest run per workflow on the exact merged head: that is what was merged.
  const checksOf = (pr) => {
    const latest = new Map();
    for (const run of runs) {
      if (run.event !== 'pull_request' || run.head_sha !== pr.head?.sha) continue;
      const known = latest.get(run.path);
      if (!known || time(run.created_at) > time(known.created_at)) latest.set(run.path, run);
    }
    return [...latest.values()];
  };
  const isGreen = (checks) => checks.length > 0 && checks.every((run) => run.conclusion === 'success');

  const failedRuns = runs.filter((run) => FAILED.has(run.conclusion) && within(time(run.created_at), period));
  const repaired = (run) => runs.some((later) => later.conclusion === 'success' && later.path === run.path
    && later.head_branch === run.head_branch && time(later.created_at) > time(run.created_at));

  const published = runs
    .filter((run) => run.path === statusWorkflow && run.conclusion === 'success')
    .map((run) => time(run.updated_at));

  return {
    from: new Date(period.from).toISOString(),
    to: new Date(period.to).toISOString(),
    merged: byNumber(merged),
    medianHoursToMerge: median(merged.map(hours)),
    slowMerges: byNumber(merged.filter((pr) => hours(pr) > SLOW_MERGE_HOURS)),
    mergedGreen: byNumber(merged.filter((pr) => isGreen(checksOf(pr)))),
    mergedWithoutChecks: byNumber(merged.filter((pr) => !checksOf(pr).length)),
    mergedNotGreen: byNumber(merged.filter((pr) => checksOf(pr).length && !isGreen(checksOf(pr)))),
    closedUnmerged: byNumber(pulls.filter((pr) => !pr.merged_at && within(time(pr.closed_at), period))),
    reviewsNotRun: byNumber(pulls.filter((pr) => codexReviewRefused(
      (commentsByPull.get(pr.number) ?? []).filter((c) => within(time(c.created_at), period)),
    ))),
    failedRuns: failedRuns.map((run) => ({ url: run.html_url, repaired: repaired(run) })),
    staleShare: staleShare(published, period),
  };
}

export async function analyse(github, {
  repo, days = 14, now = new Date(), statusWorkflow = '.github/workflows/publish-status.yml',
}) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? '')) throw new Error('--repo expects owner/name');
  if (!Number.isInteger(days) || days < 1 || days > 90) throw new Error('--days expects a whole number from 1 to 90');
  const to = now.getTime();
  const current = { from: to - days * DAY, to };
  const previous = { from: current.from - days * DAY, to: current.from };
  const since = new Date(previous.from).toISOString();

  const { data: pulls } = await github.getAll(`/repos/${repo}/pulls?state=all&per_page=100`);
  const { data: comments } = await github.getAll(`/repos/${repo}/issues/comments?since=${since}&per_page=100`);
  // GitHub returns at most 1000 runs for a filtered query, so an incomplete list must not pass silently.
  let totalRuns = 0;
  const { data: listedRuns } = await github.getAll(
    `/repos/${repo}/actions/runs?created=${encodeURIComponent(`>=${since}`)}&per_page=100`,
    20,
    (page) => { totalRuns = Math.max(totalRuns, page.total_count); return page.workflow_runs; },
  );
  // A run can appear on two pages when new runs arrive while reading.
  const runs = [...new Map(listedRuns.map((run) => [run.id, run])).values()];
  if (runs.length < totalRuns) throw new Error(`only ${runs.length} of ${totalRuns} workflow runs available; choose fewer --days`);

  const commentsByPull = new Map();
  for (const comment of comments) {
    const number = Number(comment.issue_url?.split('/').at(-1));
    commentsByPull.set(number, [...(commentsByPull.get(number) ?? []), comment]);
  }
  const input = { pulls, runs, commentsByPull, statusWorkflow };
  const result = {
    repo,
    observedAt: now.toISOString(),
    days,
    current: analysePeriod(current, input),
    previous: analysePeriod(previous, input),
    openPulls: pulls.filter((pr) => pr.state === 'open')
      .map((pr) => ({ number: pr.number, openDays: Math.floor((to - time(pr.created_at)) / DAY) })),
  };
  return { ...result, signals: signals(result) };
}

const duration = (hours) => (hours < 1 ? `${Math.round(hours * 60)} minuten`
  : hours < 48 ? `${Math.round(hours)} uur` : `${Math.round(hours / 24)} dagen`);
const percent = (share) => `${Math.round(share * 100)}%`;

// Turns the numbers into plain statements. `tone` says how to read them: good, bad or neutral.
export function signals({ current, previous, openPulls, days }) {
  const list = [];
  const add = (tone, what, pulls = [], links = []) => list.push({ tone, what, pulls, links });
  const total = current.merged.length;

  if (!total) add('neutral', 'Er is in deze periode niets samengevoegd.');
  if (current.mergedGreen.length) add('good', `${current.mergedGreen.length} van ${total} samengevoegde wijzigingen hadden groene controles.`);
  if (current.mergedNotGreen.length) add('bad', `${current.mergedNotGreen.length} van ${total} wijzigingen zijn samengevoegd terwijl een controle niet groen was.`, current.mergedNotGreen);
  if (current.mergedWithoutChecks.length) add('neutral', `${current.mergedWithoutChecks.length} van ${total} wijzigingen zijn samengevoegd zonder automatische controle.`, current.mergedWithoutChecks);

  if (total >= MIN_SAMPLE) {
    const enough = previous.merged.length >= MIN_SAMPLE;
    const faster = enough && current.medianHoursToMerge < previous.medianHoursToMerge;
    const slower = enough && current.medianHoursToMerge > previous.medianHoursToMerge;
    const compare = enough ? ` In de ${days} dagen daarvoor was dat ${duration(previous.medianHoursToMerge)}.` : ' Er is te weinig eerdere data om te vergelijken.';
    add(faster ? 'good' : slower ? 'bad' : 'neutral', `Een wijziging was meestal na ${duration(current.medianHoursToMerge)} samengevoegd (mediaan).${compare}`);
  }
  if (current.slowMerges.length) add('bad', `${current.slowMerges.length} van ${total} wijzigingen lagen langer dan ${SLOW_MERGE_HOURS} uur open.`, current.slowMerges);
  const waiting = openPulls.filter((pr) => pr.openDays * 24 >= SLOW_MERGE_HOURS).map((pr) => pr.number);
  if (waiting.length) add('bad', `${waiting.length} wijzigingen staan nu langer dan ${SLOW_MERGE_HOURS} uur open.`, waiting);
  if (current.reviewsNotRun.length) add('bad', 'Een aangevraagde Codex-review is niet uitgevoerd.', current.reviewsNotRun);

  const open = current.failedRuns.filter((run) => !run.repaired);
  const fixed = current.failedRuns.length - open.length;
  if (fixed) add('good', `${fixed} van ${current.failedRuns.length} mislukte controles zijn daarna op dezelfde branch hersteld.`);
  if (open.length) add('bad', `${open.length} mislukte controles zijn niet zichtbaar hersteld op dezelfde branch.`, [], open.map((run) => run.url));

  if (current.staleShare !== null) {
    add(current.staleShare > 0.1 ? 'bad' : 'good', `De gepubliceerde status was ${percent(current.staleShare)} van de tijd ouder dan ${STALE_AFTER_MINUTES} minuten.`);
  }
  if (current.closedUnmerged.length) add('neutral', `${current.closedUnmerged.length} wijzigingen zijn gesloten zonder samenvoegen. Dat kan verspild werk zijn, of bewust vervangen.`, current.closedUnmerged);
  return list;
}

// Only numbers and links from GitHub reach the text; titles and comments are untrusted and stay out.
export function renderAnalysis({ repo, observedAt, days, signals: list }) {
  const pullLink = (number) => `[#${number}](https://github.com/${repo}/pull/${number})`;
  const section = (title, tone) => {
    const lines = list.filter((s) => s.tone === tone).map((s) => {
      const evidence = [...s.pulls.map(pullLink), ...s.links.map((url, i) => `[run ${i + 1}](${url})`)];
      return `- ${s.what}${evidence.length ? ` (${evidence.join(', ')})` : ''}`;
    });
    return `## ${title}\n\n${lines.length ? lines.join('\n') : '- Niets gevonden in deze periode.'}\n`;
  };
  return [
    `# Analyse van ${repo}\n\nDe ${days} dagen tot ${observedAt}. Dit zijn waarnemingen uit GitHub, geen oorzaken.\n`,
    section('Gaat goed', 'good'), section('Gaat mis', 'bad'), section('Om te beoordelen', 'neutral'),
  ].join('\n');
}
