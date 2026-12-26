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
