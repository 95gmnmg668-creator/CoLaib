# Learning log

What we learn from how the work goes. `analyse` (see [agent bridge](../poc/agent-bridge/README.md))
supplies observations; people and agents judge the cause here. A lesson counts only when a later
analysis shows whether the change helped.

For each lesson, record: **seen** (fact with source), **probable cause** (a judgement), **change**
(with status: proposed, approved or done) and **check** (what a later analysis must show).
Do not record agent usage or credits.

## 26 December 2026, first analysis (12–26 December)

Going well: 16 of 18 merged changes had green checks, none was merged with failing checks, and the
median time to merge was 59 minutes. The earlier two weeks had a median of 8 days, but many of those
changes were stacked on each other, so the comparison flatters.

### 1. Work stops when the only reviewer is unavailable
- **Seen:** #42, #55, #56 and #57 stayed open for 4 to 14 days. The reviews of #55 and #56 did not run.
- **Probable cause:** every merge depended on one agent, without a fallback.
- **Change:** the owner let Claude continue without Codex on 26 December (done). A lasting fallback rule is proposed, not decided.
- **Check:** no change stays open longer than 48 hours while waiting for a review.

### 2. "Outdated" says too little
- **Seen:** the published status was older than 30 minutes for 92% of the time.
- **Probable cause:** GitHub runs the schedule hours apart. The app also treats "nothing changed" the same as "not refreshed".
- **Change:** publish on comments and merges, #56 (done; the first comment triggered a run within seconds). Showing the two cases differently is a UX decision for the owner (proposed).
- **Check:** a status change is published within minutes. The 92% will stay high during quiet periods.

### 3. Green checks do not prove safety
- **Seen:** all checks passed while anyone could place an owner action in the cockpit (#58).
- **Probable cause:** tests covered expected authors, not outsiders.
- **Change:** tests with an outsider as author, #58 (done). For each new input, ask "who can write this?" (proposed).
- **Check:** the later Codex inspection finds no other unchecked input. `analyse` cannot measure this.

### 4. Green checks do not show confusion
- **Seen:** all checks passed on #62 while the row jumped after Go and lost its context. The owner saw it at once.
- **Probable cause:** checks looked at the end state, not at the moment after the click.
- **Change:** a check that nothing moves after an answer, #62 (done). The test agent looks for this in every change; clarity stays with the owner (done in the test agent).
- **Check:** the owner reports no new jump that a check could have measured.

### 5. We tested only where the builder looked
- **Seen:** the trial for a needed test did not start in the preview of the chat ("Script error"). It worked in a separate browser window.
- **Probable cause:** nobody listed where the owner would open it.
- **Change:** the test agent asks for the normal window, the small window and an embedded preview (done).
- **Check:** the owner can open the next trial at the first attempt.

### 6. The original design got lost
- **Seen:** the app and two sketches differed from the owner's design, because it was not in the repository.
- **Probable cause:** designs lived in chats and on separate pages.
- **Change:** every approved design and trial is stored in `docs/design` (done).
- **Check:** each design decision points to a file in the repository.
