'use strict';
const panel = document.querySelector('#cockpit');
const floatButton = document.querySelector('#float');
const ack = document.querySelector('#ack');
const status = document.querySelector('#float-status');
let floating = null;
ack.addEventListener('click', () => {
  // The panel may have been adopted by the floating document.
  panel.querySelector('#ack-status').textContent = 'Gezien; geen goedkeuring gegeven.';
  ack.disabled = true;
});
floatButton.addEventListener('click', async () => {
  if (!('documentPictureInPicture' in window)) {
    status.textContent = 'Zwevend venster niet ondersteund in deze browser.';
    return;
  }
  if (floating) return;
  floatButton.disabled = true;
  try {
    floating = await window.documentPictureInPicture.requestWindow({width:360,height:420});
    const doc = floating.document;
    doc.documentElement.lang = 'nl';
    doc.documentElement.dataset.floating = '';
    doc.title = 'CoLaib';
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL('style.css', document.baseURI).href;
    doc.head.append(link);
    const opened = floating;
    floating.addEventListener('pagehide', () => {
      if (floating !== opened) return;
      document.body.append(panel);
      floating = null;
      floatButton.disabled = false;
      floatButton.focus();
    }, {once:true});
    doc.body.append(panel);
    status.textContent = '';
  } catch {
    const failed = floating;
    floating = null;
    if (failed) failed.close();
    document.body.append(panel);
    floatButton.disabled = false;
    status.textContent = 'Zwevend venster kon niet worden geopend.';
  }
});