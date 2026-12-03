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

## 2026-12-03 — Run the research suite on pull requests

- **Context:** The agent bridge tests only had local evidence. The prototype's browser workflow belongs to its separate branch and cannot verify research changes.
- **Decision:** Add a GitHub-hosted Node 24 job for agent bridge changes. The test job uses the existing dependency-free simulation suite and needs neither secrets nor write access. Checkout credentials are not persisted.
- **Evidence:** The local baseline passed 39/39 using fictitious records and simulated responses. Git diff whitespace checks passed. The hosted result is tracked on the workflow PR's current head.
- **Review:** This job verifies simulated behavior on Ubuntu. Live provider acknowledgements and sandbox controls still need separate validation.
- **Composition check:** Started a detached worktree at the CI baseline `e71267e`. Applied only the `poc/agent-bridge` diffs against the PR #2 head from PR #11 (`c0c95be`, including #9), #12 (`eb72173`), #14 (`84414af`), #15 (`49a608f`) and #18 (`d687f6e`). The only code-tree conflict was concurrent insertion at the end of `test/snapshot.test.js`. Keeping both test groups resolved it without changing their assertions. The local combined suite passed 47/47 and the staged whitespace check passed. The rehearsal is local. The remote PR branches retain their individual review histories and the shared evidence log must still be reconciled if changes are integrated.

## 2026-12-03 — Verify the source of connector review status

- **Context:** The legacy adapter derived review status from the summary marker in a PR comment. It did not also check which GitHub account authored the comment.
- **Decision:** Accept review summaries only from the Codex connector login observed on CoLaib's PR #2. The check uses GitHub's author metadata and compares the case-insensitive login. A review request alone continues to show requested.
- **Evidence:** The local Node suite passed 40/40. A regression test verifies that a non-connector comment does not produce a review result or replace an authentic result source. Tests use synthetic records. Git diff whitespace checks passed.
- **Review:** This GitHub.com adapter assumes the observed connector login. A deployment with a different integration identity would need an explicitly verified mapping. The adapter does not authorize merges.
- **Summary field follow-up:** Completion and a passed result use distinct evidence. A valid completion receipt with a missing or non-boolean unresolved-findings flag still describes the review as completed, but the findings are unknown and no passed result is emitted. An explicit false flag still permits the result. The isolated suite passed 41/41, including omitted, null, numeric and confirmed boolean values in synthetic connector summaries.
- **Summary ordering follow-up:** Connector comments may be edited in place. Select the most recently updated valid summary so an older completed status cannot replace a more recently updated running state solely because its comment was created later. The source link still identifies the chosen comment, and the head and request-time checks still apply. The isolated suite passed 42/42 with synthetic input. This assumes GitHub's update time represents the latest description and does not infer a live heartbeat.
