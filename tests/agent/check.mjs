// Runs every existing check once and reports what happened, including what did not run.
// Used by the test agent and by people: node tests/agent/check.mjs [--json]
import { execFileSync, spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const site = join(root, 'prototype');
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };
const TIME_LIMIT = 5 * 60 * 1000;

// Serves only the prototype, only on this computer.
export function startSite() {
  const server = createServer((request, response) => {
    let path;
    try {
      path = normalize(decodeURIComponent(new URL(request.url, 'http://localhost').pathname));
    } catch {
      path = '\0';
    }
    const file = join(site, path.endsWith(sep) ? join(path, 'index.html') : path);
    if (path.includes('\0') || !file.startsWith(site + sep) || !existsSync(file) || !statSync(file).isFile()) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(response);
  });
  return new Promise((resolve) => { server.listen(0, '127.0.0.1', () => resolve(server)); });
}

function run(command, args, { cwd = root, env = {} } = {}) {
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env: { ...process.env, ...env } });
    let output = '';
    const keep = (chunk) => { output = (output + chunk).slice(-20_000); };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    const timer = setTimeout(() => { output += '\nStopped: time limit reached.'; child.kill('SIGKILL'); }, TIME_LIMIT);
    child.on('error', (error) => { output += error.message; });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, output, seconds: Math.round((Date.now() - started) / 1000) });
    });
  });
}

// A missing browser is not a failed check, and certainly not a passed one.
export function outcome({ code, output }) {
  if (code === 0) return 'passed';
  return /Executable doesn't exist|Cannot find module '(playwright|axe-core)'/.test(output) ? 'not run' : 'failed';
}

export function render({ commit, changed, startedAt, checks }) {
  const words = { passed: 'Geslaagd', failed: 'Mislukt', 'not run': 'Niet uitgevoerd' };
  const lines = checks.map((check) => `| ${check.name} | ${words[check.outcome]} | ${check.seconds} s |`);
  const details = checks.filter((check) => check.outcome !== 'passed')
    .map((check) => `\n### ${check.name}: ${words[check.outcome]}\n\n\`\`\`\n${check.output.trim().slice(-1500)}\n\`\`\``);
  return `# Testverslag\n\nVersie \`${commit}\`${changed ? ' met niet-vastgelegde wijzigingen' : ''}, gestart ${startedAt}.\n\n`
    + `| Controle | Uitkomst | Duur |\n| --- | --- | --- |\n${lines.join('\n')}\n${details.join('\n')}\n`;
}

async function main() {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const report = {
    commit: git('rev-parse', '--short', 'HEAD'),
    changed: git('status', '--porcelain') !== '',
    startedAt: new Date().toISOString(),
    checks: [],
  };
  const server = await startSite();
  const env = { COLAIB_PROTOTYPE_URL: `http://localhost:${server.address().port}` };
  const bridge = join(root, 'poc/agent-bridge');
  const browser = join(root, 'tests/prototype');
  const bridgeTests = readdirSync(join(bridge, 'test')).filter((name) => name.endsWith('.test.js'))
    .map((name) => join('test', name));
  // A new ledger for every run: an existing one would only read back an earlier result.
  const ledger = mkdtempSync(join(tmpdir(), 'colaib-check-'));
  for (const [name, args, options] of [
    ['Agent-bridge', ['--test', ...bridgeTests], { cwd: bridge }],
    ['Offline proef', ['scripts/rehearse-offline.js', '--request-id', 'test-agent', '--ledger', ledger, '--require-success'], { cwd: bridge }],
    ['App in Chromium: bediening, toegankelijkheid, smal scherm', ['browser.cjs'], { cwd: browser, env }],
    ['App in Firefox: bediening, toegankelijkheid, smal scherm', ['firefox.cjs'], { cwd: browser, env }],
  ]) {
    const result = await run(process.execPath, args, options);
    report.checks.push({ name, outcome: outcome(result), seconds: result.seconds, output: result.output });
  }
  server.close();
  rmSync(ledger, { recursive: true, force: true });
  process.stdout.write(process.argv.includes('--json') ? `${JSON.stringify(report, null, 2)}\n` : render(report));
  // Everything that did not pass, including what did not run, needs attention.
  process.exitCode = report.checks.every((check) => check.outcome === 'passed') ? 0 : 1;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
