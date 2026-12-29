'use strict';

const dashboard = document.querySelector('#cockpit');
const home = dashboard.parentElement;
const floatHome = document.querySelector('#float-home');
const floatButton = dashboard.querySelector('#float');
const densityButton = dashboard.querySelector('#density');
const windowStatus = dashboard.querySelector('#float-status');
const attentionTitle = dashboard.querySelector('#attention-title');
const attentionEmpty = dashboard.querySelector('#attention-empty');

/* Overview: filters, attention and projects */

const filters = dashboard.querySelector('.status-filters');
const filterButtons = [...filters.querySelectorAll('button')];
const filterFeedback = dashboard.querySelector('#filter-feedback');
// Projects that wait for the owner, or have nothing open, are always visible.
const selectedStatuses = new Set(['decision', 'idle']);

function renderFilters() {
  for (const button of filterButtons) {
    button.setAttribute('aria-pressed', String(selectedStatuses.has(button.dataset.filter)));
  }
  let visible = 0;
  for (const project of dashboard.querySelectorAll('.project')) {
    project.hidden = !selectedStatuses.has(project.dataset.status);
    if (!project.hidden && !project.parentElement.hidden) visible += 1;
  }
  filterFeedback.textContent = visible === 1 ? '1 project zichtbaar.' : visible + ' projecten zichtbaar.';
}

function renderAttentionEmpty() {
  attentionEmpty.hidden = [...dashboard.querySelectorAll('.notice')]
    .some(notice => !notice.hidden && !notice.parentElement.hidden);
}

for (const button of filterButtons) {
  button.addEventListener('click', () => {
    const status = button.dataset.filter;
    if (!selectedStatuses.delete(status)) selectedStatuses.add(status);
    renderFilters();
  });
}

// Handled in script: a fragment link would leave the page inside the floating window.
dashboard.addEventListener('click', event => {
  const link = event.target.closest('.project-link');
  if (!link) return;
  event.preventDefault();
  const project = dashboard.querySelector(link.getAttribute('href'));
  selectedStatuses.add(project.dataset.status);
  renderFilters();
  dashboard.querySelector('.project.is-target')?.classList.remove('is-target');
  project.classList.add('is-target');
  project.scrollIntoView({ block: 'nearest' });
  project.querySelector('summary').focus({ preventScroll: true });
});

// Only a confirmed duration counts, never the time that passed after the last observation.
const longBlockMinutes = 30;
for (const link of dashboard.querySelectorAll('.notice[data-kind="blocker"] .project-link')) {
  const project = dashboard.querySelector(link.getAttribute('href'));
  link.closest('.notice').classList.toggle('long-block',
    project.dataset.status === 'blocked' && Number(project.dataset.confirmedBlockedMinutes) > longBlockMinutes);
}

const pauseControl = dashboard.querySelector('.pause-pulse input');
function updatePulseTooltip() {
  pauseControl.closest('label').title = pauseControl.checked ? 'Puls hervatten' : 'Puls pauzeren';
}
pauseControl.addEventListener('change', updatePulseTooltip);
window.addEventListener('pageshow', updatePulseTooltip);

densityButton.addEventListener('click', () => {
  const compact = dashboard.classList.toggle('is-compact');
  densityButton.setAttribute('aria-pressed', String(compact));
  densityButton.title = compact ? 'Ruimer weergeven' : 'Extra compact weergeven';
});

for (const button of dashboard.querySelectorAll('[data-acknowledge]')) {
  const project = button.closest('.project');
  button.addEventListener('click', () => {
    if (button.getAttribute('aria-disabled') === 'true') return;
    for (const result of project.querySelectorAll('[data-result="new"]')) {
      result.dataset.result = 'seen';
      result.querySelector('strong').textContent = 'Gezien';
    }
    const signal = project.querySelector('.new-result');
    if (signal) signal.hidden = true;
    project.querySelector('[data-acknowledge-status]').textContent = 'Gezien; geen goedkeuring gegeven.';
    button.setAttribute('aria-disabled', 'true');
  });
}

/* Simulated Go. No agent is started; every agent status after Go says so. */

const atlas = dashboard.querySelector('#atlas');
const atlasSymbol = atlas.querySelector('.symbol');
const offlineStatus = dashboard.querySelector('#offline-status');
const offlineLastSignal = dashboard.querySelector('#offline-last-signal');
const offlineSignalTime = offlineLastSignal.querySelector('time');
const offlineScenario = new URLSearchParams(window.location.search).get('offline-signaal');
// The fixture uses seconds so that a tester can observe each state in one short pass.
const offlineSignalTimeout = 12000;

const atlasQueueButton = dashboard.querySelector('[data-queue-project="atlas"]');
let offlineDispatchPending = false;
let offlineDispatchTimer;

for (const button of dashboard.querySelectorAll('[data-queue-project]')) {
  const project = button.closest('.project');
  const name = project.querySelector('h3').textContent;
  const message = project.querySelector('[data-queue-status]');

  button.addEventListener('click', () => {
    const paused = button.toggleAttribute('data-paused');
    button.textContent = paused ? 'Wachtrij hervatten' : 'Wachtrij pauzeren';
    button.setAttribute('aria-label', button.textContent + ' van ' + name);
    message.textContent = paused ? 'Wachtrij gepauzeerd (gesimuleerd)' : 'Wachtrij hervat (gesimuleerd)';

    if (button === atlasQueueButton && offlineDispatchPending) scheduleSimulatedDispatch();
  });
}

