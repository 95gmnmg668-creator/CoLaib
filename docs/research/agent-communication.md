# Research: two-way communication with existing Claude and Codex routines

Issue: #1 · Status: proof of concept, **recommendation pending owner approval** · Date: 3 December 2026
Evidence: [evidence-issue-1.md](evidence-issue-1.md) · Existing solutions: [oss-landscape.md](oss-landscape.md) · Code: [`poc/agent-bridge`](../../poc/agent-bridge)

## Question

How can CoLaib reliably (1) learn what Claude and Codex are doing and what they need from a person,
and (2) pass answers and commands back to them, without changing a working AI collaboration that
already exists?

## Recommendation (short)

Use **GitHub as the shared mailbox**, with a small **record protocol inside ordinary comments**, and
treat agents as **checkpoint readers**: they read and acknowledge commands at the start of a run and
between work steps. Use the platforms' own mechanisms to **wake** an agent (Claude routine API trigger,
`@codex` mention) and, for Claude, to queue a message into an existing cloud session
(`claude -p --cloud`, AD-10). GitHub stays the record of what was asked and acknowledged. Show only what
is evidenced by an acknowledgement; anything else is "requested", "not acknowledged", "stale" or
"unknown".

The existing reference workflow keeps running unchanged; CoLaib reads it through a read-only adapter.

No existing open-source product covers both cloud routines and Codex in GitHub. Kontor reaches Claude
cloud sessions and routines, but not Codex or the GitHub layer; the others host or attach to local
sessions. CoLaib therefore builds only this thin layer and reuses first-party mechanisms, with optional
adapters later (Kontor, Claude Code Channels, WorkerDeck). See [oss-landscape.md](oss-landscape.md).

## Reference workflow (unchanged, read-only)

The owner runs a private repository where Claude builds and Codex reviews and merges. It works well.
Observed coordination, in functional terms:

| Need                   | How it works today                                                                                                                                 |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Start Claude on a task | A Claude Code scheduled task (routine) without a schedule, started on demand with the work package as text. One fresh session per package.        |
| Start a Codex review   | A PR comment starting with `@codex review` with the exact head SHA, posted by the builder only after CI is green.                                   |
| Codex reports back     | The Codex connector edits one summary comment with a machine-readable marker `codex-review-state:v1` (reviewed SHA, findings, status).             |
| Review state           | PR labels: review requested / approved / changes requested.                                                                                        |
| Claude reports back    | One pinned status comment (`claude-status:v1`) that is edited, never re-posted, with a "waiting on owner" section.                                 |
| Safety net             | A GitHub Actions workflow on PR, comment and CI events plus a 15-minute schedule to catch missed events. Advisory only.                             |
| Guard rails            | Work windows, merge gates on the exact head, max open PRs, protected paths, "never post the trigger phrase anywhere else".                         |

GitHub is already the coordination layer; the owner does not relay messages. CoLaib plugs in there.

## Execution environments

| Environment | How it starts | Existing session or new? | Can it read new input while running? | Status / cancel |
| --- | --- | --- | --- | --- |
| Claude scheduled task, API trigger | `POST /v1/claude_code/routines/{id}/fire` with per-task token and `text` | Always a **new** session | No push channel; it can re-read GitHub at checkpoints | Fire returns session id/URL; no status or cancel API. History in the web UI only. |
| Claude scheduled task, GitHub trigger | PR, issue or release events (with filters) | **New** session per event | Same | Same; events beyond hourly caps are dropped |
| Claude scheduled task, schedule | Cron or one-off | New session | Same | Same |
| Claude task in a claude.ai project | Schedule | Can **continue an existing thread** | Gets the new message as a turn | Same |
| Existing Claude cloud session (incl. a routine run) | — | Existing | A message can be **queued** into it with `claude -p --cloud <session-id>` (CLI signed in with claude.ai) | The CLI answers with the session URL; no status or cancel |
| Claude interactive session | Human | Existing | When a person writes, or a Channels MCP server pushes a message (preview, local only) | Archive in the UI = cancelled |
| Codex in GitHub | `@codex review` / `@codex <task>` comment, or automatic review | New cloud task; follow-ups in the same thread keep context | No; a new mention starts a new task | 👀 while running (transient); for reviews the connector's summary comment shows `running` → `completed` with the reviewed SHA (verified on PR #2); no status for other tasks, no cancel API |

