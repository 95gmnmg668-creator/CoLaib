# Agent working agreement

- Read docs/PRODUCT.md before proposing or implementing work.
- Design first: obtain owner approval for significant UX and architecture decisions.
- Describe work in functional language, with technical details secondary.
- Keep work packages small and report status, remaining work, blockers and required human actions explicitly.
- Use pull requests and independent review for implementation; verify CI and current head before merging.
- Do not claim agent execution or completion without evidence. Distinguish stale status from live status.
- Do not publish credentials or private project data.
- Do not begin broad implementation until the initial UX and integration approach are agreed.

## Human attention contract
- Register a human action only when the agent cannot or may not proceed with that action independently, according to the agreed project permissions and working agreements. Do not escalate routine implementation, review or recoverable CI failures.
- Every human action must state what to do, why, where (with a source link when available), and what happens next. Deduplicate and keep it open until actually resolved, not merely read.
- Report completed deliverables as new results until acknowledged; acknowledgement is not approval unless explicitly required.
- Report blockers separately from human actions. A blocker may be resolvable by an agent; a human action may be non-blocking. Link related records without conflating them.
- Escalate unresolved blockers requiring human intervention as explicit human actions. Continue independent work where safe and permitted.
- Notify on meaningful changes to human actions, new results and blockers, not routine activity. Never fabricate completion or live status.