function setAtlasStatus(text, symbol, status = 'running') {
  offlineStatus.textContent = text;
  atlasSymbol.textContent = symbol;
  atlasSymbol.classList.toggle('action-symbol', status === 'decision');
  atlasSymbol.classList.toggle('blocker-symbol', status === 'blocked');
  atlas.dataset.status = status;
}

function recordSimulatedStart() {
  const receivedAt = new Date();
  offlineSignalTime.dateTime = receivedAt.toISOString();
  offlineSignalTime.textContent = receivedAt.toLocaleTimeString('nl-NL');
  offlineLastSignal.hidden = false;
  setAtlasStatus('Codex werkt de indeling uit (gesimuleerd)', '▶');
  window.setTimeout(() => {
    setAtlasStatus('Actuele status onbekend (gesimuleerd signaal verouderd)', '?');
  }, offlineSignalTimeout);
}

function showSimulatedAgentSignal() {
  if (offlineScenario !== 'limiet' && offlineScenario !== 'limiet-met-hersteltijd') {
    recordSimulatedStart();
    return;
  }

  const notice = dashboard.querySelector('#offline-limit');
  if (offlineScenario === 'limiet-met-hersteltijd') {
    const recovery = notice.querySelector('#offline-recovery');
    const time = recovery.querySelector('time');
    const recoveryAt = new Date(Date.now() + 15 * 60 * 1000);
    time.dateTime = recoveryAt.toISOString();
    time.textContent = recoveryAt.toLocaleTimeString('nl-NL');
    recovery.hidden = false;
  }
  notice.hidden = false;
  setAtlasStatus('Uitwerken van het zoekscherm wacht op Codex · Gebruikslimiet bereikt (gesimuleerd)', 'Ⅱ', 'blocked');
  selectedStatuses.add('blocked');
  renderFilters();
  renderAttentionEmpty();
}

function scheduleSimulatedDispatch() {
  window.clearTimeout(offlineDispatchTimer);
  if (atlasQueueButton.hasAttribute('data-paused')) {
    setAtlasStatus('Taak wacht in gepauzeerde wachtrij (gesimuleerd)', '○');
    return;
  }
  setAtlasStatus('Wacht op bevestiging (gesimuleerd)', '○');
  offlineDispatchTimer = window.setTimeout(() => {
    offlineDispatchPending = false;
    if (offlineScenario === 'uitblijft') {
      window.setTimeout(() => {
        setAtlasStatus('Actuele status onbekend (geen gesimuleerd signaal ontvangen)', '?');
      }, offlineSignalTimeout);
    } else {
      window.setTimeout(showSimulatedAgentSignal, 1800);
    }
  }, 1200);
}

/* Answering an action: approve, choose or send back. The answer leaves after the countdown,
   so that it can still be undone. */

const attentionList = dashboard.querySelector('#example-attention');
const pendingDecision = atlas.querySelector('#atlas-pending-decision');
let questionCount = 0;

function createButton(label, className) {
  const button = createElement('button', className, label);
  button.type = 'button';
  return button;
}

// Calls onSend when the time is up. Keyboard focus on `undo` or an open picture holds the countdown.
function startCountdown(row, undo, onSend) {
  row.classList.add('notice-resolved');
  let remaining = Number(window.getComputedStyle(row).getPropertyValue('--dismiss-delay'));
  let last = Date.now();
  const timer = window.setInterval(() => {
    const now = Date.now();
    const held = previewDialog.open || undo.ownerDocument.activeElement === undo;
    row.classList.toggle('is-held', held);
    if (!held) remaining -= now - last;
    last = now;
    if (remaining > 0) return;
    stop();
    onSend();
  }, 100);
  function stop() {
    window.clearInterval(timer);
    row.classList.remove('is-held');
  }
  return () => {
    stop();
    row.classList.remove('notice-resolved');
  };
}

async function removeSettled(row) {
  if (row.contains(row.ownerDocument.activeElement)) attentionTitle.focus({ preventScroll: true });
  row.style.setProperty('--resolved-height', row.getBoundingClientRect().height + 'px');
  row.classList.add('notice-dismissing');
  await Promise.allSettled(row.getAnimations().map(animation => animation.finished));
  row.remove();
  renderAttentionEmpty();
  atlas.classList.add('status-updated');
}

function createPreview({ src, alt }) {
  const image = createElement('img', 'preview');
  image.src = src;
  image.alt = alt;
  image.width = 320;
  image.height = 200;
  return image;
}

// Pictures open in an overlay, so the overview behind it does not move.
const previewDialog = dashboard.querySelector('#preview-dialog');

function openPreviews(title, pictures) {
  previewDialog.querySelector('#preview-title').textContent = title;
  previewDialog.querySelector('#preview-pictures').replaceChildren(...pictures.map(({ label, preview }) =>
    createElement('figure', '', ...(label ? [createElement('figcaption', '', label)] : []), createPreview(preview))));
  previewDialog.showModal();
}

previewDialog.querySelector('#preview-close').addEventListener('click', () => previewDialog.close());
// Only the backdrop reports the dialog itself as the clicked element.
previewDialog.addEventListener('click', event => {
  if (event.target === previewDialog) previewDialog.close();
});

