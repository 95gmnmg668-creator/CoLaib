import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ledger } from '../src/ledger.js';

const script = fileURLToPath(new URL('../scripts/rehearse-offline.js', import.meta.url));

test('offline CLI correlates both simulated replies and persists evidence across invocations', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'colaib-offline-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = (id, scenario = 'success') => JSON.parse(execFileSync(process.execPath, [
    script, '--ledger', dir, '--request-id', id, '--scenario', scenario,
  ], { encoding: 'utf8' }));

  const first = run('happy');
  assert.equal(first.mode, 'offline');
  assert.deepEqual(first.runs.map(r => r.agent), ['claude', 'codex']);
  for (const entry of first.runs) {
    assert.equal(entry.simulatedSends, 1);
    assert.equal(entry.sent, 'confirmed');
    assert.equal(entry.receipt.requestId, 'happy');
    assert.equal(entry.receipt.controlCode, entry.result.controlCode);
    assert.equal(entry.result.fixtureSha256, first.fixtureSha256);
    assert.equal(entry.result.agent, entry.agent);
    assert.deepEqual(entry.result.counts, { Ada: 4, Bram: 4, Cleo: 2 });
  }
  assert.notEqual(first.runs[0].receipt.controlCode, first.runs[1].receipt.controlCode);
  for (const [index, entry] of run('happy').runs.entries()) {
    assert.equal(entry.duplicate, true);
    assert.equal(entry.simulatedSends, 0);
    assert.deepEqual(entry.result, first.runs[index].result);
  }

  for (const entry of run('missing', 'no-receipt').runs) {
    assert.equal(entry.sent, 'confirmed');
    assert.equal(entry.receipt, null);
    assert.deepEqual(entry.result.counts, { Ada: 4, Bram: 4, Cleo: 2 });
  }

  for (const entry of run('ambiguous', 'timeout').runs) {
    assert.equal(entry.simulatedSends, 1);
    assert.equal(entry.sent, 'unknown');
    assert.equal(entry.result, null);
  }
  for (const entry of run('ambiguous').runs) {
    assert.equal(entry.duplicate, true);
    assert.equal(entry.simulatedSends, 0);
    assert.equal(entry.sent, 'unknown');
  }

  const ledger = new Ledger(dir);
  ledger.claim('offline-claude-interrupted', { agent: 'claude' });
  const [interrupted] = run('interrupted').runs;
  assert.equal(interrupted.duplicate, true);
  assert.equal(interrupted.simulatedSends, 0);
  assert.equal(interrupted.sent, 'unknown');
});

test('Markdown report keeps missing receipt and an unknown send distinct', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'colaib-report-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const report = (id, scenario) => execFileSync(process.execPath, [
    script, '--ledger', dir, '--request-id', id, '--scenario', scenario, '--format', 'markdown',
  ], { encoding: 'utf8' });

  assert.match(report('partial', 'no-receipt'), /Claude \| Bevestigd \| Onbekend \| Gecontroleerd en correct \| 1/);
  assert.match(report('timeout', 'timeout'), /Codex \| Onbekend \| Onbekend \| Onbekend \| 1/);
  const reopened = report('timeout', 'success');
  assert.match(reopened, /Codex \| Onbekend \| Onbekend \| Onbekend \| 0/);
  assert.match(reopened, /niets opnieuw verstuurd/);
});

test('a required success fails when nothing was sent in this run or the outcome is unknown', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'colaib-offline-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const status = (id, scenario) => spawnSync(process.execPath, [
    script, '--ledger', dir, '--request-id', id, '--scenario', scenario, '--require-success',
  ]).status;
  assert.equal(status('fresh', 'success'), 0);
  assert.equal(status('fresh', 'success'), 1); // Only read back.
  assert.equal(status('missing', 'no-receipt'), 1);
  assert.equal(status('ambiguous', 'timeout'), 1);
});
