# Agent bridge (proof of concept)

Two-way communication between CoLaib and existing Claude/Codex routines. Research and decisions:
[docs/research/agent-communication.md](../../docs/research/agent-communication.md).

Isolated: no dependencies, dry-run by default, read-only GitHub access unless a repository is
explicitly allow-listed for writes. Secrets only from environment variables.

```sh
npm test

# Inbound: what needs attention in a repository (read-only)
GITHUB_TOKEN=... node src/cli.js snapshot --repo owner/name --status-issue 12 --owner-name Alex

# Outbound, Claude: prints the request; add --live with COLAIB_ROUTINE_TOKEN to send
node src/cli.js claude --routine trig_... --id pkg-b-1 --text "Run work package B"

# Outbound, Codex: checks head and CI, prints the comment; --live --allow-write owner/name to post
GITHUB_TOKEN=... node src/cli.js codex --repo owner/name --pr 7 --head <sha> --id review-7-1
```

Behind a proxy, Node needs `NODE_USE_ENV_PROXY=1`.