// question: { kind, title, next, preview?, options? }. A preview shows what the decision is about. onAnswer receives { decision, option, text } once it is sent.
function askOwner(question, onAnswer) {
  const id = 'question-' + (questionCount += 1);
  atlas.classList.remove('status-updated');
  const symbol = createSymbol('!');
  const kind = createElement('p', 'kind', 'Atlas · ' + question.kind);
  const title = createElement('h3', '', question.title);
  title.id = id + '-title';
  const next = createElement('p', 'detail next-step', question.next);
  next.id = id + '-next';
  const go = createButton('Go', 'continue-action');
  go.setAttribute('aria-describedby', next.id);
  const decline = createButton(question.options ? 'Geen van deze' : 'Niet akkoord', 'decline-action');
  const buttons = createElement('div', 'answer-buttons', go, decline);

  const options = createElement('div', 'answer-options');
  options.setAttribute('role', 'radiogroup');
  options.setAttribute('aria-labelledby', title.id);
  let chosen = null;
  for (const option of question.options ?? []) {
    const input = createElement('input');
    input.type = 'radio';
    input.name = id;
    input.addEventListener('change', () => {
      chosen = option;
      go.disabled = false;
    });
    const text = createElement('span', '', option.label);
    if (option.advice) text.append(createElement('span', 'detail', 'Advies: ' + option.advice));
    if (option.preview) text.append(createPreview(option.preview));
    options.append(createElement('label', '', input, text));
  }
  options.hidden = !question.options;
  // The advice is visible but never chosen in advance.
  go.disabled = Boolean(question.options);

  const pictures = question.preview ? [{ preview: question.preview }]
    : (question.options ?? []).filter(option => option.preview);
  options.classList.toggle('has-previews', Boolean(question.options && pictures.length));
  const enlarge = createButton('Groter bekijken', 'preview-toggle');
  enlarge.setAttribute('aria-haspopup', 'dialog');
  enlarge.hidden = !pictures.length;
  enlarge.addEventListener('click', () => openPreviews(question.title, pictures));
  const preview = createElement('div', '', ...(question.preview ? [createPreview(question.preview)] : []));
  preview.hidden = !question.preview;
  // Clicking the picture is a shortcut; the button does the same for keyboard and screen reader.
  preview.addEventListener('click', () => enlarge.click());

  const field = createElement('textarea');
  field.id = id + '-reason';
  field.rows = 2;
  const label = createElement('label', 'detail', 'Wat moet er anders?');
  label.htmlFor = field.id;
  const error = createElement('p', 'detail answer-error');
  error.id = id + '-error';
  error.setAttribute('role', 'alert');
  const send = createButton('Stuur terug', 'decline-action');
  const cancel = createButton('Annuleer', 'decline-action');
  const form = createElement('div', 'answer-form', label, field, error,
    createElement('div', 'answer-buttons', send, cancel));
  form.hidden = true;

  const announcement = createElement('p', 'sr-only');
  announcement.setAttribute('role', 'status');
  const row = createElement('article', 'notice needs-owner', symbol,
    createElement('div', '', kind, title, next, preview, options, enlarge, buttons, form, announcement));
  let settled = false;

  function closeForm() {
    if (settled) return;
    form.hidden = true;
    buttons.hidden = false;
    decline.focus();
  }
  decline.addEventListener('click', () => {
    form.hidden = false;
    buttons.hidden = true;
    field.focus();
  });
  cancel.addEventListener('click', closeForm);
  form.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeForm();
  });
  field.addEventListener('input', () => {
    error.textContent = '';
    field.removeAttribute('aria-invalid');
    field.removeAttribute('aria-describedby');
  });

  // The question stays in place while the answer can be undone: the used button stays pressed and
  // the button next to it becomes "Ongedaan maken", so nothing moves and a double click is harmless.
  function settle(answer, view, pressed, other) {
    settled = true;
    row.classList.remove('needs-owner');
    symbol.textContent = view.symbol;
    kind.textContent = 'Atlas · ' + view.kind;
    announcement.textContent = view.announce + '. Dit wordt zo verstuurd. Je kunt het nog ongedaan maken.';
    pressed.setAttribute('aria-disabled', 'true');
    pressed.classList.add('is-pressed');
    field.readOnly = true;
    options.inert = true;
    const undo = createButton('Ongedaan maken', 'decline-action');
    other.replaceWith(undo);

    const cancelCountdown = startCountdown(row, undo, () => {
      removeSettled(row);
      onAnswer(answer);
    });
    undo.addEventListener('click', () => {
      cancelCountdown();
      settled = false;
      row.classList.add('needs-owner');
      symbol.textContent = '!';
      kind.textContent = 'Atlas · ' + question.kind;
      announcement.textContent = 'Ongedaan gemaakt. Er is niets verstuurd.';
      pressed.removeAttribute('aria-disabled');
      pressed.classList.remove('is-pressed');
      field.readOnly = false;
      options.inert = false;
      undo.replaceWith(other);
      pressed.focus();
    });
  }

  go.addEventListener('click', () => {
    if (settled) return;
    if (chosen) settle({ decision: 'choose', option: chosen }, {
      symbol: '✓', kind: 'Keuze gemaakt', announce: 'Gekozen: ' + chosen.label,
    }, go, decline);
    else settle({ decision: 'approve' }, { symbol: '✓', kind: 'Akkoord gegeven', announce: 'Akkoord gegeven' }, go, decline);
  });

  send.addEventListener('click', () => {
    if (settled) return;
    const text = field.value.trim();
    if (!text) {
      error.textContent = 'Schrijf kort wat er anders moet. Zonder toelichting moet de agent raden.';
      field.setAttribute('aria-invalid', 'true');
      field.setAttribute('aria-describedby', error.id);
      field.focus();
      return;
    }
    settle({ decision: 'decline', text }, { symbol: '↩', kind: 'Teruggestuurd', announce: 'Teruggestuurd' }, send, cancel);
  });

  attentionList.prepend(row);
  renderAttentionEmpty();
}

function recordDecision(label, text) {
  pendingDecision.replaceChildren(createElement('strong', '', label), ' · ' + text);
}

