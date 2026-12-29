// One project overview: the attention lists, every running assignment and who it waits for, and the
// approved backlog behind them.
//
// The cycle already tells the state of each review, so the separate derived review records are left
// out here; the same fact must not appear twice. A blocker such as a usage limit stays a blocker.

import { readCapacity } from './capacity.js';
import { mainFailures, readCycles, repaired } from './cycle.js';
import { snapshot } from './snapshot.js';
import { readWork } from './work.js';

const REPLACED = /^(codex-review|review-ok):/;
const keep = (record) => !(record.derived && REPLACED.test(record.id));

// Per kind of stop from the cycle: what happened, and what the owner can do about it.
export const STOPS = {
  same_fault: ['Dezelfde fout kwam terug na twee automatische herstelpogingen.', 'Bekijk de fout en kies: nog een poging, een andere aanpak of stoppen.'],
  too_many_rounds: ['Codex of de CI vond na vijf herstelrondes nog iets.', 'Kies of er nog een ronde komt of dat de opdracht kleiner moet.'],
  ci_stopped: ['De CI is gestopt voordat er een uitslag was.', 'Start de CI opnieuw, of sluit de opdracht als het stoppen bewust was.'],
  main_red: ['Na het samenvoegen is de controle van main mislukt.', 'Kies of Claude dit herstelt of de wijziging terugdraait.'],
  review_failed: ['De review door Codex is mislukt.', 'Bekijk de melding van Codex en vraag daarna een nieuwe review aan.'],
  review_unfinished: ['Codex begon aan de review, maar was na een uur nog niet klaar.', 'Vraag een nieuwe review aan of wacht nog even.'],
  review_not_started: ['Codex is niet begonnen, tien minuten na het verzoek.', 'Controleer of Codex voor dit project aanstaat.'],
  gate_silent: ['Alles is goedgekeurd, maar de mergepoort voegde na tien minuten nog niet samen.', 'Bekijk waarom de mergepoort niet samenvoegde.'],
};

// Only what the owner has to do personally becomes an action.
export function ownerAction(cycle) {
  if (cycle.waitingOn !== 'owner') return null;
  const ready = cycle.phase === 'ready';
  const [stopped, choice] = STOPS[cycle.stop] ?? [`De agents zijn gestopt: ${cycle.reason ?? 'reden onbekend'}.`, 'Kies hoe het verdergaat.'];
  return {
    kind: 'human_action',
    id: `cycle-${cycle.phase}:${cycle.pr}:${cycle.headSha.slice(0, 12)}`,
    state: 'open',
    what: ready ? `Voeg #${cycle.pr} samen: ${cycle.title}` : `Beslis hoe het verdergaat met #${cycle.pr}: ${cycle.title}`,
    why: ready
      ? `Codex heeft de huidige versie goedgekeurd${cycle.reason ? ', maar er is geen CI gedraaid voor deze wijziging' : ' en de CI is groen'}. In dit project voegen agents niet zelf samen.`
      : stopped,
    where: cycle.url,
    next: ready ? 'Daarna is deze opdracht afgerond.' : choice,
    derived: true,
    source: { url: cycle.evidence ?? cycle.url },
  };
}

function mainAction({ workflow, runId, url }) {
  const [why, next] = STOPS.main_red;
  return {
    kind: 'human_action', id: `main-red:${runId}`, state: 'open',
    what: `Beslis over de mislukte controle van main: ${workflow}`, why, where: url, next, derived: true, source: { url },
  };
}

const PACKAGE_ORDER = ['stuck', 'decision', 'proposed', 'busy', 'stalled', 'paused', 'ready', 'waiting', 'invalid'];

// What an interface needs to show the backlog. Finished packages are left out: their merge is in the cycles.
export function backlog(packages) {
  return packages.filter(({ phase }) => phase !== 'done')
    .sort((a, b) => PACKAGE_ORDER.indexOf(a.phase) - PACKAGE_ORDER.indexOf(b.phase) || a.priority - b.priority || a.issue - b.issue)
    .map(({ issue, title, url, phase, waitingOn, priority, openNeeds, resetAt, cycle, fromCycle }) => ({
      issue, title, url, phase, waitingOn, priority, needs: openNeeds ?? [], resetAt, pr: cycle?.pr, fromCycle: fromCycle === true,
    }));
}

// Proposals are approved together, so they are one action. A pull request that stopped or is ready to
// merge already has the action of its cycle; an open question on the issue is a separate one.
export function packageActions(packages, repo) {
  const action = (id, what, why, where, next) => ({
    kind: 'human_action', id, state: 'open', what, why, where, next, derived: true, source: { url: where },
  });
  const proposed = packages.filter(({ phase }) => phase === 'proposed');
  const numbers = proposed.map(({ issue }) => issue).sort((a, b) => a - b);
  const actions = packages.filter(({ phase, fromCycle }) => ['decision', 'stuck'].includes(phase) && !fromCycle)
    .map(({ issue, title, url, phase }) => (phase === 'stuck'
      ? action(`work-stuck:${issue}`, `Beslis hoe het verdergaat met #${issue}: ${title}`, 'Claude is te vaak gestopt zonder dit pakket af te ronden.', url, 'Kies of het pakket kleiner moet, opnieuw mag of vervalt.')
      : action(`work-decision:${issue}`, `Beantwoord de vraag bij #${issue}: ${title}`, 'Dit pakket staat stil tot je beslist.', url, 'Daarna kan een agent verder met het pakket.')));
  if (!proposed.length) return actions;
  const [first] = proposed;
  return [...actions, action(
    `work-proposed:${numbers.join('-')}`,
    proposed.length === 1 ? `Beslis over het voorgestelde pakket #${first.issue}: ${first.title}` : `Beslis over ${proposed.length} voorgestelde pakketten: ${numbers.map((n) => `#${n}`).join(', ')}`,
    'Agents beginnen alleen aan pakketten die jij hebt goedgekeurd.',
    proposed.length === 1 ? first.url : `https://github.com/${repo}/issues`,
    'Zeg tegen Claude welke pakketten door mogen.',
  )];
}

export async function overview(github, options) {
  const { repo, ciWorkflow, mergedBy, mergedWithinDays = 1 } = options;
  const base = await snapshot(github, options);
  const reading = await readCycles(github, { repo, ciWorkflow, mergedBy, mergedWithinDays });
  // A red main is one action, whatever merge it came from, and ends when main is green again.
  const main = await mainFailures(github, { repo, ciWorkflow });
  const { failures, unknown } = main;
  const { packages, cycles, mergedAt } = await readWork(github, { repo, ciWorkflow, mergedBy, read: { ...reading, main } });
  const actions = cycles.filter((cycle) => cycle.stop !== 'main_red' || !failures.length).map(ownerAction).filter(Boolean);
  return {
    ...base,
    humanActions: [...base.humanActions, ...actions, ...failures.map(mainAction), ...packageActions(packages, repo)],
    results: base.results.filter(keep),
    executions: base.executions.filter(keep),
    // The daily overview: what was merged and when, what was repaired, and what Codex reported about its limit.
    cycles: cycles.map((cycle) => ({ ...cycle, mergedAt: mergedAt.get(cycle.pr) ?? undefined, repaired: repaired(cycle) })),
    capacity: await readCapacity(github, { repo, cycles }),
    packages: backlog(packages),
    ciWorkflowFound: reading.ciWorkflowFound,
    mainUnknown: unknown,
    stats: { ...github.stats },
  };
}
