import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claimBranch, nextClaim, writeClaim } from '../src/claims.js';

const taken = { issue: 4, agent: 'claude', session: 'one', attempt: 1, state: 'active' };
const take = (current, session) => nextClaim(current, { issue: 4, agent: 'claude', session, action: 'take' });

test('taking over counts as an attempt, except after an announced pause', () => {
  assert.equal(take(undefined, 'one').attempt, 1);
  assert.equal(take(taken, 'two').attempt, 2);
  assert.equal(take({ ...taken, state: 'paused' }, 'two').attempt, 1);
});

test('only the holder can keep or pause, and a reset time needs an offset', () => {
  const pause = (extra) => nextClaim(taken, { issue: 4, agent: 'claude', session: 'one', action: 'pause', reason: 'usage_limit', ...extra });
  assert.equal(pause({ resetAt: '2026-12-28T23:00:00+01:00' }).state, 'paused');
  assert.throws(() => pause({ resetAt: '2026-12-28T23:00:00' }), /offset/);
  assert.throws(() => pause({ session: 'two' }), /not held by this session/);
  assert.throws(() => nextClaim(undefined, { issue: 4, session: 'one', action: 'keep' }), /not held/);
});

// Real git against a local bare repository: the refusal by the server is the whole protection.
test('of two sessions exactly one gets the package, and the old holder notices a takeover', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'colaib-claims-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = {
    ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com',
  };
  const git = (...args) => execFileSync('git', args, { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const remote = join(root, 'example', 'demo.git');
  const [a, b] = [join(root, 'a'), join(root, 'b')];
  git('init', '--quiet', '--bare', '-b', 'main', remote);
  git('clone', '--quiet', remote, a);
  git('-C', a, 'commit', '--quiet', '--allow-empty', '-m', 'start');
  git('-C', a, 'push', '--quiet', 'origin', 'HEAD:main');
  git('clone', '--quiet', remote, b);
  const exec = async (_file, args) => ({ stdout: git(...args) });
  const write = (dir, current, claim) => writeClaim({ repo: 'example/demo', dir, current, claim, exec });

  const results = await Promise.all([write(a, undefined, take(undefined, 'one')), write(b, undefined, take(undefined, 'two'))]);
  assert.deepEqual(results.map((r) => r.held), [true, false]);
  const first = results[0].claim;

  const second = await write(b, first, take(first, 'two'));
  assert.equal(second.held, true);
  const late = await write(a, first, nextClaim(first, { issue: 4, agent: 'claude', session: 'one', action: 'keep' }));
  assert.equal(late.held, false);
  assert.equal(git('--git-dir', remote, 'rev-parse', claimBranch(4)), second.claim.sha);
  await assert.rejects(writeClaim({ repo: 'example/other', dir: a, claim: taken, exec }), /not a clone/);
});

test('the clone must belong to the repository, over HTTPS or SSH', async () => {
  const check = (origin) => writeClaim({
    repo: 'Example/demo', dir: '.', claim: taken,
    exec: async (_file, args) => { if (args.includes('get-url')) return { stdout: `${origin}\n` }; throw new Error('origin accepted'); },
  });
  for (const origin of ['https://github.com/example/demo.git', 'https://github.com/example/demo', 'git@github.com:example/demo.git', 'ssh://git@github.com/example/demo.git']) {
    await assert.rejects(check(origin), /origin accepted/, origin);
  }
  for (const origin of ['https://github.com/example/demo2', 'git@github.com:other/demo.git']) await assert.rejects(check(origin), /not a clone/, origin);
});
