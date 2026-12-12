const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const axe = require('axe-core');

const prototypeUrl = process.env.COLAIB_PROTOTYPE_URL || 'http://localhost:3000';

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.COLAIB_CHROMIUM
  });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 420 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(prototypeUrl);
    await page.addScriptTag({ content: axe.source });
    async function audit(floating = false) {
      const result = await page.evaluate(async ({ floating, axeSource }) => {
        const win = floating ? documentPictureInPicture.window : window;
        if (floating) win.eval(axeSource);
        const root = win.document.documentElement;
        return {
          reflow: root.scrollWidth <= root.clientWidth,
          violations: (await win.axe.run({
            runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
          })).violations.map(({ id }) => id)
        };
      }, { floating, axeSource: axe.source });
      assert.deepEqual(result, { reflow: true, violations: [] });
    }
    async function checkTextScaling(floating = false) {
      const result = await page.evaluate(floating => {
        const win = floating ? documentPictureInPicture.window : window;
        const root = win.document.documentElement;
        const sizes = () => ['h3', '#ack'].map(selector =>
          parseFloat(win.getComputedStyle(win.document.querySelector(selector)).fontSize));
        const original = sizes();
        root.style.fontSize = '200%';
        const scaled = sizes();
        const fits = root.scrollWidth <= root.clientWidth;
        root.style.removeProperty('font-size');
        return { original, scaled, fits };
      }, floating);
      assert.deepEqual(result.scaled, result.original.map(size => size * 2));
      assert.equal(result.fits, true);
    }
    await audit();
    await checkTextScaling();
    assert.equal(await page.locator('#result-label').textContent(), 'Nieuw resultaat');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'float');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => documentPictureInPicture.window?.document.activeElement?.id === 'return');
    await page.waitForFunction(() => documentPictureInPicture.window?.document.styleSheets.length === 1);
    assert.equal(await page.locator('#float-status').textContent(), 'CoLaib staat in het zwevende venster.');
    await audit(true);
    const floatingSource = await page.evaluate(() =>
      documentPictureInPicture.window.document.querySelector('#action-source').href);
    assert.equal(floatingSource, new URL('atlas-ontwerp.html', page.url()).href);
    const [floatingSourcePage] = await Promise.all([
      page.context().waitForEvent('page'),
      page.evaluate(() => {
        const floatingDocument = documentPictureInPicture.window.document;
        floatingDocument.querySelector('#action details').open = true;
        floatingDocument.querySelector('#action-source').click();
      }),
    ]);
    await floatingSourcePage.getByRole('heading', { name: 'Ontwerpdossier Atlas' }).waitFor();
    assert.equal(floatingSourcePage.url(), floatingSource);
    assert.equal(await page.evaluate(() => Boolean(documentPictureInPicture.window)), true);
    await floatingSourcePage.close();
    await checkTextScaling(true);
    const floatingState = await page.evaluate(() => {
      const doc = documentPictureInPicture.window.document;
      doc.querySelector('#action details').open = false;
      const button = doc.querySelector('#ack');
      button.focus();
      button.click();
      return {
        focused: doc.activeElement === button,
        disabled: button.getAttribute('aria-disabled'),
        label: doc.querySelector('#result-label').textContent,
        announcement: doc.querySelector('#ack-status').textContent
      };
    });
    assert.deepEqual(floatingState, {
      focused: true,
      disabled: 'true',
      label: 'Gezien resultaat',
      announcement: 'Gezien; geen goedkeuring gegeven.'
    });
    await page.evaluate(() => documentPictureInPicture.window.document.querySelector('#return').click());
    await page.waitForFunction(() => document.activeElement.id === 'float' && !!document.querySelector('#cockpit'));
    assert.equal(await page.locator('#ack').getAttribute('aria-disabled'), 'true');
    assert.equal(await page.locator('#result-label').textContent(), 'Gezien resultaat');
    assert.equal(await page.getByRole('heading', { name: 'Actie · Ontwerp beoordelen' }).count(), 1);
    assert.equal(await page.getByRole("heading", { name: "Blokkade · Testomgeving onbereikbaar" }).count(), 1);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !!documentPictureInPicture.window);
    await page.locator('#float').click();
    await page.waitForFunction(() => document.activeElement.id === 'float' && !!document.querySelector('#cockpit'));
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !!documentPictureInPicture.window);
    await page.evaluate(() => documentPictureInPicture.window.close());
    await page.waitForFunction(() => document.activeElement.id === 'float' && !!document.querySelector('#cockpit'));
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !!documentPictureInPicture.window?.document.querySelector('#cockpit'));
    await page.evaluate(() => {
      const floating = documentPictureInPicture.window;
      floating.document.querySelector('link[rel="stylesheet"]').dispatchEvent(new floating.Event('error'));
    });
    await page.waitForFunction(() => !documentPictureInPicture.window && document.activeElement.id === 'float');
    assert.equal(await page.locator('#cockpit').isVisible(), true);
    assert.match(await page.locator('#float-status').textContent(), /opmaak.*kon niet laden/);
    assert.equal(await page.locator('#result-label').textContent(), 'Gezien resultaat');
    await page.reload();
    assert.equal(await page.locator('#result-label').textContent(), 'Nieuw resultaat');
    assert.equal(await page.locator('#ack').isEnabled(), true);
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'float');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.tagName), 'SUMMARY');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#action details').getAttribute('open'), '');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'action-source');
    await page.keyboard.press('Tab');
    const acknowledgeFocus = await page.evaluate(() => {
      const active = document.activeElement;
      const bounds = active.getBoundingClientRect();
      return {
        id: active.id,
        visible: bounds.top >= 0 && bounds.bottom <= innerHeight,
        outlined: getComputedStyle(active).outlineStyle !== 'none',
      };
    });
    assert.deepEqual(acknowledgeFocus, { id: 'ack', visible: true, outlined: true });
    await page.keyboard.press('Space');
    assert.equal(await page.locator('#result-label').textContent(), 'Gezien resultaat');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'ack');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'action-source');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await page.evaluate(() => document.activeElement.tagName), 'SUMMARY');
    await page.keyboard.press('Tab');
    const [openedSource] = await Promise.all([
      page.waitForEvent('popup'),
      page.keyboard.press('Enter'),
    ]);
    await openedSource.getByRole('heading', { name: 'Ontwerpdossier Atlas' }).waitFor();
    assert.equal(openedSource.url(), floatingSource);
    await openedSource.close();
    await page.clock.install();
    const offline = page.getByText('Offline proef (gesimuleerd)', { exact: true });
    const offlineStatus = page.locator('#offline-status');
    const start = page.getByRole('button', { name: 'Start proefopdracht', exact: true });
    await offline.focus();
    await page.keyboard.press('Enter');
    assert.equal(await offlineStatus.textContent(), 'Nog niet gestart.');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'offline-start');
    await page.keyboard.press('Enter');
    assert.equal(await start.getAttribute('aria-disabled'), 'true');
    assert.equal(await offlineStatus.textContent(), 'Proefopdracht loopt…');
    await offline.focus();
    await page.keyboard.press('Enter');
    assert.equal(await offlineStatus.isVisible(), false);
    await page.getByRole('heading', { name: 'Nova', exact: true }).scrollIntoViewIfNeeded();
    await page.clock.fastForward(2500);
    await offline.focus();
    await page.keyboard.press('Enter');
    assert.equal(await offlineStatus.isVisible(), true);
    assert.match(await offlineStatus.textContent(), /afgerond.*Fictief resultaat/);
    const restart = page.getByRole('button', { name: 'Proefopdracht opnieuw starten', exact: true });
    assert.equal(await restart.getAttribute('aria-disabled'), null);
    await page.addScriptTag({ content: axe.source });
    await audit();
    assert.deepEqual(errors, []);
    for (const [mode, message] of [
      ['unsupported', /niet ondersteund/],
      ['rejected', /kon niet worden geopend/]
    ]) {
      const fallback = await browser.newPage();
      await fallback.addInitScript(mode => {
        Object.defineProperty(window, 'documentPictureInPicture', {
          value: mode === 'unsupported' ? undefined : {
            requestWindow: async () => { throw new Error('test rejection'); }
          }
        });
      }, mode);
      await fallback.goto(prototypeUrl);
      await fallback.locator('#float').click();
      assert.match(await fallback.locator('#float-status').textContent(), message);
      assert.equal(await fallback.locator('#cockpit').isVisible(), true);
      assert.equal(await fallback.locator('#float').isEnabled(), true);
      await fallback.close();
    }
    console.log('Passed: narrow reflow, text scaling, axe main/PiP, keyboard navigation and activation, PiP focus/style, acknowledgement, return/reopen/native close, API and stylesheet fallback.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
