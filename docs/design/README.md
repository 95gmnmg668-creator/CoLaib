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
380 pixels wide, leaving out the added controls, "Niet akkoord" and the picture of the proposal.

## Technical functions that stay

- Loading, validating and refreshing read-only snapshots; an older snapshot never replaces a newer one; refresh errors with their reason; age and "Verouderd".
- "Geverifieerd" only for a result that is verified and bound to the command. Links only to `https://github.com`.
- Simulated dispatch, missing signal, stale signal, usage limit and paused queue.
- Floating window: secure-context check, stylesheet failure, focus and state on return.
- Loaded projects never show Go. The browser stays read-only (AD-4, AD-9).

Controls without a place in the design are kept out of the overview: "Markeer resultaten als gezien",
"Wachtrij pauzeren" and the source file are inside an opened project; loading status is a closed panel
below the projects.

## Decisions by the owner, 26 December 2026

1. **Status after Go.** The design says "Codex werkt de indeling uit" at once. The app waits for confirmation first and marks the simulated status as such.
2. **Answering an action.** What the agent asks decides what the owner sees:

   | The agent asks for | The owner sees |
   | --- | --- |
   | Approval of one proposal | Go and "Niet akkoord" |
   | A choice between 2 to 4 short options | The options, Go and "Geen van deze" |
   | Something outside CoLaib, or it does not say | Only the link to the project and its source |

   - Sending back needs a short explanation. The adjusted proposal returns as a new action that shows it.
   - Advice is visible but never chosen in advance. There is no "later" button: an unanswered action stays.
   - The question stays in place after an answer. The used button stays pressed and only the button next to it changes, so nothing moves until the answer is sent. This replaces the changed title in the original design.
   - Every answer can be undone during the countdown and is sent after it. Keyboard focus on "Ongedaan maken" holds the countdown.
   - A visual proposal shows its picture above Go, so the owner sees it before answering. "Groter bekijken" opens it in an overlay, so the overview does not move; an open overlay holds the countdown. With a choice the pictures stand side by side, also in the overlay when it is wide enough.
   - A choice that needs long text belongs at the source, not in this window.
   - Real projects do not show pictures yet; they link to the source. Which images may be loaded, and from where, needs a separate security decision.
3. **Pulse with real data.** A blocker pulses when the snapshot itself confirms that it lasts longer than 30 minutes (`since`). Time that passes after the snapshot does not count.

4. **A test is needed.** Trial: [`trial-needed-test.html`](trial-needed-test.html), simulated and not yet part of the app.
   - Repeatable checks go to the test agent without asking, once the owner agreed to that. What needs judgement goes to the owner.
   - When CoLaib does ask: Go uses the test agent, "Ik doe het zelf" opens the steps inside the action, with a link to what is tested. The steps and the screen fit side by side in Chrome's split view.
   - "Werkt" needs every step ticked. "Er gaat iets mis" is always possible and needs a short description, which goes to the agent that builds.
   - The test agent also says what it did not judge, so that green does not look like full approval.

Answers are simulated. Real projects show no Go until CoLaib can prove that an answer comes from the owner (AD-9).

To see the scenarios, add `?voorbeeld=keuze` to the prototype address for a choice.

Small addition: the title may break in a narrow window with text at 200%. In the design it ran off the page (WCAG 1.4.4 and 1.4.10).
