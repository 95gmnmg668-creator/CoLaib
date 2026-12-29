# CoLaib

**Collaboration & AI — Stay in control while AI works.**

CoLaib is an open-source cockpit for monitoring and operating multiple AI-driven projects without constantly switching between conversations or applications.

The primary interface is a compact floating window with project status, agent activity, personal actions and blockers. A full web view provides functional work packages and project context.

## Status
In development, used on this repository since December 2026. State on 29 December 2026:

**Works, seen live**
- The [dashboard](prototype/) shows the published status of this repository: what needs the owner, new results, blockers and who is next on each pull request. It is a snapshot with its age, not a live view. It has no public address yet and is opened from a local copy.
- Claude and Codex pass a pull request to each other without a person: review, repair, new review, CI. Measured in a private sandbox, see [the measurements](docs/research/agent-communication.md#live-activation-measured-on-28-december-2026).
- Agents take only work packages the owner approved, up to three at the same time, see [approved backlog](poc/agent-bridge/README.md#approved-backlog). A session that a schedule started once finished a package in the sandbox in ten minutes, including a finding of the review and a red CI, see [the measurements](docs/research/agent-communication.md#unattended-round-measured-on-29-december-2026).
- Work pauses at a usage limit of Codex and resumes after it. Seen once; a reminder woke the session for each new attempt.

**Tested with synthetic data only**
- Pausing at a usage limit of Claude and resuming after it.
- Stop, deadline and answer commands with acknowledgements, apart from three live trials in [#28](https://github.com/95gmnmg668-creator/CoLaib/issues/28).
- The Go button in the dashboard: it is simulated and starts nothing.

**Missing**
- Starting, stopping or approving work from the dashboard.
- Rounds that start by themselves on a schedule. They are off by decision of the owner.
- Building or merging by Codex: through GitHub it accepts reviews only.
- Automatic merging outside the sandbox. In this repository the owner decides on each merge.

See [product vision](docs/PRODUCT.md) and [what we learn](docs/LEARNING.md).

## License
MIT.
