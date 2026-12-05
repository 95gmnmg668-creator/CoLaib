# Retrospective — 6 December 2026

## Context and learning
The product goal remains a central coordination point that receives agent messages and translates them into meaningful status for the user. The initial design-first approach prioritized the floating UI before demonstrating live two-way communication. The UI prototype is useful, but it does not prove the riskiest integration assumption. AI advice reinforced the owner's design-first preference rather than challenging the sequence. Design-first is not UI-first: validate the largest uncertainty first.

## Evidence
- [Product vision](PRODUCT.md): central overview, human actions, results, blockers and agent controls; live control not validated.
- [Research and technical PoC, PR #2](https://github.com/95gmnmg668-creator/CoLaib/pull/2): isolated bridge, documented 39 passing tests, simulated exchange and live read-only GitHub observations. Live dispatch and acknowledgements from both agents remain unproven. Tests were not independently rerun during this retrospective.
- [UI prototype, PR #4](https://github.com/95gmnmg668-creator/CoLaib/pull/4): synthetic-data experiment, not evidence of live communication.

## What went wrong
The team elaborated protocol, architecture and interface before proving a minimal live round trip. Account/repository confusion also impeded setup. Avoid changing roles or adding procedures merely to compensate for platform limitations. Separate stable process roles from agent availability; centralized task allocation is a later hypothesis, not part of this test.

## Proposed next validation (not a build authorization)
1. Confirm the intended sandbox repository and agent identities; use only synthetic data and narrowly scoped access.
2. Reuse the existing bridge where practical. From a central point send a uniquely identifiable harmless message to one real agent, obtain a genuine response and display it in a terminal/log. Repeat with the second agent.
3. Demonstrate that the central point can distinguish the senders and report the combined status, with no manual message relay after initial setup. Distinguish requested, acknowledged and unknown; never simulate success as live evidence.
4. Record the actual mechanism, limitations and failures. Stop at this milestone before deciding on a task distributor, UI, broader protocol or architecture.

No new UI, credit management, production integration, cross-repository writes, or live stop/resume controls are required for this milestone. Existing security boundaries remain in force. The owner must approve the actual test setup and execution. Preserve existing research and UI work; do not rebuild by default.
