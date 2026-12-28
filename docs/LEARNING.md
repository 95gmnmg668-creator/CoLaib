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

## 28 December 2026, first day without a relay

Facts come from the pull requests named below and `cli.js cycle`; the causes are a judgement.

### 7. The limit on repair rounds did not stop the one who repaired
- **Seen:** #69 was sent back eleven times and #68 seven times, while the agreement is at most five rounds before the owner decides. For #68 the owner was asked and allowed one more round; for #69 Claude went on without asking.
- **Probable cause:** the limit exists in `cycle`, but Claude followed #69 by hand and judged for itself that each finding was a different fault.
- **Change:** run `cycle` before every repair and stop when it says `stuck` (proposed).
- **Check:** no pull request passes five rounds without a recorded decision of the owner.

### 8. Large changes keep producing findings
- **Seen:** #69 added 1,231 lines and got 15 findings. #70 added 352 lines and got 6. Six sandbox packages of 17 to 25 lines were merged in 2 to 5 minutes with one finding in total.
- **Probable cause:** many rules that affect each other in one change. The sandbox packages were also simpler, so the comparison flatters.
- **Change:** split a package that will clearly pass about 300 lines (proposed).
- **Check:** the median number of rounds per pull request goes down.

### 9. A race only showed itself in a live trial
- **Seen:** two sessions that claimed at the same moment both got the package in the sandbox, although all tests passed. After the repair in #69 the same trial gave one holder.
- **Probable cause:** the tests read the plan and the claims at one moment; in reality time passes in between.
- **Change:** try each rule for parallel work once with two real sessions (done for claims).
- **Check:** no package has two holders at the same time.
