// One project overview: the attention lists plus every running assignment and who it waits for.
//
// The cycle already tells the state of each review, so the separate derived review records are left
// out here; the same fact must not appear twice. A blocker such as a usage limit stays a blocker.

import { readCycles } from './cycle.js';
import { snapshot } from './snapshot.js';

const REPLACED = /^(codex-review|review-ok):/;
const keep = (record) => !(record.derived && REPLACED.test(record.id));

// Only what the owner has to do personally becomes an action.
export function ownerAction(cycle) {
  if (cycle.waitingOn !== 'owner') return null;
  const ready = cycle.phase === 'ready';
  return {
    kind: 'human_action',
    id: `cycle-${cycle.phase}:${cycle.pr}:${cycle.headSha.slice(0, 12)}`,
    state: 'open',
    what: ready ? `Voeg #${cycle.pr} samen: ${cycle.title}` : `Beslis hoe het verdergaat met #${cycle.pr}: ${cycle.title}`,
    why: ready
      ? `Codex heeft de huidige versie goedgekeurd${cycle.reason ? ', maar er is geen CI gedraaid voor deze wijziging' : ' en de CI is groen'}. In dit project voegen agents niet zelf samen.`
      : 'De agents komen er zonder jou niet uit en zijn gestopt.',
    where: cycle.url,
    next: ready ? 'Daarna is deze opdracht afgerond.' : 'Na jouw keuze gaan de agents zelf verder.',
    derived: true,
    source: { url: cycle.evidence ?? cycle.url },
  };
}

export async function overview(github, options) {
  const { repo, ciWorkflow, mergedBy, mergedWithinDays = 1 } = options;
  const base = await snapshot(github, options);
  const { cycles, ciWorkflowFound } = await readCycles(github, { repo, ciWorkflow, mergedBy, mergedWithinDays });
  return {
    ...base,
    humanActions: [...base.humanActions, ...cycles.map(ownerAction).filter(Boolean)],
    results: base.results.filter(keep),
    executions: base.executions.filter(keep),
    cycles,
    ciWorkflowFound,
    stats: { ...github.stats },
  };
}
