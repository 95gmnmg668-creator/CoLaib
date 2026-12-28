// Takes, keeps or pauses a work package. `read` returns the backlog (readWork) and `write` changes the
// claim (writeClaim); without `write` nothing is changed.

import { nextClaim } from './claims.js';
import { claimConflict, mustYield, stopReason } from './work.js';

export async function claimWork({ read, write, issue, agent = 'claude', session, action, reason, resetAt, maxParallel }) {
  // Use the claims this backlog was based on. Reading them again could show a claim made in between,
  // and this session would then take over a package that has just started.
  const { plan, packages, claims } = await read();
  const before = packages.find((p) => p.issue === issue);
  if (action === 'take' && !plan.next.some((n) => n.issue === issue)) {
    return { held: false, reason: plan.held.find((h) => h.issue === issue)?.reason ?? 'this package may not start now' };
  }
  // An edit after the approval or an open decision also stops the session that already works on it.
  const stop = action === 'keep' && stopReason(before);
  if (stop) return { held: false, reason: stop };

  const current = claims.get(issue);
  const claim = nextClaim(current, { issue, agent, session, action, reason, resetAt });
  // The owner may also have given the package to another agent. Pausing makes room for the next holder.
  const release = action === 'keep'
    && (before.agents.includes(agent) ? mustYield(packages, issue, { maxParallel }) : `this package is now for ${before.agents.join(' or ')}`);
  if (release) {
    if (write) await write(current, nextClaim(current, { issue, agent, session, action: 'pause', reason: release }));
    return { held: false, reason: release };
  }
  if (!write) return { dryRun: true, claim };
  const written = await write(current, claim);
  // A package that was busy and did not have to yield has its place.
  if (!written.held || action === 'pause' || (action === 'keep' && before.phase === 'busy')) return written;

  // Another session may have claimed something at the same moment, or taken the place of a stalled
  // package. Whoever sees that this is one too many steps back; both may do so, which costs a round but
  // never gives two writers.
  const conflict = claimConflict((await read()).packages, issue, { maxParallel });
  if (!conflict) return written;
  await write(written.claim, nextClaim(written.claim, { issue, agent, session, action: 'pause', reason: conflict }));
  return { held: false, reason: conflict };
}