const atlasPreviews = {
  compact: { src: 'atlas-compact.svg', alt: 'Zoekscherm met vijf diensten onder elkaar in smalle rijen.' },
  wide: { src: 'atlas-ruim.svg', alt: 'Zoekscherm met twee grote kaarten naast elkaar, elk met beeld en aanmeldknop.' },
};

function handleAtlasAnswer({ decision, option, text }) {
  selectedStatuses.add('running');
  if (decision === 'decline') {
    recordDecision('Teruggestuurd', text);
    setAtlasStatus('Wacht op nieuw voorstel (gesimuleerd)', '○');
    window.setTimeout(() => {
      recordDecision('Actie nodig', 'Geef akkoord op het aangepaste voorstel.');
      setAtlasStatus('Wacht op jouw besluit', '!', 'decision');
      renderFilters();
      askOwner({
        kind: 'Aangepast voorstel (gesimuleerd)',
        title: 'Geef akkoord op het aangepaste voorstel',
        next: 'Aangepast op jouw toelichting: ' + text,
        preview: atlasPreviews.wide,
      }, handleAtlasAnswer);
    }, 4000);
  } else {
    if (option) recordDecision('Gekozen', option.label);
    else recordDecision('Akkoord gegeven', 'De voorgestelde indeling is bevestigd.');
    offlineDispatchPending = true;
    scheduleSimulatedDispatch();
  }
  renderFilters();
}

/* Floating window: moves the whole dashboard, so state and focus stay intact. */

let floating = null;
let opening = false;

function returnToMainWindow() {
  // A modal overlay does not survive a move to another window.
  previewDialog.close();
  home.prepend(dashboard);
  floatHome.hidden = true;
  floating = null;
  dashboard.classList.remove('is-floating');
  floatButton.autofocus = false;
  floatButton.disabled = false;
  floatButton.setAttribute('aria-label', 'Klein venster');
  floatButton.title = 'Klein venster';
  windowStatus.textContent = '';
  floatButton.focus();
}

document.querySelector('#float-return').addEventListener('click', () => floating?.close());

floatButton.addEventListener('click', async () => {
  if (floating) {
    floating.close();
    return;
  }
  if (opening) return;
  if (!window.isSecureContext || !window.documentPictureInPicture?.requestWindow) {
    windowStatus.textContent = 'Klein venster wordt niet ondersteund. Het werkt in Chrome op de desktop.';
    return;
  }

  opening = true;
  floatButton.disabled = true;

  try {
    floating = await window.documentPictureInPicture.requestWindow({ width: 380, height: 480 });
    const opened = floating;
    const doc = opened.document;
    doc.documentElement.lang = document.documentElement.lang;
    doc.title = 'CoLaib';
    const base = doc.createElement('base');
    base.href = document.baseURI;
    doc.head.append(base);

    for (const source of document.querySelectorAll('style, link[rel="stylesheet"]')) {
      const copy = doc.importNode(source, true);
      if (source.localName === 'link') copy.href = source.href;
      copy.addEventListener('error', () => {
        if (floating !== opened) return;
        returnToMainWindow();
        opened.close();
        windowStatus.textContent = 'De opmaak van het kleine venster kon niet laden. Gebruik het normale venster.';
      }, { once: true });
      doc.head.append(copy);
    }

    opened.addEventListener('pagehide', () => {
      if (floating === opened) returnToMainWindow();
    }, { once: true });

    windowStatus.textContent = '';
    floatButton.disabled = false;
    floatButton.autofocus = true;
    floatButton.setAttribute('aria-label', 'Terug naar normaal venster');
    floatButton.title = 'Terug naar normaal venster';
    dashboard.classList.add('is-floating');
    doc.body.append(dashboard);
    floatHome.hidden = false;
    floatButton.focus();
    opened.requestAnimationFrame(() => {
      if (floating === opened && doc.activeElement === doc.body) floatButton.focus();
    });
  } catch {
    const opened = floating;
    returnToMainWindow();
    if (opened && !opened.closed) opened.close();
    windowStatus.textContent = 'Het kleine venster kon niet worden geopend. Gebruik het normale venster.';
  } finally {
    opening = false;
  }
});

/* Real status: read-only snapshots, shown in the same overview */

const dataSource = dashboard.querySelector('#data-source');
const snapshotFile = dashboard.querySelector('#snapshot-file');
const snapshotStatus = dashboard.querySelector('#snapshot-status');
const snapshotAttention = dashboard.querySelector('#snapshot-attention');
const snapshotProjects = dashboard.querySelector('#snapshot-projects');
const snapshotSelect = dashboard.querySelector('#snapshot-select');
const snapshotChoice = dashboard.querySelector('#snapshot-project-choice');
const loadedSnapshots = new Map();
let snapshotCount = 0;
// Keeps the overview responsive; a real project stays far below this.
const maxSnapshotItems = 1000;
// Tolerates a slightly slow local clock when checking for impossible snapshot times.
const snapshotClockTolerance = 5 * 60 * 1000;

snapshotSelect.addEventListener('change', () => {
  const selected = loadedSnapshots.get(snapshotSelect.value);
  if (!selected) return;
  selected.card.open = true;
  showLoadedSnapshots(selected);
  snapshotStatus.textContent = 'Momentopname van het gekozen project geladen.';
});

const snapshotGroups = [
  ['humanActions', 'Actie nodig', 'what'],
  ['results', 'Nieuw resultaat', 'what'],
  ['blockers', 'Geblokkeerd', 'what'],
  ['executions', 'Onbekend', 'agent'],
];
const executionLabels = new Map([
  ['requested', 'Aangevraagd'], ['accepted', 'Ontvangen'], ['running', 'Bezig bij laatste signaal'],
  ['completed', 'Afgerond'], ['failed', 'Mislukt'], ['cancelled', 'Geannuleerd'],
]);

