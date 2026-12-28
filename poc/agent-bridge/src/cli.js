#!/usr/bin/env node
// CoLaib agent bridge, proof of concept. Everything is dry-run unless --live is given.
//
//   node src/cli.js snapshot --repo owner/name [--status-issue N] [--owner-name Name]
//   node src/cli.js analyse --repo owner/name [--days 14] [--json]
//   node src/cli.js overview --repo owner/name [options of snapshot and cycle]   (snapshot plus running assignments)
//   node src/cli.js cycle --repo owner/name [--ci-workflow file.yml] [--merged-by gate]   (per pull request: who has to do what next)
//   node src/cli.js claude --routine trig_... --id <dispatch-id> --text "..." [--live]
//   node src/cli.js codex --repo owner/name --pr N --head <sha> --id <dispatch-id> [--live --allow-write owner/name]
//
//   node src/cli.js command --repo owner/name --issue N --agent claude --type stop [--live --allow-write owner/name]
//   node src/cli.js status  --repo owner/name --issue N --ack-author claude=<login>   (command + attention status of a test channel)
//
//   node src/cli.js codex-run --repo owner/sandbox --id <command-id> [--ref main] [--live --allow-write owner/sandbox --wait 900]
//   node src/cli.js codex-result --repo owner/sandbox --id <command-id> [--run-id N] [--snapshot]
//
// Secrets come only from the environment: GITHUB_TOKEN, COLAIB_ROUTINE_TOKEN.

import { parseArgs } from 'node:util';
import { GitHub } from './github.js';
import { Ledger } from './ledger.js';
import { overview } from './overview.js';
import { snapshot } from './snapshot.js';
import { ALL_CHECKS, readCycles } from './cycle.js';
import { analyse, renderAnalysis } from './analyse.js';
import { dispatchClaude, dispatchCodex } from './dispatch.js';
import { GitHubChannel } from './github-channel.js';
import { issueCommand } from './commands.js';
import { snapshotFromCodexRun, snapshotFromRecords } from './view.js';
import { parseAckAuthors } from './options.js';
import { dispatchRun, readRunResult, FINAL_STATES } from './workflow-run.js';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    repo: { type: 'string' },
    'status-issue': { type: 'string' },
    'owner-name': { type: 'string', multiple: true, default: ['owner'] },
    'ack-author': { type: 'string', multiple: true, default: [] },
    days: { type: 'string', default: '14' },
    'ci-workflow': { type: 'string', default: ALL_CHECKS },
    'merged-by': { type: 'string', default: 'owner' },
    json: { type: 'boolean', default: false },
    routine: { type: 'string' },
    id: { type: 'string' },
    text: { type: 'string' },
    pr: { type: 'string' },
    issue: { type: 'string' },
    agent: { type: 'string' },
    type: { type: 'string' },
    answers: { type: 'string' },
    package: { type: 'string' },
    deadline: { type: 'string' },
    timezone: { type: 'string' },
    ref: { type: 'string', default: 'main' },
    'run-id': { type: 'string' },
    snapshot: { type: 'boolean', default: false },
    wait: { type: 'string' },
    head: { type: 'string' },
    note: { type: 'string' },
    live: { type: 'boolean', default: false },
    'allow-write': { type: 'string', multiple: true, default: [] },
    ledger: { type: 'string', default: '.colaib-ledger' },
  },
});

const command = positionals[0];

const print = (value) => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);

