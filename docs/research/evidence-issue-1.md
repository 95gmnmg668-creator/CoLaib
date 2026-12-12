# Evidence for issue #1

Generated from the proof of concept in `poc/agent-bridge`. Synthetic data only.

## Test run (`npm test`)

```
ok 1 - AT1: an action with what/why/where/next, a result and a blocker coexist independently
ok 2 - AT2: a human answer is acknowledged and processed exactly once, also after a crash and restart
ok 3 - AT3: stop distinguishes requested, received and actually stopped; in-flight work is made safe
ok 4 - AT4: start, resume and a deadline with explicit timezone are acknowledged and honoured after restart
ok 5 - AT4: a deadline without offset or timezone is refused at issue time
ok 6 - AT5: stale status, duplicates, retries, unauthorized commands and offline agents are visible
ok 7 - review fix: a forged ack from an untrusted commenter neither suppresses a stop nor shows as stopped
ok 8 - review fix: a later withdrawal wins over the original command (append-only channel)
ok 9 - review fix: a superseded deadline never becomes active again
ok 10 - review fix: an untrusted look-alike with the same id does not block the genuine command
ok 11 - review fix: snapshot passes the ack author mapping through, and fails closed without it
ok 12 - CLI parses --ack-author agent=login and rejects malformed values
ok 13 - claude dry-run makes no network call and redacts the token
ok 14 - claude live: accepted with session link, and the same dispatch id is never sent twice
ok 15 - claude live: network error and 5xx become "unknown" and are not retried; 4xx is "failed"
ok 16 - claude rejects malformed routine and dispatch ids
ok 17 - codex: refuses when the head moved or checks are not green
ok 18 - codex: dry-run composes the exact trigger with head and dispatch id, without posting
ok 19 - codex: live write is blocked outside the allowlist, and posts once inside it
ok 20 - ledger claims are exclusive across instances sharing a directory, and never clobber other ids
ok 21 - ledger claim is exclusive across processes
ok 22 - request without receipt is "requested", never "running"
ok 23 - receipt on the exact head after the request is "completed"
ok 24 - a review of an older head does not count for the current head
ok 25 - a new request after an old receipt is "requested" again
ok 26 - unresolved findings are not a result; changes-requested label is a blocker, not a human action
ok 27 - owner section of a pinned status comment yields incomplete, stable human actions
ok 28 - comments without the status marker are ignored
ok 29 - bold-line section titles are recognised and end at the next bold title
ok 30 - connector summary with status "running" on the current head is "running"
ok 31 - review fix: an old "running" summary does not count for a newer request on the same head
ok 32 - render and parse round-trip, invisible in rendered Markdown
ok 33 - a double dash in content cannot terminate the HTML comment early
ok 34 - human action without why/where/next is rejected (attention contract)
ok 35 - invalid markers are reported, not silently dropped
ok 36 - fold keeps the latest state per kind+id and keeps kinds independent
ok 37 - snapshot merges native and legacy signals into independent lists, never "live"
ok 38 - second poll of unchanged data is served by ETag 304s
ok 39 - comment reads follow pagination so the newest comments are not missed
# tests 39
# pass 39
# fail 0
```

## Simulated end-to-end exchange (`node scripts/demo-e2e.js`)

### 2026-12-01T09:00:00.000Z — agent publishes an action, a result and a blocker
- open human actions: q-1
- new results: r-1 · open blockers: b-1

### 2026-12-01T09:10:00.000Z — owner answers via CoLaib, sets a deadline; a third party posts a command
- open human actions: q-1
- new results: r-1 · open blockers: b-1
- command answer → **requested**
- command deadline → **requested**
- command start → **requested**

### 2026-12-01T09:20:00.000Z — agent checkpoint
- open human actions: —
- new results: r-1 · open blockers: b-1
- command answer → **done**
- command deadline → **received**
- command start → **rejected** (unauthorized author someone-else)

### 2026-12-01T17:00:00.000Z — agent checkpoint at 18:00 Amsterdam: deadline reached
- open human actions: —
- new results: r-1 · open blockers: b-1
- command answer → **done**
- command deadline → **stopped** (deadline passed)
- command start → **rejected** (unauthorized author someone-else)


## Live, read-only check against the reference workflow (3 December 2026)

No writes; no content of the private repository is stored here.

| Check | Outcome |
| --- | --- |
| Codex review state on 4 recent merged PRs, from the connector marker | All 4: `completed` on the exact head, no findings (matches the actual review history) |
| "Waiting on owner" items from the pinned status comment | 3 open items found, all flagged `incomplete` (no why / next) |
| Coordination issue with ~200 comments | Read fully via pagination (2 pages) |
| Second poll of unchanged data | 4 of 4 requests answered `304 Not Modified` |

## Not demonstrated live (needs owner approval and setup)

- Firing a Claude routine through its API trigger and the routine acknowledging in a test channel.
- A Codex task started by a mention in a sandbox repository writing a CoLaib acknowledgement.

## 2026-12-03 — Validate the Claude dispatch receipt