// Older snapshots have no assignments. Each phase names what happens; the agent names who does it.
const cyclePhases = new Map([
  ['building', 'In ontwikkeling'], ['review_needed', 'Review aanvragen'], ['review', 'Review'],
  ['repair', 'Herstel'], ['ci_needed', 'CI starten'], ['ci', 'CI loopt'], ['ready', 'Klaar om samen te voegen'],
  ['main_ci', 'Samengevoegd, controle van main loopt'], ['merged', 'Samengevoegd, geen controle van main gezien'],
  ['done', 'Afgerond, main is groen'], ['blocked', 'Wacht op nieuwe capaciteit'], ['stuck', 'Vastgelopen'],
  ['closed', 'Gesloten zonder samenvoegen'],
]);
const cycleTurns = new Map([
  ['claude', 'Claude is aan zet'], ['codex', 'Codex is aan zet'], ['ci', 'GitHub is aan zet'],
  ['gate', 'GitHub is aan zet'], ['owner', 'Jij bent aan zet'],
]);
// Older snapshots have no work packages.
const packagePhases = new Map([
  ['proposed', 'Wacht op jouw akkoord'], ['decision', 'Wacht op jouw besluit'], ['stuck', 'Vastgelopen'],
  ['busy', 'Opgepakt'], ['stalled', 'Stilgevallen, kan worden hervat'], ['paused', 'Gepauzeerd'],
  ['ready', 'Kan starten'], ['waiting', 'Wacht op een ander pakket'], ['invalid', 'De opdrachttekst klopt nog niet'],
]);
const finishedPhases = new Set(['done', 'merged', 'closed']);
const isRunningCycle = item => !finishedPhases.has(item.phase);

const shortTime = value => new Date(value).toLocaleString('nl-NL', { dateStyle: 'short', timeStyle: 'short' });

function packageStatus(item) {
  const needs = Array.isArray(item.needs) ? item.needs.filter(Number.isInteger) : [];
  if (item.phase === 'waiting' && needs.length) return 'Wacht op ' + needs.map(number => '#' + number).join(', ');
  const phase = packagePhases.get(item.phase) ?? 'Status onbekend';
  if (item.phase !== 'paused' || !Number.isFinite(Date.parse(item.resetAt ?? ''))) return phase;
  return phase + ' tot ' + shortTime(item.resetAt);
}

function createCycle(item, packages) {
  const turn = finishedPhases.has(item.phase) ? 'Klaar' : cycleTurns.get(item.waitingOn) ?? 'Onbekend wie aan zet is';
  const parts = [' · ' + item.title, cyclePhases.get(item.phase) ?? 'Status onbekend'];
  if (item.repairs > 0) {
    const outcome = new Map([[true, ', hersteld'], [false, ', nog niet hersteld']]).get(item.repaired) ?? '';
    parts.push((item.repairs === 1 ? '1 herstelronde' : item.repairs + ' herstelrondes') + outcome);
  }
  // What only the package knows, such as another package it waits for, is added to the same row.
  for (const work of packages) {
    if (work.pr === item.pr && work.phase !== 'busy' && !work.fromCycle) parts.push('Pakket #' + work.issue + ': ' + packageStatus(work));
  }
  const row = createElement('li', '', createElement('strong', '', turn), parts.join(' · '));
  const source = githubLink(item.url);
  if (source) row.append(' ', source);
  return row;
}

// The last 24 hours before the snapshot. Older snapshots have no merge times, so they get no such row.
function createDayRow(snapshot) {
  if (!snapshot.capacity) return [];
  const until = Date.parse(snapshot.observedAt);
  const merged = (snapshot.cycles ?? []).filter(item => until - Date.parse(item.mergedAt ?? '') <= 24 * 60 * 60 * 1000);
  const sentBack = merged.filter(item => item.repairs > 0).length;
  let text = merged.length ? merged.length + ' samengevoegd' : 'Niets samengevoegd';
  if (sentBack) text += ', waarvan ' + sentBack + ' na herstel';
  return [createElement('li', '', createElement('strong', '', 'Laatste 24 uur'), ' · ' + text)];
}

// Only what Codex itself reported. Nothing on GitHub tells the capacity of Claude or the costs.
function createCapacityRows(snapshot) {
  if (!snapshot.capacity) return [];
  const { state, observedAt, limitAt, retryAt, resetKnown } = snapshot.capacity.codex ?? {};
  const known = value => Number.isFinite(Date.parse(value ?? ''));
  let text = 'Onbekend';
  if (state === 'available' && known(observedAt)) text = 'Beschikbaar, gezien op ' + shortTime(observedAt);
  if (state === 'limited' && known(limitAt)) {
    text = 'Limiet bereikt op ' + shortTime(limitAt);
    if (known(retryAt)) text += ', ' + (resetKnown ? 'reset' : 'nieuwe poging') + ' vanaf ' + shortTime(retryAt);
  }
  return [['Capaciteit Codex', text], ['Capaciteit Claude en kosten', 'Niet uit GitHub af te lezen']]
    .map(([label, value]) => createElement('li', '', createElement('strong', '', label), ' · ' + value));
}

// A package with a pull request in the list is already shown there.
const loosePackages = snapshot => (snapshot.packages ?? [])
  .filter(item => !(snapshot.cycles ?? []).some(cycle => Number.isInteger(item.pr) && cycle.pr === item.pr));

