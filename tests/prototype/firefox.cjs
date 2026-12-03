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
    assert.equal(await page.evaluate(() => typeof window.documentPictureInPicture), 'undefined');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'float');
    await page.keyboard.press('Enter');
    assert.match(await page.locator('#float-status').textContent(), /niet ondersteund/);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'float');

    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#action details').getAttribute('open'), '');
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
    assert.deepEqual(errors, []);
    console.log(`Firefox ${browser.version()}: unsupported API, keyboard operation, narrow reflow and axe passed.`);
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
