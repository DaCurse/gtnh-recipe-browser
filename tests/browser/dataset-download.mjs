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
    .filter({ has: page.getByRole('button', { name: 'Selected', exact: true }) });
  await selected.waitFor();
  assert(await selected.getByRole('button', { name: 'Selected' }).isDisabled());
  const row = (version) =>
    page.locator('article.dataset').filter({
      has: page.getByRole('heading', { name: version, exact: true }),
    });
  const older = row('2.9.1');
  const bytes = (locator) => locator.evaluateAll((all) => all.map(({ value }) => Number(value)));
  /** The bytes beside a version: what it adds or frees, or [loaded, total] while downloading. */
  const size = async (version) => {
    const amounts = row(version).locator('.dataset-size data');
    await amounts.first().waitFor();
    return bytes(amounts);
  };
  const storage = (label) =>
    page.locator('.storage-use li').filter({ hasText: new RegExp(`^\\s*${label}`) });
  /** Downloads a version and returns the size beside it when the transfer starts. */
  const download = async (version, whileWaiting) => {
    await row(version)
      .getByRole('button', { name: /^(Download|Resume)$/ })
      .click();
    await whileWaiting?.();
    await row(version).getByText('Downloading…', { exact: true }).waitFor({ timeout: 120000 });
    const first = await size(version);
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
  await download('2.9.1', async () => {
    await progress.waitFor();
    await older.getByText('Preparing download…', { exact: true }).waitFor();
    assert.equal(await progress.getAttribute('aria-valuenow'), null);
    assert.equal(await selected.getByRole('progressbar').count(), 0);
    releaseManifest();
    await older.locator('[role="progressbar"][aria-valuenow]').waitFor({ timeout: 120000 });
  });
  assert.equal(await progress.count(), 0);
  assert.equal(await selected.isVisible(), true);

  // Once a version is on the device, a similar one adds little. Its size says so from the start.
  await page.waitForFunction(() => {
    const rows = [...document.querySelectorAll('article.dataset')];
    const [added] = rows
      .find((entry) => entry.innerText.startsWith('2.9.0\n'))
      .querySelectorAll('.dataset-size data');
    return added && Number(added.value) < 30e6;
  });
  const [adds] = await size('2.9.0');
  // The buttons stay where they are, whatever they say.
  const place = async (version) => {
    const [first, second] = await row(version).getByRole('button').all();
    return [(await first.boundingBox()).width, (await second.boundingBox()).x];
  };
  assert.deepEqual(await place('2.9.3'), await place('2.9.0'));
  const [loaded, total] = await download('2.9.0');
  assert(loaded < total / 2, `Progress starts at ${loaded} of ${total}`);
  assert.equal(total, adds, 'The download is as big as the size said');
  assert.deepEqual(await size('2.9.0'), [adds], 'Removing it frees what it added');
  const [shared] = await bytes(storage('Shared').locator('data'));
  assert(shared > adds, `The bar shows ${shared} shared bytes`);
  let question = '';
  page.once('dialog', (dialog) => {
    question = dialog.message();
    void dialog.accept();
  });
  await row('2.9.0').getByRole('button', { name: 'Remove 2.9.0 download' }).click();
  await row('2.9.0').getByText('Available offline', { exact: true }).waitFor({ state: 'detached' });
  const megabytes = (value) => `${(value / 1024 ** 2).toFixed(1)} MB`;
  assert(
    question.startsWith(`Remove the 2.9.0 download? This frees ${megabytes(adds)}. The other `),
  );
  assert.match(question, /stays, because other versions use it\.$/);
  assert.deepEqual(await size('2.9.0'), [adds], 'Downloading it again adds the same');
  console.log(JSON.stringify({ adds, loaded, shared, question }));
  console.log('Unselected download shows preparation, transfer progress, and offline completion.');
} finally {
  await browser.close();
}