Consequences: CoLaib can **queue** a message into an existing Claude cloud session through the Claude CLI,
and push into an interactive local session through Claude Code Channels (see
[oss-landscape.md](oss-landscape.md)). It can't cancel a cloud run programmatically, and Codex has no
equivalent at all. Commands therefore take effect at the agent's next checkpoint, and "stop"
means "stop at the next safe point", acknowledged by the agent.

## Findings

### Agents → CoLaib

1. **GitHub REST is sufficient and cheap.** Comments, labels, checks and reviews carry every signal.
   Conditional requests return `304 Not Modified`; a second poll of the reference project was 4/4 × 304.
2. **Existing markers are machine-readable.** `codex-review-state:v1` holds `commit_sha`,
   `has_any_findings`, `has_unresolved_findings`, `status`. The adapter derived the correct state on
   4 of 4 recent merged PRs from real data.
3. **Legacy owner items are free text.** Extracted live (3 items), all missing *why* and *next*.
4. **Author identity is not reliable in the reference setup.** Claude and Codex post through the owner's
   account; only bots have distinct identities. Authorization cannot rely on `user.login` there.
5. **Pagination matters**: the coordination issue has ~200 comments; one page misses the newest.
6. **Webhooks need a reachable endpoint.** A local floating window cannot receive them; ETag polling is
   enough for one owner. A hosted relay or GitHub Actions forwarder is the later option.

### CoLaib → agents

7. **Claude routine API trigger** (experimental beta header `experimental-cc-routine-2026-04-01`):
   - Token can only fire that one routine: no read, status or cancel.
   - **No idempotency key**: a retry starts a second session.
   - Fire text arrives wrapped as **untrusted data** (`<routine-fire-payload>`); the routine's own prompt
     must opt in to act on it. Good for safety; it means commands should be authenticated by the
     channel (GitHub), not by the fire text.
   - Limit: 30 API fires / Run now per task per hour; runs count against the account's usage.
   - The reference routine has no API token yet; adding one is an owner action (new secret).
8. **Claude GitHub trigger** supports PR, issue and release events with filters, **not issue comments**.
   A label on an issue or PR is the closest "doorbell". Events over the hourly cap are dropped, so a
   schedule or manual retry remains needed as a safety net.
