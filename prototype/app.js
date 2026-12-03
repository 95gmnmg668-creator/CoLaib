'use strict';

const panel = document.querySelector('#cockpit');
const floatButton = document.querySelector('#float');
const ack = document.querySelector('#ack');
const status = document.querySelector('#float-status');

let floating = null;
let opening = false;
let priorFocus = null;

ack.addEventListener('click', () => {
  panel.querySelector('#ack-status').textContent = 'Gezien; geen goedkeuring gegeven.';
  ack.disabled = true;
});

function returnToMainWindow() {
  if (panel.ownerDocument !== document) {
    document.body.append(panel);
  }
  floating = null;
  opening = false;
  floatButton.disabled = false;
  if (priorFocus?.isConnected && typeof priorFocus.focus === 'function') {
    priorFocus.focus();
  } else {
    floatButton.focus();
  }
  priorFocus = null;
}

floatButton.addEventListener('click', async () => {
  if (!window.isSecureContext || !window.documentPictureInPicture?.requestWindow) {
    status.textContent = 'Zwevend venster niet ondersteund. Gebruik het normale venster.';
    return;
  }
  if (floating || opening) return;

  opening = true;
  priorFocus = document.activeElement;
  floatButton.disabled = true;
  let opened = null;

  try {
    opened = await window.documentPictureInPicture.requestWindow({
      width: 360,
      height: 420
    });
    floating = opened;
    const doc = opened.document;
    doc.documentElement.lang = 'nl';
    doc.documentElement.dataset.floating = '';
    doc.title = 'CoLaib';

    const stylesheet = doc.createElement('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = new URL('style.css', document.baseURI).href;
    doc.head.append(stylesheet);

    opened.addEventListener('pagehide', () => {
      if (floating === opened) returnToMainWindow();
    }, { once: true });

    doc.body.append(panel);
    opening = false;
    status.textContent = '';
    const focusTarget = panel.querySelector('summary, button:not([disabled]), a[href]');
    focusTarget?.focus();
  } catch {
    // If requestWindow succeeded but adoption failed, also close the orphaned window.
    if (opened && !opened.closed) opened.close();
    if (floating === opened || !floating) returnToMainWindow();
    status.textContent = 'Zwevend venster kon niet worden geopend. Gebruik het normale venster.';
  }
});
