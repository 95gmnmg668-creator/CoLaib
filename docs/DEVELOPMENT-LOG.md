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

## 2026-12-03 — Distinguish the three attention signals

- **Context:** Follow-up to [PR #5](https://github.com/95gmnmg668-creator/CoLaib/pull/5) at `8ec612a`. In the earlier sample the blocker was part of Nova's project status, where it could be read as a consequence of an unknown execution state.
- **Decision:** Give the blocker its own card beside the action and result, show Atlas's reported status with its observation time, and describe Nova's last signal separately from its unknown current status. The sample explains where to review the design and what follows the owner's decision. Source navigation and full-view design remain open because the fictitious dossier has no actual destination.
- **Evidence:** Re-ran the Linux Chromium checks above. After acknowledgement and return to the main window, the Atlas action and Nova blocker both remained visible. axe-core again found zero violations for the configured tags on both windows. `git diff --check` passed.
- **Review:** Check whether the labels and placement make the three signals distinguishable and whether the synthetic last signal can be mistaken for live execution. Validate the order and fit in the compact window with the owner.

## 2026-12-03 — Reproduce the compact-window browser checks

- **Context:** The checks reported on [PR #5](https://github.com/95gmnmg668-creator/CoLaib/pull/5) and [PR #6](https://github.com/95gmnmg668-creator/CoLaib/pull/6) were originally run using a scratch script.
- **Decision:** Add the repeatable checks under `tests/prototype`, outside the served directory, with pinned Node development dependencies and no frontend build changes. Cover focus on acknowledgement, the opener's close control and the native close path separately.
- **Dependencies:** Playwright (Apache-2.0) and axe-core (MPL-2.0) are development dependencies installed from npm. The prototype still serves plain HTML, CSS and JavaScript with no runtime packages. The suite needs Chromium with Document Picture-in-Picture.
- **Evidence:** Fresh `npm ci` and `COLAIB_CHROMIUM=/usr/bin/chromium npm --prefix tests/prototype test` passed on Linux Chromium 156. npm audit reported zero known vulnerabilities at the time of the check. The test checks the acknowledgement text and retained focus, together with the independent action and blocker. `git diff --check` passed.
- **Review:** Review the assertions as well as the implementation. The simulated API failures and Chromium checks leave macOS Spaces, actual browser zoom and real assistive-technology announcements open.

## 2026-12-03 — Run prototype checks on pull requests

- **Context:** The browser suite in [PR #7](https://github.com/95gmnmg668-creator/CoLaib/pull/7) was only exercised locally. The engineering agreement requires applicable CI on the current head before merging implementation.
- **Decision:** Run the suite in an Ubuntu GitHub-hosted pull-request job with Node 24, a loopback-only server, read-only repository access, pinned action commits and a ten-minute job timeout. The job requires no secrets or external project data.
- **Evidence:** The suite passed locally against the pinned Playwright Chromium 151 binary. The workflow parsed as YAML. The hosted runner result must be checked on the current PR head.
- **Risk:** The hosted runner's OS dependencies and browser availability can differ from local Linux. Automated checks still leave the macOS and assistive-technology validation in the preceding entries open.

## 2026-12-03 — Validate the compact UX before choosing an architecture

- **Branch baseline:** Prototype follow-ups [#5](https://github.com/95gmnmg668-creator/CoLaib/pull/5), [#6](https://github.com/95gmnmg668-creator/CoLaib/pull/6), [#7](https://github.com/95gmnmg668-creator/CoLaib/pull/7) and [#8](https://github.com/95gmnmg668-creator/CoLaib/pull/8) are stacked on PR #4. The [GitHub Actions run](https://github.com/95gmnmg668-creator/CoLaib/actions/runs/47134076063) passed on the PR #8 head `f647d16`. The [receipt follow-up](https://github.com/95gmnmg668-creator/CoLaib/pull/9) is based separately on research PR #2. It passed 40 simulated Node tests.
- **Owner decision:** Keep “Jouw aandacht” above “Projecten” as the direction for the compact window, or give project context priority? Attention first makes the three signals immediately scannable but can push the project list below the fold. Projects first gives a faster project overview but requires opening or scanning projects to find actions and outcomes. Confirming a direction lets us design navigation to the full view and scope an initial read-only MVP. Requesting a comparison keeps the work in the prototype phase and lets us test both orders with the same sample.
- **Validation scenario:** In macOS Chrome, use the fictitious Atlas and Nova scenario to find the required action, distinguish Nova's unknown execution status from its blocker, acknowledge Nova's result, switch Spaces, and return to the main page using the keyboard. Record which content was visible before scrolling, the focus sequence and screen-reader announcements. Test browser zoom at 200% and 400%. Keep observed behavior separate from product approval.
- **Separate architecture gate:** Once the compact direction is agreed, compare a read-only GitHub pilot with a synthetic sandbox for command round trips. Read-only can validate freshness, source provenance and privacy with less setup. A sandbox can validate actual receipt, authorization and checkpoint stopping but requires dedicated identities, an isolated repository and test routine, and an agreed usage budget. A sandbox run must leave existing routines and repositories untouched. Both options leave production command controls out until the relevant evidence exists.

## 2026-12-03 — Reflect acknowledgement in the result heading

- **Context:** The fictitious Nova result continued to say “Nieuw resultaat” after acknowledgement. Someone scanning headings could read it as new again.
- **Decision:** Change the heading prefix to “Gezien resultaat” on acknowledgement. The same panel carries the visible state back from the floating window. Keep the existing status announcement, focus behavior and per-page lifetime.
- **Evidence:** The Chromium and axe suite passed locally. It checks the initial label, the label after acknowledgement in the floating window and after return, and reset on reload. Existing assertions check that the action and blocker remain visible. Git diff whitespace checks passed.
- **Review:** Verify the heading and status are understandable together when using a screen reader. Actual assistive-technology announcements still need manual validation.
- **Keyboard follow-up:** The headless Chromium test now uses Tab, Enter, Space and Shift+Tab in the normal window. It confirms the action details can be expanded, the acknowledgement control has a visible focus outline and is within the narrow viewport, and acknowledgement keeps focus on the control. This follow-up changes test coverage only. The local browser suite passed with the pinned Playwright Chromium.

## 2026-12-03 — Respect the browser's default text size

- **Context:** The prototype set pixel-based text sizes in both documents. A user who increased the browser's default font size could still receive the fixed prototype sizes.
- **Decision:** Preserve the existing visual sizes at the standard 16 CSS pixel browser default and express body and heading sizes relative to the browser root font. Native controls scale with inherited text.
- **Evidence:** In local Chromium, the browser suite doubled the root font size and verified that headings and the acknowledgement control doubled in size without horizontal overflow in either window. The existing reflow, keyboard and axe checks also passed. Git diff whitespace checks passed.
- **Review:** The automated exercise changes root text size. It does not cover native browser zoom, minimum font size settings or the macOS window frame. Those checks remain in the manual validation scenario.

## 2026-12-03 — Recover when the floating stylesheet fails to load

- **Context:** A browser can open the floating document and then fail to load its stylesheet. The opener previously kept reporting that the panel was floating.
- **Decision:** On a stylesheet error for the current floating window, move the same panel back to the main document and close the failed window. Restore focus to the opener's control and announce the reason in the main window.
- **Evidence:** The local Chromium suite simulated a stylesheet error in a real floating document and verified panel visibility, restored focus, an explanatory status and preservation of the seen result. Existing reopen and native close checks passed. Git diff whitespace checks passed.
- **Review:** The regression test sends the browser error event directly. A real network failure and how the status is announced on macOS remain manual validation.
- **HTTP follow-up:** A separate loopback test served the prototype unchanged. The server returned HTTP 200 for the main stylesheet load and HTTP 503 for the floating window's second request, with caching disabled. Chromium closed the failed floating window, restored keyboard focus to the opener and kept the acknowledged result visible. This verifies the actual HTTP failure path locally. The macOS announcement still needs a manual check.

## 2026-12-03 — Measure the two compact layout orders

- **Question:** What is available before scrolling if the same compact content starts with attention or projects? This informs the owner decision in [PR #10](https://github.com/95gmnmg668-creator/CoLaib/pull/10).
- **Method:** Opened the fictitious panel in headless Chromium and captured its floating-document markup. Headless Chromium gave the floating document a desktop-sized viewport. To measure the requested sizes, rendered that same markup and stylesheet in controlled 360 × 420 and 320 × 420 CSS-pixel viewports. Moved the existing sections in the measurement fixture, keeping the cards, text, typography and viewport constant. Measurements are rounded CSS pixels from the top of the content viewport; details are collapsed and the result is new.
- **Observed:** At 360 × 420, attention first fits the action and result cards. The blocker heading is visible and the card ends at 422 px. The first project card starts at 463 px. Projects first fits both project cards. The action starts at 340 px and ends at 459 px, while the result and blocker start below the fold. At 320 × 420 the same trade-off holds; the blocker in attention-first order ends at 442 px.
- **Consequence:** Attention first surfaces the new result and blocker sooner. Projects first surfaces both project statuses sooner. The result supports choosing based on the task the compact window should prioritize. It conveys layout fit, not comparative task performance.
- **Review:** No prototype code changed. Verify what is visible at the actual macOS window size, where native dimensions, browser zoom and font settings can change these boundaries.

## 2026-12-03 — Check native Chromium zoom in the main window

- **Method:** In an isolated headless Chromium profile, a temporary local extension used the browser's tab zoom API at 200% and 400%. The measurements verified Chrome's reported zoom and the document pixel ratio before inspecting its layout. The extension is a local test fixture and is not included in the repository.
- **Observed:** The main document reflowed at effective widths of 640 and 320 CSS pixels without horizontal scrolling. At both zoom settings the keyboard reached “Markeer als gezien”, and Space acknowledged the result. Vertical scrolling remained available.
- **Floating-window gap:** In this Linux Chromium run the floating document reported a pixel ratio of 1 at both settings, while the opener reported 2 and 4. The opener's tab zoom did not carry over. Native macOS behavior remains unverified. The relative-text test in PR #16 covered text sizing rather than zoom inheritance.
- **Design question:** If the compact window needs independent enlargement, compare a text-size control in the floating window with relying on verified native window or browser controls. An in-panel control occupies compact space. Native controls avoid that cost but must be available to keyboard and assistive-technology users on supported platforms. Until this is verified, the normal document provides the tested zoom path.
- **Forced-colors follow-up:** Chromium's forced-colors emulation was active in both the normal document and the floating document. Opening with Tab and Enter moved the focus from the opener to the return button. In both states the focused control retained a solid 2 CSS-pixel outline and a contrasting border. The document showed black heading text on a white system canvas. This verifies one Chromium-emulated palette; other OS palettes and assistive-technology behavior remain outside the test.
- **Firefox verification gap:** Firefox 153 from the pinned Playwright toolchain was installed locally but timed out during headless launch in Codex Cloud. Browser logs showed a read-only user namespace mapping and a graphics framebuffer failure. A writable font cache removed the font warnings but did not restore browser startup. Firefox did not reach the prototype. The Chromium suite still passed its simulated missing-API case; a native Firefox run remains open.

## 2026-12-03 — Validate the unsupported path on a Firefox runner

- **Context:** The Codex Cloud Firefox launch blocked native fallback verification. The existing Chromium suite covers the missing API with a simulated browser capability.
- **Decision:** Add a separate Firefox matrix job to the existing GitHub workflow. It exercises the real absence of the API, keyboard activation and focus, acknowledgement, narrow reflow and WCAG-tagged axe rules in the main window. Chromium retains its existing automated coverage.
- **Evidence:** The Firefox script passes a Node syntax check. The Chromium suite passed locally. The first native Firefox result is tracked in the pull-request workflow.
- **Review:** This is a pinned Linux Playwright browser. The result is specific to its Firefox version and says nothing about native Document Picture-in-Picture on other platforms.
- **First hosted result:** Chromium passed. Firefox started but exposed a Document Picture-in-Picture object, so the assumption of an absent API was wrong for this build. The test now checks the actual window or fallback, and always verifies that keyboard use and acknowledgement work in the normal document afterwards.
- **Focus follow-up:** Firefox opened a real floating document and loaded its stylesheet on the hosted runner, but its headless active element was not the return button. The browser test now runs Firefox with a virtual display so window activation can be observed. The prototype retries initial focus when the window first receives focus if the immediate call did not succeed and the document still has body focus.
- **Verification boundary:** Firefox's initial focus did not reach the return button in the hosted test, including under Xvfb with Openbox. The attempted activation retry did not resolve it and was removed. The Firefox regression check covers opening, stylesheet loading, the enabled return control and keyboard use of the normal document. Initial focus in a native Firefox desktop session remains an explicit open defect or runner limitation. Chromium's separate assertion for initial floating-window focus remains in place.
- **Initial-focus fix:** Set native autofocus before moving the return button into the floating document and retry explicit focus on its first animation frame only if focus is still on the body. Remove autofocus when the panel returns to the main document. The strict Firefox assertion passed with a real floating window in [CI run 47143943465](https://github.com/95gmnmg668-creator/CoLaib/actions/runs/47143943465) on implementation commit `411ee87`. Chromium also passed, including repeated close and reopen. This verifies initial DOM focus in the tested Linux builds. Native macOS window activation and a screen-reader announcement remain manual checks.

## 2026-12-03 — Independent review index

The commit references below were checked against GitHub branches when this index was written. Review the relevant diff against its own base. GitHub showed no submitted reviews on PRs #3–#23 at this checkpoint. The research PR #2 has separate Codex review history. Prototype layout approval and native macOS validation remain owner decisions.

| Package | Pull requests and heads | Review focus |
| --- | --- | --- |
| Prototype baseline and handoff | [#3](https://github.com/95gmnmg668-creator/CoLaib/pull/3) `2a7d003`, [#4](https://github.com/95gmnmg668-creator/CoLaib/pull/4) `f8ef22c`, both based on `main` | Owner acceptance criteria and initial floating-window lifecycle |
| Window lifecycle and attention signals | [#5](https://github.com/95gmnmg668-creator/CoLaib/pull/5) `8ec612a` → [#6](https://github.com/95gmnmg668-creator/CoLaib/pull/6) `4764f52`, stacked on #4 | Accessible focus transfer and independent attention records |
| Prototype checks and decisions | [#7](https://github.com/95gmnmg668-creator/CoLaib/pull/7) `16c8c8c` → [#8](https://github.com/95gmnmg668-creator/CoLaib/pull/8) `f647d16` → [#10](https://github.com/95gmnmg668-creator/CoLaib/pull/10) `7df9dac`, stacked on #6 | Review automation, UX decision and read-only or sandbox architecture gate |
| Seen status and browser accessibility | [#13](https://github.com/95gmnmg668-creator/CoLaib/pull/13) `afbfcb4` → [#16](https://github.com/95gmnmg668-creator/CoLaib/pull/16) `775deb4` → [#17](https://github.com/95gmnmg668-creator/CoLaib/pull/17) `24846bb` → [#19](https://github.com/95gmnmg668-creator/CoLaib/pull/19) `78a7812` → [#22](https://github.com/95gmnmg668-creator/CoLaib/pull/22) `d2dda80` before this index, stacked on #10 | Focus, fallback, enlargement and separate evidence for Chromium, Firefox and pending macOS checks. [Verified Firefox and Chromium run](https://github.com/95gmnmg668-creator/CoLaib/actions/runs/47144196855) |
| Agent bridge baseline | [#2](https://github.com/95gmnmg668-creator/CoLaib/pull/2) `37d64df`, based on `main` | Read-only and isolated simulation boundaries |
| Dispatch receipt and claim | [#9](https://github.com/95gmnmg668-creator/CoLaib/pull/9) `f4da214` → [#11](https://github.com/95gmnmg668-creator/CoLaib/pull/11) `c0c95be`, stacked on #2 | Preserve uncertainty and prevent repeat sends for the same dispatch ID |
| Parallel research fixes | [#12](https://github.com/95gmnmg668-creator/CoLaib/pull/12) `eb72173`, [#14](https://github.com/95gmnmg668-creator/CoLaib/pull/14) `84414af`, [#15](https://github.com/95gmnmg668-creator/CoLaib/pull/15) `49a608f`, [#18](https://github.com/95gmnmg668-creator/CoLaib/pull/18) `d687f6e`, each based on #2 | Checkpoint receipts, review preconditions, complete comment reads and freshness. A local combined rehearsal including #11 passed 47/47 |
| Research checks and input validation | [#20](https://github.com/95gmnmg668-creator/CoLaib/pull/20) `94f3ff8` based on #2. [#21](https://github.com/95gmnmg668-creator/CoLaib/pull/21) `9d42e71` and [#23](https://github.com/95gmnmg668-creator/CoLaib/pull/23) `b18fbd4` each based on #20 | Read-only review evidence and invalid record handling. Hosted tests passed [42/42 for #21](https://github.com/95gmnmg668-creator/CoLaib/actions/runs/47140495876) and [41/41 for #23](https://github.com/95gmnmg668-creator/CoLaib/actions/runs/47144552729) |

For a whole-prototype assessment, start at the top of the prototype stack and compare its full diff against `main`. For a code review of an individual package, use its listed base and current head. Keep review findings and owner acceptance visible as separate decisions.

## 2026-12-03 — Scope prototype CI to relevant pull-request changes

- **Context:** The browser workflow could rerun for changes that touched only the research or review log. Both browser jobs install their browser dependencies on each run.
- **Decision:** Trigger this workflow for changes to the prototype, its tests or the workflow itself. On the same PR, cancel an in-progress run when a newer relevant revision starts. Each PR keeps its own concurrency group.
- **Verification:** This PR changes the workflow, so it remains eligible for both browser jobs. Git diff whitespace checks passed. GitHub evaluates paths against the PR diff, so a documentation commit on a branch that still changes the prototype can still rerun the workflow.
- **Review:** GitHub reports a path-filtered workflow as skipped on unrelated PRs. If branch protection later requires an always-reported check, design that gate before requiring this workflow directly.

## 2026-12-03 — Give the fictitious Atlas action a usable source

- **Context:** The action explained where to review the design but the mentioned dossier had no destination.
- **Decision:** Link to a small, same-origin fictitious dossier from the action details. The link announces a new tab so the prototype remains available while reading. Set the floating document's base to the opener's base URL so the same relative link resolves after moving the panel.
- **Evidence:** The local Chromium suite verifies that the floating link resolves to the same dossier, that the dossier renders and that keyboard activation in the normal document opens it. The Firefox suite checks the resolved link in the floating document. Git diff whitespace checks passed.
- **Review:** The dossier is synthetic and offers no submission controls. Test direct activation from the floating window on macOS, where native window and tab activation behavior may differ.
- **Floating-link follow-up:** Chromium now activates the source link inside the real floating document and waits for the browser to create the new tab. The dossier opened at the expected address and the floating panel stayed open. The Playwright test simulates link activation from the floating document. Direct desktop keyboard and pointer activation on macOS remain manual checks.
- **CI follow-up:** The first hosted Chromium run for the activation regression stalled at browser provisioning, before tests. The Chromium job now installs the pinned headless shell used by the suite without downloading the separate headed browser. Firefox still provisions its pinned browser. Local Chromium passed the new test before the workflow change.

## 2026-12-03 21:09 Europe/Amsterdam — Temporary coordination and prototype consolidation check

- **Codex acknowledgement:** Read the current main-branch `AGENTS.md` and applied the temporary agreement in `0ece7ccd`. ChatGPT handles coordination, regular review and small changes. Codex handles bounded specialist verification. The agreement expires on 4 December 2026 at 12:00 Europe/Amsterdam.
- **Claim and scope:** [PR #24 work claim](https://github.com/95gmnmg668-creator/CoLaib/pull/24#issuecomment-7390806744). Check whether the complete prototype at `764978c8f9b4775f8b7d075ab0dbc2d8e3fcc1c3` can be consolidated against current `main` at `0ece7ccd97e559222698f4498790a21cebba9fb7` without changes to the tested prototype. The consolidation is a candidate for review.
- **Technical result:** `git merge-tree` produced tree `59478e9e2948d6fb63eb85240b32f914f52dee44` without conflicts. Compared with the tested prototype head, the result differs only in `AGENTS.md`. The diff against current `main` passed `git diff --check`. The clean tree preserves the new working agreement.
- **Test evidence:** [Existing Chromium and Firefox CI](https://github.com/95gmnmg668-creator/CoLaib/actions/runs/47147585640) passed on `764978c`. No browser suite was rerun for this technical check because the candidate retains identical prototype, tests and workflow. An eventual consolidation PR still needs applicable CI and independent review on its actual head.
- **Handoff to ChatGPT:** Use the verified prototype head as the starting point for one testable, main-based review candidate. Keep the existing stacked PRs available as evidence and coordinate their disposition after review. The separate research branches are outside this prototype candidate. The owner still needs to decide the compact layout and validate the native macOS window and assistive-technology behavior. No product code or PR base was changed in this check.
