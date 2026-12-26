import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { request } from 'node:http';
import { fileURLToPath } from 'node:url';
import { outcome, render, startSite } from './check.mjs';
import { ALLOWED } from '../../.claude/hooks/test-agent-bash.mjs';

const hook = fileURLToPath(new URL('../../.claude/hooks/test-agent-bash.mjs', import.meta.url));
const ask = (input) => spawnSync(process.execPath, [hook], { input, encoding: 'utf8' }).status;
const bash = (command) => JSON.stringify({ tool_name: 'Bash', tool_input: { command } });

test('the test agent can only run its fixed commands', () => {
  for (const command of ALLOWED) assert.equal(ask(bash(command)), 0, command);
  for (const command of [
    'git push', 'rm -rf .', 'node -e "1"', 'node tests/agent/check.mjs; git push', 'node tests/agent/check.mjs > prototype/app.js',
    'node tests/agent/check.mjs && true', ' node tests/agent/check.mjs', 'gh pr merge 1', 'git diff origin/main...HEAD --output=x', '',
  ]) assert.equal(ask(bash(command)), 2, command);
  for (const input of ['', 'not json', 'null', '{}', JSON.stringify({ tool_name: 'Write', tool_input: { command: ALLOWED[0] } })]) {
    assert.equal(ask(input), 2, input);
  }
});

test('a check that did not run is never reported as passed or failed', () => {
  assert.equal(outcome({ code: 0, output: '' }), 'passed');
  assert.equal(outcome({ code: 1, output: 'AssertionError' }), 'failed');
  assert.equal(outcome({ code: null, output: 'Stopped: time limit reached.' }), 'failed');
  assert.equal(outcome({ code: 1, output: "browserType.launch: Executable doesn't exist at /x" }), 'not run');
  const text = render({ commit: 'abc', changed: true, startedAt: 'nu', checks: [
    { name: 'A', outcome: 'passed', seconds: 1, output: 'x' }, { name: 'B', outcome: 'not run', seconds: 0, output: 'geen browser' }] });
  assert.match(text, /\| B \| Niet uitgevoerd \|/);
  assert.match(text, /niet-vastgelegde wijzigingen/);
  assert.match(text, /geen browser/);
});

test('the local site serves only the prototype', async () => {
  const server = await startSite();
  const status = (path) => new Promise((resolve, reject) => {
    request({ port: server.address().port, host: '127.0.0.1', path }, (response) => { response.resume(); resolve(response.statusCode); })
      .on('error', reject).end();
  });
  try {
    assert.equal(await status('/'), 200);
    assert.equal(await status('/app.js'), 200);
    for (const path of ['/../AGENTS.md', '/%2e%2e/AGENTS.md', '/..%2fAGENTS.md', '/%00', '/%', '/missing']) {
      assert.equal(await status(path), 404, path);
    }
  } finally {
    server.close();
  }
});