- **Context:** Follow-up to research PR #2 at `37d64df`. The PoC previously treated a successful HTTP status without a session ID as acceptance, and invalid JSON could leave the dispatch in its initial claimed state.
- **Decision:** Require a non-empty session ID before recording acceptance. A missing or unreadable receipt leaves the outcome unknown and preserves the dispatch claim. This allows for the possibility that the provider created a session before the response was lost or corrupted.
- **Evidence:** `npm test` passed 40/40 under Node 24, including invalid JSON, missing ID, whitespace-only ID and a repeated call that makes no second send. All dispatch tests use simulated responses. `git diff --check` passed.
- **Risk and review:** The shape of the receipt follows the experimental API contract used in PR #2. Compare it against a real response only in a separately authorized sandbox. Review the handling of uncertain outcomes and repeated dispatch IDs on the current follow-up head.

## 2026-12-03 — Publish complete dispatch claims

- **Context:** The ledger previously created the claim file before writing its contents. A concurrent reader or interrupted writer could leave another invocation unable to parse the claim.
- **Decision:** Write a complete claim to a private temporary file and publish it exclusively using a hard link in the same directory. The final filename remains the ownership boundary. Incomplete claims from earlier versions remain occupied and are reported as unknown. Neither outcome permits a repeat send.
- **Evidence:** The Node suite passed 41/41. Eight independent processes compete for the same ID. Exactly one claims it and the others read a complete record. A separate test checks that a partial legacy record stays occupied. All dispatch tests use simulated responses. Git diff whitespace checks passed.
- **Assumptions and review:** The ledger uses a local filesystem with hard-link support. A process killed before temporary-file cleanup can leave an unused temporary file. The change addresses process races and interruption. Crash durability after power loss was not verified. Review claim ownership and failure handling on the follow-up head.

## 2026-12-10 — Offline rehearsal

- **Owner and scope:** Codex, with owner authorization to start the offline preparation. The branch builds on the atomic local dispatch ledger in PR #11. No live dispatch or sandbox credentials.
- **Decision:** One fixture with 20 fictitious tasks, a pinned content digest and simulated sends through the existing dispatchers. Both agents get the same task and distinct correlation checks. Reopening the ledger returns prior evidence and never repeats an uncertain send.
- **Evidence:** Local Node suite 42/42, including a CLI regression for success, duplicate runs, missing receipt, simulated timeout, and an interrupted claim. The workflow reuses the read-only research CI.
- **Remaining:** Validate the live sandbox identity and provider behavior separately. The offline ledger stays local and does not provide production or cross-runner guarantees.
- **Codex reporting follow-up:** Added an optional Dutch Markdown summary with separate send, receipt and result columns and a comparison against the independently specified fixture tally. The existing JSON output stays the default. Local suite passed 43/43; a regression covers a correct result without a receipt and an uncertain send reopened without retransmission. All outputs are simulated.

## 2026-12-03 — Verify the source of connector review status

- **Context:** The legacy adapter derived review status from the summary marker in a PR comment. It did not also check which GitHub account authored the comment.
- **Decision:** Accept review summaries only from the Codex connector login observed on CoLaib's PR #2. The check uses GitHub's author metadata and compares the case-insensitive login. A review request alone continues to show requested.
- **Evidence:** The local Node suite passed 40/40. A regression test verifies that a non-connector comment does not produce a review result or replace an authentic result source. Tests use synthetic records. Git diff whitespace checks passed.
- **Review:** This GitHub.com adapter assumes the observed connector login. A deployment with a different integration identity would need an explicitly verified mapping. The adapter does not authorize merges.
- **Summary field follow-up:** Completion and a passed result use distinct evidence. A valid completion receipt with a missing or non-boolean unresolved-findings flag still describes the review as completed, but the findings are unknown and no passed result is emitted. An explicit false flag still permits the result. The isolated suite passed 41/41, including omitted, null, numeric and confirmed boolean values in synthetic connector summaries.
- **Summary ordering follow-up:** Connector comments may be edited in place. Select the most recently updated valid summary so an older completed status cannot replace a more recently updated running state solely because its comment was created later. The source link still identifies the chosen comment, and the head and request-time checks still apply. The isolated suite passed 42/42 with synthetic input. This assumes GitHub's update time represents the latest description and does not infer a live heartbeat.

## 2026-12-03 — Reject impossible command dates

- **Context:** The timestamp format check accepted values resembling ISO 8601 even if the date did not exist. Some such values are normalized silently by JavaScript, and others cannot be compared at a checkpoint.
- **Decision:** Validate the timestamp's type, format, parsed instant and calendar date for issuance, expiry and deadline. Keep the explicit offset and existing timezone requirements. This applies when issuing and reading commands through the shared validator.
- **Evidence:** The local suite passed 40/40. A regression test accepts a valid leap-day deadline and rejects an invalid month, hour, non-leap day and month-end date, including the read path. Tests use synthetic records.
- **Review:** The change preserves the existing policy that the explicit offset determines the instant. It does not reconcile the offset against the accompanying IANA timezone.
- **Record-kind validation follow-up:** Accept only explicitly registered string kinds. Report other values as invalid records so they cannot interrupt reading subsequent valid records. The Node suite passed 41/41, including a mixed synthetic batch with three invalid kinds and a following valid result.

