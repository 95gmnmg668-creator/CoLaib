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
    assert.equal(await page.evaluate(() => document.activeElement.id), 'density');
    await page.keyboard.press('Space');
    assert.equal(await page.locator('#density').getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'float');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => documentPictureInPicture.window?.document.activeElement?.id === 'return');
    await page.waitForFunction(() => documentPictureInPicture.window?.document.styleSheets.length === 1);
    assert.equal(await page.evaluate(() => {
      const doc = documentPictureInPicture.window.document;
      return doc.querySelector('#cockpit').classList.contains('is-compact') &&
        doc.querySelector('#density').nextElementSibling.id === 'return';
    }), true);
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
    assert.equal(await page.locator('#density').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#density + #float').count(), 1);
    assert.equal(await page.locator('#ack').getAttribute('aria-disabled'), 'true');
    assert.equal(await page.locator('#result-label').textContent(), 'Gezien resultaat');
    assert.equal(await page.getByRole('heading', { name: 'Atlas · Kies de indeling' }).count(), 1);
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
    assert.equal(await page.locator('#window-controls > #density + #float').count(), 1);
    assert.equal(await page.locator('#density').isVisible(), true);
    assert.equal(await page.locator('#result-label').textContent(), 'Gezien resultaat');
    await page.reload();
    assert.equal(await page.locator('#result-label').textContent(), 'Nieuw resultaat');
    assert.equal(await page.locator('#ack').isEnabled(), true);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'float');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.tagName), 'SUMMARY');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#action details').getAttribute('open'), '');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'action-source');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.name), 'layout');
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
    assert.equal(await page.evaluate(() => document.activeElement.name), 'layout');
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
    await page.getByRole('button', { name: 'Laad voorbeeldstatus' }).click();
    await page.getByRole('heading', { name: 'voorbeeld/atlas', exact: true }).waitFor();
    assert.equal(await page.getByRole('heading', { name: 'Projecten', exact: true }).count(), 1);
    const atlas = page.getByRole('heading', { name: 'Atlas', exact: true });
    assert.equal(await atlas.isVisible(), true);
    const statusFile = page.getByLabel('CoLaib-statusbestand (JSON)');
    const snapshot = {
      repo: 'voorbeeld/tijdelijke-test',
      observedAt: '2026-12-01T10:00:00Z',
      live: false,
      humanActions: [{ what: 'Fictieve beslissing', source: { url: 'https://github.com/example/demo/issues/1' } }],
      results: [{ what: 'Fictief resultaat', source: { url: 'http://example.test/unsafe' } }],
      blockers: [{ what: 'Fictieve blokkade' }],
      executions: [{ agent: 'Codex', state: 'completed', verified: true, boundToDispatch: true,
        source: { url: 'https://github.com/example/demo/actions/runs/101' } },
      { agent: 'Codex', state: 'completed', verified: true, boundToDispatch: false }],
    };
    await statusFile.setInputFiles({
      name: 'snapshot.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(snapshot)),
    });
    const project = page.getByRole('heading', { name: snapshot.repo, exact: true });
    await project.waitFor();
    assert.equal(await atlas.isVisible(), false);
    assert.deepEqual(await page.locator('.snapshot-items li').allTextContents(), [
      'Fictieve beslissing Bron op GitHub (nieuw tabblad)',
      'Fictief resultaat',
      'Fictieve blokkade',
      'Codex · Afgerond · Geverifieerd Bron op GitHub (nieuw tabblad)',
      'Codex · Afgerond',
    ]);
    assert.equal(await page.locator('.snapshot-items a').first().getAttribute('href'), snapshot.humanActions[0].source.url);
    assert.equal(await page.locator('.snapshot-time').getAttribute('datetime'), snapshot.observedAt);
    assert.match(await page.locator('.snapshot-age').textContent(), /\d+ dagen oud/);
    const second = { ...snapshot, repo: 'voorbeeld/tweede-project', observedAt: '2026-12-02T10:00:00Z', results: [{ what: 'Tweede fictief resultaat' }] };
    await statusFile.setInputFiles({
      name: 'second.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(second)),
    });
    await page.getByText('Tweede fictief resultaat', { exact: true }).waitFor();
    const cards = page.locator('.snapshot-card');
    assert.equal(await cards.count(), 2);
    assert.deepEqual(await cards.locator('summary h4').allTextContents(), [snapshot.repo, second.repo]);
    assert.deepEqual(await cards.locator('time').evaluateAll(times => times.map(time => time.dateTime)),
      [snapshot.observedAt, second.observedAt]);
    // The project name must stay a heading in the accessibility tree, inside a named disclosure.
    assert.match(await cards.first().ariaSnapshot(), /heading "voorbeeld\/tijdelijke-test" \[level=4\]/);
    const newerTime = await cards.nth(1).locator('time').getAttribute('datetime');
    await statusFile.setInputFiles({
      name: 'older.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ ...second, observedAt: '2026-12-01T09:00:00Z', results: [{ what: 'Verouderd resultaat' }] })),
    });
    await page.getByText(/^Overgeslagen: deze momentopname is ouder/).waitFor();
    assert.equal(await cards.count(), 2);
    assert.equal(await cards.nth(1).locator('time').getAttribute('datetime'), newerTime);
    assert.equal(await page.getByText('Verouderd resultaat').count(), 0);
    assert.equal(await page.getByLabel('Geladen project').inputValue(), 'repo:' + second.repo);
    await cards.first().locator('summary').focus();
    await page.keyboard.press('Enter');
    assert.equal(await cards.first().getAttribute('open'), null);
    const loadedProject = page.getByLabel('Geladen project');
    await loadedProject.selectOption({ label: snapshot.repo });
    await project.waitFor();
    assert.notEqual(await cards.first().getAttribute('open'), null);
    await loadedProject.selectOption({ label: second.repo });
    await page.getByText('Tweede fictief resultaat', { exact: true }).waitFor();
    await loadedProject.selectOption({ label: snapshot.repo });
    await project.waitFor();

    await statusFile.setInputFiles({ name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('<html>') });
    await page.getByText('Dit bestand bevat geen leesbare JSON. De vorige momentopname blijft zichtbaar.').waitFor();
    assert.equal(await project.isVisible(), true);
    assert.equal(await atlas.isVisible(), false);
    await page.addScriptTag({ content: axe.source });
    await audit();
    await page.getByRole('button', { name: 'Laad voorbeeldstatus' }).click();
    await atlas.waitFor();
    assert.equal(await project.isVisible(), false);
    assert.equal(await cards.count(), 1);
    await loadedProject.selectOption({ label: second.repo });
    assert.equal(await cards.count(), 2);
    await page.getByText('Tweede fictief resultaat', { exact: true }).waitFor();

    await page.clock.install({ time: new Date('2026-12-01T10:00:00Z') });
    const publishedUrl = 'https://95gmnmg668-creator.github.io/CoLaib/snapshot.json';
    const published = { ...snapshot, repo: '95gmnmg668-creator/CoLaib' };
    let publication = published;
    await page.route(publishedUrl, route => publication
      ? route.fulfill({ json: publication, headers: { 'Access-Control-Allow-Origin': '*' } })
      : route.fulfill({ status: 503, headers: { 'Access-Control-Allow-Origin': '*' } }));
    await page.reload();
    const refresh = page.getByRole('button', { name: 'Ververs CoLaib-status' });
    await refresh.click();
    await page.getByText('Laatste gepubliceerde CoLaib-momentopname geladen.').waitFor();
    assert.equal(await page.locator('.snapshot-time').getAttribute('datetime'), published.observedAt);
    assert.doesNotMatch(await page.locator('.snapshot-age').textContent(), /Verouderd/);
    await page.clock.fastForward(31 * 60 * 1000);
    await page.getByText(/31 minuten oud.*Verouderd/).waitFor();
    publication = null;
    await refresh.click();
    await page.getByText('Verversen mislukt: de publicatie is niet beschikbaar (HTTP 503). De vorige momentopname blijft zichtbaar.').waitFor();
    const refreshError = page.locator('.snapshot-card .snapshot-error');
    assert.equal(await refreshError.textContent(), 'Verversen mislukt: de publicatie is niet beschikbaar (HTTP 503).');
    await cards.first().locator('summary').click();
    assert.equal(await refreshError.isVisible(), true);
    await cards.first().locator('summary').click();
    await page.addScriptTag({ content: axe.source });
    await audit();
    assert.equal(await page.locator('.snapshot-time').getAttribute('datetime'), published.observedAt);
    assert.equal(await page.getByRole('heading', { name: published.repo, exact: true }).isVisible(), true);
    publication = { ...published, observedAt: '2026-12-01T10:31:00Z' };
    await refresh.click();
    await page.getByText('Laatste gepubliceerde CoLaib-momentopname geladen.').waitFor();
    assert.doesNotMatch(await page.locator('.snapshot-age').textContent(), /Verouderd/);
    assert.equal(await cards.count(), 1);
    assert.equal(await page.locator('.snapshot-time').getAttribute('datetime'), publication.observedAt);
    assert.equal(await refreshError.count(), 0);
    const newest = publication.observedAt;
    publication = published;
    await refresh.click();
    await page.getByText(/^Overgeslagen: deze momentopname is ouder/).waitFor();
    assert.equal(await page.locator('.snapshot-time').getAttribute('datetime'), newest);
    for (const [respond, reason] of [
      [route => route.abort('failed'), 'geen verbinding met de publicatie.'],
      [route => route.fulfill({ body: '<html>', headers: { 'Access-Control-Allow-Origin': '*' } }), 'de publicatie bevat geen leesbare JSON.'],
      [route => route.fulfill({ json: snapshot, headers: { 'Access-Control-Allow-Origin': '*' } }), 'de publicatie hoort bij een ander project.'],
    ]) {
      await page.route(publishedUrl, respond, { times: 1 });
      await refresh.click();
      await page.getByText('Verversen mislukt: ' + reason + ' De vorige momentopname blijft zichtbaar.').waitFor();
      assert.equal(await refreshError.textContent(), 'Verversen mislukt: ' + reason);
      assert.equal(await page.locator('.snapshot-time').getAttribute('datetime'), newest);
    }
    // A reachable publication clears the error, even when its older snapshot is skipped.
    await refresh.click();
    await page.getByText(/^Overgeslagen: deze momentopname is ouder/).waitFor();
    assert.equal(await refreshError.count(), 0);
    assert.equal(await page.locator('.snapshot-time').getAttribute('datetime'), newest);
    // An impossible future time must not lock out every later status.
    publication = { ...published, observedAt: '2099-01-01T00:00:00Z' };
    await refresh.click();
    await page.getByText('Laatste gepubliceerde CoLaib-momentopname geladen.').waitFor();
    publication = { ...published, observedAt: newest };
    await refresh.click();
    await page.waitForFunction(expected =>
      document.querySelector('.snapshot-time').dateTime === expected, newest);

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
    for (const withRecovery of [false, true]) {
      const demo = await browser.newPage({ viewport: { width: 320, height: 420 } });
      await demo.clock.install();
      const url = new URL(prototypeUrl);
      url.searchParams.set('offline-signaal', withRecovery ? 'limiet-met-hersteltijd' : 'limiet');
      await demo.goto(url.href);
      const limit = demo.locator('#offline-limit');
      assert.equal(await limit.isVisible(), false);
      await demo.getByRole('radio', { name: 'Compacte indeling' }).check();
      await demo.getByRole('button', { name: 'Go', exact: true }).click();
      await demo.clock.runFor(1200);
      assert.equal(await demo.locator('#offline-status').textContent(), 'Wacht op bevestiging (gesimuleerd)');
      assert.equal(await limit.isVisible(), false);
      await demo.clock.runFor(1800);
      assert.equal(await limit.isVisible(), true);
      assert.equal(await limit.getByRole('button').count(), 0);
      assert.match(await demo.locator('#offline-status').textContent(), /Uitwerken van het zoekscherm wacht.*Gebruikslimiet bereikt/);
      assert.equal(await demo.locator('#offline-last-signal').isVisible(), false);
      const recovery = demo.locator('#offline-recovery');
      assert.equal(await recovery.isVisible(), withRecovery);
      if (withRecovery) {
        const timestamp = await recovery.locator('time').getAttribute('datetime');
        assert.ok(Number.isFinite(Date.parse(timestamp)));
        await demo.clock.fastForward(16 * 60 * 1000);
        assert.equal(await limit.isVisible(), true);
      } else {
        assert.equal(await recovery.locator('time').getAttribute('datetime'), null);
      }
      await demo.addScriptTag({ content: axe.source });
      const violations = await demo.evaluate(async () => (await axe.run({
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
      })).violations.map(({ id }) => id));
      assert.deepEqual(violations, []);
      await demo.close();
    }
    for (const missing of [false, true]) {
      const demo = await browser.newPage({ viewport: { width: 320, height: 420 } });
      await demo.clock.install();
      const url = new URL(prototypeUrl);
      if (missing) url.searchParams.set('offline-signaal', 'uitblijft');
      await demo.goto(url.href);
      const go = demo.getByRole('button', { name: 'Go', exact: true });
      assert.equal(await go.isDisabled(), true);
      assert.equal(await demo.locator('#offline-choice input:checked').count(), 0);
      await demo.getByRole('radio', { name: 'Compacte indeling' }).focus();
      await demo.keyboard.press('Space');
      const selection = missing ? 'Compacte indeling' : 'Ruime indeling';
      if (!missing) await demo.keyboard.press('ArrowRight');
      await go.focus();
      await demo.keyboard.press('Enter');
      assert.equal(await demo.locator('#action').isVisible(), false);
      assert.equal(await demo.locator('#offline-decision').textContent(), 'Keuze bevestigd: ' + selection);
      assert.equal(await demo.locator('#offline-status').textContent(), 'Offline proef (gesimuleerd)');
      assert.equal(await demo.locator('#offline-last-signal').isVisible(), false);
      await demo.clock.fastForward(1250);
      assert.equal(await demo.locator('#offline-status').textContent(), 'Wacht op bevestiging (gesimuleerd)');
      if (!missing) {
        await demo.locator('#float').click();
        await demo.waitForFunction(() => documentPictureInPicture.window?.document.querySelector('#cockpit'));
        await demo.clock.fastForward(1850);
        const working = await demo.evaluate(() => {
          const doc = documentPictureInPicture.window.document;
          return { status: doc.querySelector('#offline-status').textContent,
            timestamp: doc.querySelector('#offline-last-signal time').dateTime };
        });
        assert.equal(working.status, 'Bezig (gesimuleerd)');
        assert.ok(Number.isFinite(Date.parse(working.timestamp)));
        await demo.evaluate(() => documentPictureInPicture.window.close());
        await demo.locator('#offline-status').waitFor();
      }
      await demo.clock.fastForward(12100);
      assert.match(await demo.locator('#offline-status').textContent(), /^Actuele status onbekend/);
      assert.equal(await demo.locator('#offline-limit').isVisible(), false);
      assert.equal(await demo.locator('#offline-last-signal').isVisible(), !missing);
      assert.ok(await demo.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await demo.close();
    }
    const queues = await browser.newPage({ viewport: { width: 320, height: 420 } });
    await queues.clock.install();
    await queues.goto(prototypeUrl);
    const atlasPause = queues.getByRole('button', { name: 'Wachtrij van Atlas pauzeren' });
    const atlasResume = queues.getByRole('button', { name: 'Wachtrij van Atlas hervatten' });
    const novaPause = queues.getByRole('button', { name: 'Wachtrij van Nova pauzeren' });
    const novaResume = queues.getByRole('button', { name: 'Wachtrij van Nova hervatten' });
    await atlasPause.focus();
    await queues.keyboard.press('Space');
    assert.equal(await atlasResume.isVisible(), true);
    assert.equal(await novaPause.isVisible(), true);
    await queues.getByRole('radio', { name: 'Compacte indeling' }).check();
    await queues.getByRole('button', { name: 'Go', exact: true }).click();
    const queueRunStatus = queues.locator('#offline-status');
    await queues.clock.fastForward(14000);
    assert.match(await queueRunStatus.textContent(), /Taak wacht in gepauzeerde wachtrij/);
    await novaPause.click();
    await atlasResume.click();
    await atlasPause.click();
    await queues.clock.fastForward(14000);
    assert.match(await queueRunStatus.textContent(), /Taak wacht in gepauzeerde wachtrij/);
    await atlasResume.click();
    assert.equal(await novaResume.isVisible(), true);
    await queues.clock.runFor(3000);
    assert.equal(await queueRunStatus.textContent(), 'Bezig (gesimuleerd)');
    await atlasPause.click();
    assert.equal(await queueRunStatus.textContent(), 'Bezig (gesimuleerd)');
    await queues.locator('#float').click();
    await queues.waitForFunction(() => documentPictureInPicture.window?.document.querySelector('#cockpit'));
    assert.equal(await queues.evaluate(() => {
      const doc = documentPictureInPicture.window.document;
      return doc.querySelectorAll('[data-queue-project][data-paused]').length;
    }), 2);
    await queues.evaluate(() => documentPictureInPicture.window.close());
    await atlasResume.waitFor();
    await queues.close();

    console.log('Passed: narrow reflow, text scaling, axe main/PiP, keyboard navigation and activation, PiP focus/style, acknowledgement, return/reopen/native close, API and stylesheet fallback.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
