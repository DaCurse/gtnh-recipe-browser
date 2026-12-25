import assert from 'node:assert/strict';
import { launchBrowser } from './harness.mjs';

/** Browsing works in a browser that has no room for the data, or gives no access to its storage. */
/* global indexedDB, IDBFactory */
const [appUrl] = process.argv.slice(2);
const browser = await launchBrowser();

async function browse(name, prepare) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await prepare(context, page);
  for (const visit of ['first', 'second']) {
    const url = new URL('?item=i:gregtech:gt.blockmachines:1000&view=recipes', appUrl);
    await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    await page
      .locator('.recipe-list .card')
      .first()
      .waitFor({ timeout: 60_000 })
      .catch(() => assert.fail(`${name}: the ${visit} visit shows no recipes`));
  }
  await page.getByRole('button', { name: /Change version/ }).click();
  await page.getByRole('dialog', { name: 'Versions' }).locator('article').first().waitFor();
  assert.deepEqual(errors, [], name);
  await context.close();
}

try {
  for (const quotaSize of [0, 1_000_000, 4_000_000])
    await browse(`${quotaSize} bytes of storage`, async (context, page) => {
      const session = await context.newCDPSession(page);
      await session.send('Storage.overrideQuotaForOrigin', {
        origin: new URL(appUrl).origin,
        quotaSize,
      });
    });
  await browse('Blocked storage', (context) =>
    context.addInitScript(() => {
      IDBFactory.prototype.open = () => {
        throw new DOMException('Access is denied', 'SecurityError');
      };
      if (!indexedDB) throw new Error('There is no storage to block');
    }),
  );
  console.log('Browsing works without storage');
} finally {
  await browser.close();
}
