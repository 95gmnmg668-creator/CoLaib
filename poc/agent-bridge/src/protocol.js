// CoLaib reporting protocol v1 (proof of concept).
//
// A record is embedded in any GitHub comment, issue or PR body as an HTML comment:
//   <!-- colaib:v1 {"kind":"human_action", ...} -->
// HTML comments are invisible in rendered GitHub Markdown, so agents can add records to the
// comments they already write without changing what humans read.
//
// Four independent record kinds (docs/PRODUCT.md, attention model):
//   human_action  open -> resolved          (needs personal intervention)
//   result        new -> acknowledged       (completed deliverable)
//   blocker       open -> resolved          (may or may not need a human)
//   execution     requested -> accepted -> running -> completed | failed | cancelled | unknown
// Execution state is a separate dimension and never implies a human action, result or blocker.
//
// Two record kinds carry commands from a person (through CoLaib) to an agent:
//   command       issued | withdrawn      type: answer | stop | start | resume | deadline
//   ack           received | done | stopped | rejected   (written by the target agent)
// An ack's id is the command id; the latest ack state wins.

export const MARKER = 'colaib:v1';

export const STATES = Object.freeze({
  human_action: ['open', 'resolved'],
  result: ['new', 'acknowledged'],
  blocker: ['open', 'resolved'],
  execution: ['requested', 'accepted', 'running', 'completed', 'failed', 'cancelled', 'unknown'],
  command: ['issued', 'withdrawn'],
  ack: ['received', 'done', 'stopped', 'rejected'],
});

// How a person can answer a human action. Without `response`, CoLaib only links to the source.
//   approve    one proposal: approve or send back with an explanation
//   choose     2 to 4 short options: choose one or send back with an explanation
//   elsewhere  the person does something outside CoLaib
export const RESPONSE_TYPES = Object.freeze(['approve', 'choose', 'elsewhere']);
export const ANSWER_DECISIONS = Object.freeze(['approve', 'choose', 'decline']);
const OPTION_LIMITS = Object.freeze({ min: 2, max: 4, labelLength: 80 });

export const COMMAND_TYPES = Object.freeze(['answer', 'stop', 'start', 'resume', 'deadline']);

const REQUIRED = Object.freeze({
  // AGENTS.md: every human action states what, why, where and what happens next.
  human_action: ['id', 'what', 'why', 'where', 'next'],
  result: ['id', 'what'],
  blocker: ['id', 'what'],
  execution: ['id', 'agent'],
  command: ['id', 'agent', 'type', 'issuedAt'],
  ack: ['id', 'agent'],
});

// ISO 8601 with an explicit offset or Z. A local time without offset is ambiguous and rejected.
const ZONED_TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

function isZonedTime(value) {
  if (typeof value !== 'string' || !ZONED_TIME_RE.test(value) || !Number.isFinite(Date.parse(value))) {
    return false;
  }
  const date = value.slice(0, 10);
  // Date.parse can roll a day that does not exist into the next month.
  return new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date;
}

