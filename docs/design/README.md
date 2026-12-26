# UX and UI reference

[`original-dashboard.html`](original-dashboard.html) is the leading design, supplied by the owner on
26 December 2026 as `CoLaib-offline(6).html`. Open it in a browser to see and operate it. It is a
reference with fictitious data; the working version is in [`prototype/`](../../prototype/).
Changes to the design need the owner's approval.

## What was missing and is restored

| Original design | Before | Now |
| --- | --- | --- |
| Status filters with icons (blocked, running) | Missing | Restored. Projects that need the owner always stay visible |
| Colour coding: lime for the owner, amber for blockers, cyan for new results | Lime edge only | Restored |
| One attention panel with symbols and links to the project | Separate bordered cards | Restored |
| Compact, expandable projects with history and signals | Name and one status line | Restored, also for loaded snapshots |
| Pulse on a long blocker, with a pause control | Missing | Restored for a confirmed duration over 30 minutes |
| Go, countdown, disappearing action, highlighted project | The card disappeared at once | Restored |
| Extra compact view and floating window of 380 × 480 | Different layout, 360 × 420 | Restored |
| Alignment, typography and spacing | Different | Restored |

The start, expanded and compact states are pixel-identical to the reference in Chromium at 1000 and
380 pixels wide, leaving out the added controls listed below.

## Technical functions that stay

- Loading, validating and refreshing read-only snapshots; an older snapshot never replaces a newer one; refresh errors with their reason; age and "Verouderd".
- "Geverifieerd" only for a result that is verified and bound to the command. Links only to `https://github.com`.
- Simulated dispatch, missing signal, stale signal, usage limit and paused queue.
- Floating window: secure-context check, stylesheet failure, focus and state on return.
- Loaded projects never show Go. The browser stays read-only (AD-4, AD-9).

Controls without a place in the design are kept out of the overview: "Markeer resultaten als gezien",
"Wachtrij pauzeren" and the source file are inside an opened project; loading status is a closed panel
below the projects.

## Differences for the owner to decide

1. **Status after Go.** The design says "Codex werkt de indeling uit" at once. The app first shows that it waits for confirmation, then the same text with "(gesimuleerd)" and the time of the signal. Showing it at once would claim a start without evidence (AD-6).
2. **Go or a choice.** The design approves one proposed layout. The previous prototype asked for a choice between two. The design was followed, so the choice form is gone.
3. **Pulse with real data.** Snapshots do not say when a blocker started. Real blockers therefore do not pulse until the protocol reports it.

Small addition: the title may break in a narrow window with text at 200%. In the design it ran off the page (WCAG 1.4.4 and 1.4.10).
