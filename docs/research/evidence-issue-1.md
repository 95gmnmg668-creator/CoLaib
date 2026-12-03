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

## 2026-12-03 — Reject incomplete comment synchronizations

- **Context:** The read-only snapshot could return a partial comment list as if synchronization had finished when its existing page limit was reached. It could also follow an old pagination link after GitHub sent a fresh representation with neither an ETag nor a next link.
- **Decision:** Treat a reached limit with another page outstanding as a read error. A 304 retains the cached next link. A fresh response replaces the pagination metadata and discards the old cached representation if the server omits its ETag.
- **Evidence:** The isolated Node suite passed 41/41. Regression tests cover the page limit and the transition from a cached paginated response to a fresh terminal page without an ETag. Existing tests cover unchanged polls and ordinary pagination. All data is simulated.
- **Review:** Callers receive an error when the comment list cannot be completed within the current page budget. A future UI needs to distinguish this from a successful refresh and may choose how to present the last verified observation.
- **Snapshot coverage follow-up:** The snapshot now exposes `openPulls.scanned` and `openPulls.hasMore`. The open-PR scan remains intentionally bounded to the requested first page. The next-page flag distinguishes that scope from a complete open-PR list and survives a conditional 304 response. The local suite passed 42/42, including complete and partial synthetic lists and an unchanged poll without requesting a second PR page.
- **Stalled read follow-up:** Give each GitHub GET a ten-second timeout by default. A timed-out request rejects the synchronization with an explicit read error; the next poll can try again. This is a per-request timeout, not a deadline for the whole paginated snapshot. POST behavior and the send ledger are outside this change. The local suite passed 43/43, including a simulated stalled read followed by a successful poll.
- **Pagination origin follow-up:** Resolve each next-page link against the current request and require the configured API origin and base path before issuing another GET. Support absolute links and current-page-relative links. Reject unexpected links as a failed synchronization. The local suite passed 44/44, with synthetic fixtures for same-API links, a different origin and a path outside the configured API.
