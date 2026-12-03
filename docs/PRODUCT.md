# CoLaib — Collaboration & AI

## Goal
Stay in control while AI works. Reduce context switching across concurrent AI-driven projects.

## Primary experience
A compact floating web window using Document Picture-in-Picture, showing multiple projects, current activity, agent status, personal actions and blockers. Provide start, resume and stop controls where supported. The initial local prototype was successfully tested by the project owner on macOS, including switching Spaces.

## Full view
Show project goals, milestones, understandable functional work packages, remaining work, recent outcomes, dependencies and personal actions. Technical issues and PRs are secondary details. Avoid percentage-based progress and stale status presented as live.

## Integration hypotheses
GitHub issues, pull requests, workflows and webhooks may provide a shared coordination layer. Investigate event-driven Codex and Claude execution rather than hourly polling. Actual execution, acknowledgement, cancellation, permissions, costs and session continuity must be verified before implementation.

## Scope and process
Design first, validate the mini experience with the owner, then select architecture. Keep the MVP small. Do not expose private project data or credentials in the public repository. No production agent control has been validated yet.