function createPackage(item) {
  const queued = ['ready', 'waiting'].includes(item.phase);
  const turn = queued ? 'In de werkvoorraad' : cycleTurns.get(item.waitingOn) ?? 'Onbekend wie aan zet is';
  const row = createElement('li', '', createElement('strong', '', turn), ' · ' + item.title + ' · ' + packageStatus(item));
  const source = githubLink(item.url);
  if (source) row.append(' ', source);
  return row;
}

function updateSnapshotAge(card) {
  const snapshotTime = card.querySelector('.snapshot-time');
  const snapshotAge = card.querySelector('.snapshot-age');
  const ageMinutes = Math.floor((Date.now() - Date.parse(snapshotTime.dateTime)) / 60000);
  if (!Number.isFinite(ageMinutes)) return;
  if (ageMinutes < 0) {
    snapshotAge.textContent = ' · Leeftijd onbekend';
    return;
  }
  const hours = Math.floor(ageMinutes / 60);
  const days = Math.floor(hours / 24);
  let age = 'Minder dan een minuut oud';
  if (days) age = days + (days === 1 ? ' dag oud' : ' dagen oud');
  else if (hours) age = hours + ' uur oud';
  else if (ageMinutes) age = ageMinutes + (ageMinutes === 1 ? ' minuut oud' : ' minuten oud');
  snapshotAge.textContent = ' · ' + age + (ageMinutes >= 30 ? ' · Verouderd' : '');
}

window.setInterval(() => {
  for (const card of snapshotProjects.children) updateSnapshotAge(card);
}, 30000);

// Creates nodes in the current document so this also works in the floating window.
function createElement(tag, className, ...content) {
  const element = dashboard.ownerDocument.createElement(tag);
  if (className) element.className = className;
  element.append(...content);
  return element;
}

function createSymbol(text, className = '') {
  const symbol = createElement('span', 'symbol ' + className, text);
  symbol.setAttribute('aria-hidden', 'true');
  return symbol;
}

function githubLink(address) {
  try {
    const url = new URL(address);
    if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.username || url.password) return null;
    const link = createElement('a', '', 'Bron op GitHub (nieuw tabblad)');
    link.href = url.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  } catch {
    // A snapshot can omit its links, or use a description instead.
    return null;
  }
}

function readText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

// The most urgent signal decides the status, as in the attention panel.
function snapshotState(snapshot) {
  if (snapshot.humanActions.length) return ['decision', 'Wacht op jouw actie', '!', 'action-symbol'];
  if (snapshot.blockers.length) return ['blocked', 'Geblokkeerd', 'Ⅱ', 'blocker-symbol'];
  if (snapshot.executions.some(item => item.state === 'running')
    || (snapshot.cycles ?? []).some(isRunningCycle)
    || loosePackages(snapshot).some(item => item.phase === 'busy')) return ['running', 'Bezig bij laatste signaal', '▶'];
  // Not knowing, or a failed task, must never look like everything is fine.
  if (snapshot.executions.some(item => item.state === 'failed')) return ['idle', 'Laatste taak mislukt', '!'];
  if (snapshot.executions.some(item => !executionLabels.has(item.state))) return ['idle', 'Status van een taak onbekend', '?'];
  if (snapshot.executions.some(item => ['requested', 'accepted'].includes(item.state))) return ['idle', 'Wacht op bevestiging', '○'];
  return ['idle', 'Geen open acties of blokkades', '✓'];
}

// A failed or unknown task must stay visible when a more urgent signal decides the status.
function taskWarning(snapshot, state) {
  if (state === 'idle') return null;
  if (snapshot.executions.some(item => item.state === 'failed')) return ['!', 'Een taak is mislukt'];
  if (snapshot.executions.some(item => !executionLabels.has(item.state))) return ['?', 'Status van een taak onbekend'];
  return null;
}

function createEvent(key, label, field, item) {
  const row = createElement('li');
  row.append(createElement('strong', '', key === 'executions' ? executionLabels.get(item.state) ?? label : label),
    ' · ' + item[field]);
  if (key === 'executions' && item.state === 'completed'
    && item.verified === true && item.boundToDispatch === true) {
    row.append(' · Geverifieerd');
  }
  if (key === 'humanActions') {
    const details = githubLink(item.where) ? ['why', 'next'] : ['why', 'where', 'next'];
    for (const detail of details) {
      if (readText(item[detail])) row.append(createElement('p', '', item[detail]));
    }
  }
  const source = (key === 'humanActions' && githubLink(item.where)) || githubLink(item.source?.url);
  if (source) row.append(' ', source);
  return row;
}

// Whole minutes between the reported start and the snapshot, or null when that is not known.
function confirmedBlockedMinutes(item, snapshot) {
  const minutes = Math.floor((Date.parse(snapshot.observedAt) - Date.parse(item.since ?? '')) / 60000);
  return minutes >= 0 ? minutes : null;
}

function formatMinutes(minutes) {
  if (minutes < 60) return minutes + ' min';
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + ' uur';
  const days = Math.floor(hours / 24);
  return days + (days === 1 ? ' dag' : ' dagen');
}

function createNotice(item, projectId, isAction, blockedMinutes = null) {
  const text = createElement('div', '',
    createElement('p', 'kind', createElement('span', 'project-name'), ' · ' + (isAction ? 'Actie nodig' : 'Geblokkeerd')),
    createElement('h3', '', item.what));
  if (isAction && readText(item.next)) text.append(createElement('p', 'detail next-step', item.next));
  const arrow = createElement('span', '', '↗');
  arrow.setAttribute('aria-hidden', 'true');
  const link = createElement('a', 'project-link', arrow);
  link.setAttribute('href', '#' + projectId);
  const notice = createElement('article', 'notice', createSymbol(isAction ? '!' : 'Ⅱ'), text, link);
  if (isAction) notice.classList.add('needs-owner');
  else notice.dataset.kind = 'blocker';
  notice.classList.toggle('long-block', blockedMinutes > longBlockMinutes);
  return notice;
}

