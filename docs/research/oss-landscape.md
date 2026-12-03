# Research: existing open-source solutions (reuse, extend or build)

Issue: #1 · Date: 3 December 2026 · Status: **recommendation for independent review by Codex, then owner decision**

Principle from the owner: don't build what already exists in good shape. CoLaib facilitates an existing
AI collaboration and doesn't replace it. Working agreements stay between the user and the AI. CoLaib's
own value is the experience: a compact, always-available, cross-project window that asks for attention
only when it matters.

## Method

For each project: clone it (read-only, isolated folder), check activity in git history, license file,
dependencies, and how it talks to Claude and Codex. Where possible, run it. Vendor claims are marked as
claims. Checked on 3 December 2026.

## Verification of the named projects

| Project | Exists | Activity | License | What it really is |
| --- | --- | --- | --- | --- |
| [WorkerDeck](https://github.com/workerdeck/workerdeck) | Yes (npm `workerdeck` 4.8.0) | Very active: last commit today, ~175 commits in 30 days, one maintainer | MIT | A self-hosted **gateway that runs** Claude (Agent SDK) and Codex (`codex app-server`) sessions on your machine, with a typed protocol, approvals, webhooks, job queue, web/iOS/VS Code clients |
| [Agency](https://github.com/christag/agency) | Yes | **Inactive** since 26 March 2026, one maintainer | AGPL-3.0 | A Python dashboard that **spawns** CLI agents (`claude`, `codex`, …) on local timers; observe → propose → decide pipeline; writes agent identity into CLAUDE.md |
| [AgentMonitor](https://github.com/Ericonaldo/AgentMonitor) | Yes | **Inactive** since 22 May 2026 | README says MIT, but **no LICENSE file** in the repository | Web dashboard that runs Claude/Codex locally and **discovers existing local sessions** from `~/.claude/projects` and `~/.codex/sessions` (read-only); auto-installs a third-party CLI at "latest" |
| [AgentMon](https://github.com/darthnorse/agentmon) | Yes | Quiet since 12 August 2026 (very active in the weeks before) | MIT | Hub + per-server agent (Go) that shows **tmux** sessions; blocked/done/working state from **Claude Code and Codex hooks**; push notifications; LAN only; installs via `sudo bash -c "$(curl …)"` |
| [Stapler Squad](https://github.com/tstapler/stapler-squad) | Yes | Very active (daily) | AGPL-3.0 | Web mission control for **local** tmux + git-worktree agent sessions it starts; approval rules engine, review queue |
| [Agora](https://agora.host/) ([source](https://github.com/CaffeinatedSoftwareLLC/agora)) | Yes | Active (last commit 25 November 2026, ~300 commits in 30 days) | AGPL-3.0 | Self-hosted **chat workspace** where agents take turns in channels through an MCP server (`agora-mcp`); agents run in Agora's own gVisor containers, or "bring your own session" via MCP |

## Better alternatives found

| Option | What it offers for CoLaib | Caveats |
| --- | --- | --- |
| **Claude Code Channels** (Anthropic, first-party) | An MCP server can **push messages into a running Claude Code session**, with sender allowlists and permission relay. This is the only supported way into an *existing* session | Research preview; interactive sessions only (not `-p`, not cloud routines); the server must run on the same machine; Team/Enterprise must enable it |
| **Claude Code routines: API and GitHub triggers** (first-party) | Starting and waking cloud runs; GitHub trigger on PR/issue/label events | New session per fire/event; no status, cancel or idempotency API; issue comments are not a trigger event |
| **Codex in GitHub** (first-party) | `@codex review` / `@codex <task>`, structured review-state marker | No status/cancel API; 👀 acknowledgement is transient |
| [MCP Agent Mail](https://github.com/Dicklesworthstone/mcp_agent_mail) | Mature mailbox for agents (identities, inbox, threads) over MCP; active | License is "MIT with OpenAI/Anthropic rider" that excludes those companies as restricted parties: **not open source in the OSI sense, legal risk** for a Claude/Codex tool → avoid |
| [Omnara](https://github.com/omnara-ai/omnara) | Was "mission control for Claude Code/Codex" | Has **pivoted** to a managed agent platform (runs its own agents); Apache-2.0; no longer fits |

## Against the requirements

✔ = supported, ◐ = partly or only for local sessions, ✘ = not supported. Source: code and docs, plus the tests below.

| Requirement | WorkerDeck | Agora | Stapler Squad | AgentMon | AgentMonitor | Agency | CoLaib PoC |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Two-way with Claude and Codex | ◐ local sessions it runs | ◐ via MCP tools | ◐ local | ◐ terminal | ◐ local | ◐ spawn only | ✔ via GitHub + wake-ups |
| **Existing** sessions | ◐ resumes local CLI sessions from disk (tested) | ◐ own CLI with MCP; push only via Channels | ✘ | ◐ tmux sessions + hooks | ◐ read-only discovery | ✘ | ◐ reads existing workflows; no push into a running session |
| **Scheduled cloud routines** (our reference) | ✘ | ✘ | ✘ | ✘ | ✘ | ✘ (own local timers) | ✔ reads them; wakes via routine API |
| Codex in GitHub (cloud) | ✘ | ✘ | ✘ | ✘ | ✘ | ✘ | ✔ |
| Receive actions, questions, results, blockers, status | ◐ approvals + status line + webhooks | ◐ chat + states | ◐ approvals/review queue | ◐ blocked/done | ◐ waiting_input | ✔ observe/propose | ✔ independent records |
| Return answers and instructions | ✔ REST/WS | ✔ chat | ✔ | ✔ terminal input | ✔ | ✔ | ✔ commands + acks |
| Start / stop / resume / work windows | ✔ local (sleep, close, goals, budgets) | ◐ budgets, pause on failure | ✔ local | ◐ create/kill tmux | ◐ SIGINT | ◐ | ◐ start/resume/deadline; stop at next checkpoint |
| Reusable protocol / components | ✔ typed protocol, capability records, webhooks (MIT) | ◐ AGPL | ◐ AGPL | ◐ hooks installer (MIT) | ✘ no license | ✘ AGPL | — |
| Keeps existing agreements untouched | ◐ | ✘ moves work into its channels | ✘ | ◐ edits global `~/.claude/settings.json` | ✔ read-only | ✘ rewrites CLAUDE.md | ✔ |

## Working tests

1. **WorkerDeck 4.8.0** installed from npm in an isolated folder (139 packages, ~0.9 GB including the
   bundled engines) and started on loopback with a separate home folder:
   - It started, and **warned "NO AUTH - anyone who can reach this port gets a session"** (default on loopback).
   - `GET /v1/profiles` returned a **capability record** for the Claude engine (permission modes, resume,
     budgets, MCP status …): the same idea as CoLaib's "never show a control that doesn't work".
   - With a synthetic existing Claude CLI session on disk, `GET /v1/sdk-sessions` **listed it as resumable**.
     So WorkerDeck can reach existing *local* sessions. Without credentials it can't run a turn, so
     approvals and webhooks were not exercised.
2. **CoLaib PoC**: 29 tests plus the simulated end-to-end exchange ([evidence](evidence-issue-1.md)), and
   a live read-only check on the reference workflow.
3. Not run: Agora, Stapler Squad, AgentMon. All three need a host install (containers, tmux, systemd/sudo)
   and they host or attach to *local* sessions, so a run wouldn't change the conclusion for cloud routines.

## Findings that decide the choice

1. **None of the candidates reaches our execution environment.** The reference workflow runs Claude as
   **cloud routines** and Codex **in GitHub**. Every candidate assumes agents on a machine it controls
   (a gateway, tmux, its own containers, local timers). Adopting one means moving the agents into it, which
   **replaces** the working collaboration instead of facilitating it.
2. **The GitHub layer is the gap nobody fills**, and it's small: the PoC is about 900 lines with no
   dependencies.
3. **The parts worth reusing are first-party mechanisms and ideas, not products:**
   - Claude routine API/GitHub triggers and `@codex` mentions for waking agents (already used).
   - Claude Code **Channels** for pushing into an existing interactive Claude session (optional adapter).
   - WorkerDeck's **capability record** and its "four moments a person acts on" webhooks (permission
     requested, turn finished, error, closed) as a model for CoLaib's attention signals.
   - WorkerDeck as an **optional adapter for local sessions**: CoLaib reads its REST and webhooks. MIT
     makes this clean, but its default no-auth loopback must be configured with a key.
   - AgentMon's **hooks** pattern for state from local interactive sessions (opt-in, per repository
     rather than global).
4. **Licenses:** AGPL (Agency, Stapler Squad, Agora) rules out copying code into MIT CoLaib. Running them
   as separate services is possible, but it adds an operational dependency. AgentMonitor has no license,
   so we can't reuse it. Agent Mail's rider is a legal risk.
5. **Security:** single-maintainer projects (WorkerDeck, AgentMon), `curl | sudo bash` installers
   (AgentMon), auto-updating "latest" dependencies (AgentMonitor) and no-auth defaults (WorkerDeck) all
   need care before they get near real projects.

## Comparison

| | Reuse a product as-is | Extend a product | Build thin layer + reuse mechanisms (recommended) |
| --- | --- | --- | --- |
| Fits cloud routines + Codex in GitHub | No | Only by writing the GitHub layer inside someone else's product | Yes |
| Keeps CarebeatUX workflow intact | No: agents must move into the product | Partly | Yes: read-only adapter, opt-in protocol |
| Effort | Low to start, high to migrate | High (large codebases: WorkerDeck is a TypeScript/Rust monorepo; Agora and Stapler Squad are AGPL) | Low: GitHub layer exists as a PoC; CoLaib's effort goes into the window UX |
| License fit (MIT CoLaib) | AGPL/none for most | AGPL blocks for most; WorkerDeck OK | Clean |
| Maintenance risk | Depends on a single maintainer | Same, plus fork drift | Small own surface; first-party APIs are experimental |
| Local interactive sessions | Strong (WorkerDeck, Stapler, AgentMon) | Strong | Through optional adapters (Channels, WorkerDeck REST) |

## Recommendation (for Codex review)

**Build only the thin GitHub coordination layer and the CoLaib window. Reuse first-party mechanisms for
waking and pushing, and add optional adapters for existing tools.**

1. Core: the record protocol on GitHub, the read-only legacy adapter and the command/ack channel from
   the PoC (AD-1 … AD-9 in [agent-communication.md](agent-communication.md)).
2. Wake-ups: Claude routine API trigger (separate test routine first) and `@codex` mentions, behind the
   ledger and preconditions.
3. Optional adapters, later and only on demand:
   - Claude Code Channels for an interactive local Claude session.
   - WorkerDeck REST/webhooks for sessions hosted there.
   - Hooks for local CLI sessions.
4. Adopt WorkerDeck's ideas without the code: capability records per agent environment, and the small
   set of attention moments.
5. Don't adopt Agency, AgentMonitor, Agora, Stapler Squad or Omnara as a foundation.

What this does **not** solve, and no candidate does either: a hard stop for cloud runs, live status of
cloud runs, and Codex acknowledgements for arbitrary commands. These stay documented limitations.

## Sources

- Repositories as linked above (cloned 3 December 2026); [agora.host](https://agora.host/) (vendor page)
- Claude Code, [Push events into a running session with channels](https://code.claude.com/docs/en/channels) and [channels reference](https://code.claude.com/docs/en/channels-reference)
- Claude Code, [Automate work with scheduled tasks](https://code.claude.com/docs/en/routines)
- [MCP Agent Mail](https://github.com/Dicklesworthstone/mcp_agent_mail) LICENSE; [Omnara](https://github.com/omnara-ai/omnara) README
