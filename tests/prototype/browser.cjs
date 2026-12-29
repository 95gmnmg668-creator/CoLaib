const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const axe = require('axe-core');

const prototypeUrl = process.env.COLAIB_PROTOTYPE_URL || 'http://localhost:3000';

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.COLAIB_CHROMIUM
  });
  try {
    // The accessibility checker is injected, which the content security policy rightly blocks.
    const page = await browser.newPage({ viewport: { width: 320, height: 420 }, bypassCSP: true });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(prototypeUrl);
    await page.addScriptTag({ content: axe.source });
    async function audit(floating = false) {
      const result = await page.evaluate(async ({ floating, axeSource }) => {
        const win = floating ? documentPictureInPicture.window : window;
        if (floating) win.eval(axeSource);
        const root = win.document.documentElement;
        // Judge the final colours, not a frame halfway through a short animation.
        for (const animation of win.document.getAnimations()) {
          if (Number.isFinite(animation.effect.getComputedTiming().endTime)) animation.finish();
        }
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
    const focusedId = () => page.evaluate(() => document.activeElement.id);
    const atlasResult = page.locator('#atlas .project-events li strong').first();
    assert.equal(await atlasResult.textContent(), 'Nieuw resultaat');
    const blockedFilter = page.getByRole('button', { name: 'Geblokkeerd', exact: true });
    const runningFilter = page.getByRole('button', { name: 'Bezig', exact: true });
    await page.keyboard.press('Tab');
    assert.equal(await blockedFilter.evaluate(button => button === document.activeElement), true);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    assert.equal(await focusedId(), 'density');
    await page.keyboard.press('Space');
    assert.equal(await page.locator('#density').getAttribute('aria-pressed'), 'true');
    await audit();
    await page.keyboard.press('Tab');
    assert.equal(await focusedId(), 'float');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => documentPictureInPicture.window?.document.activeElement?.id === 'float');
    await page.waitForFunction(() => documentPictureInPicture.window?.document.styleSheets.length === 1);
    assert.deepEqual(await page.evaluate(() => {
      const doc = documentPictureInPicture.window.document;
      const cockpit = doc.querySelector('#cockpit');
      return [cockpit.classList.contains('is-compact'), cockpit.classList.contains('is-floating'),
        doc.querySelector('#density').nextElementSibling.id, doc.querySelector('#float').getAttribute('aria-label')];
    }), [true, true, 'float', 'Terug naar normaal venster']);
    assert.equal(await page.getByText('CoLaib staat in het kleine venster.').isVisible(), true);
    await audit(true);
    await audit();
    const floatingSource = await page.evaluate(() =>
      documentPictureInPicture.window.document.querySelector('#action-source').href);
    assert.equal(floatingSource, new URL('atlas-ontwerp.html', page.url()).href);
    const [floatingSourcePage] = await Promise.all([
      page.context().waitForEvent('page'),
      page.evaluate(() => {
        const floatingDocument = documentPictureInPicture.window.document;
        floatingDocument.querySelector('#atlas').open = true;
        floatingDocument.querySelector('#action-source').click();
      }),
    ]);
    await floatingSourcePage.getByRole('heading', { name: 'Ontwerpdossier Atlas' }).waitFor();
    assert.equal(floatingSourcePage.url(), floatingSource);
    assert.equal(await page.evaluate(() => Boolean(documentPictureInPicture.window)), true);
    await floatingSourcePage.close();
    await checkTextScaling(true);
    // A project link opens the project in place; it must not navigate the floating window.
    assert.deepEqual(await page.evaluate(() => {
      const doc = documentPictureInPicture.window.document;
      const address = doc.location.href;
      doc.querySelector('#blocker .project-link').click();
      return [doc.querySelector('#nova').hidden, doc.activeElement.closest('.project')?.id, doc.location.href === address];
    }), [false, 'nova', true]);
    const floatingState = await page.evaluate(() => {
      const doc = documentPictureInPicture.window.document;
      const button = doc.querySelector('#ack');
      button.focus();
      button.click();
      return {
        focused: doc.activeElement === button,
        disabled: button.getAttribute('aria-disabled'),
        labels: [...doc.querySelectorAll('#atlas [data-result] strong')].map(label => label.textContent),
        signalHidden: doc.querySelector('#atlas .new-result').hidden,
        announcement: doc.querySelector('#atlas [data-acknowledge-status]').textContent
      };
    });
    assert.deepEqual(floatingState, {
      focused: true,
      disabled: 'true',
      labels: ['Gezien', 'Gezien'],
      signalHidden: true,
      announcement: 'Gezien; geen goedkeuring gegeven.'
    });
    // Seeing a result is not approval: the action stays open.
    assert.equal(await page.evaluate(() =>
      documentPictureInPicture.window.document.querySelectorAll('.notice.needs-owner').length), 1);
    const returned = () => page.waitForFunction(() =>
      document.activeElement.id === 'float' && !!document.querySelector('#cockpit')
      && !document.querySelector('#cockpit').classList.contains('is-floating'));
    await page.evaluate(() => documentPictureInPicture.window.document.querySelector('#float').click());
    await returned();
    assert.equal(await page.locator('#float-home').isVisible(), false);
    assert.equal(await page.locator('#density').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#density + #float').count(), 1);
    assert.equal(await page.locator('#ack').getAttribute('aria-disabled'), 'true');
    assert.equal(await atlasResult.textContent(), 'Gezien');
    assert.equal(await page.getByRole('heading', { name: 'Geef akkoord op de voorgestelde indeling' }).count(), 1);
    assert.equal(await page.getByRole('heading', { name: 'Bevestig toegang tot de testomgeving' }).count(), 1);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !!documentPictureInPicture.window);
    // The overlay also works in the floating window and closes when the dashboard returns.
    assert.equal(await page.evaluate(() => {
      const doc = documentPictureInPicture.window.document;
      doc.querySelector('.preview-toggle').click();
      return doc.querySelector('#preview-dialog').matches(':modal');
    }), true);
    await page.locator('#float-return').click();
    await returned();
    assert.equal(await page.locator('#preview-dialog').getAttribute('open'), null);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !!documentPictureInPicture.window);
    await page.evaluate(() => documentPictureInPicture.window.close());
    await returned();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !!documentPictureInPicture.window?.document.querySelector('#cockpit'));
    await page.evaluate(() => {
      const floating = documentPictureInPicture.window;
      floating.document.querySelector('link[rel="stylesheet"]').dispatchEvent(new floating.Event('error'));
    });
    await page.waitForFunction(() => !documentPictureInPicture.window && document.activeElement.id === 'float');
    assert.equal(await page.locator('#cockpit').isVisible(), true);
    assert.match(await page.locator('#float-status').textContent(), /opmaak.*kon niet laden/);
    assert.equal(await page.locator('.window-controls > #density + #float').count(), 1);
    assert.equal(await page.locator('#density').isVisible(), true);
    assert.equal(await atlasResult.textContent(), 'Gezien');
    await page.reload();
    assert.equal(await atlasResult.textContent(), 'Nieuw resultaat');
    assert.equal(await page.locator('#ack').isEnabled(), true);

    // Filters: a project that needs the owner is always visible, the others on request.
    const visibleProjects = () => page.locator('.project:visible h3').allTextContents();
    assert.deepEqual(await visibleProjects(), ['Atlas']);
    await blockedFilter.click();
    assert.equal(await blockedFilter.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await visibleProjects(), ['Atlas', 'Nova']);
    assert.equal(await page.locator('#filter-feedback').textContent(), '2 projecten zichtbaar.');
    await runningFilter.click();
    assert.deepEqual(await visibleProjects(), ['Atlas', 'Nova', 'Orion']);
    await blockedFilter.click();
    await runningFilter.click();
    assert.deepEqual(await visibleProjects(), ['Atlas']);

    // Pulse: only for a confirmed long blocker, can be paused, and off with reduced motion.
    const pulse = () => page.locator('#blocker .symbol').evaluate(symbol => getComputedStyle(symbol).animationName);
    const pause = page.getByRole('checkbox', { name: 'Puls pauzeren' });
    assert.equal(await pulse(), 'blocker-pulse');
    await pause.press('Space');
    assert.equal(await pulse(), 'none');
    await pause.press('Space');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await pulse(), 'none');
    await page.emulateMedia({ reducedMotion: null });

    await page.locator('#float').focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    const focusedText = () => page.evaluate(() => document.activeElement.textContent);
    // A visual proposal is shown before the answer and can be enlarged in place.
    const proposal = page.getByRole('img', { name: /^Zoekscherm met vijf diensten/ });
    assert.equal(await proposal.evaluate(image => image.complete && image.naturalWidth > 0), true);
    assert.equal(await focusedText(), 'Groter bekijken');
    const overlay = page.getByRole('dialog', { name: 'Geef akkoord op de voorgestelde indeling' });
    const positions = () => page.evaluate(() => [...document.querySelectorAll('.notice, #atlas')]
      .map(element => JSON.stringify(element.getBoundingClientRect())));
    const unmoved = await positions();
    await page.keyboard.press('Enter');
    await overlay.waitFor();
    assert.deepEqual(await positions(), unmoved);
    assert.equal(await focusedText(), 'Sluiten');
    assert.equal(await overlay.getByRole('img').evaluate(image => image.complete && image.naturalWidth > 0), true);
    await page.addScriptTag({ content: axe.source });
    await audit();
    await page.keyboard.press('Escape');
    await overlay.waitFor({ state: 'hidden' });
    assert.equal(await focusedText(), 'Groter bekijken');
    await page.locator('#example-attention .preview').click();
    await overlay.waitFor();
    await page.mouse.click(2, 2);
    await overlay.waitFor({ state: 'hidden' });
    await page.locator('.preview-toggle').focus();
    await page.keyboard.press('Tab');
    assert.equal(await focusedText(), 'Go');
    await page.keyboard.press('Tab');
    assert.equal(await focusedText(), 'Niet akkoord');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.className), 'project-link');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.tagName), 'SUMMARY');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#atlas').getAttribute('open'), '');
    await page.addScriptTag({ content: axe.source });
    await audit();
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
    assert.equal(await atlasResult.textContent(), 'Gezien');
    assert.equal(await focusedId(), 'ack');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    assert.equal(await focusedId(), 'action-source');
    const [openedSource] = await Promise.all([
      page.waitForEvent('popup'),
      page.keyboard.press('Enter'),
    ]);
    await openedSource.getByRole('heading', { name: 'Ontwerpdossier Atlas' }).waitFor();
    assert.equal(openedSource.url(), floatingSource);
    await openedSource.close();
    const atlas = page.getByRole('heading', { name: 'Atlas', exact: true });
    await page.getByText('Projectstatus laden', { exact: true }).click();
    await page.getByRole('button', { name: 'Laad voorbeeldstatus' }).click();
    await page.getByText('Voorbeeldstatus geladen.').waitFor();
    assert.equal(await page.getByRole('heading', { name: 'Projecten', exact: true }).count(), 1);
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
    const project = page.getByRole('heading', { name: 'tijdelijke-test', exact: true });
    await project.waitFor();
    assert.equal(await page.locator('#data-source').textContent(), 'Momentopname, niet live');
    // Real records use the same overview: actions first, then blockers, and never a Go button.
    assert.deepEqual(await page.locator('#snapshot-attention .notice h3').allTextContents(),
      ['Fictieve beslissing', 'Fictieve blokkade']);
    assert.equal(await page.getByRole('button', { name: 'Go', exact: true }).count(), 0);
    assert.equal(await page.locator('.snapshot-card').getAttribute('data-status'), 'decision');
    // The start of a real blocker is unknown, so nothing pulses.
    assert.equal(await page.locator('#snapshot-attention .long-block').count(), 0);
    assert.equal(await page.locator('.pause-pulse').isVisible(), false);
    assert.equal(await page.locator('.snapshot-card').getAttribute('open'), null);
    await page.getByRole('link', { name: 'Bekijk tijdelijke-test' }).first().click();
    assert.equal(await page.evaluate(() => document.activeElement.closest('.project').className.includes('snapshot-card')), true);
    await page.keyboard.press('Enter');
    assert.equal(await atlas.isVisible(), false);
    assert.deepEqual(await page.locator('.snapshot-card .project-events li').allTextContents(), [
      'Actie nodig · Fictieve beslissing Bron op GitHub (nieuw tabblad)',
      'Nieuw resultaat · Fictief resultaat',
      'Geblokkeerd · Fictieve blokkade',
      'Afgerond · Codex · Geverifieerd Bron op GitHub (nieuw tabblad)',
      'Afgerond · Codex',
    ]);
    assert.equal(await page.locator('.snapshot-card .project-events a').first().getAttribute('href'), snapshot.humanActions[0].source.url);
    assert.equal(await page.locator('.snapshot-time').getAttribute('datetime'), snapshot.observedAt);
    assert.match(await page.locator('.snapshot-age').textContent(), /\d+ dagen oud/);
    const second = { ...snapshot, repo: 'voorbeeld/tweede-project', observedAt: '2026-12-02T10:00:00Z', results: [{ what: 'Tweede fictief resultaat' }] };
    await statusFile.setInputFiles({
      name: 'second.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(second)),
    });
    await page.getByRole('heading', { name: 'tweede-project', exact: true }).waitFor();
    const secondResult = page.locator('.project-events li', { hasText: 'Tweede fictief resultaat' });
    assert.equal(await secondResult.isVisible(), false);
    const cards = page.locator('.snapshot-card');
    assert.equal(await cards.count(), 2);
    assert.deepEqual(await cards.locator('summary h3').allTextContents(), ['tijdelijke-test', 'tweede-project']);
    assert.deepEqual(await cards.locator('time').evaluateAll(times => times.map(time => time.dateTime)),
      [snapshot.observedAt, second.observedAt]);
    // The project name must stay a heading in the accessibility tree, inside a named disclosure.
    assert.match(await cards.first().ariaSnapshot(), /heading "tijdelijke-test" \[level=3\]/);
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
    await secondResult.waitFor();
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
    assert.equal(await cards.first().isVisible(), false);
    assert.equal(await page.locator('#data-source').textContent(), 'Fictieve gegevens');
    await loadedProject.selectOption({ label: second.repo });
    assert.equal(await cards.count(), 2);
    await secondResult.waitFor();

    await page.clock.install({ time: new Date('2026-12-01T10:00:00Z') });
    const publishedUrl = 'https://95gmnmg668-creator.github.io/CoLaib/snapshot.json';
    const published = { ...snapshot, repo: '95gmnmg668-creator/CoLaib' };
    let publication = published;
    await page.route(publishedUrl, route => publication
      ? route.fulfill({ json: publication, headers: { 'Access-Control-Allow-Origin': '*' } })
      : route.fulfill({ status: 503, headers: { 'Access-Control-Allow-Origin': '*' } }));
    await page.reload();
    await page.getByText('Projectstatus laden', { exact: true }).click();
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
    assert.equal(await page.getByRole('heading', { name: 'CoLaib', exact: true }).isVisible(), true);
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
    // Refreshing keeps the project open; two owners with the same project name stay distinguishable.
    await cards.first().evaluate(card => { card.open = true; });
    publication = { ...published, observedAt: '2026-12-01T10:31:30Z', humanActions: [], blockers: [], executions: [] };
    await refresh.click();
    await page.getByText('Geen open acties of blokkades.').waitFor();
    assert.notEqual(await cards.first().getAttribute('open'), null);
    assert.equal(await cards.first().getAttribute('data-status'), 'idle');
    assert.equal(await cards.first().isVisible(), true);
    const injected = '<img src=x onerror="window.injected = true">';
    await page.getByLabel('CoLaib-statusbestand (JSON)').setInputFiles({
      name: 'same-name.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ ...published, repo: 'ander/colaib', humanActions: [{
        what: injected, why: injected, where: 'javascript:alert(1)', next: injected,
      }] })),
    });
    await page.getByRole('heading', { name: 'ander/colaib', exact: true }).waitFor();
    assert.deepEqual(await cards.locator('h3').allTextContents(), [published.repo, 'ander/colaib']);
    assert.equal(await page.locator('[data-loaded-content] img, #cockpit a[href^="javascript"]').count(), 0);
    assert.equal(await page.evaluate(() => window.injected), undefined);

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
      const demo = await browser.newPage({ viewport: { width: 320, height: 420 }, bypassCSP: true });
      await demo.clock.install();
      const url = new URL(prototypeUrl);
      url.searchParams.set('offline-signaal', withRecovery ? 'limiet-met-hersteltijd' : 'limiet');
      await demo.goto(url.href);
      const limit = demo.locator('#offline-limit');
      assert.equal(await limit.isVisible(), false);
      await demo.getByRole('button', { name: 'Go', exact: true }).click();
      await demo.clock.runFor(6000);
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
      // Judge the page after the settled action has faded out.
      await demo.locator('.notice-resolved').waitFor({ state: 'hidden' });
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
      const row = demo.locator('#example-attention .notice').first();
      assert.match(await row.textContent(), /Daarna kan Codex het zoekscherm uitwerken/);
      const layout = () => demo.evaluate(() => [...document.querySelectorAll(
        '#example-attention .notice, #example-attention h3, #example-attention .continue-action, #atlas')]
        .map(element => JSON.stringify(element.getBoundingClientRect())));
      await go.focus();
      const before = await layout();
      await demo.keyboard.press('Enter');
      assert.equal(await row.locator('.kind').textContent(), 'Atlas · Akkoord gegeven');
      // The question, the pressed button and everything below stay exactly where they were.
      assert.deepEqual(await layout(), before);
      assert.equal(await demo.getByRole('heading', { name: 'Geef akkoord op de voorgestelde indeling' }).isVisible(), true);
      assert.equal(await go.getAttribute('aria-disabled'), 'true');
      await demo.keyboard.press('Enter');
      assert.match(await row.getByRole('status').textContent(), /^Akkoord gegeven\. .*ongedaan maken/);
      // Nothing is sent or recorded while the answer can still be undone.
      const decision = demo.locator('#atlas-pending-decision');
      await demo.clock.runFor(5000);
      assert.match(await decision.textContent(), /^Actie nodig/);
      assert.equal(await demo.locator('#offline-status').textContent(), 'Wacht op jouw besluit');
      await demo.getByRole('button', { name: 'Ongedaan maken' }).click();
      assert.equal(await row.evaluate(notice => notice.classList.contains('needs-owner')), true);
      assert.equal(await demo.evaluate(() => document.activeElement.textContent), 'Go');
      await demo.clock.runFor(10000);
      assert.equal(await demo.locator('#offline-status').textContent(), 'Wacht op jouw besluit');
      await demo.keyboard.press('Enter');
      // Keyboard focus on undo holds the countdown.
      await demo.keyboard.press('Tab');
      assert.equal(await demo.evaluate(() => document.activeElement.textContent), 'Ongedaan maken');
      await demo.clock.runFor(20000);
      assert.match(await decision.textContent(), /^Actie nodig/);
      await demo.keyboard.press('Shift+Tab');
      await demo.clock.runFor(6200);
      assert.equal(await decision.textContent(), 'Akkoord gegeven · De voorgestelde indeling is bevestigd.');
      assert.notEqual(await demo.locator('#atlas .symbol').textContent(), '▶', 'no start before a signal');
      await demo.locator('.notice-resolved').waitFor({ state: 'hidden' });
      assert.equal(await demo.locator('#atlas').evaluate(project => project.classList.contains('status-updated')), true);
      assert.equal(await demo.evaluate(() => document.activeElement.id), 'attention-title');
      assert.equal(await demo.locator('#blocker').isVisible(), true);
      assert.equal(await demo.locator('#offline-status').textContent(), 'Wacht op bevestiging (gesimuleerd)');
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
        assert.equal(working.status, 'Codex werkt de indeling uit (gesimuleerd)');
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
    // Sending back needs an explanation; the adjusted proposal returns with it, as plain text.
    const sendBack = await browser.newPage({ viewport: { width: 320, height: 700 }, bypassCSP: true });
    await sendBack.clock.install();
    await sendBack.goto(prototypeUrl);
    async function auditAnswers() {
      if (!await sendBack.evaluate(() => Boolean(window.axe))) await sendBack.addScriptTag({ content: axe.source });
      assert.deepEqual(await sendBack.evaluate(async () => [document.documentElement.scrollWidth <= innerWidth,
        (await axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] })).violations.map(({ id }) => id)]), [true, []]);
    }
    await sendBack.getByRole('button', { name: 'Niet akkoord' }).click();
    const reason = sendBack.getByLabel('Wat moet er anders?');
    assert.equal(await reason.evaluate(field => field === document.activeElement), true);
    await sendBack.keyboard.press('Escape');
    assert.equal(await sendBack.evaluate(() => document.activeElement.textContent), 'Niet akkoord');
    await sendBack.keyboard.press('Enter');
    await sendBack.getByRole('button', { name: 'Stuur terug' }).click();
    assert.match(await sendBack.getByRole('alert').textContent(), /^Schrijf kort wat er anders moet/);
    assert.equal(await reason.getAttribute('aria-invalid'), 'true');
    await auditAnswers();
    const explanation = 'Agenda voorop <img src=x>';
    await reason.fill(explanation);
    await sendBack.getByRole('button', { name: 'Stuur terug' }).click();
    await sendBack.getByRole('button', { name: 'Ongedaan maken' }).click();
    assert.equal(await reason.inputValue(), explanation, 'undo keeps the explanation');
    await sendBack.getByRole('button', { name: 'Stuur terug' }).click();
    await sendBack.clock.runFor(6200);
    assert.equal(await sendBack.locator('#offline-status').textContent(), 'Wacht op nieuw voorstel (gesimuleerd)');
    assert.equal(await sendBack.locator('#atlas-pending-decision').textContent(), 'Teruggestuurd · ' + explanation);
    await sendBack.locator('.notice-resolved').waitFor({ state: 'hidden' });
    await sendBack.clock.runFor(4000);
    await sendBack.getByRole('heading', { name: 'Geef akkoord op het aangepaste voorstel' }).waitFor();
    await sendBack.getByText('Aangepast op jouw toelichting: ' + explanation).waitFor();
    assert.deepEqual(await sendBack.locator('#cockpit img').evaluateAll(images => images.map(image => image.getAttribute('src'))), ['atlas-ruim.svg']);
    assert.equal(await sendBack.locator('#offline-status').textContent(), 'Wacht op jouw besluit');

    // Choosing: the advice is shown but not chosen in advance.
    const choiceUrl = new URL(prototypeUrl);
    choiceUrl.searchParams.set('voorbeeld', 'keuze');
    await sendBack.goto(choiceUrl.href);
    const chooseGo = sendBack.getByRole('button', { name: 'Go', exact: true });
    assert.equal(await sendBack.getByRole('radiogroup', { name: 'Kies de indeling van het zoekscherm' }).count(), 1);
    assert.equal(await chooseGo.isDisabled(), true);
    assert.equal(await sendBack.getByRole('radio', { checked: true }).count(), 0);
    const pictures = sendBack.locator('.answer-options .preview');
    assert.equal(await pictures.count(), 2);
    const tops = await pictures.evaluateAll(images => images.map(image => image.getBoundingClientRect().top));
    assert.equal(tops[0], tops[1], 'pictures line up for comparison');
    await auditAnswers();
    await sendBack.getByRole('radio', { name: 'Compacte indeling' }).focus();
    await sendBack.keyboard.press('Space');
    await sendBack.keyboard.press('ArrowDown');
    await chooseGo.click();
    // Looking at the pictures again holds the countdown.
    await sendBack.getByRole('button', { name: 'Groter bekijken' }).click();
    const comparison = sendBack.getByRole('dialog');
    assert.deepEqual(await comparison.locator('figcaption').allTextContents(), ['Compacte indeling', 'Ruime indeling']);
    await auditAnswers();
    await sendBack.clock.runFor(20000);
    assert.match(await sendBack.locator('#atlas-pending-decision').textContent(), /^Actie nodig/);
    await comparison.getByRole('button', { name: 'Sluiten' }).click();
    await sendBack.clock.runFor(6200);
    assert.equal(await sendBack.locator('#atlas-pending-decision').textContent(), 'Gekozen · Ruime indeling');
    await sendBack.clock.runFor(3000);
    assert.equal(await sendBack.locator('#offline-status').textContent(), 'Codex werkt de indeling uit (gesimuleerd)');
    await sendBack.close();

    // Real blockers pulse only when the snapshot itself confirms more than 30 minutes.
    const blocked = await browser.newPage({ viewport: { width: 380, height: 600 } });
    await blocked.goto(prototypeUrl);
    await blocked.getByText('Projectstatus laden', { exact: true }).click();
    for (const [since, long, text] of [
      ['2026-12-01T09:15:00Z', true, 'Langste blokkade: 45 min bij deze momentopname'],
      ['2026-12-01T09:30:00Z', false, 'Langste blokkade: 30 min bij deze momentopname'],
      ['2026-12-01T11:00:00Z', false, null], ['gisteren', false, null], [null, false, null], [undefined, false, null],
    ]) {
      await blocked.getByLabel('CoLaib-statusbestand (JSON)').setInputFiles({
        name: 'blocked.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
          ...snapshot, humanActions: [], blockers: [{ what: 'Geen toegang ' + since, since }],
        })),
      });
      await blocked.getByRole('heading', { name: 'Geen toegang ' + since, exact: true }).waitFor();
      assert.equal(await blocked.locator('#snapshot-attention .long-block').count(), long ? 1 : 0, String(since));
      assert.equal(await blocked.locator('.pause-pulse').isVisible(), long);
      assert.equal(await blocked.getByText('Langste blokkade').count(), text ? 1 : 0);
      if (text) await blocked.getByText(text, { exact: true }).waitFor();
    }
    // An unknown or failed task never looks like everything is fine.
    for (const [state, text, symbol] of [
      ['failed', 'Laatste taak mislukt', '!'], ['iets-nieuws', 'Status van een taak onbekend', '?'], [undefined, 'Status van een taak onbekend', '?'],
      ['requested', 'Wacht op bevestiging', '○'], ['completed', 'Geen open acties of blokkades', '✓'],
    ]) {
      await blocked.getByLabel('CoLaib-statusbestand (JSON)').setInputFiles({
        name: 'task.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
          ...snapshot, humanActions: [], blockers: [], results: [], executions: [{ agent: 'Codex', state }],
        })),
      });
      await blocked.locator('.snapshot-card .project-status', { hasText: text }).waitFor();
      assert.equal(await blocked.locator('.snapshot-card .symbol').textContent(), symbol, String(state));
    }
    // A more urgent signal decides the status, but does not hide a failed or unknown task.
    for (const [states, extra, text, warning] of [
      [['running', 'failed'], {}, 'Bezig bij laatste signaal', '! Een taak is mislukt'],
      [['running', 'iets-nieuws'], {}, 'Bezig bij laatste signaal', '? Status van een taak onbekend'],
      [['failed'], { blockers: [{ what: 'Geen toegang' }] }, 'Geblokkeerd', '! Een taak is mislukt'],
      [['running', 'completed'], {}, 'Bezig bij laatste signaal', null],
    ]) {
      await blocked.getByLabel('CoLaib-statusbestand (JSON)').setInputFiles({
        name: 'tasks.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
          ...snapshot, humanActions: [], blockers: [], results: [], ...extra,
          executions: states.map(state => ({ agent: 'Codex', state })),
        })),
      });
      await blocked.locator('.snapshot-card .project-status', { hasText: text }).waitFor();
      const signals = await blocked.locator('.snapshot-card .project-signal:not(.project-age)').allTextContents();
      assert.deepEqual(signals, warning ? [warning] : [], states.join());
    }
    // Running assignments name who is next; finished ones do not keep a project busy.
    const loadCycles = (page, cycles) => page.getByLabel('CoLaib-statusbestand (JSON)').setInputFiles({
      name: 'cycles.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
        ...snapshot, humanActions: [], blockers: [], results: [], executions: [], cycles,
      })),
    });
    const cycleUrl = 'https://github.com/example/demo/pull/7';
    await loadCycles(blocked, [
      { title: 'Fictieve filters', phase: 'review', waitingOn: 'codex', repairs: 0, url: cycleUrl },
      { title: 'Fictieve datums', phase: 'repair', waitingOn: 'claude', repairs: 1, url: 'https://example.com/7' },
      { title: 'Fictieve tellers', phase: 'done', waitingOn: null, repairs: 2 },
      { title: 'Fictieve proef', phase: 'iets-nieuws', waitingOn: 'iemand', repairs: 0 },
    ]);
    await blocked.locator('.snapshot-card .project-status', { hasText: 'Bezig bij laatste signaal' }).waitFor();
    assert.deepEqual(await blocked.locator('.snapshot-card .project-signal:not(.project-age)').allTextContents(), ['3 opdrachten lopen']);
    await blocked.locator('.snapshot-card summary').click();
    // The rows fade in; contrast only counts once they are fully visible.
    await blocked.locator('.snapshot-card .project-events').evaluate(list => Promise.all(list.getAnimations().map(({ finished }) => finished)));
    const cycleRows = blocked.locator('.snapshot-card .project-events li');
    const rowTexts = (await cycleRows.allTextContents()).map(text => text.replace(/\s+/g, ' ').trim());
    for (const [index, start] of ['Codex is aan zet · Fictieve filters · Review',
      'Claude is aan zet · Fictieve datums · Herstel · 1 herstelronde',
      'Klaar · Fictieve tellers · Afgerond, main is groen · 2 herstelrondes',
      'Onbekend wie aan zet is · Fictieve proef · Status onbekend'].entries()) {
      assert.ok(rowTexts[index].startsWith(start), rowTexts[index]);
    }
    assert.equal(await cycleRows.nth(0).locator('a').getAttribute('href'), cycleUrl);
    assert.equal(await cycleRows.nth(1).locator('a').count(), 0, 'only GitHub links are allowed');
    assert.equal(await blocked.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await blocked.evaluate(axe.source);
    assert.deepEqual(await blocked.evaluate(async () => (await axe.run({
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    })).violations.map(({ id }) => id)), []);
    await loadCycles(blocked, [{ title: 'Fictieve tellers', phase: 'done', waitingOn: null, repairs: 0 }]);
    await blocked.locator('.snapshot-card .project-status', { hasText: 'Geen open acties of blokkades' }).waitFor();
    assert.equal(await blocked.locator('.snapshot-card .project-signal:not(.project-age)').count(), 0);
    await loadCycles(blocked, [{ title: 'Zonder fase' }]);
    await blocked.getByText('Dit JSON-bestand is geen CoLaib-momentopname.').waitFor();
    // The approved backlog follows the assignments; a package with a listed pull request is not shown twice.
    const loadPackages = packages => blocked.getByLabel('CoLaib-statusbestand (JSON)').setInputFiles({
      name: 'packages.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
        ...snapshot, humanActions: [], blockers: [], results: [], executions: [], packages,
        cycles: [{ pr: 7, title: 'Fictieve filters', phase: 'review', waitingOn: 'codex', repairs: 0 }],
      })),
    });
    await loadPackages([
      { issue: 1, title: 'Fictief dubbel', phase: 'busy', waitingOn: 'codex', needs: [], pr: 7 },
      { issue: 2, title: 'Fictief voorstel', phase: 'proposed', waitingOn: 'owner', needs: [], url: 'https://github.com/example/demo/issues/2' },
      { issue: 3, title: 'Fictief werk', phase: 'busy', waitingOn: 'claude', needs: [] },
      { issue: 4, title: 'Fictieve start', phase: 'ready', waitingOn: null, needs: [] },
      { issue: 5, title: 'Fictief vervolg', phase: 'waiting', waitingOn: 'package', needs: [3, 4] },
      { issue: 6, title: 'Fictieve pauze', phase: 'paused', waitingOn: 'claude', needs: [], resetAt: '2026-12-28T20:00:00Z' },
      { issue: 7, title: 'Fictief nieuws', phase: 'iets-nieuws', waitingOn: 'iemand' },
    ]);
    await blocked.locator('.snapshot-card .project-signal', { hasText: '2 opdrachten lopen' }).waitFor();
    const packageTexts = (await cycleRows.allTextContents()).map(text => text.replace(/\s+/g, ' ').trim());
    assert.equal(packageTexts.length, 7);
    for (const [index, start] of ['Codex is aan zet · Fictieve filters · Review',
      'Jij bent aan zet · Fictief voorstel · Wacht op jouw akkoord',
      'Claude is aan zet · Fictief werk · Opgepakt',
      'In de werkvoorraad · Fictieve start · Kan starten',
      'In de werkvoorraad · Fictief vervolg · Wacht op #3, #4',
      'Claude is aan zet · Fictieve pauze · Gepauzeerd tot ',
      'Onbekend wie aan zet is · Fictief nieuws · Status onbekend'].entries()) {
      assert.ok(packageTexts[index].startsWith(start), packageTexts[index]);
    }
    assert.equal(await cycleRows.nth(1).locator('a').getAttribute('href'), 'https://github.com/example/demo/issues/2');
    assert.equal(await blocked.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    // The row of a pull request keeps what only its package knows, and does not repeat what both say.
    const rowOfPackage = async (item, status) => {
      await loadPackages([{ issue: 1, title: 'Fictief dubbel', needs: [], pr: 7, ...item }]);
      const row = 'Codex is aan zet · Fictieve filters · Review' + status;
      await blocked.waitForFunction(text => {
        const rows = [...document.querySelectorAll('.snapshot-card .project-events li')];
        return rows.length === 1 && rows[0].textContent.replace(/\s+/g, ' ').trim() === text;
      }, row);
    };
    await rowOfPackage({ phase: 'waiting', waitingOn: 'package', needs: [3] }, ' · Pakket #1: Wacht op #3');
    await rowOfPackage({ phase: 'paused', waitingOn: 'codex', fromCycle: true }, '');
    await rowOfPackage({ phase: 'proposed', waitingOn: 'owner' }, ' · Pakket #1: Wacht op jouw akkoord');
    // The daily overview counts back from the snapshot, and what is not known is called unknown.
    const dayRows = async (capacity, cycles = []) => {
      await blocked.getByLabel('CoLaib-statusbestand (JSON)').setInputFiles({
        name: 'day.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
          ...snapshot, observedAt: '2026-12-29T10:00:00Z', humanActions: [], blockers: [], results: [], executions: [], cycles, capacity,
        })),
      });
      await blocked.locator('.project-events li', { hasText: 'Capaciteit Codex' }).waitFor({ state: 'attached' });
      return (await cycleRows.allTextContents()).map(text => text.replace(/\s+/g, ' ').trim());
    };
    const dayCycle = extra => ({ title: 'Fictieve dag', phase: 'done', waitingOn: null, repairs: 0, ...extra });
    const day = await dayRows({ codex: { state: 'limited', limitAt: '2026-12-29T07:00:00Z', retryAt: '2026-12-29T10:00:00Z', resetKnown: false } }, [
      dayCycle({ mergedAt: '2026-12-29T09:00:00Z', repairs: 2, repaired: true }),
      dayCycle({ mergedAt: '2026-12-28T11:00:00Z' }),
      dayCycle({ mergedAt: '2026-12-28T09:00:00Z' }),
      dayCycle({ phase: 'repair', waitingOn: 'claude', repairs: 1, repaired: false }),
    ]);
    assert.equal(day.length, 7);
    assert.equal(day[0], 'Laatste 24 uur · 2 samengevoegd, waarvan 1 na herstel');
    assert.equal(day[1], 'Klaar · Fictieve dag · Afgerond, main is groen · 2 herstelrondes, hersteld');
    assert.equal(day[4], 'Claude is aan zet · Fictieve dag · Herstel · 1 herstelronde, nog niet hersteld');
    assert.match(day[5], /^Capaciteit Codex · Limiet bereikt op 29-12-2026.*, nieuwe poging vanaf 29-12-2026/);
    assert.equal(day[6], 'Capaciteit Claude en kosten · Niet uit GitHub af te lezen');
    assert.equal(await blocked.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await dayRows({ codex: { state: 'available', observedAt: '2026-12-29T07:00:00Z' } });
    await blocked.locator('.project-events li', { hasText: 'Beschikbaar, gezien op 29-12-2026' }).waitFor({ state: 'attached' });
    for (const codex of [{ state: 'unknown' }, { state: 'available' }, undefined]) {
      await dayRows({ codex });
      await blocked.locator('.project-events li', { hasText: 'Capaciteit Codex · Onbekend' }).waitFor({ state: 'attached' });
    }
    assert.equal((await cycleRows.allTextContents())[0], 'Laatste 24 uur · Niets samengevoegd');
    await loadPackages([{ title: 'Zonder fase' }]);
    await blocked.getByText('Dit JSON-bestand is geen CoLaib-momentopname.').waitFor();
    await blocked.close();
    // The content security policy allows the app itself, also in the floating window, and nothing else.
    const guarded = await browser.newPage({ viewport: { width: 800, height: 700 } });
    const blockedByPolicy = [];
    guarded.on('console', message => {
      if (/Content Security Policy/i.test(message.text())) blockedByPolicy.push(message.text());
    });
    await guarded.goto(prototypeUrl);
    await guarded.getByRole('button', { name: 'Groter bekijken' }).click();
    assert.equal(await guarded.locator('#preview-pictures img').evaluate(image => image.decode().then(() => image.naturalWidth > 0)), true);
    await guarded.getByRole('button', { name: 'Sluiten' }).click();
    await guarded.locator('#float').click();
    // waitForFunction needs eval in the page, which the policy blocks as well.
    await guarded.evaluate(async () => {
      while (documentPictureInPicture.window?.document.styleSheets.length !== 1) {
        await new Promise(resolve => { setTimeout(resolve, 20); });
      }
    });
    assert.equal(await guarded.evaluate(() => {
      const opened = documentPictureInPicture.window;
      return opened.getComputedStyle(opened.document.querySelector('.panel')).borderRadius;
    }), '14px', 'the floating window keeps its styling');
    await guarded.locator('#float-return').click();
    // Set up only now: request interception would hold the stylesheet of the floating window.
    await guarded.route('https://95gmnmg668-creator.github.io/CoLaib/snapshot.json', route => route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: { ...snapshot, repo: '95gmnmg668-creator/CoLaib' },
    }));
    await guarded.getByText('Projectstatus laden', { exact: true }).click();
    await guarded.getByRole('button', { name: 'Ververs CoLaib-status' }).click();
    await guarded.getByText('Laatste gepubliceerde CoLaib-momentopname geladen.').waitFor();
    assert.deepEqual(blockedByPolicy, []);
    assert.deepEqual(await guarded.evaluate(async () => {
      const script = document.createElement('script');
      script.textContent = 'window.injected = true';
      document.body.append(script);
      const button = document.createElement('button');
      button.setAttribute('onclick', 'window.injected = true');
      document.body.append(button);
      button.click();
      const elsewhere = await fetch('https://example.com/').then(() => 'reached', () => 'blocked');
      return [window.injected ?? false, elsewhere];
    }), [false, 'blocked']);
    assert.ok(blockedByPolicy.length >= 3);
    await guarded.getByLabel('CoLaib-statusbestand (JSON)').setInputFiles({
      name: 'too-many.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ ...snapshot, results: Array.from({ length: 1001 }, () => ({ what: 'x' })) })),
    });
    await guarded.getByText(/^Deze momentopname bevat meer dan 1000 onderdelen/).waitFor();
    await guarded.close();
    const queues = await browser.newPage({ viewport: { width: 320, height: 420 } });
    await queues.clock.install();
    await queues.goto(prototypeUrl);
    await queues.getByRole('button', { name: 'Geblokkeerd', exact: true }).click();
    await queues.locator('#atlas summary').click();
    await queues.locator('#nova summary').click();
    const atlasPause = queues.getByRole('button', { name: 'Wachtrij pauzeren van Atlas' });
    const atlasResume = queues.getByRole('button', { name: 'Wachtrij hervatten van Atlas' });
    const novaPause = queues.getByRole('button', { name: 'Wachtrij pauzeren van Nova' });
    const novaResume = queues.getByRole('button', { name: 'Wachtrij hervatten van Nova' });
    await atlasPause.focus();
    await queues.keyboard.press('Space');
    assert.equal(await atlasResume.isVisible(), true);
    assert.equal(await novaPause.isVisible(), true);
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
    assert.equal(await queueRunStatus.textContent(), 'Codex werkt de indeling uit (gesimuleerd)');
    await atlasPause.click();
    assert.equal(await queueRunStatus.textContent(), 'Codex werkt de indeling uit (gesimuleerd)');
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
