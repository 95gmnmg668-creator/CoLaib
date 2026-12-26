# Review checkpoint — compact attention prototype

> **26 December 2026:** the layout described below is replaced by the owner's original design. See [docs/design](../docs/design/README.md). Owner validation of the restored UI is still open.

> **Status on 12 December 2026:** the owner tested the compact UX and the native macOS behaviour of the floating window, and #25 was merged after independent review ([#25 comment](https://github.com/95gmnmg668-creator/CoLaib/pull/25#issuecomment-7633215068), base decision [#1](https://github.com/95gmnmg668-creator/CoLaib/issues/1#issuecomment-7633131828)). After that, automated browser tests (Chromium and Firefox, including axe, reflow and keyboard) were added to the prototype CI. Later changes are in #38–#41. The entries below are the historical review rounds of 3 December.

Reversible design experiment, not production implementation. Synthetic Atlas/Nova data only. No external API or agent controls. Layout: attention first, projects second, 360 × 420 floating window. Result acknowledgement is session-only and independent of the human action. Native controls and separate HTML/CSS/JS.

## 2026-12-03 — Engineering pass (new head, review required)
- **Functional change:** Keep the full-view page usable if Document Picture-in-Picture is unavailable or opening fails. Return the adopted panel and restore focus on close; explicitly guard overlapping open requests and orphaned floating windows.
- **Rationale:** An asynchronous open can outlive a button click; close/reopen and unsupported-browser states must not silently strand content or claim success.
- **Assumptions:** Only one floating window and one adopted panel; Document Picture-in-Picture is available only in supported secure browser contexts. Acknowledgement intentionally does not persist across reloads.
- **Accessibility:** Semantic sections/controls; no custom key handling; initial focus moves into adopted content; focus returns to original trigger. Live status text remains available in the main view. Contrast values and screen-reader behavior have **not** been measured.
- **Implementation:** Reformatted HTML/CSS/JS into readable files; no framework or dependency introduced; original synthetic content and user-facing labels retained.
- **Verification:** Static reasoning only in this round; automated browser tests, macOS Chrome focus/Space behavior, screen-reader checks and WCAG 2.2 AA audit **not run**. Do not equate static changes with a passing accessibility test.
- **Risks:** Document adoption/focus behavior varies with browser implementation; CSS loading is asynchronous; interactions while the floating document is closing need manual validation; session-only acknowledgement is an intentional prototype limitation.
- **Independent review:** Review exact current head, especially adoption failure recovery, closing during an opening attempt, focus retention/restore, and whether the floating window CSS loads correctly. Do not merge without independent review and owner UX validation.

## Existing rounds
The earlier rounds guarded pagehide by window identity and avoided redundant document lookup. No automated or manual browser tests were reported for those rounds.

## Manual validation checklist
1. Open from secure-context macOS Chrome; verify content, stylesheet and keyboard focus in the floating window.
2. Close and reopen repeatedly, including via the window control, and verify the panel returns to the main page and the trigger is focusable.
3. Switch Spaces; ensure the floating window behaves as intended, without making unsupported platform assumptions.
4. Verify fallback in Firefox/unsupported context and a rejected requestWindow call; all content must remain available.
5. Tab and Shift+Tab through controls; confirm visible focus and announcements, especially after closing.
6. Mark the result as seen; verify the separate human action remains visible and no approval is implied.
7. Narrow the viewport and zoom to 200% and 400%; check overflow and content order.
