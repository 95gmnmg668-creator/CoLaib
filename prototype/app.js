'use strict';

const panel = document.querySelector('#cockpit');
const main = panel.parentElement;
const floatButton = document.querySelector('#float');
const returnButton = document.querySelector('#return');
const densityButton = document.querySelector('#density');
const windowControls = document.querySelector('#window-controls');
const floatingControls = document.querySelector('#floating-controls');
const ack = document.querySelector('#ack');
const openLabel = floatButton.getAttribute('aria-label');
const status = document.querySelector('#float-status');

let floating = null;
let opening = false;

densityButton.addEventListener('click', () => {
  const compact = panel.classList.toggle('is-compact');
  densityButton.setAttribute('aria-pressed', String(compact));
  densityButton.title = compact ? 'Ruimer weergeven' : 'Compacter weergeven';
});

ack.addEventListener('click', () => {
  if (ack.getAttribute('aria-disabled') === 'true') return;
  panel.querySelector('#result-label').textContent = 'Gezien resultaat';
  panel.querySelector('#ack-status').textContent = 'Gezien; geen goedkeuring gegeven.';
  ack.setAttribute('aria-disabled', 'true');
});

const offlineChoice = panel.querySelector('#offline-choice');
const offlineGo = panel.querySelector('#offline-go');
const offlineDecision = panel.querySelector('#offline-decision');
const offlineStatus = panel.querySelector('#offline-status');
const offlineLastSignal = panel.querySelector('#offline-last-signal');
const offlineSignalTime = offlineLastSignal.querySelector('time');
const offlineScenario = new URLSearchParams(window.location.search).get('offline-signaal');
// The fixture uses seconds so that a tester can observe each state in one short pass.
const offlineSignalTimeout = 12000;

const atlasQueueButton = panel.querySelector('[data-queue-project="atlas"]');
let offlineDispatchPending = false;
let offlineDispatchTimer;

for (const button of panel.querySelectorAll('[data-queue-project]')) {
  const project = button.closest('article');
  const name = project.querySelector('h3').textContent;
  const message = project.querySelector('.queue-status');
  const icon = button.querySelector('span');

  button.addEventListener('click', () => {
    const paused = button.toggleAttribute('data-paused');
    const action = paused ? 'hervatten' : 'pauzeren';
    button.setAttribute('aria-label', 'Wachtrij van ' + name + ' ' + action);
    button.title = 'Wachtrij ' + action;
    icon.textContent = paused ? '▶' : 'Ⅱ';
    message.textContent = paused ? 'Wachtrij gepauzeerd (gesimuleerd)' : 'Wachtrij hervat (gesimuleerd)';

    if (button === atlasQueueButton && offlineDispatchPending) scheduleSimulatedDispatch();
  });
}

offlineChoice.addEventListener('change', () => {
  offlineGo.disabled = !offlineChoice.querySelector('input:checked');
});

function recordSimulatedStart() {
  const receivedAt = new Date();
  offlineSignalTime.dateTime = receivedAt.toISOString();
  offlineSignalTime.textContent = receivedAt.toLocaleTimeString('nl-NL');
  offlineLastSignal.hidden = false;
  offlineStatus.textContent = 'Bezig (gesimuleerd)';
  window.setTimeout(() => {
    offlineStatus.textContent = 'Actuele status onbekend (gesimuleerd signaal verouderd)';
  }, offlineSignalTimeout);
}

function showSimulatedAgentSignal() {
  if (offlineScenario !== 'limiet' && offlineScenario !== 'limiet-met-hersteltijd') {
    recordSimulatedStart();
    return;
  }

  const notice = panel.querySelector('#offline-limit');
  if (offlineScenario === 'limiet-met-hersteltijd') {
    const recovery = notice.querySelector('#offline-recovery');
    const time = recovery.querySelector('time');
    const recoveryAt = new Date(Date.now() + 15 * 60 * 1000);
    time.dateTime = recoveryAt.toISOString();
    time.textContent = recoveryAt.toLocaleTimeString('nl-NL');
    recovery.hidden = false;
  }
  notice.hidden = false;
  offlineStatus.textContent = 'Uitwerken van het zoekscherm wacht op Codex · Gebruikslimiet bereikt (gesimuleerd)';
}

