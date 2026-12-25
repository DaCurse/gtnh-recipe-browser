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
  const amount = async (locator) =>
    (await locator.count()) ? Number(await locator.first().evaluate((data) => data.value)) : 0;
  /** What a version takes, and the shared data that it still needs. */
  const size = async (version) => {
    await row(version).locator('.own-size').waitFor();
    return [
      await amount(row(version).locator('.own-size')),
      await amount(row(version).locator('.shared-size')),
    ];
  };
  const storage = (label) =>
    amount(
      page
        .locator('.storage-use li')
        .filter({ hasText: new RegExp(`^\\s*${label}`) })
        .locator('data'),
    );
  const versions = ['2.9.3', '2.9.1', '2.9.0', '2.8.0'];
  const ownSizes = async () => {
    const sizes = [];
    for (const version of versions) sizes.push((await size(version))[0]);
    return sizes;
  };
  const sizesAtFirst = await ownSizes();
  const download = async (version, whileWaiting) => {
    await row(version)
      .getByRole('button', { name: /^(Download|Resume)$/ })
      .click();
    await whileWaiting?.();
    await row(version).getByText('Available offline', { exact: true }).waitFor({ timeout: 240000 });
    await row(version).locator('.shared-size').waitFor({ state: 'detached' });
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
    await older
      .getByRole('progressbar', { name: 'Shared', exact: true })
      .waitFor({ timeout: 120000 });
    await older.getByRole('progressbar', { name: 'Not shared' }).waitFor();
  });
  assert.equal(await progress.count(), 0);
  assert.equal(await selected.isVisible(), true);

  // One download brings most of what the next version needs. No version changes its own size.
  assert.deepEqual(await ownSizes(), sizesAtFirst);
  const [own, needed] = await size('2.9.0');
  const shared = await storage('Shared');
  assert(needed < shared / 2, `2.9.0 still needs ${needed} with ${shared} shared bytes stored`);
  // The buttons stay where they are, whatever they say.
  const place = async (version) => {
    const [first, second] = await row(version).getByRole('button').all();
    return [(await first.boundingBox()).width, (await second.boundingBox()).x];
  };
  assert.deepEqual(await place('2.9.3'), await place('2.9.0'));
  await download('2.9.0');
  assert.deepEqual(await ownSizes(), sizesAtFirst);
  assert.equal(await storage('Shared'), shared + needed, 'The rest of the shared data is here');
  const bar = () =>
    page
      .locator('.storage-use .bar span')
      .evaluateAll((pieces) =>
        pieces
          .filter((piece) => !piece.classList.contains('other'))
          .map((piece) => [piece.className, piece.style.flexGrow]),
      );
  const barBefore = await bar();
  await page.reload();
  await page.getByRole('button', { name: /Change version/ }).click();
  await selected.waitFor();
  assert.deepEqual(await ownSizes(), sizesAtFirst);
  assert.deepEqual(await bar(), barBefore, 'A refresh changes nothing');
  await page.locator('.storage-use').getByRole('button', { name: 'Shared' }).hover();
  await page.getByRole('tooltip').getByText('More than one version uses this data.').waitFor();
  await page.mouse.move(0, 0);
  await page.getByRole('tooltip').waitFor({ state: 'detached' });
  let question = '';
  page.once('dialog', (dialog) => {
    question = dialog.message();
    void dialog.accept();
  });
  await row('2.9.0').getByRole('button', { name: 'Remove 2.9.0 download' }).click();
  await row('2.9.0').getByText('Available offline', { exact: true }).waitFor({ state: 'detached' });
  await page.waitForFunction(
    (value) => Number(document.querySelector('.storage-use li data')?.value) < value,
    shared + needed,
  );
  // The open version keeps what it can use of the shared data that came with the download.
  const kept = (await storage('Shared')) - shared;
  assert(kept >= 0 && kept < needed / 100, `${kept} of ${needed} shared bytes stay`);
  const megabytes = (value) => `${(value / 1024 ** 2).toFixed(1)} MB`;
  assert.equal(
    question,
    `Remove the 2.9.0 download? This frees ${megabytes(own)} and ${megabytes(needed - kept)} ` +
      'of shared data that no other version here uses.',
  );
  assert.deepEqual(await size('2.9.0'), [own, needed - kept]);
  console.log(JSON.stringify({ sizesAtFirst, needed, shared, kept, question }));
  console.log('Unselected download shows preparation, transfer progress, and offline completion.');
} finally {
  await browser.close();
}
