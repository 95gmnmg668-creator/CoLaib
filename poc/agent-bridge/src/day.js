// The owner's daily overview, in Dutch, from facts that were read from GitHub. It never fills gaps:
// what cannot be known from GitHub is named as unknown.

const AGENT = { claude: 'Claude', codex: 'Codex' };
const SOLVED = new Set(['ci_needed', 'ci', 'ready', 'merged', 'main_ci', 'done']);
const PHASE = {
  building: 'wordt gebouwd', review_needed: 'review wordt aangevraagd', review: 'wacht op review van Codex',
  repair: 'er moet iets hersteld worden', ci_needed: 'tests worden gestart', ci: 'tests lopen', ready: 'klaar om samen te voegen',
  merged: 'samengevoegd, controle van main ontbreekt', main_ci: 'samengevoegd, main wordt getest',
};
const REASON = [
  [/^not approved yet$/, 'nog niet goedgekeurd'],
  [/^the text changed after the approval$/, 'de tekst is na je akkoord gewijzigd'],
  [/^a decision is open on the issue$/, 'er staat een vraag voor je open'],
  [/^ready to merge$/, 'klaar, wacht op jouw akkoord om samen te voegen'],
  [/^no CI ran for this change$/, 'klaar om samen te voegen; er liep geen CI voor deze wijziging'],
  [/^the same fault came back after (\d+) automatic repairs.*$/, 'dezelfde fout kwam na $1 herstelpogingen terug'],
  [/^not right after (\d+) repair rounds.*$/, 'na $1 herstelrondes nog niet goed'],
  [/^stopped (\d+) times without finishing$/, '$1 keer gestopt zonder af te ronden'],
  [/^needs (.*)$/, 'wacht op $1'],
  [/^Codex reached its usage limit$/, 'Codex zit aan zijn limiet'],
  [/^no activity.*$/, 'stilgevallen, wordt bij de volgende ronde hervat'],
  [/^paused: .*$/, 'gepauzeerd, wordt bij de volgende ronde hervat'],
  [/^the review failed$/, 'de review is mislukt'],
  [/^Codex did not start after the request$/, 'Codex is niet begonnen na het verzoek'],
  [/^the review started but did not finish$/, 'de review is begonnen maar niet afgerond'],
  [/^main is not green after the merge.*$/, 'main is niet groen na het samenvoegen'],
];

export function dutchReason(reason = '') {
  const found = REASON.find(([pattern]) => pattern.test(reason));
  return found ? reason.replace(found[0], found[1]) : reason;
}

// Titles come from issues; keep them from breaking out of the link or the line.
const link = (item) => `[${String(item.title).replace(/[\r\n]+/g, ' ').replace(/[[\]<>`]/g, '')}](${item.url})`;

const plain = (text) => String(text).replace(/\s+/g, ' ').replace(/[<>`]/g, '').trim();

// AGENTS.md: a human action says what, why, where and what happens next.
const recordText = (record) => (record.source?.url ? link({ title: record.what, url: record.source.url }) : plain(record.what));

function actionText(action) {
  const parts = [['Waarom', action.why], ['Waar', action.where], ['Daarna', action.next]]
    .filter(([, text]) => text).map(([name, text]) => `${name}: ${plain(text).replace(/\.$/, '')}`);
  return [recordText(action).replace(/\.$/, ''), ...parts].join('. ');
}

export function dayReport({ packages, cycles, plan, capacity, mergedAt, humanActions = [], blockers = [], results = [] }, { now = new Date(), hours = 24, timeZone = 'Europe/Amsterdam' } = {}) {
  const since = now.getTime() - hours * 3_600_000;
  const clock = (iso) => new Intl.DateTimeFormat('nl-NL', { timeZone, day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  // A claim proves that a session took the package, not that it is working at this moment.
  const busyText = (p) => [PHASE[p.cycle?.phase], p.holder && `opgepakt door ${AGENT[p.holder] ?? plain(p.holder)}`, p.activityAt && `laatst actief ${clock(p.activityAt)}`].filter(Boolean).join(', ');
  const recent = cycles.filter((c) => Date.parse(mergedAt.get(c.pr) ?? '') >= since);
  const packageCycles = new Set(packages.map((p) => p.cycle?.pr).filter(Boolean));
  const openCycles = cycles.filter((c) => !['done', 'merged', 'main_ci', 'closed'].includes(c.phase));
  const loose = openCycles.filter((c) => !packageCycles.has(c.pr));
  const sent = [...recent, ...openCycles].filter((c) => c.repairs > 0);
  const waiting = packages.filter((p) => ['waiting', 'paused', 'stalled', 'invalid'].includes(p.phase));
  const owner = [
    ...packages.filter((p) => p.waitingOn === 'owner').map((p) => `${link(p)}: ${dutchReason(p.reason)}`),
    ...loose.filter((c) => c.waitingOn === 'owner').map((c) => `${link(c)}: ${dutchReason(c.reason ?? 'ready to merge')}`),
    ...humanActions.map(actionText),
  ];
  const codex = capacity.codex;
  const sections = [
    ['Jij beslist', owner],
    ['Blokkades', blockers.map((b) => `${recordText(b)}${b.since ? `, sinds ${clock(b.since)}` : ''}`)],
    ['Nieuwe resultaten', results.map(recordText)],
    ['Afgerond', recent.map((c) => `${link(c)}${c.phase === 'done' ? '' : `: ${PHASE[c.phase] ?? dutchReason(c.reason)}`}`)],
    ['Onder handen', [
      ...packages.filter((p) => p.phase === 'busy').map((p) => `${link(p)}: ${busyText(p)}`),
      ...loose.filter((c) => c.waitingOn !== 'owner').map((c) => `${link(c)}: ${PHASE[c.phase] ?? dutchReason(c.reason)}`),
    ]],
    ['Wacht', waiting.map((p) => `${link(p)}: ${p.phase === 'invalid' ? 'de opdrachttekst klopt nog niet; Claude herstelt die' : dutchReason(p.reason)}${p.resetAt ? ` (tot ${clock(p.resetAt)})` : ''}`)],
    ['Klaar om te starten', packages.filter((p) => p.phase === 'ready').map((p) => link(p))],
    ['Fouten gevonden', sent.map((c) => `${link(c)}: ${c.repairs} keer teruggestuurd, ${SOLVED.has(c.phase) ? 'hersteld' : 'nog niet hersteld'}`)],
  ];
  const codexText = {
    available: () => `beschikbaar (gezien ${clock(codex.observedAt)})`,
    limited: () => `limiet bereikt op ${clock(codex.limitAt)}; ${codex.resetKnown ? 'reset' : 'nieuwe poging'} vanaf ${clock(codex.retryAt)}`,
    unknown: () => 'onbekend',
  }[codex.state]();
  const reviews = openCycles.filter((c) => ['review_needed', 'review', 'blocked'].includes(c.phase)).length;
  return [
    `**Dagoverzicht ${clock(now)}**, laatste ${hours} uur`,
    ...sections.filter(([, lines]) => lines.length).map(([title, lines]) => `**${title}**\n${lines.map((l) => `- ${l}`).join('\n')}`),
    [
      `- Openstaande reviews: ${reviews}`,
      `- Volgende pakketten: ${plan.next.map((n) => `#${n.issue}`).join(', ') || 'geen'}`,
      `- Capaciteit Codex: ${codexText}`,
      '- Capaciteit Claude: niet uit GitHub af te lezen',
      '- Kosten: niet uit GitHub af te lezen; deze route gebruikt geen API-sleutels',
    ].join('\n'),
  ].join('\n\n') + '\n';
}
