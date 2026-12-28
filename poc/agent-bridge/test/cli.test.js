import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { snapshot } from '../src/snapshot.js';
import { GitHub } from '../src/github.js';
import { renderRecord } from '../src/protocol.js';
import { fakeFetch, comment } from './fake-github.js';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const command = { kind: 'command', id: 'cmd-stop-1', agent: 'claude', type: 'stop', state: 'issued', issuedAt: '2026-12-01T10:00:00Z' };
const ack = { kind: 'ack', id: 'cmd-stop-1', agent: 'claude', state: 'stopped', at: '2026-12-01T10:05:00Z' };

function routes() {
  return {
    'GET /repos/example/demo/issues/1': { body: '', html_url: 'https://github.com/example/demo/issues/1', updated_at: '2026-12-01T09:00:00Z' },
    'GET /repos/example/demo/issues/1/comments?per_page=100': [
      { ...comment(1, renderRecord(command), '2026-12-01T10:00:00Z', 'colaib-bot'), author_association: 'COLLABORATOR' },
      { ...comment(2, renderRecord(ack), '2026-12-01T10:05:00Z', 'claude-bot'), author_association: 'COLLABORATOR' },
    ],
    'GET /repos/example/demo/pulls?state=open&per_page=10': [],
  };
}

test('review fix: snapshot passes the ack author mapping through, and fails closed without it', async () => {
  const withMap = await snapshot(new GitHub({ fetchImpl: fakeFetch(routes()) }), { repo: 'example/demo', statusIssue: 1, ackAuthors: { claude: ['claude-bot'] } });
  assert.equal(withMap.commands[0].status, 'stopped');
  const without = await snapshot(new GitHub({ fetchImpl: fakeFetch(routes()) }), { repo: 'example/demo', statusIssue: 1 });
  assert.notEqual(without.commands[0].status, 'stopped');
  assert.match(without.commands[0].warnings.join(' '), /no ack authors configured/);
});

test('CLI parses --ack-author agent=login and rejects malformed values', async () => {
  const { parseAckAuthors } = await import('../src/options.js');
  assert.deepEqual(parseAckAuthors(['claude=claude-bot', 'codex=codex-bot', 'claude=alt']), { claude: ['claude-bot', 'alt'], codex: ['codex-bot'] });
  assert.throws(() => parseAckAuthors(['claude']), /agent=login/);
  const bad = spawnSync(process.execPath, [cli, 'status', '--repo', 'x/y', '--issue', '1', '--ack-author', 'oops'], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /agent=login/);
});

test('a typing error in a limit is refused instead of turning the limit off', () => {
  for (const args of [['work', '--max-parallel', 'three'], ['day', '--hours', '0']]) {
    const bad = spawnSync(process.execPath, [cli, ...args, '--repo', 'x/y'], { encoding: 'utf8' });
    assert.equal(bad.status, 1);
  }
});
