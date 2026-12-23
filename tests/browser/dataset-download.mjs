import assert from 'node:assert/strict';
import { launchBrowser } from './harness.mjs';

/* global document */
const [appUrl] = process.argv.slice(2);

const browser = await launchBrowser();
try {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  await page.route('https://**.posthog.com/**', (route) => route.abort());
  await page.goto(appUrl);
  await page.getByRole('button', { name: /Change version/ }).click();
  const selected = page
    .getByRole('region', { name: 'Items & recipes' })
    .locator('article.dataset')
    .filter({ has: page.getByText('Selected', { exact: true }) });
  await selected.getByText('Selected', { exact: true }).waitFor();
  const row = (version) =>
    page.locator('article.dataset').filter({
      has: page.getByRole('heading', { name: new RegExp(`^${version}( ?Selected)?$`) }),
    });
  const older = row('2.9.1');
  const size = (version) => row(version).locator('.dataset-size');
  const bytes = async (version) => Number(await size(version).getAttribute('value'));
  await size('2.9.1').waitFor();
  const alone = await bytes('2.9.1');

  /** Downloads a version and returns its first progress as [loaded, total, size shown beside it]. */
  const download = async (version, whileWaiting) => {
    await row(version)
      .getByRole('button', { name: /Download offline|Resume/ })
      .click();
    await whileWaiting?.();
    const amounts = row(version).locator('small data');
    await amounts.nth(1).waitFor({ timeout: 120000 });
    const read = () => amounts.evaluateAll((all) => all.map(({ value }) => Number(value)));
    const first = [...(await read()), await bytes(version)];
    await row(version).getByText('Available offline', { exact: true }).waitFor({ timeout: 240000 });
    return first;
  };
  let releaseManifest;
  const manifestGate = new Promise((resolve) => (releaseManifest = resolve));
  await page.route('**/store/2.9.1-*.json', async (route) => {
    await manifestGate;
    await route.continue();
  });

  const progress = older.getByRole('progressbar', { name: 'Offline download progress' });
  const [, total, shown] = await download('2.9.1', async () => {
    await progress.waitFor();
    await older.getByText('Preparing download…', { exact: true }).waitFor();
    assert.equal(await progress.getAttribute('aria-valuenow'), null);
    assert.equal(await selected.getByRole('progressbar').count(), 0);
    releaseManifest();
    await older.locator('[role="progressbar"][aria-valuenow]').waitFor({ timeout: 120000 });
  });
  assert.equal(total, shown, 'Progress counts to the size of the download');
  assert.equal(await progress.count(), 0);
  assert.equal(await selected.getByText('Selected', { exact: true }).isVisible(), true);
  assert.equal(await size('2.9.1').count(), 0, 'Nothing is left to download');

  // Most of the next version is already on the device.
  await page.waitForFunction(
    (before) => {
      const rows = [...document.querySelectorAll('article.dataset')];
      const value = rows.find((entry) => entry.innerText.startsWith('2.9.0\n'));
      return Number(value.querySelector('.dataset-size')?.value) < before / 2;
    },
    alone,
    { timeout: 20000 },
  );
  const left = await bytes('2.9.0');
  const [started, sharedTotal] = await download('2.9.0');
  assert.equal(sharedTotal, left);
  assert(started < left / 2, `Progress starts at ${started} of ${left}`);
  let question = '';
  page.once('dialog', (dialog) => {
    question = dialog.message();
    void dialog.accept();
  });
  await row('2.9.0').getByRole('button', { name: 'Remove 2.9.0 download' }).click();
  await size('2.9.0').waitFor();
  assert.match(question, /^Remove the 2\.9\.0 download\? This frees [\d.]+ MB\.$/);
  assert.equal(await bytes('2.9.0'), left, 'Removing it frees what it added');
  console.log(JSON.stringify({ alone, left, started, question }));
  console.log('Unselected download shows preparation, transfer progress, and offline completion.');
} finally {
  await browser.close();
}