9. **Codex mention**: `@codex review` starts a review, `@codex <task>` a cloud task. Acceptance is a
   transient 👀; for reviews, the edited summary comment carries `status: running` and then `completed` (observed live on PR #2), so review execution *is* observable. Structured acknowledgements from Codex for
   arbitrary CoLaib commands are **not verified** — it would rely on Codex following an AGENTS.md
   instruction to write CoLaib records in its reply.
10. **Stop/cancel**: no public interface for either agent. Archiving a Claude session in the web UI is the
    only hard stop, and it is manual.

## Protocol (proof of concept)

Records are invisible HTML comments in any issue/PR comment: `<!-- colaib:v1 {json} -->`.

| Kind | States | Written by | Notes |
| --- | --- | --- | --- |
| `human_action` | open → resolved | agent | must have what, why, where, next; optional `response`: `approve`, `choose` with 2–4 options (`id`, `label`, optional `advice`) or `elsewhere`. Without it CoLaib only links to the source |
| `result` | new → acknowledged | agent | acknowledgement is not approval |
| `blocker` | open → resolved | agent | may need no human; optional `since`: when it started, with an explicit offset |
| `execution` | requested → accepted → running → completed / failed / cancelled / unknown | CoLaib/adapter/agent | separate dimension |
| `command` | issued / withdrawn | CoLaib | `answer`, `stop`, `start`, `resume`, `deadline`. An `answer` may carry `decision`: `approve`, `choose` with an `option` id, or `decline` with the explanation in `text`. The agent rejects an option the action did not offer |
| `ack` | received → done / stopped / rejected | target agent | id = command id |

Rules implemented in the PoC:

- **Exactly-once effect**: at-least-once delivery (re-read after restart) + idempotent handling keyed on
  the command id; `received` is written before acting, `done` once.
- **Stop**: requested (posted) → received (agent saw it) → stopped (agent reached a safe point: WIP
  pushed, nothing merged). Never "stopped" without the agent's ack.
- **Deadline**: ISO 8601 with explicit offset **and** an IANA timezone; naive times are refused. The
  deadline lives in the channel, so a fresh session after a restart still honours it.
- **Authorization**: commands are honoured only from trusted authors (CoLaib's own identity); others
  are rejected with a visible reason, and that rejection doesn't block a genuine command with the same id.
  Acks count only from the target agent's own identity, and forged acks are ignored and flagged.
- **Latest state wins**: a later `withdrawn` beats the original command. Only the newest deadline is the
  work window; older ones are rejected as superseded and never come back.
- **Visibility**: duplicates counted and handled once; no ack after a timeout = `not_acknowledged`;
  expired commands rejected; any status older than a threshold is `stale`, much older `offline`.
- **Dispatch**: at-most-once ledger for wake-ups (routine fire, Codex mention); uncertain outcomes are
  `unknown` and never retried automatically.

## Acceptance tests of issue #1

| Test | Status | Evidence |
| --- | --- | --- |
| Action with what/why/where/next; result and blocker coexist | Met (simulated) | AT1 |
| Human answer acknowledged and processed exactly once | Met (simulated, incl. crash + restart + retry) | AT2 |
| Stop: requested / received / stopped; safe in-flight handling | Met (simulated); a hard cancel is not possible | AT3 |
| Start/resume and deadline with timezone, after restart | Met (simulated) | AT4 |
| Stale, duplicates, retries, unauthorized, offline visible | Met (simulated) | AT5 |
| Minimal end-to-end with both agent environments | **Not yet live.** Blockers and the plan are below | demo, live read-only check |

## Live activation, measured on 28 December 2026

Sandbox pull request 95gmnmg668-creator/colaib-sandbox#3, no person in between, no API key:

| Step | Measured |
| --- | --- |
| Claude requests a review → Codex reports "running" | 17 s |
| Claude requests a review → Codex reports the planted fault (P1) | 59 s |
| Codex reports → the event is queued for the running Claude session | about 2 s |
| Repair pushed and re-review requested → Codex clears the new head | 74 s |
| Label added after the clean review → full CI green | under 30 s |

- **Codex → Claude works through a PR subscription.** A Claude session that subscribed to the pull request
  receives comments, edited comments, reviews and finished checks of the bot as a new turn. This corrects the
  assumption that Claude can only read GitHub at checkpoints. It covers pull requests a session knows about;
  a GitHub trigger on a scheduled task remains the route for a fresh session (label events, owner sets it up).
- **Take the head for a request from the pushed commit, not from the API.** Right after a push the API once still
  returned the previous head. Codex reviewed the current head anyway.
- **Claude → Codex works for reviews only.** A request posted by Claude under the owner's account is accepted.
  A request by `github-actions[bot]` was not (11 December). Coding tasks are refused on issues and on pull
  requests: "Starting coding tasks from PR comments is currently unavailable." So Codex cannot be woken
  through GitHub to build, to merge or to acknowledge commands.
- **Costs:** reviews use the ChatGPT plan, Claude sessions the Claude plan. When the plan limit was reached
  on 22 December, Codex refused the review; what the credit settings of both accounts allow was not checked.
- The `colaib-codex-smoke` workflow uses an OpenAI API key and is not part of this route.

## Unattended round, measured on 29 December 2026

One session, started once by a schedule, took an approved package in the private sandbox and finished it
([package 22](https://github.com/95gmnmg668-creator/colaib-sandbox/issues/22), [pull request 23](https://github.com/95gmnmg668-creator/colaib-sandbox/pull/23)).
No person stepped in and no API key was used. The code was synthetic and held two planted faults: one for the review and one that only the full CI sees.

| Step | Time (UTC) | Since the step before |
| --- | --- | --- |
| Session started | 10:50:40 | |
| Package claimed | 10:52:24 | 1 min 44 s |
| Pull request opened | 10:53:57 | 1 min 33 s |
| Codex reports the planted fault (P2) | 10:55:25 | 1 min 28 s |
| Repair pushed | 10:56:23 | 58 s |
| Codex clears the repair | 10:57:14 | 51 s |
| Full CI red, as planned | 10:57:40 | 26 s |
| Repair pushed | 10:58:32 | 52 s |
| Codex clears the repair | 10:59:49 | 1 min 17 s |
| Full CI green | 11:00:20 | 31 s |
| Merged by the sandbox gate | 11:00:35 | 15 s |

Ten minutes from start to merge, with three reviews and two repairs. The CI on main was green 18 seconds later.

What did not go by itself:

- **The review found one of two mistakes in the same line.** Codex reported the wrong sort order, but not that the
  function changed the list it was given. Claude repaired that because it knew the planted code. A clean review is
  not proof that nothing is wrong.
- **The first start failed.** At 07:00 the sandbox could not be reached: GitHub answered "not found" to every session.
  The session stopped before the claim and reported it, as it should. The owner had to connect GitHub again, after
  which the round was scheduled a second time. Nothing in CoLaib warns the owner about a lost connection.

### A real usage limit

The limit was not provoked. It was reached on 28 December, during the reviews of #76 and #77:

| Moment | Time (UTC) |
| --- | --- |
| Codex refuses both reviews, without a reset time | 28 December, 19:49 and 19:50 |
| One new request, on #76 only: refused | 22:53 |
| One new request, on #76 only: accepted | 29 December, 06:11 |
| Codex answers on #76; request for #77 follows | 06:13 and 06:15 |

The packages were shown as paused and nobody asked Codex more than once per attempt. The real reset time lies
somewhere between the last two attempts. A one-time reminder woke the session for each attempt; without a session
that wakes up, nothing resumes.

## Architecture decisions

Owner decisions of 11 December 2026: AD-1 … AD-8 approved ([#1](https://github.com/95gmnmg668-creator/CoLaib/issues/1#issuecomment-7635274031)), AD-9 approved via GitHub Apps at no cost ([#1](https://github.com/95gmnmg668-creator/CoLaib/issues/1#issuecomment-7635336292)), AD-10 deferred ([#1](https://github.com/95gmnmg668-creator/CoLaib/issues/1#issuecomment-7635346321)).

- **AD-1 (approved) GitHub is the transport and the audit trail.** No new server for the MVP.
- **AD-2 (approved) Record protocol in comments** (table above). Adopted through a short compatibility
  instruction in an agent's AGENTS.md/CLAUDE.md. Agents that haven't adopted it still work.
- **AD-3 (approved) Read-only legacy adapter** for existing workflows. Derived items are marked as derived.
- **AD-4 (approved) Read-only by default; writes per explicit repository allowlist.**
- **AD-5 (approved) At-most-once wake-ups, at-least-once commands with idempotent handling.** The ledger claims each
  dispatch id with an exclusive file create, atomic across processes.
- **AD-6 (approved) Never present stale as live**: every item has a source link, observed time and freshness.
- **AD-7 (approved) Polling first** (ETag), webhooks later if needed.
- **AD-8 (approved) Agents are checkpoint readers.** Commands act at the next checkpoint; no claim of mid-run control.
- **AD-9 (approved) Dedicated identities for CoLaib *and* for each agent** (GitHub App or bot accounts). Commands are
  honoured only from CoLaib's identity, and acks count only from the target agent's own identity, both in
  the agent's inbox and in CoLaib's status (Codex review finding). In the reference setup, all of them
  post as the owner's account, so commands and receipts can't be authenticated there. That's a
  precondition before using commands with that workflow.
  *Decision:* identities through GitHub Apps (`name[bot]`), not extra user accounts; free options only.
  Until then, commands stay off in the reference workflow.
- **AD-10 (deferred) Direct Claude channel beside GitHub**: `claude -p --cloud <session-id>` to reach an existing
  cloud session. GitHub stays the record and the audit trail.
  *Decision:* not part of the MVP (experimental, uses plan usage). To be revisited if GitHub proves too slow or limited.

## Limitations and open questions

- Claude routine fire is experimental: no status, cancel or idempotency.
- Codex has no public status/cancel API. Structured Codex acks for commands are unverified.
- GitHub triggers for routines don't cover issue comments; events over caps are dropped.
- Shared human account in the reference setup → AD-9 is a precondition for safe commands there.
- Runs and tasks consume plan usage; CoLaib must never loop wake-ups automatically.
- Privacy: records are visible to anyone who can read the repository (public here). Private projects
  need private channels; CoLaib must not copy private content into public places.

## Live end-to-end test plan (needs owner approval)

1. A sandbox: a private test repository, or a dedicated test issue in this repository with synthetic
   content only.
2. A **separate** Claude test routine (never the reference routine) whose prompt reads the CoLaib
   channel at start and at checkpoints, and has an API trigger token.
3. Codex enabled on the sandbox repository, with the compatibility instruction in its AGENTS.md.
4. A CoLaib identity (AD-9) allowed to write only to the sandbox.

Then run the scripted exchange from the demo for real and record the evidence.

## From simulated Go to one Codex repository

[PR #29](https://github.com/95gmnmg668-creator/CoLaib/pull/29) verified one fixed smoke workflow in the private sandbox. CoLaib dispatched it once, identified the run and checked the artifact against the dispatch ID. The workflow accepted the ID and ran a fixed synthetic instruction. Launching an arbitrary owner task and proving Codex itself has started still need separate verification.

The proposed first integration keeps GitHub as the audit trail and limits writes to one explicitly enabled repository. Keep the GitHub App credentials in the trusted execution environment. The browser remains read-only until the owner approves a route that authenticates a Go request at GitHub. Verify that the CoLaib App and the agent's identity meet AD-9 before enabling this route. Start with one fixed task, using synthetic data, and confirm any paid usage with the owner in advance.

Use one persistent command ID per owner decision, including after reload or retry. Resolve the configured repository and workflow in the trusted environment. If the dispatch response is ambiguous, keep the claim and look up the run by ID or by its exact dispatch name. Block a second dispatch for the same ID.

- A confirmed GitHub workflow run means **waiting for Codex**. The workflow's running status alone gives no evidence that the Codex step has started.
- Show **busy** only when a fresh, correlated signal confirms that the Codex step started. Show **unknown** when the current state cannot be verified.
- Keep the existing completion check for the test: successful run and verified artifact bound to the same command ID.

Before enabling a real Go request, demonstrate in the sandbox that submitting the same decision twice produces one run, an ambiguous response produces no second run, and the UI distinguishes a queued workflow from actual Codex work. The current offline prototype continues to simulate these steps.

## Sources

- Anthropic, [Trigger a routine through the API](https://platform.claude.com/docs/en/api/claude-code/routines-fire)
- Claude Code, [Automate work with scheduled tasks (routines)](https://code.claude.com/docs/en/routines)
- OpenAI, [Codex code review in GitHub](https://developers.openai.com/codex/integrations/github)
- OpenAI, [Run Codex code review in pull requests](https://developers.openai.com/codex/cloud/code-review)
- GitHub, [Best practices for using the REST API: conditional requests](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests-if-appropriate)