export function isValidTimeZone(zone) {
  if (typeof zone !== 'string' || !zone.includes('/')) return zone === 'UTC';
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

const isText = (value) => typeof value === 'string' && value.trim() !== '';

function responseErrors(response) {
  if (!response || typeof response !== 'object' || !RESPONSE_TYPES.includes(response.type)) {
    return [`human_action.response.type must be one of ${RESPONSE_TYPES.join('|')}`];
  }
  const { type, options } = response;
  if (type !== 'choose') return options === undefined ? [] : ['only response type choose has options'];
  const { min, max, labelLength } = OPTION_LIMITS;
  if (!Array.isArray(options) || options.length < min || options.length > max) {
    return [`choose needs ${min} to ${max} options`];
  }
  const errors = [];
  if (!options.every((o) => isText(o?.id) && isText(o.label) && o.label.length <= labelLength
    && (o.advice === undefined || isText(o.advice)))) {
    errors.push(`every option needs an id and a label of at most ${labelLength} characters; advice is optional text`);
  } else if (new Set(options.map((o) => o.id)).size !== options.length) {
    errors.push('option ids must be unique');
  }
  return errors;
}

function decisionErrors({ decision, option, text }) {
  if (!ANSWER_DECISIONS.includes(decision)) return [`answer.decision must be one of ${ANSWER_DECISIONS.join('|')}`];
  if (decision === 'choose' && !isText(option)) return ['answer.decision choose needs an option id'];
  if (decision !== 'choose' && option !== undefined) return ['only answer.decision choose has an option'];
  // Without an explanation the agent would have to guess what must change.
  if (decision === 'decline' && !isText(text)) return ['answer.decision decline needs an explanation in text'];
  return [];
}

function commandErrors(record) {
  const errors = [];
  if (!COMMAND_TYPES.includes(record.type)) errors.push(`command.type must be one of ${COMMAND_TYPES.join('|')}`);
  if (!isZonedTime(record.issuedAt)) errors.push('command.issuedAt must be a valid ISO 8601 date and time with an explicit offset');
  if (record.expiresAt !== undefined && !isZonedTime(record.expiresAt)) errors.push('command.expiresAt must be a valid ISO 8601 date and time with an explicit offset');
  if (record.type === 'answer' && (!record.answers || typeof record.text !== 'string')) {
    errors.push('answer needs answers (human action id) and text');
  }
  if (record.type === 'answer' && record.decision !== undefined) errors.push(...decisionErrors(record));
  if (record.type === 'start' && !record.package) errors.push('start needs package');
  if (record.type === 'deadline') {
    if (!isZonedTime(record.deadline)) errors.push('command.deadline must be a valid ISO 8601 date and time with an explicit offset');
    if (!isValidTimeZone(record.timezone)) errors.push('deadline needs a valid IANA timezone (e.g. Europe/Amsterdam)');
  }
  return errors;
}

const RECORD_RE = /<!--\s*colaib:v1\s+(\{[\s\S]*?\})\s*-->/g;

export function validateRecord(record) {
  const errors = [];
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return ['record must be an object'];
  }
  if (typeof record.kind !== 'string') return ['kind must be a string'];
  if (!Object.hasOwn(STATES, record.kind)) return [`unknown kind: ${record.kind}`];
  const states = STATES[record.kind];
  for (const field of REQUIRED[record.kind]) {
    if (typeof record[field] !== 'string' || record[field].trim() === '') {
      errors.push(`${record.kind}.${field} is required`);
    }
  }
  if (!states.includes(record.state)) {
    errors.push(`${record.kind}.state must be one of ${states.join('|')}`);
  }
  if (record.kind === 'command') errors.push(...commandErrors(record));
  if (record.kind === 'human_action' && record.response !== undefined) errors.push(...responseErrors(record.response));
  if (record.kind === 'blocker' && record.since !== undefined && !isZonedTime(record.since)) {
    errors.push('blocker.since must be a valid ISO 8601 date and time with an explicit offset');
  }
  if (record.related !== undefined && !Array.isArray(record.related)) {
    errors.push('related must be an array of record ids');
  }
  return errors;
}

// Returns { records, invalid }. Invalid markers are reported, never silently dropped.
export function parseRecords(text, source = {}) {
  const records = [];
  const invalid = [];
  if (typeof text !== 'string') return { records, invalid };
  for (const match of text.matchAll(RECORD_RE)) {
    let record;
    try {
      record = JSON.parse(match[1]);
    } catch (error) {
      invalid.push({ raw: match[1].slice(0, 200), errors: [`invalid JSON: ${error.message}`], source });
      continue;
    }
    const errors = validateRecord(record);
    if (errors.length) invalid.push({ raw: match[1].slice(0, 200), errors, source });
    else records.push({ ...record, source });
  }
  return { records, invalid };
}

export function renderRecord(record) {
  const errors = validateRecord(record);
  if (errors.length) throw new Error(`invalid record: ${errors.join('; ')}`);
  // "--" cannot appear inside an HTML comment; escape it inside JSON strings.
  const json = JSON.stringify(record).replaceAll('--', '-\\u002d');
  return `<!-- ${MARKER} ${json} -->`;
}

// Folds records by id: the most recently updated source wins. Records are independent; a later
// "resolved" closes an earlier "open" with the same id, it does not touch other kinds.
export function foldRecords(records) {
  const byId = new Map();
  for (const record of records) {
    const key = `${record.kind}:${record.id}`;
    const previous = byId.get(key);
    const at = Date.parse(record.source?.updatedAt ?? '') || 0;
    const previousAt = Date.parse(previous?.source?.updatedAt ?? '') || 0;
    if (!previous || at >= previousAt) byId.set(key, record);
  }
  return [...byId.values()];
}
