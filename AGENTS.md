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

## Who tests
- Repeatable checks with a clear outcome (keyboard, contrast, browsers, narrow windows, regressions) go to the test agent in `.claude/agents/test-agent.md`. Do not ask the owner for these.
- Whether something is logical, clear or pleasant is for the owner, with short steps and something to look at first. The same goes for what an agent cannot reach, such as the floating window on macOS.
- Ask the owner first when a test costs money, needs extra permissions or touches real data.
- The test agent reports; it does not repair, approve or merge. It says what was not checked, and "not run" never counts as passed.

## Frontend engineering and accessibility
- Maintain separation of concerns: semantic HTML for structure and meaning, CSS for presentation and layout, JavaScript for behavior and application logic. Avoid unnecessary inline styling and duplicated presentation logic. Do not prescribe a framework or file structure prematurely.
- Prefer native semantic HTML controls; use ARIA only where necessary and correctly.
- Target WCAG 2.2 AA from the start. Ensure keyboard operation, visible focus, logical focus order, accessible names, sufficient contrast, and status communication that does not rely on color alone.
- Use reusable components and consistent design tokens. Include automated accessibility checks and manual keyboard and assistive-technology validation, including the floating window. Do not claim conformance without evidence.

## Temporary coordination — 3–4 December 2026

Owner-authorized operational agreement, effective until 2026-12-04 12:00 Europe/Amsterdam (11:00 UTC). Read the current main-branch AGENTS.md at the start of each work round, including when working on older branches.

- Only ChatGPT and Codex participate during this window. Do not invoke Claude or assume Claude is available. After the deadline, stop temporary work and report status; await owner confirmation before resuming or adding Claude.
- ChatGPT coordinates work, reviews existing PRs independently where qualified, performs small repairs and documentation, and prioritizes consolidation into one testable prototype over new features.
- Codex is reserved for bounded complex implementation, debugging, security/concurrency analysis or technical verification that genuinely requires its environment or specialist capabilities. Do not repeatedly trigger Codex when its usage limit is reached; record deferred work instead. Avoid redundant full-repository scans, repeated unchanged reviews and polling. Use existing CI evidence and targeted tests; stop at acceptance criteria.
- Before starting, check current PR/head and existing work claims in GitHub; record the responsible agent, scope, exact head and acceptance criteria in the relevant PR or work item. Avoid overlapping edits. On completion record commits, tests actually run, findings and unresolved blockers. Reuse existing work items rather than opening redundant PRs.
- Keep independent review independent: no agent approves its own changes; verify applicable CI and current head before merging. If independent verification is unavailable, leave the PR open. Preserve owner approval requirements and all permanent safeguards above. No live agent dispatch or changes to other repositories are authorized by this agreement.
- On first reading, acknowledge these instructions in the next normal development log or PR update (including agent name and time); do not launch a separate expensive task solely to acknowledge. At the deadline, leave a concise handoff with completed work, exact heads, outstanding reviews and blockers.