## 2026-12-03 — Confirm stop requests at the same checkpoint

- **Context:** The checkpoint could receive several explicit stop requests but only supplied the final confirmation for the most recent one. An older request could remain pending and stop the next run.
- **Decision:** One successful safe stop at a checkpoint confirms each authorized, still-pending explicit stop received by that checkpoint. The latest explicit request still drives the stop handler. If the handler fails, the requests stay received. Deadline handling follows its existing path.
- **Evidence:** The isolated Node suite passed 40/40. A regression test covers failure, a single successful safe stop for both requests and a following checkpoint with no pending stop. All records and stop effects are simulated.
- **Review:** Partial delivery of the final receipts can still leave a request pending. The existing handler contract therefore continues to require a safe retry. Live checkpoint behavior needs a separately authorized sandbox.

## 2026-12-03 — Recheck the PR head before dispatching a review

- **Context:** The review dispatcher looked up the PR and then its checks. The PR could change or close while the checks were being fetched.
- **Decision:** For a write-enabled dispatch, recheck the expected head and open state after fetching the checks and immediately before claiming the dispatch ID. Keep the expected SHA in the review request. A rejected precondition leaves the ID available because no write was attempted.
- **Evidence:** The isolated Node suite passed 40/40. A regression test changes or closes the PR after a successful check lookup and verifies that the dispatcher performs no POST and creates no ledger entry. All requests use an in-memory GitHub fake.
- **Review:** GitHub's issue-comment POST cannot be conditioned on a PR head. A commit can still change after the final GET. The recheck narrows that window. Any later review acceptance or merge decision still needs evidence for the exact current head.
- **Pagination follow-up:** Read all pages for the expected SHA before treating its checks as green. The dispatcher aborts if the returned page sizes or reported counts are inconsistent. The isolated suite passed 41/41, covering 101 checks with a failed, missing or green final check. The failing and incomplete cases make no POST or ledger claim. These tests use an in-memory GitHub fake. Pagination is not a transactional snapshot, so a change that keeps the same check count can still occur during the read.

## 2026-12-03 — Reject incomplete comment synchronizations

- **Context:** The read-only snapshot could return a partial comment list as if synchronization had finished when its existing page limit was reached. It could also follow an old pagination link after GitHub sent a fresh representation with neither an ETag nor a next link.
- **Decision:** Treat a reached limit with another page outstanding as a read error. A 304 retains the cached next link. A fresh response replaces the pagination metadata and discards the old cached representation if the server omits its ETag.
- **Evidence:** The isolated Node suite passed 41/41. Regression tests cover the page limit and the transition from a cached paginated response to a fresh terminal page without an ETag. Existing tests cover unchanged polls and ordinary pagination. All data is simulated.
- **Review:** Callers receive an error when the comment list cannot be completed within the current page budget. A future UI needs to distinguish this from a successful refresh and may choose how to present the last verified observation.
- **Snapshot coverage follow-up:** The snapshot now exposes `openPulls.scanned` and `openPulls.hasMore`. The open-PR scan remains intentionally bounded to the requested first page. The next-page flag distinguishes that scope from a complete open-PR list and survives a conditional 304 response. The local suite passed 42/42, including complete and partial synthetic lists and an unchanged poll without requesting a second PR page.
- **Stalled read follow-up:** Give each GitHub GET a ten-second timeout by default. A timed-out request rejects the synchronization with an explicit read error; the next poll can try again. This is a per-request timeout, not a deadline for the whole paginated snapshot. POST behavior and the send ledger are outside this change. The local suite passed 43/43, including a simulated stalled read followed by a successful poll.
- **Pagination origin follow-up:** Resolve each next-page link against the current request and require the configured API origin and base path before issuing another GET. Support absolute links and current-page-relative links. Reject unexpected links as a failed synchronization. The local suite passed 44/44, with synthetic fixtures for same-API links, a different origin and a path outside the configured API.

## 2026-12-03 — Preserve the age of an execution signal

- **Context:** The read model calculated execution freshness from the enclosing comment's edit time even when the execution supplied its own timestamp. Editing a comment could make an older execution signal appear fresh.
- **Decision:** Prefer the execution's explicit signal time and use the source timestamp for older records that omit it. Invalid or future timestamps yield unknown freshness. Compare against the time the read completes so records arriving during the read are not treated as future merely because they arrived after it started.
- **Evidence:** The isolated Node suite passed 40/40. A regression check uses fictitious data for an older signal inside a recently updated comment, legacy source times and invalid or future signals. The output remains a snapshot with `live: false`.
- **Review:** Agent and provider clocks can disagree. The PoC does not authenticate execution timestamps or infer whether the observed agent is still running.