offlineChoice.addEventListener('submit', event => {
  event.preventDefault();
  const choice = offlineChoice.querySelector('input:checked');
  if (!choice || !offlineDecision.hidden) return;

  offlineDecision.textContent = 'Keuze bevestigd: ' + choice.value;
  offlineDecision.hidden = false;
  offlineStatus.textContent = 'Offline proef (gesimuleerd)';
  offlineDecision.focus();
  offlineChoice.closest('article').hidden = true;

  offlineDispatchPending = true;
  scheduleSimulatedDispatch();
});

function scheduleSimulatedDispatch() {
  window.clearTimeout(offlineDispatchTimer);
  if (atlasQueueButton.hasAttribute('data-paused')) {
    offlineStatus.textContent = 'Taak wacht in gepauzeerde wachtrij (gesimuleerd)';
    return;
  }
  offlineStatus.textContent = 'Offline proef (gesimuleerd)';
  offlineDispatchTimer = window.setTimeout(() => {
    offlineDispatchPending = false;
    offlineStatus.textContent = 'Wacht op bevestiging (gesimuleerd)';
    if (offlineScenario === 'uitblijft') {
      window.setTimeout(() => {
        offlineStatus.textContent = 'Actuele status onbekend (geen gesimuleerd signaal ontvangen)';
      }, offlineSignalTimeout);
    } else {
      window.setTimeout(showSimulatedAgentSignal, 1800);
    }
  }, 1200);
}

function returnToMainWindow() {
  main.append(panel);
  windowControls.prepend(densityButton);
  floatingControls.hidden = true;
  returnButton.hidden = true;
  returnButton.autofocus = false;
  floating = null;
  floatButton.disabled = false;
  floatButton.setAttribute('aria-label', openLabel);
  floatButton.title = openLabel;
  status.textContent = '';
  floatButton.focus();
}

returnButton.addEventListener('click', () => floating?.close());