function createSnapshotEntry(snapshot) {
  if (snapshot?.live !== false || typeof snapshot.observedAt !== 'string'
    || !Number.isFinite(Date.parse(snapshot.observedAt))
    || !snapshotGroups.every(([key, , field]) => Array.isArray(snapshot[key])
      && snapshot[key].every(item => typeof item?.[field] === 'string' && item[field].trim()))
    || !['cycles', 'packages'].every(key => snapshot[key] === undefined || (Array.isArray(snapshot[key])
      && snapshot[key].every(item => readText(item?.title) && readText(item.phase))))) {
    throw new Error('Dit JSON-bestand is geen CoLaib-momentopname.');
  }
  const cycles = snapshot.cycles ?? [];
  const packages = loosePackages(snapshot);
  if (snapshotGroups.reduce((total, [key]) => total + snapshot[key].length, cycles.length + packages.length) > maxSnapshotItems) {
    throw new Error('Deze momentopname bevat meer dan ' + maxSnapshotItems + ' onderdelen.');
  }

  const [state, stateText, symbol, symbolClass] = snapshotState(snapshot);
  const status = createElement('span', 'project-status', stateText);
  const warning = taskWarning(snapshot, state);
  if (warning) {
    const mark = createElement('span', '', warning[0]);
    mark.setAttribute('aria-hidden', 'true');
    status.append(createElement('span', 'project-signal', mark, ' ' + warning[1]));
  }
  const running = cycles.filter(isRunningCycle).length + packages.filter(item => item.phase === 'busy').length;
  if (running) {
    status.append(createElement('span', 'project-signal', running === 1 ? '1 opdracht loopt' : running + ' opdrachten lopen'));
  }
  if (snapshot.results.length) {
    const star = createElement('span', '', '✦');
    star.setAttribute('aria-hidden', 'true');
    status.append(createElement('span', 'project-signal new-result', star,
      snapshot.results.length === 1 ? ' Nieuw resultaat' : ' ' + snapshot.results.length + ' nieuwe resultaten'));
  }
  const longest = Math.max(-1, ...snapshot.blockers.map(item => confirmedBlockedMinutes(item, snapshot) ?? -1));
  if (longest >= 0) {
    status.append(createElement('span', 'project-signal project-age',
      'Langste blokkade: ' + formatMinutes(longest) + ' bij deze momentopname'));
  }
  const time = createElement('time', 'snapshot-time', new Date(snapshot.observedAt).toLocaleString('nl-NL'));
  time.dateTime = snapshot.observedAt;
  status.append(createElement('span', 'project-signal project-age', 'Momentopname van ', time,
    createElement('span', 'snapshot-age')));

  const events = createElement('ul', 'project-events', ...createDayRow(snapshot), ...cycles.map(item => createCycle(item, snapshot.packages ?? [])), ...packages.map(createPackage));
  for (const [key, label, field] of snapshotGroups) {
    for (const item of snapshot[key]) events.append(createEvent(key, label, field, item));
  }
  events.append(...createCapacityRows(snapshot));
  if (!events.childElementCount) events.append(createElement('li', '', 'Niets in deze momentopname.'));

  const card = createElement('details', 'project snapshot-card',
    createElement('summary', '', createSymbol(symbol, symbolClass),
      createElement('div', '', createElement('h3', 'project-name'), status)),
    events);
  card.id = 'snapshot-' + (snapshotCount += 1);
  card.dataset.status = state;
  updateSnapshotAge(card);
  return {
    snapshot,
    card,
    actions: snapshot.humanActions.map(item => createNotice(item, card.id, true)),
    blockers: snapshot.blockers.map(item => createNotice(item, card.id, false, confirmedBlockedMinutes(item, snapshot))),
  };
}

// Short names keep the overview readable; the owner is added when two projects share a name.
function nameProjects(entries) {
  const short = entry => readText(entry.snapshot.repo).split('/').pop();
  for (const entry of entries) {
    const shared = entries.some(other => other !== entry
      && short(other).toLowerCase() === short(entry).toLowerCase());
    const name = (shared ? readText(entry.snapshot.repo) : short(entry)) || 'Geïmporteerde projectstatus';
    entry.card.querySelector('.project-name').textContent = name;
    for (const notice of [...entry.actions, ...entry.blockers]) {
      notice.querySelector('.project-name').textContent = name;
      notice.querySelector('.project-link').setAttribute('aria-label', 'Bekijk ' + name);
    }
  }
}

function showExample(example) {
  for (const element of dashboard.querySelectorAll('[data-example-content]')) element.hidden = !example;
  for (const element of dashboard.querySelectorAll('[data-loaded-content]')) element.hidden = example;
  dataSource.textContent = example ? 'Fictieve gegevens' : 'Momentopname, niet live';
  renderFilters();
  renderAttentionEmpty();
}

function showLoadedSnapshots(selected) {
  const entries = [...loadedSnapshots.values()];
  snapshotAttention.replaceChildren(...entries.flatMap(entry => entry.actions),
    ...entries.flatMap(entry => entry.blockers));
  nameProjects(entries);
  for (const entry of entries) updateSnapshotAge(entry.card);
  // A project that was just loaded or chosen must not stay hidden behind a filter.
  selectedStatuses.add(selected.card.dataset.status);
  showExample(false);
}

dashboard.querySelector('#snapshot-example').addEventListener('click', () => {
  showExample(true);
  snapshotSelect.value = '';
  snapshotStatus.textContent = 'Voorbeeldstatus geladen.';
});

