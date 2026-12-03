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

## Engineering quality and security — permanent working agreement
- Prioritize correctness, security, privacy, readability and maintainability over speed. Keep solutions simple and avoid unnecessary complexity.
- Never hardcode credentials or expose sensitive data in logs, test fixtures or public repositories. Apply least privilege and validate untrusted inputs.
- Assess dependencies for security, licensing and maintenance. Test functionality, regressions, failure paths and relevant security boundaries.
- Require independent review and passing applicable CI on the current head before merging implementation changes. Never bypass safeguards for speed or autonomy.
- Report defects, uncertainty and verification gaps explicitly. Do not claim error-free code or successful verification without evidence.
- Resolve safety- or reliability-critical findings before proceeding with affected work. Escalate only when human intervention is genuinely required.
- Changes to agent permissions or working agreements must not silently weaken these quality and security safeguards.

## Frontend engineering and accessibility
- Maintain separation of concerns: semantic HTML for structure and meaning, CSS for presentation and layout, JavaScript for behavior and application logic. Avoid unnecessary inline styling and duplicated presentation logic. Do not prescribe a framework or file structure prematurely.
- Prefer native semantic HTML controls; use ARIA only where necessary and correctly.
- Target WCAG 2.2 AA from the start. Ensure keyboard operation, visible focus, logical focus order, accessible names, sufficient contrast, and status communication that does not rely on color alone.
- Use reusable components and consistent design tokens. Include automated accessibility checks and manual keyboard and assistive-technology validation, including the floating window. Do not claim conformance without evidence.
