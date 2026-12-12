'use strict';

const panel = document.querySelector('#cockpit');
const main = panel.parentElement;
const floatButton = document.querySelector('#float');
const returnButton = document.querySelector('#return');
const ack = document.querySelector('#ack');
const openLabel = floatButton.textContent;
const status = document.querySelector('#float-status');

let floating = null;
let opening = false;

ack.addEventListener('click', () => {
  if (ack.getAttribute('aria-disabled') === 'true') return;
  panel.querySelector('#result-label').textContent = 'Gezien resultaat';
  panel.querySelector('#ack-status').textContent = 'Gezien; geen goedkeuring gegeven.';
  ack.setAttribute('aria-disabled', 'true');
});

function returnToMainWindow() {
  main.append(panel);
  returnButton.hidden = true;
  returnButton.autofocus = false;
  floating = null;
  floatButton.disabled = false;
  floatButton.textContent = openLabel;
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
    returnButton.hidden = false;
    floatButton.disabled = false;
    floatButton.textContent = 'Zwevend venster sluiten';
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

const offlineStart = document.querySelector('#offline-start');
const offlineStatus = document.querySelector('#offline-status');

offlineStart.addEventListener('click', () => {
  if (offlineStart.getAttribute('aria-disabled') === 'true') return;
  offlineStart.setAttribute('aria-disabled', 'true');
  offlineStatus.textContent = 'Proefopdracht loopt…';

  window.setTimeout(() => {
    offlineStatus.textContent = 'Proefopdracht afgerond. Fictief resultaat: ontwerpnotitie gecontroleerd.';
    offlineStart.textContent = 'Proefopdracht opnieuw starten';
    offlineStart.removeAttribute('aria-disabled');
  }, 2000);
});