try {
  // Validate options before any network call.
  const ackAuthors = parseAckAuthors(values['ack-author']);
  if (command === 'snapshot' || command === 'overview') {
    const github = new GitHub({ token: process.env.GITHUB_TOKEN });
    const read = command === 'overview' ? overview : snapshot;
    print(await read(github, {
      repo: values.repo, statusIssue: values['status-issue'], ownerNames: values['owner-name'], ackAuthors,
      ciWorkflow: values['ci-workflow'], mergedBy: values['merged-by'],
    }));
  } else if (command === 'analyse') {
    const github = new GitHub({ token: process.env.GITHUB_TOKEN });
    const report = await analyse(github, { repo: values.repo, days: Number(values.days) });
    if (values.json) print(report);
    else process.stdout.write(renderAnalysis(report));
  } else if (command === 'cycle') {
    const github = new GitHub({ token: process.env.GITHUB_TOKEN });
    print(await readCycles(github, { repo: values.repo, ciWorkflow: values['ci-workflow'], mergedBy: values['merged-by'] }));
  } else if (command === 'claude') {
    print(
      await dispatchClaude({
        routineId: values.routine,
        token: process.env.COLAIB_ROUTINE_TOKEN,
        text: values.text,
        dispatchId: values.id,
        ledger: new Ledger(values.ledger),
        dryRun: !values.live,
      }),
    );
  } else if (command === 'codex') {
    const allow = values['allow-write'];
    const github = new GitHub({ token: process.env.GITHUB_TOKEN, allowWrite: values.live && allow.length > 0, writeAllowlist: allow });
    print(
      await dispatchCodex({
        github,
        repo: values.repo,
        pr: Number(values.pr),
        expectedHeadSha: values.head,
        note: values.note ?? '',
        dispatchId: values.id,
        ledger: new Ledger(values.ledger),
        dryRun: !values.live,
      }),
    );
  } else if (command === 'command') {
    const allow = values['allow-write'];
    const github = new GitHub({ token: process.env.GITHUB_TOKEN, allowWrite: values.live && allow.length > 0, writeAllowlist: allow });
    const fields = Object.fromEntries(['answers', 'text', 'package', 'deadline', 'timezone'].filter((k) => values[k] !== undefined).map((k) => [k, values[k]]));
    const { record, text } = issueCommand({ agent: values.agent, type: values.type, ...fields });
    if (!values.live) print({ dryRun: true, record, body: text });
    else print({ record, comment: (await new GitHubChannel(github, values.repo, Number(values.issue)).post(text)).html_url });
  } else if (command === 'status') {
    const github = new GitHub({ token: process.env.GITHUB_TOKEN });
    print(snapshotFromRecords(await new GitHubChannel(github, values.repo, Number(values.issue)).records(), { ackAuthors }));
  } else if (command === 'codex-run') {
    // One CoLaib command -> at most one Codex workflow run; optionally wait and read it back.
    const allow = values['allow-write'];
    const github = new GitHub({ token: process.env.GITHUB_TOKEN, allowWrite: values.live && allow.length > 0, writeAllowlist: allow });
    const ledger = new Ledger(values.ledger);
    const dispatched = await dispatchRun({ github, repo: values.repo, ref: values.ref, dispatchId: values.id, ledger, dryRun: !values.live });
    const out = { dispatch: dispatched };
    const waitSeconds = Number(values.wait ?? 0);
    if (!dispatched.dryRun && waitSeconds > 0) {
      const runId = dispatched.entry?.runId ?? dispatched.runs?.[0]?.id;
      const deadline = Date.now() + waitSeconds * 1000;
      let result;
      do {
        result = await readRunResult({ github, repo: values.repo, dispatchId: values.id, runId });
        if (FINAL_STATES.has(result.state)) break;
        await new Promise((r) => setTimeout(r, 15000));
      } while (Date.now() < deadline);
      ledger.recordResult(values.id, result);
      out.result = result;
    }
    print(out);
  } else if (command === 'codex-result') {
    const github = new GitHub({ token: process.env.GITHUB_TOKEN });
    const ledger = new Ledger(values.ledger);
    const runId = values['run-id'] ?? ledger.get(values.id)?.runId ?? undefined;
    const result = await readRunResult({ github, repo: values.repo, dispatchId: values.id, runId });
    ledger.recordResult(values.id, result);
    print(values.snapshot ? snapshotFromCodexRun(values.repo, result) : result);
  } else {
    process.stderr.write('usage: cli.js snapshot|overview|analyse|cycle|claude|codex|codex-run|codex-result|command|status [options] (see header of src/cli.js)\n');
    process.exitCode = 2;
  }
} catch (error) {
  process.stderr.write(`error: ${error.message}\n`);
  process.exitCode = 1;
}
