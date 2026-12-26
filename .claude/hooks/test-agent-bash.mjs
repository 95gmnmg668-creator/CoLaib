// Lets the test agent run only the commands below. Anything else is blocked, because Bash could
// otherwise still change files, push or reach other systems (exit code 2 blocks the call).
import { fileURLToPath } from 'node:url';

export const ALLOWED = Object.freeze([
  'npm ci --prefix tests/prototype', // Pinned versions only; a new worktree has no dependencies yet.
  'node tests/agent/check.mjs',
  'node tests/agent/check.mjs --json',
  'git status --short',
  'git log --oneline -20',
  'git show --stat HEAD',
  'git diff origin/main...HEAD',
]);

export function isAllowed(input) {
  return input?.tool_name === 'Bash' && ALLOWED.includes(input.tool_input?.command);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  let input = null;
  try {
    input = JSON.parse(text);
  } catch {
    // Unreadable input is blocked below.
  }
  if (!isAllowed(input)) {
    process.stderr.write(`Blocked. The test agent may only run:\n${ALLOWED.join('\n')}\n`);
    process.exitCode = 2;
  }
}
