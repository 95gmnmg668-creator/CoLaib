const assert = require('node:assert/strict');
const { firefox } = require('playwright');
const axe = require('axe-core');

const prototypeUrl = process.env.COLAIB_PROTOTYPE_URL || 'http://localhost:3000';

async function main() {
  const browser = await firefox.launch({ timeout: 30_000 });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 420 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(prototypeUrl);
    const canRequestWindow = await page.evaluate(() =>
      typeof window.documentPictureInPicture?.requestWindow === 'function');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'density');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'float');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('#float-status').textContent !== '');
    const windowStatus = await page.locator('#float-status').textContent();
    if (windowStatus === 'CoLaib staat in het zwevende venster.') {
      assert.equal(canRequestWindow, true);
      await page.waitForFunction(() => {
        const floatingDocument = documentPictureInPicture.window?.document;
        const returnControl = floatingDocument?.querySelector('#return');
        return floatingDocument?.styleSheets.length > 0 &&
          returnControl?.getBoundingClientRect().height > 0 && !returnControl.disabled;
      }, null, { timeout: 5000 });
      await page.waitForFunction(
        () => documentPictureInPicture.window?.document.activeElement?.id === 'return',
        null, { timeout: 5000 }
      );
      const sourceHref = await page.evaluate(() =>
        documentPictureInPicture.window.document.querySelector('#action-source').href);
      assert.equal(sourceHref, new URL('atlas-ontwerp.html', page.url()).href);
      await page.evaluate(() => documentPictureInPicture.window.document.querySelector('#return').click());
      await page.waitForFunction(() => !documentPictureInPicture.window);
    } else {
      assert.match(windowStatus, canRequestWindow ? /kon niet worden geopend|opmaak.*kon niet laden/ : /niet ondersteund/);
    }
    await page.waitForFunction(() => document.activeElement.id === 'float' && !!document.querySelector('#cockpit'));
    console.log(`Firefox ${browser.version()} window status: ${windowStatus}`);

    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#action details').getAttribute('open'), '');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'action-source');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.name), 'layout');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'ack');
    await page.keyboard.press('Space');
    assert.equal(await page.locator('#result-label').textContent(), 'Gezien resultaat');
    assert.equal(await page.locator('#blocker').isVisible(), true);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    await page.addScriptTag({ content: axe.source });
    const violations = await page.evaluate(async () => (await axe.run({
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    })).violations.map(({ id }) => id));
    assert.deepEqual(violations, []);
    const snapshot = {
      repo: '95gmnmg668-creator/CoLaib', observedAt: '2026-12-02T10:00:00Z', live: false,
      humanActions: [], results: [{ what: 'Nieuwste resultaat' }], blockers: [], executions: [],
    };
    const load = data => page.getByLabel('CoLaib-statusbestand (JSON)').setInputFiles({
      name: 'snapshot.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
    });
    await load(snapshot);
    await page.getByText('Statusbestand geladen.').waitFor();
    await load({ ...snapshot, observedAt: '2026-12-01T10:00:00Z', results: [{ what: 'Ouder resultaat' }] });
    await page.getByText(/^Overgeslagen: deze momentopname is ouder/).waitFor();
    await page.route('https://95gmnmg668-creator.github.io/CoLaib/snapshot.json', route => route.abort('failed'));
    await page.getByRole('button', { name: 'Ververs CoLaib-status' }).click();
    await page.locator('.snapshot-card .snapshot-error').waitFor();
    assert.equal(await page.locator('.snapshot-error').textContent(), 'Verversen mislukt: geen verbinding met de publicatie.');
    assert.equal(await page.locator('.snapshot-time').getAttribute('datetime'), snapshot.observedAt);
    assert.equal(await page.getByText('Nieuwste resultaat', { exact: true }).isVisible(), true);

    assert.deepEqual(errors, []);
    for (const missing of [false, true]) {
      const demo = await browser.newPage({ viewport: { width: 320, height: 420 } });
      await demo.clock.install();
      const url = new URL(prototypeUrl);
      if (missing) url.searchParams.set('offline-signaal', 'uitblijft');
      await demo.goto(url.href);
      const go = demo.getByRole('button', { name: 'Go', exact: true });
      assert.equal(await go.isDisabled(), true);
      const layout = missing ? 'Compacte indeling' : 'Ruime indeling';
      await demo.getByRole('radio', { name: layout }).focus();
      await demo.keyboard.press('Space');
      await go.focus();
      await demo.keyboard.press('Enter');
      assert.equal(await demo.locator('#action').isVisible(), false);
      assert.equal(await demo.locator('#offline-decision').textContent(), 'Keuze bevestigd: ' + layout);
      const status = demo.locator('#offline-status');
      await demo.clock.runFor(1200);
      assert.equal(await status.textContent(), 'Wacht op bevestiging (gesimuleerd)');
      const signal = demo.locator('#offline-last-signal');
      if (!missing) {
        await demo.clock.runFor(1800);
        assert.equal(await status.textContent(), 'Bezig (gesimuleerd)');
        const timestamp = await signal.locator('time').getAttribute('datetime');
        assert.ok(Number.isFinite(Date.parse(timestamp)));
      }
      await demo.clock.fastForward(12100);
      assert.match(await status.textContent(), /^Actuele status onbekend/);
      assert.equal(await signal.isVisible(), !missing);
      await demo.close();
    }

    console.log(`Firefox ${browser.version()}: floating window or fallback, keyboard operation, narrow reflow and axe passed.`);
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
