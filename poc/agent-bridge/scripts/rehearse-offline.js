import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { dispatchClaude, dispatchCodex } from '../src/dispatch.js';
import { Ledger } from '../src/ledger.js';

const fixture = readFileSync(new URL('../fixtures/taken.json', import.meta.url));
const fixtureSha256 = createHash('sha256').update(fixture).digest('hex');
const options = {
  'request-id': { type: 'string' },
  ledger: { type: 'string', default: '.colaib-ledger/offline' },
  scenario: { type: 'string', default: 'success' },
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

try {
  const { values } = parseArgs({ options });
  const requestId = values['request-id'];
  if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(requestId ?? '')) {
    throw new Error('--request-id must be 1–48 lowercase letters, digits or hyphens');
  }
  if (!['success', 'no-receipt', 'timeout'].includes(values.scenario)) {
    throw new Error('--scenario must be success, no-receipt or timeout');
  }
  const ledger = new Ledger(values.ledger);
  const runs = [];
  for (const agent of ['claude', 'codex']) {
    runs.push(await rehearse(agent, requestId, values.scenario, ledger));
  }
  console.log(JSON.stringify({ mode: 'offline', requestId, fixtureSha256, runs }, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
