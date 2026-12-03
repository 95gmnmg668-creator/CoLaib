# Development and review log

## 2026-12-03 — Temporary builder handoff

Status: proposal, independent review required. No merge authorization.

Context: research PR #2 remains a separate workstream. Preserve existing external workflows. Do not change credentials, account connections or production routines.

### Work package A — validate the compact experience

Proposed acceptance criteria (owner approval pending):
- Show independent human actions, new results and blockers across projects, with functional labels and source links.
- Show last observed status and distinguish unknown, stale and confirmed execution. No progress percentages.
- Acknowledging a result must not resolve an action or approve a deliverable.
- Only show supported controls; stop requested, received and confirmed stopped are distinct.
- Use synthetic data for prototypes; semantic HTML, separate CSS and JS, keyboard access and visible focus.
- Provide a full-view entry point and test the floating window on macOS/Chrome.

### Work package B — integration validation (blocked pending owner approval)

Review PR #2 separately. Verify real sandbox acknowledgements for both agent environments, identity isolation, uncertain dispatch outcomes and checkpoint stopping before enabling writes. Do not claim exactly-once external effects from simulation alone. No production credentials or real private project data.

### Review ledger

| Package | Change | Evidence | Review state |
| --- | --- | --- | --- |
| A | Acceptance criteria and handoff log | Product and agent instructions read; documentation only | Pending independent review and owner UX approval |
| B | Proposed validation gates | Research documents reviewed; no live test performed here | Pending owner approval; not implemented |

For subsequent entries record PR/head, functional change, rationale, assumptions, tests actually run and outcomes, remaining defects, reviewer findings and resolution. A review of a prior head does not approve a new head. No self-merge. Keep human decisions separate from technical review findings.

## 2026-12-03 — Keep the main window usable during floating mode

- **Context:** [Prototype PR #4](https://github.com/95gmnmg668-creator/CoLaib/pull/4) at `f8ef22c`. In Linux Chromium, opening the floating window moved the entire main landmark and its status out of the original document. The original page had no controls until the floating window closed.
- **Decision:** Keep the page header, toggle and status in the main window. Move the same panel into a main landmark in the floating window so the acknowledgement state follows it. Provide a visible return button and focus it on opening. Restore focus to the toggle on close. Keep the acknowledged button focusable, identify it as disabled to assistive technology and ignore repeated activation.
- **Scope and assumptions:** One floating panel, fictitious data, acknowledgement held in memory. This is a reversible change to the prototype. It does not choose an integration architecture.
- **Evidence:** Headless Linux Chromium and Playwright passed keyboard opening, initial focus, stylesheet loading, acknowledgement, return, reopening, window close, missing API and rejected opening. At 320 CSS pixels the main window did not scroll horizontally. axe-core 4.10.3 reported zero violations for the configured WCAG A/AA tags in the main and floating documents. `node --check prototype/app.js` and `git diff --check` passed. The isolated [research PR #2](https://github.com/95gmnmg668-creator/CoLaib/pull/2) at `37d64df` passed 39/39 Node tests.
- **Open verification:** Keyboard interaction with the actual macOS window frame and Spaces, browser zoom at 200% and 400%, and screen-reader announcements. Automated checks do not establish WCAG conformance.
- **Independent review:** Review the branch commit containing this entry. Exercise both close paths and verify the focus sequence and status announcement. Owner validation of the compact UX and the integration architecture decision remain open.
