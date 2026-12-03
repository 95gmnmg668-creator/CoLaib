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

export const MARKER = 'colaib:v1';

export const STATES = Object.freeze({
  human_action: ['open', 'resolved'],
  result: ['new', 'acknowledged'],
  blocker: ['open', 'resolved'],
  execution: ['requested', 'accepted', 'running', 'completed', 'failed', 'cancelled', 'unknown'],
});

const REQUIRED = Object.freeze({
  // AGENTS.md: every human action states what, why, where and what happens next.
  human_action: ['id', 'what', 'why', 'where', 'next'],
  result: ['id', 'what'],
  blocker: ['id', 'what'],
  execution: ['id', 'agent'],
});

const RECORD_RE = /<!--\s*colaib:v1\s+(\{[\s\S]*?\})\s*-->/g;

export function validateRecord(record) {
  const errors = [];
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return ['record must be an object'];
  }
  const states = STATES[record.kind];
  if (!states) return [`unknown kind: ${String(record.kind)}`];
  for (const field of REQUIRED[record.kind]) {
    if (typeof record[field] !== 'string' || record[field].trim() === '') {
      errors.push(`${record.kind}.${field} is required`);
    }
  }
  if (!states.includes(record.state)) {
    errors.push(`${record.kind}.state must be one of ${states.join('|')}`);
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
