# Research: two-way communication with existing Claude and Codex routines

Issue: #1 · Status: proof of concept, **proposal pending owner approval** · Date: 3 December 2026

## Question

How can CoLaib reliably (1) learn what Claude and Codex are doing and what they need from a person,
and (2) ask them to start or continue work — without changing a working AI collaboration that
already exists?

## Reference workflow (unchanged, read-only)

The owner runs a private repository where Claude builds and Codex reviews. It works well and is
the reference. Observed coordination, in functional terms:

| Need                    | How it works today                                                                                                         |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Start Claude on a task  | A Claude Code **routine** without schedule, started on demand with the work package as text. One fresh session per package. |
| Start a Codex review    | A PR comment starting with `@codex review`, with the exact head SHA, posted only after CI is green.                        |
| Codex reports back      | The Codex connector edits one summary comment with a machine-readable marker `codex-review-state:v1` (reviewed SHA, findings, status). |
| Review state            | PR labels: review requested / approved / changes requested.                                                                |
| Claude reports back     | One pinned status comment (`claude-status:v1`) that is edited, never re-posted, with a "waiting on owner" section.          |
| Safety net              | A GitHub Actions workflow reacting to PR, comment and CI events, plus a 15-minute schedule to catch missed events. Advisory only. |

**GitHub is already the shared coordination layer.** Both agents read and write it; the owner does
not relay messages. CoLaib should plug into that layer, not replace it.

## Findings

### Agents → CoLaib (inbound)

1. **GitHub REST is sufficient and cheap.** Issue/PR comments, labels, check runs and reviews carry
   every signal. Conditional requests with `If-None-Match` return `304 Not Modified`; measured on the
   reference repository, a second poll of an unchanged project cost 4 requests, all 304.
2. **Existing markers are machine-readable.** `codex-review-state:v1` holds `commit_sha`,
   `has_any_findings`, `has_unresolved_findings` and `status`. On four recent merged PRs the PoC
   derived the correct state (review completed on the exact head, no findings) from real data.
3. **The legacy "waiting on owner" list is human text.** The PoC extracts its bullets as human
   actions but they lack *why* and *what happens next* (AGENTS.md attention contract). Live: 3 open
   owner items found, all flagged `incomplete`. A structured record is needed for full quality.
4. **Author identity is not reliable.** In the reference workflow, Claude and Codex both post through
   the owner's account. Only bots (the Codex connector, GitHub Actions) have distinct identities.
   Attribution must come from markers or footers, not from `user.login`.
5. **Pagination matters.** The reference coordination issue has ~200 comments; reading one page
   misses the newest ones. Comment reads must follow `Link: rel="next"`.
6. **Webhooks need a reachable endpoint.** A local floating window cannot receive GitHub webhooks.
   Options: a GitHub App/webhook to a small hosted relay, or a GitHub Actions job that forwards
   events. Not needed for the PoC; ETag polling (e.g. every 60 s) is cheap enough for a single owner.

### CoLaib → agents (outbound)

7. **Claude routines have an API trigger.** `POST https://api.anthropic.com/v1/claude_code/routines/{id}/fire`
   with a per-routine bearer token, the `anthropic-beta: experimental-cc-routine-2026-04-01` header
   and a `text` body. The response returns the new session id and URL. Sources: Anthropic routine
   API reference and Claude Code routines documentation.
   - The endpoint is **experimental**; behaviour may change.
   - The token can only fire that one routine: **no read access**, no run status, no cancel.
   - **No idempotency key**: a retried request starts a second session.
   - Tokens are created and revoked only in the web UI (claude.ai/code/routines).
   - The current reference routine has **no API trigger token yet**. Adding one is an owner action
     and creates a new secret; it does not change the routine's prompt or behaviour.
8. **Codex is triggered by GitHub mentions.** `@codex review` starts a review; `@codex <task>` starts a
   cloud task with the PR as context. Acceptance is shown by a 👀 reaction, which is **transient**
   (it was gone on completed PRs). Completion is the `codex-review-state` marker.
   - There is no public API to read Codex task status or cancel a task.
   - In the reference workflow only the builder may post `@codex review`, and only after green CI on
     the exact head. A CoLaib "request review" button must enforce the same preconditions or stay off.
