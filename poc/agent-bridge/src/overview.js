// One project overview: the attention lists plus every running assignment and who it waits for.
//
// The cycle already tells the state of each review, so the separate derived review records are left
// out here; the same fact must not appear twice. A blocker such as a usage limit stays a blocker.

import { mainFailures, readCycles } from './cycle.js';
import { snapshot } from './snapshot.js';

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

export async function overview(github, options) {
  const { repo, ciWorkflow, mergedBy, mergedWithinDays = 1 } = options;
  const base = await snapshot(github, options);
  const { cycles: read, ciWorkflowFound } = await readCycles(github, { repo, ciWorkflow, mergedBy, mergedWithinDays });
  // A red main is one action, whatever merge it came from, and ends when main is green again.
  const { failures, unknown } = await mainFailures(github, { repo, ciWorkflow });
  const cycles = read.map((cycle) => (cycle.stop === 'main_red' && !failures.length && !unknown.length
    ? { ...cycle, phase: 'done', waitingOn: null, stop: undefined, reason: 'main is green again' } : cycle));
  const actions = cycles.filter((cycle) => cycle.stop !== 'main_red' || !failures.length).map(ownerAction).filter(Boolean);
  return {
    ...base,
    humanActions: [...base.humanActions, ...actions, ...failures.map(mainAction)],
    results: base.results.filter(keep),
    executions: base.executions.filter(keep),
    cycles,
    ciWorkflowFound,
    mainUnknown: unknown,
    stats: { ...github.stats },
  };
}
