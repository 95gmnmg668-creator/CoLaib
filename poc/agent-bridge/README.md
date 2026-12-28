# Agent bridge (proof of concept)

Two-way communication between CoLaib and existing Claude/Codex routines. Research and decisions:
[docs/research/agent-communication.md](../../docs/research/agent-communication.md).

Isolated: no dependencies, dry-run by default, read-only GitHub access unless a repository is
explicitly allow-listed for writes. Secrets only from environment variables.

```sh
npm test

# Inbound: what needs attention in a repository (read-only)
GITHUB_TOKEN=... node src/cli.js snapshot --repo owner/name --status-issue 12 --owner-name Alex --ack-author claude=claude-bot

# Outbound, Claude: prints the request; add --live with COLAIB_ROUTINE_TOKEN to send
node src/cli.js claude --routine trig_... --id pkg-b-1 --text "Run work package B"

# Outbound, Codex: checks head and CI, prints the comment; --live --allow-write owner/name to post
GITHUB_TOKEN=... node src/cli.js codex --repo owner/name --pr 7 --head <sha> --id review-7-1
```

`snapshot` only accepts status from people with a role in the repository (owner, member or
collaborator) and from logins given with `--ack-author`. Records from anyone else are left out and
listed under `untrusted`. For the Codex connector only its review markers count.

`analyse` reports what goes well and what goes wrong, compared with the period before. It is
read-only and states observations with links, not causes. Add `--json` for the raw numbers.

```sh
GITHUB_TOKEN=... node src/cli.js analyse --repo owner/name --days 14
```

`cycle` tells per pull request who has to do what next: review, repair, full CI, merge or the owner.
It is read-only and derives everything from GitHub, so every session reaches the same answer. The
dispatch id of a step depends only on the pull request and its head, which prevents a second request.
The cycle stops and asks the owner when the same fault comes back after two automatic repairs, or after
five repair rounds in total.

```sh
GITHUB_TOKEN=... node src/cli.js cycle --repo owner/name
```

By default every pull request workflow counts as CI and the owner merges. For a project that runs one
full CI after the review and has a merge gate, add `--ci-workflow volledige-ci.yml --merged-by gate`.

`overview` combines `snapshot`, `cycle` and the approved backlog into one file for the dashboard. Only a merge the
owner has to do, a cycle or package that stopped, an open decision, a proposal or a red main becomes an owner action. A red main stays one until a newer run is green.

### Approved backlog

A work package is an issue with a marker in its body. `areas` are the paths it touches, `needs` the
issues that must be finished first. Without `areas` it never runs next to another package.

```html
<!-- colaib-work:v1 {"priority":1,"agents":["claude"],"needs":[12],"areas":["src/a.js"]} -->
```

```sh
export GITHUB_TOKEN=...
node src/cli.js work --repo owner/name                                    # state, plan and Codex retries (read-only)
node src/cli.js work-approve --repo owner/name --issue 5 --source <link>  # dry-run; records the owner's approval
node src/cli.js work-claim --repo owner/name --issue 5 --session <name> --dir <clone>   # dry-run
node src/cli.js day --repo owner/name                                     # daily overview in Dutch
```

One round of an agent: run `work`, take the first package of `plan.next` with `work-claim`, work on
branch `vakantie/werk-<issue>`, push after every step, and follow the pull request with `cycle`.
Before each push, `work-claim --action keep` confirms that the package is still held and approved;
`held: false` means that this session stops, because another one took over or the owner has to decide.

- **Approval** is bound to the exact title and body. Any later edit needs a new approval. Agents and
  owner share one GitHub account, so GitHub cannot prove who approved: `--source` must point to the
  owner's own words, and an agent may never approve on its own judgment.
- **Stopping** a package: add the label `besluit-nodig`, close the issue, or edit its text. The session that
  holds it stops at its next checkpoint.
- **A merge that breaks main** stays with the owner and keeps the packages that need it waiting, however
  old it is. Repair main and repeat the check on that merge, or close the issue as "not planned" to drop
  it and then remove it from the `needs` of the others.
- **Claims** are branches `vakantie/claim-<issue>`. GitHub accepts only the first push, so a package
  has one holder. They stay behind afterwards; the cloud sessions may not delete branches.
- **Limits.** Codex reports a limit without a reset time: one pull request asks again after three hours,
  or at the time in `<!-- colaib-reset:v1 {"agent":"codex","resetAt":"..."} -->`. A Claude session that
  hits its limit writes nothing. After two hours of silence its package may be resumed from its branch;
  after three stops the owner is asked. `--action pause --reason usage_limit --reset-at <time>` records
  an expected pause.
- **Parallel:** at most three packages at a time, never two that touch the same paths. When a
  waiting package becomes active again and there are too many, the last in line pauses at its next checkpoint.

Lessons drawn from it belong in [docs/LEARNING.md](../../docs/LEARNING.md).

Behind a proxy, Node needs `NODE_USE_ENV_PROXY=1`.

Command channel (answer, stop, start, resume, deadline) and acknowledgements:
`src/commands.js` (CoLaib side), `src/inbox.js` (agent side, called at each checkpoint).

```sh
node scripts/demo-e2e.js        # simulated end-to-end exchange, synthetic data
node src/cli.js command --agent claude --type deadline \
  --deadline 2026-12-04T18:00:00+01:00 --timezone Europe/Amsterdam   # dry-run
node src/cli.js status --repo owner/name --issue N --ack-author claude=claude-bot   # read a test channel
```

## Offline first-agent rehearsal

Run from the repository root with Node 22 or later:

```sh
node poc/agent-bridge/scripts/rehearse-offline.js --request-id first-rehearsal
```

The script feeds the same fictitious counting task to locally simulated Claude and Codex transports. It reports a fixture SHA-256, simulated send status, any receipt and the result for each agent. Reuse an ID to check duplicate suppression, or use a new ID with `--scenario no-receipt` or `--scenario timeout`. The default ledger is local at `.colaib-ledger/offline`. No provider credentials or sandbox access are needed.

The read-only **Agent bridge PoC checks** workflow also runs the test suite and the rehearsal. The report demonstrates local behavior only. Real agent authorship, sandbox permissions and a persistent register shared by workflow runners still need independent validation before a live test.

Add `--format markdown` for a Dutch report you can paste into a GitHub issue. It shows each simulated send, receipt and checked result on one line. JSON remains the default.