9. **Stop/cancel is not supported** for either agent through a public interface. CoLaib must not show
   a stop control as if it works. "Pause" can only be a protocol request the agent honours on its next
   turn.

### Execution evidence (what CoLaib may claim)

| Claim                  | Evidence required                                              |
| ---------------------- | -------------------------------------------------------------- |
| Claude request accepted | Fire endpoint returned a session id/URL                       |
| Claude work done        | A result/status record from that run, correlated by dispatch id |
| Codex review requested  | The request comment exists                                     |
| Codex review completed  | `codex-review-state` with `status: completed` for the **current head**, newer than the request |
| Running                 | Not observable for either agent today → never shown as "running" |

## Proposed architecture (for approval)

```
            ┌───────────── GitHub (shared coordination layer) ─────────────┐
 Claude ──▶ │ comments with records · labels · PRs · checks · Codex markers │ ◀── Codex
   ▲        └──────────────────────────────┬───────────────────────────────┘      ▲
   │ routine fire API (opt-in)             │ REST + ETag polling (read-only)      │ @codex comment
   │                                       ▼                                      │ (opt-in, gated)
   └──────────── CoLaib bridge: protocol parser · legacy adapter · dispatch ledger ┘
                                           │
                                 floating window / full view
```

- **AD-1 GitHub is the transport.** Records live where agents already work. No new server for the MVP.
- **AD-2 Protocol = invisible HTML comment records.** `<!-- colaib:v1 {json} -->` in any comment or
  body. Kinds: `human_action`, `result`, `blocker`, `execution` — independent, linked by `related`.
  A human action is rejected unless it has what, why, where and next. Agents adopt it through a short
  compatibility instruction in AGENTS.md/CLAUDE.md; nothing breaks for agents that don't.
- **AD-3 Legacy adapter, read-only.** Existing workflows are read through their current markers and
  labels, marked `derived`, so they keep working unchanged.
- **AD-4 Read-only by default; writes are opt-in per repository.** The write allowlist is explicit;
  the reference repository is never on it in the PoC.
- **AD-5 At-most-once dispatch.** Every outbound request has a dispatch id written to a ledger before
  sending. Uncertain outcomes become `unknown` and are never retried automatically.
- **AD-6 Never present stale as live.** Every item carries its source link and observed time; the
  snapshot is always `live: false` with `observedAt`.
- **AD-7 Polling first, webhooks later.** ETag polling for the MVP; a webhook relay only if latency or
  scale requires it.

## Proof of concept

`poc/agent-bridge/` — Node 22, no dependencies, isolated from the reference workflow.

- `snapshot`: reads a repository and returns open human actions, new results, blockers and execution
  states. Verified live, read-only, against the reference repository.
- `claude`: fires a routine (dry-run by default, token from environment only).
- `codex`: composes and optionally posts a review request, refusing when the head moved or checks are
  not green.
- 23 tests with synthetic data (`npm test`).

Not verified live (needs owner actions, see below): an actual routine fire, and a Codex mention in a
sandbox repository.

## Limitations and open questions

- Claude routine fire API is experimental and has no status, cancel or idempotency.
- Codex has no public status/cancel API; acceptance signal is transient.
- Both agents post as the same human account in the reference workflow.
- Legacy owner items are free text without why/next.
- Routine runs and Codex tasks consume plan usage; CoLaib dispatches must stay deliberate, never
  automatic loops.
- Polling cost grows with projects × open PRs; fine for one owner, revisit for teams.

## Owner decisions / actions needed

1. **Approve or adjust AD-1 … AD-7** (architecture is a design-first decision).
2. **Live outbound test, optional:** create a separate test routine with an API trigger token and a
   sandbox repository with Codex enabled. The reference routine and repository stay untouched.

## Sources

- Anthropic, [Trigger a routine through the API](https://platform.claude.com/docs/en/api/claude-code/routines-fire)
- Claude Code, [Routines](https://code.claude.com/docs/en/routines)
- OpenAI, [Codex code review in GitHub](https://developers.openai.com/codex/integrations/github)
- OpenAI, [Run Codex code review in pull requests](https://developers.openai.com/codex/cloud/code-review)
- GitHub, [Conditional requests and rate limits](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests-if-appropriate)
