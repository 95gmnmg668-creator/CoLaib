import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { dispatchClaude, dispatchCodex } from '../src/dispatch.js';
import { Ledger } from '../src/ledger.js';

const fixture = readFileSync(new URL('../fixtures/taken.json', import.meta.url));
const fixtureSha256 = createHash('sha256').update(fixture).digest('hex');
// The expected tally is fixed independently of the simulated agents' counting loop.
const expectedCounts = { Ada: 4, Bram: 4, Cleo: 2 };
const options = {
  'request-id': { type: 'string' },
  ledger: { type: 'string', default: '.colaib-ledger/offline' },
  scenario: { type: 'string', default: 'success' },
  format: { type: 'string', default: 'json' },
  // For automated checks: fail unless this run itself sent every request and got the right result.
  'require-success': { type: 'boolean', default: false },
};

async function rehearse(agent, requestId, scenario, ledger) {
  const request = { requestId, controlCode: randomUUID(), fixtureSha256 };
  const dispatchId = `offline-${agent}-${requestId}`;
  const task = `Tel per eigenaar de open taken in fixtures/taken.json. ${JSON.stringify(request)}`;
  let simulatedSends = 0;
  let received;
  let result;

  function deliver() {
    simulatedSends += 1;
    if (scenario === 'timeout') throw new Error('Simulated transport timeout');
    if (scenario !== 'no-receipt') received = { agent, ...request };
    const counts = {};
    for (const { owner, status } of JSON.parse(fixture)) {
      if (status === 'open') counts[owner] = (counts[owner] ?? 0) + 1;
    }
    result = { agent, ...request, counts };
  }

  const dispatch = agent === 'claude'
    ? await dispatchClaude({
      routineId: 'trig_Offline', token: 'offline-fixture', text: task, dispatchId, ledger, dryRun: false,
      fetchImpl: async () => {
        deliver();
        return new Response(JSON.stringify({ claude_code_session_id: 'offline-session' }));
      },
    })
    : await dispatchCodex({
      repo: 'example/offline', pr: 1, expectedHeadSha: fixtureSha256.slice(0, 40),
      note: task, dispatchId, ledger, dryRun: false,
      github: {
        assertWritable() {},
        async get(path) {
          return path.includes('/check-runs')
            ? { data: { total_count: 1, check_runs: [{ name: 'offline', status: 'completed', conclusion: 'success' }] } }
            : { data: { state: 'open', head: { sha: fixtureSha256.slice(0, 40) } } };
        },
        async post() {
          deliver();
          return { id: 1 };
        },
      },
    });

  // Preserve the original evidence on disk so reopening the rehearsal does not fabricate a new receipt.
  if (!dispatch.duplicate && result) ledger.update(dispatchId, { received, result });
  const entry = ledger.get(dispatchId);
  return {
    agent, dispatchId, duplicate: Boolean(dispatch.duplicate), simulatedSends,
    sent: ['accepted', 'requested'].includes(entry.state) && entry.result ? 'confirmed' : 'unknown',
    receipt: entry.received ?? null,
    result: entry.result ?? null,
  };
}

function isCorrect(run, requestId) {
  return isDeepStrictEqual(run.result?.counts, expectedCounts) && run.result.agent === run.agent
    && run.result.requestId === requestId && run.result.fixtureSha256 === fixtureSha256;
}

function renderReport({ requestId, fixtureSha256, runs }) {
  const expected = Object.entries(expectedCounts).map(([owner, count]) => `${owner} ${count}`).join(', ');
  const lines = [
    '# CoLaib · offline proefverslag',
    '',
    'Deze gegevens komen uit gesimuleerde agentruns.',
    '',
    `- Verzoek: \`${requestId}\``,
    `- Fixture SHA-256: \`${fixtureSha256}\``,
    `- Verwachte open taken: ${expected}.`,
    '',
    '| Agent | Verzending | Ontvangst | Resultaat | Nieuwe verzendpogingen |',
    '| --- | --- | --- | --- | ---: |',
  ];
  for (const run of runs) {
    const agent = run.agent === 'claude' ? 'Claude' : 'Codex';
    const sent = run.sent === 'confirmed' ? 'Bevestigd' : 'Onbekend';
    const receipt = run.receipt ? 'Bevestigd' : 'Onbekend';
    let result = 'Onbekend';
    if (run.result) result = isCorrect(run, requestId) ? 'Gecontroleerd en correct' : 'Wijkt af';
    lines.push(`| ${agent} | ${sent} | ${receipt} | ${result} | ${run.simulatedSends} |`);
  }
  if (runs.some(run => run.duplicate)) {
    lines.push('', 'Bestaand verzoek teruggelezen. Voor dezelfde agent en hetzelfde verzoek-ID is niets opnieuw verstuurd.');
  }
  return lines.join('\n');
}

try {
  const { values } = parseArgs({ options });
  const requestId = values['request-id'];
  if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(requestId ?? '')) {
    throw new Error('--request-id must be 1–48 lowercase letters, digits or hyphens');
  }
  if (!['success', 'no-receipt', 'timeout'].includes(values.scenario)) {
    throw new Error('--scenario must be success, no-receipt or timeout');
  }
  if (!['json', 'markdown'].includes(values.format)) {
    throw new Error('--format must be json or markdown');
  }
  const ledger = new Ledger(values.ledger);
  const runs = [];
  for (const agent of ['claude', 'codex']) {
    runs.push(await rehearse(agent, requestId, values.scenario, ledger));
  }
  const report = { mode: 'offline', requestId, fixtureSha256, runs };
  console.log(values.format === 'markdown' ? renderReport(report) : JSON.stringify(report, null, 2));
  if (values['require-success']
    && !runs.every((run) => run.simulatedSends === 1 && run.sent === 'confirmed' && run.receipt && isCorrect(run, requestId))) {
    console.error('The rehearsal did not send every request in this run, or a result is missing or wrong.');
    process.exitCode = 1;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
