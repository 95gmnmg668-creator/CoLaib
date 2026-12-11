// --ack-author claude=claude-bot (repeatable): logins whose acks count as that agent's evidence.
// Without it, every ack is ignored and reported (fail closed).
export function parseAckAuthors(pairs) {
  const map = {};
  for (const pair of pairs) {
    const [agent, login] = pair.split('=');
    if (!agent || !login) throw new Error(`--ack-author expects agent=login, got "${pair}"`);
    (map[agent] ??= []).push(login);
  }
  return map;
}