snapshotFile.addEventListener('change', async () => {
  const file = snapshotFile.files[0];
  if (!file) return;
  snapshotFile.disabled = true;
  snapshotStatus.textContent = 'Statusbestand laden…';
  try {
    if (file.size > 1024 * 1024) throw new Error('Dit bestand is groter dan 1 MB.');
    const contents = await file.text();
    let snapshot;
    try {
      snapshot = JSON.parse(contents);
    } catch {
      throw new Error('Dit bestand bevat geen leesbare JSON.');
    }
    loadProjectSnapshot(snapshot, file.name);
  } catch (error) {
    const message = error.name === 'NotReadableError'
      ? 'De browser kon dit bestand niet openen.'
      : error.message;
    snapshotStatus.textContent = snapshotProjects.hidden
      ? message
      : message + ' De vorige momentopname blijft zichtbaar.';
  } finally {
    snapshotFile.value = '';
    snapshotFile.disabled = false;
  }
});

// A snapshot dated in the future is not evidence of a newer status, so it never blocks a replacement.
function isNewerSnapshot(current, incoming) {
  const currentTime = Date.parse(current.observedAt);
  return currentTime > Date.parse(incoming.observedAt)
    && currentTime <= Date.now() + snapshotClockTolerance;
}

// Returns false when a newer snapshot of the same project stays in place.
function loadProjectSnapshot(snapshot, filename) {
  const entry = createSnapshotEntry(snapshot);
  const repo = typeof snapshot.repo === 'string' ? snapshot.repo.trim() : '';
  const key = repo ? 'repo:' + repo.toLowerCase() : 'file:' + filename;
  const previous = loadedSnapshots.get(key);
  if (previous && isNewerSnapshot(previous.snapshot, snapshot)) {
    showLoadedSnapshots(previous);
    snapshotSelect.value = key;
    snapshotStatus.textContent = 'Overgeslagen: deze momentopname is ouder dan de geladen versie. De nieuwere blijft zichtbaar.';
    return false;
  }
  if (!previous) {
    const option = snapshotSelect.ownerDocument.createElement('option');
    option.value = key;
    option.textContent = repo || filename;
    snapshotSelect.append(option);
  }
  if (previous) {
    entry.card.open = previous.card.open;
    previous.card.replaceWith(entry.card);
  }
  else snapshotProjects.append(entry.card);
  loadedSnapshots.set(key, entry);
  showLoadedSnapshots(entry);
  snapshotStatus.textContent = 'Statusbestand geladen.';
  snapshotSelect.value = key;
  snapshotChoice.hidden = false;
  return true;
}

function showRefreshError(card, reason) {
  let message = card.querySelector('.snapshot-error');
  if (!message) {
    message = card.ownerDocument.createElement('span');
    message.className = 'snapshot-error';
    card.querySelector('.project-status').append(message);
  }
  message.textContent = 'Verversen mislukt: ' + reason;
}

function refreshErrorReason(error) {
  if (error.name === 'TimeoutError') return 'de publicatie reageerde niet binnen 10 seconden.';
  if (error.name === 'TypeError') return 'geen verbinding met de publicatie.';
  if (error.name === 'SyntaxError') return 'de publicatie bevat geen leesbare JSON.';
  return error.message;
}

const snapshotRefresh = dashboard.querySelector('#snapshot-refresh');
snapshotRefresh.addEventListener('click', async () => {
  snapshotRefresh.disabled = true;
  snapshotStatus.textContent = 'CoLaib-momentopname ophalen…';
  try {
    const response = await window.fetch('https://95gmnmg668-creator.github.io/CoLaib/snapshot.json', {
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error('de publicatie is niet beschikbaar (HTTP ' + response.status + ').');
    const snapshot = await response.json();
    if (snapshot?.repo !== '95gmnmg668-creator/CoLaib') {
      throw new Error('de publicatie hoort bij een ander project.');
    }
    if (loadProjectSnapshot(snapshot, 'snapshot.json')) {
      snapshotStatus.textContent = 'Laatste gepubliceerde CoLaib-momentopname geladen.';
    } else {
      // The publication was reachable, so an earlier refresh error no longer applies.
      snapshotProjects.querySelector('.snapshot-error')?.remove();
    }
  } catch (error) {
    const reason = refreshErrorReason(error);
    const previous = loadedSnapshots.get('repo:95gmnmg668-creator/colaib');
    if (previous) {
      showRefreshError(previous.card, reason);
      showLoadedSnapshots(previous);
      snapshotSelect.value = 'repo:95gmnmg668-creator/colaib';
    }
    snapshotStatus.textContent = 'Verversen mislukt: ' + reason
      + (previous ? ' De vorige momentopname blijft zichtbaar.' : '');
  } finally {
    snapshotRefresh.disabled = false;
  }
});

renderFilters();
filters.hidden = false;
askOwner(new URLSearchParams(window.location.search).get('voorbeeld') === 'keuze' ? {
  kind: 'Keuze nodig',
  title: 'Kies de indeling van het zoekscherm',
  next: 'Daarna kan Codex het zoekscherm uitwerken.',
  options: [
    { id: 'compact', label: 'Compacte indeling', advice: 'je ziet meer diensten tegelijk.', preview: atlasPreviews.compact },
    { id: 'wide', label: 'Ruime indeling', preview: atlasPreviews.wide },
  ],
} : {
  kind: 'Besluit nodig',
  title: 'Geef akkoord op de voorgestelde indeling',
  next: 'Daarna kan Codex het zoekscherm uitwerken.',
  preview: atlasPreviews.compact,
}, handleAtlasAnswer);