floatButton.addEventListener('click', async () => {
  if (floating) {
    floating.close();
    return;
  }
  if (opening) return;
  if (!window.isSecureContext || !window.documentPictureInPicture?.requestWindow) {
    status.textContent = 'Zwevend venster niet ondersteund. Gebruik het normale venster.';
    return;
  }

  opening = true;
  floatButton.disabled = true;

  try {
    floating = await window.documentPictureInPicture.requestWindow({
      width: 360,
      height: 420
    });
    const opened = floating;
    const doc = opened.document;
    doc.documentElement.lang = document.documentElement.lang;
    doc.title = 'CoLaib';
    const base = doc.createElement('base');
    base.href = document.baseURI;
    doc.head.append(base);

    const stylesheet = doc.createElement('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = document.querySelector('link[rel="stylesheet"]').href;
    stylesheet.addEventListener('error', () => {
      if (floating !== opened) return;
      returnToMainWindow();
      opened.close();
      status.textContent = 'De opmaak van het zwevende venster kon niet laden. Gebruik het normale venster.';
    }, { once: true });
    doc.head.append(stylesheet);

    opened.addEventListener('pagehide', () => {
      if (floating === opened) returnToMainWindow();
    }, { once: true });

    const floatingMain = doc.createElement('main');
    returnButton.autofocus = true;
    floatingMain.append(panel);
    doc.body.append(floatingMain);
    floatingControls.prepend(densityButton);
    floatingControls.hidden = false;
    returnButton.hidden = false;
    floatButton.disabled = false;
    floatButton.setAttribute('aria-label', 'Zwevend venster sluiten');
    floatButton.title = 'Zwevend venster sluiten';
    status.textContent = 'CoLaib staat in het zwevende venster.';
    returnButton.focus();
    opened.requestAnimationFrame(() => {
      if (floating === opened && doc.activeElement === doc.body) returnButton.focus();
    });
  } catch {
    const opened = floating;
    returnToMainWindow();
    if (opened && !opened.closed) opened.close();
    status.textContent = 'Zwevend venster kon niet worden geopend. Gebruik het normale venster.';
  } finally {
    opening = false;
  }
});

const snapshotFile = document.querySelector('#snapshot-file');
const snapshotStatus = document.querySelector('#snapshot-status');
const snapshotView = document.querySelector('#snapshot-view');
const snapshotProjects = document.querySelector('#snapshot-projects');
const snapshotSelect = document.querySelector('#snapshot-select');
const snapshotChoice = document.querySelector('#snapshot-project-choice');
const loadedSnapshots = new Map();
// Tolerates a slightly slow local clock when checking for impossible snapshot times.
const snapshotClockTolerance = 5 * 60 * 1000;

snapshotSelect.addEventListener('change', () => {
  const selected = loadedSnapshots.get(snapshotSelect.value);
  if (!selected) return;
  showLoadedSnapshots(selected);
  snapshotStatus.textContent = 'Momentopname van het gekozen project geladen.';
});
const snapshotGroups = [
  ['humanActions', 'Jouw acties', 'what'],
  ['results', 'Nieuwe resultaten', 'what'],
  ['blockers', 'Blokkades', 'what'],
  ['executions', 'Agentstatus', 'agent'],
];
const executionLabels = new Map([
  ['requested', 'Aangevraagd'], ['accepted', 'Ontvangen'], ['running', 'Liep'],
  ['completed', 'Afgerond'], ['failed', 'Mislukt'], ['cancelled', 'Geannuleerd'],
]);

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

function createSnapshotCard(snapshot) {
  if (snapshot?.live !== false || typeof snapshot.observedAt !== 'string'
    || !Number.isFinite(Date.parse(snapshot.observedAt))
    || !snapshotGroups.every(([key, , field]) => Array.isArray(snapshot[key])
      && snapshot[key].every(item => typeof item?.[field] === 'string' && item[field].trim()))) {
    throw new Error('Dit JSON-bestand is geen CoLaib-momentopname.');
  }

  // Create nodes in the current document so this also works in the floating window.
  const doc = snapshotView.ownerDocument;
  const items = snapshotGroups.map(([key, label, field]) => {
    const group = doc.createElement('div');
    const heading = doc.createElement('h5');
    heading.textContent = label;
    const list = doc.createElement('ul');
    for (const item of snapshot[key]) {
      const row = doc.createElement('li');
      row.textContent = key === 'executions'
        ? item[field] + ' · ' + (executionLabels.get(item.state) ?? 'Onbekend')
        : item[field];
      if (key === 'executions' && item.state === 'completed'
        && item.verified === true && item.boundToDispatch === true) {
        row.append(' · Geverifieerd');
      }
      if (key === 'humanActions') {
        row.classList.add('snapshot-action');
        for (const detail of ['why', 'where', 'next']) {
          if (typeof item[detail] !== 'string' || !item[detail].trim()) continue;
          const paragraph = doc.createElement('p');
          paragraph.textContent = item[detail];
          row.append(paragraph);
        }
      }
      try {
        const url = new URL(item.source?.url);
        if (url.protocol === 'https:' && url.hostname === 'github.com' && !url.username && !url.password) {
          const source = doc.createElement('a');
          source.href = url.href;
          source.textContent = 'Bron op GitHub (nieuw tabblad)';
          source.target = '_blank';
          source.rel = 'noopener noreferrer';
          row.append(doc.createTextNode(' '), source);
        }
      } catch {
        // A snapshot can omit its source links.
      }
      list.append(row);
    }
    group.append(heading);
    if (list.childElementCount) {
      group.append(list);
    } else {
      const empty = doc.createElement('p');
      empty.textContent = 'Niets in deze momentopname.';
      group.append(empty);
    }
    return group;
  });
  const card = doc.createElement('details');
  card.className = 'snapshot-card';
  const summary = doc.createElement('summary');
  const name = doc.createElement('h4');
  name.textContent = typeof snapshot.repo === 'string' && snapshot.repo.trim()
    ? snapshot.repo : 'Geïmporteerde projectstatus';
  const timestamp = doc.createElement('span');
  timestamp.className = 'snapshot-timestamp';
  const time = doc.createElement('time');
  time.className = 'snapshot-time';
  time.dateTime = snapshot.observedAt;
  time.textContent = new Date(snapshot.observedAt).toLocaleString('nl-NL');
  const age = doc.createElement('span');
  age.className = 'snapshot-age';
  timestamp.append('Momentopname van ', time, age);
  summary.append(name, timestamp);
  const content = doc.createElement('div');
  content.className = 'snapshot-items';
  content.append(...items);
  card.append(summary, content);
  updateSnapshotAge(card);
  return card;
}

function showSnapshotView(example) {
  snapshotView.hidden = false;
  for (const element of panel.querySelectorAll('[data-example-content]')) {
    element.hidden = !example;
  }
}

function showLoadedSnapshots(selected) {
  const cards = Array.from(loadedSnapshots.values(), entry => entry.card);
  if (selected.card.parentElement !== snapshotProjects) {
    snapshotProjects.replaceChildren(...cards);
  }
  for (const card of cards) updateSnapshotAge(card);
  selected.card.open = true;
  showSnapshotView(false);
}

document.querySelector('#snapshot-example').addEventListener('click', () => {
  const example = createSnapshotCard({
    "repo": "voorbeeld/atlas",
    "observedAt": "2026-12-12T08:07:47.476Z",
    "live": false,
    "humanActions": [
      {
        "kind": "human_action",
        "id": "check-design",
        "state": "open",
        "what": "Beoordeel het voorbeeldontwerp",
        "why": "De volgende stap vraagt jouw keuze.",
        "where": "Project Atlas",
        "next": "Daarna kan de agent verder."
      }
    ],
    "results": [
      {
        "kind": "result",
        "id": "search-prototype",
        "state": "new",
        "what": "De zoekproef is afgerond."
      }
    ],
    "blockers": [
      {
        "kind": "blocker",
        "id": "test-environment",
        "state": "open",
        "what": "De fictieve testomgeving is onbereikbaar."
      }
    ],
    "executions": [
      {
        "kind": "execution",
        "id": "review",
        "agent": "Codex",
        "state": "completed"
      }
    ],
    "commands": []
  });
  example.open = true;
  snapshotProjects.replaceChildren(example);
  showSnapshotView(true);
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
    snapshotStatus.textContent = snapshotView.hidden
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
  const card = createSnapshotCard(snapshot);
  const repo = typeof snapshot.repo === 'string' ? snapshot.repo.trim() : '';
  const key = repo ? 'repo:' + repo.toLowerCase() : 'file:' + filename;
  const previous = loadedSnapshots.get(key);
  if (previous && isNewerSnapshot(previous.snapshot, snapshot)) {
    showLoadedSnapshots(previous);
    snapshotSelect.value = key;
    snapshotStatus.textContent = 'Overgeslagen: deze momentopname is ouder dan de geladen versie. De nieuwere blijft zichtbaar.';
    return false;
  }
  const showingLoadedCards = Array.from(loadedSnapshots.values())
    .some(entry => entry.card.parentElement === snapshotProjects);
  if (!previous) {
    const option = snapshotSelect.ownerDocument.createElement('option');
    option.value = key;
    option.textContent = repo || filename;
    snapshotSelect.append(option);
  }
  if (showingLoadedCards) {
    if (previous) previous.card.replaceWith(card);
    else snapshotProjects.append(card);
  }
  const entry = { snapshot, card };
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
    card.querySelector('summary').append(message);
  }
  message.textContent = 'Verversen mislukt: ' + reason;
}

function refreshErrorReason(error) {
  if (error.name === 'TimeoutError') return 'de publicatie reageerde niet binnen 10 seconden.';
  if (error.name === 'TypeError') return 'geen verbinding met de publicatie.';
  if (error.name === 'SyntaxError') return 'de publicatie bevat geen leesbare JSON.';
  return error.message;
}

const snapshotRefresh = document.querySelector('#snapshot-refresh');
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
