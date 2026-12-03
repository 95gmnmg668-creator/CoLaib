# Agent bridge (proof of concept)

Two-way communication between CoLaib and existing Claude/Codex routines. Research and decisions:
[docs/research/agent-communication.md](../../docs/research/agent-communication.md).

Isolated: no dependencies, dry-run by default, read-only GitHub access unless a repository is
explicitly allow-listed for writes. Secrets only from environment variables.

```sh
npm test

# Inbound: what needs attention in a repository (read-only)
GITHUB_TOKEN=... node src/cli.js snapshot --repo owner/name --status-issue 12 --owner-name Alex --ack-author claude=claude-bot

# Outbound, Claude: prints the request; add --live with COLAIB_ROUTINE_TOKEN to send
node src/cli.js claude --routine trig_... --id pkg-b-1 --text "Run work package B"

# Outbound, Codex: checks head and CI, prints the comment; --live --allow-write owner/name to post
GITHUB_TOKEN=... node src/cli.js codex --repo owner/name --pr 7 --head <sha> --id review-7-1
```

Behind a proxy, Node needs `NODE_USE_ENV_PROXY=1`.

Command channel (answer, stop, start, resume, deadline) and acknowledgements:
`src/commands.js` (CoLaib side), `src/inbox.js` (agent side, called at each checkpoint).

```sh
node scripts/demo-e2e.js        # simulated end-to-end exchange, synthetic data
node src/cli.js command --agent claude --type deadline \
  --deadline 2026-12-04T18:00:00+01:00 --timezone Europe/Amsterdam   # dry-run
node src/cli.js status --repo owner/name --issue N --ack-author claude=claude-bot   # read a test channel
```
