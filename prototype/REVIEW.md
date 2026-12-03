# Review checkpoint — compact attention prototype

Reversible design experiment, not production implementation. Synthetic Atlas/Nova data only. No external API or agent controls. Chosen layout: attention first, projects second, 360 × 420 floating window; owner has not approved these details. Result acknowledgement is session-only and independent of the human action. Native controls and separate HTML/CSS/JS.

Independent review required: document adoption and close/reopen lifecycle; stylesheet loading; keyboard and focus behavior; unsupported-browser fallback; acknowledgement semantics; compact viewport overflow. Manual Chrome/macOS and assistive technology validation outstanding. No automated tests or browser tests executed in this round. No accessibility conformance claim. Do not merge until review and owner UX validation. See PR #3 for overarching log.

## Round 2
Static inspection: removed redundant document lookup and guarded stale pagehide callbacks by window identity. Browser behavior and regression tests remain unverified; no tests executed. Independent review required on updated head.
