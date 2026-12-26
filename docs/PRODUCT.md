# CoLaib — Collaboration & AI

## Goal
Stay in control while AI works. Reduce context switching across concurrent AI-driven projects.

## Primary experience
A compact floating web window using Document Picture-in-Picture, showing multiple projects, current activity, agent status, personal actions and blockers. Provide start, resume and stop controls where supported. The initial local prototype was successfully tested by the project owner on macOS, including switching Spaces.

The leading UX and UI reference is the owner's original dashboard: [docs/design](design/README.md).

## Full view
Show project goals, milestones, understandable functional work packages, remaining work, recent outcomes, dependencies and personal actions. Technical issues and PRs are secondary details. Avoid percentage-based progress and stale status presented as live.

## Integration hypotheses
GitHub issues, pull requests, workflows and webhooks may provide a shared coordination layer. Investigate event-driven Codex and Claude execution rather than hourly polling. Actual execution, acknowledgement, cancellation, permissions, costs and session continuity must be verified before implementation.

## Scope and process
Design first, validate the mini experience with the owner, then select architecture. Keep the MVP small. Do not expose private project data or credentials in the public repository. No production agent control has been validated yet.

## Attention model and project working agreements
The three primary independent signals are human actions, new results and blockers. A human action is work that requires personal intervention because agents cannot or are not authorized to perform it. Project owners and their AI collaborators define their own working agreements outside CoLaib, including autonomy, approval gates, validation responsibilities and escalation criteria. CoLaib does not prescribe or configure these agreements; it provides a common reporting protocol that existing agreements can adopt. Actions remain open until resolved; new results remain new until acknowledged; blockers remain until their cause is resolved. A blocker need not require human intervention, and a human action need not block progress. Each action explains what, why, where and what happens next. Routine activity should remain quiet. A reusable compatibility instruction for existing agent instruction files (such as AGENTS.md or CLAUDE.md) is a candidate onboarding mechanism. The protocol schema, transport and enforcement are not yet decided. Human actions, results and blockers are independent records; execution state is a separate dimension.
