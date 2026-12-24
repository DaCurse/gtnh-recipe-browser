import assert from 'node:assert/strict';
import { launchBrowser, publishedVersions } from './harness.mjs';

/* global indexedDB */
const [appUrl, pictures] = process.argv.slice(2);
const { versions } = await publishedVersions(appUrl);
const [replaced, unfinished, second] = ['2.8.0', '2.9.1', '2.9.0'].map((name) =>
  versions.find(({ gtnhVersion }) => gtnhVersion === name),
);

/** Leaves records of an older format, or of data that was published again since. */
function saveOldRecords([versions, complete, sameFormat]) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('gtnh-recipe-browser');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const transaction = request.result.transaction(
        ['datasets', 'assets', 'asset-index'],
        'readwrite',
      );
      const store = (name) => transaction.objectStore(name);
      const byteLength = 5 * 1024 ** 2;
      for (const { datasetId, gtnhVersion, revision, packManifestUrl } of versions) {
        const sha256 = `old-${gtnhVersion}`;
        store('assets').put({ sha256, bytes: new ArrayBuffer(byteLength), byteLength });
        store('asset-index').put({ sha256, byteLength });
        store('datasets').put({
          ...{ gtnhVersion, revision, manifestUrl: packManifestUrl },
          datasetId: sameFormat ? `${gtnhVersion}-v7-r000000000000` : datasetId,
          ...{
            cacheVersion: sameFormat ? 4 : 3,
            active: false,
            displayName: gtnhVersion,
            updatedAt: 1,
          },
          ...{ storedBytes: byteLength, totalBytes: byteLength, assetHashes: [sha256] },
          status: gtnhVersion === complete ? 'complete' : 'partial',
        });
      }
      transaction.oncomplete = () => {
        request.result.close();
        resolve();
      };
    };
  });
}

/** Leaves an old file that nothing leads to. */
function saveLeftovers() {
  return new Promise((resolve) => {
    const request = indexedDB.open('gtnh-recipe-browser');
    request.onsuccess = () => {
      const transaction = request.result.transaction(
        ['assets', 'asset-index', 'metadata'],
        'readwrite',
      );
      const [sha256, byteLength] = ['old-left', 1024];
      transaction.objectStore('assets').put({ sha256, bytes: new ArrayBuffer(1024), byteLength });
      transaction.objectStore('asset-index').put({ sha256, byteLength });
      transaction.objectStore('metadata').delete('cleaned-for');
      transaction.oncomplete = () => {
        request.result.close();
        resolve();
      };
    };
  });
}

/** The stored versions with their format and state, and the old files that are left. */
function stored() {
  return new Promise((resolve) => {
    const request = indexedDB.open('gtnh-recipe-browser');
    request.onsuccess = () => {
      const transaction = request.result.transaction(['datasets', 'assets']);
      const datasets = transaction.objectStore('datasets').getAll();
      const assets = transaction.objectStore('assets').getAllKeys();
      transaction.oncomplete = () => {
        request.result.close();
        resolve({
          versions: Object.fromEntries(
            datasets.result.map((row) => [row.gtnhVersion, [row.cacheVersion, row.status]]),
          ),
          oldFiles: assets.result.filter((key) => key.startsWith('old-')),
        });
      };
    };
  });
}

const browser = await launchBrowser();
try {
  /** A visitor on a device of their own. */
  const visit = async () => {
    const page = await browser.newPage({
      serviceWorkers: 'block',
      viewport: { width: 390, height: 844 },
    });
    await page.route('https://**.posthog.com/**', (route) => route.abort());
    const notice = page.getByRole('complementary', { name: /^(Smaller|Updated) downloads$/ });
    const ready = async () => {
      await page.getByRole('button', { name: /Change version/ }).click();
      await page.getByRole('button', { name: 'Selected', exact: true }).waitFor();
    };
    return { page, notice, ready };
  };
  const { page, notice, ready } = await visit();

  await page.goto(appUrl);
  await ready();
  assert.equal(await notice.count(), 0, 'A new visitor has nothing to replace');
  await page.evaluate(saveOldRecords, [[replaced, unfinished], replaced.gtnhVersion]);

  // The replacement can't be reached at first. It continues on the next visit.
  await page.route('**/store/2.8.0-*.data', (route) => route.abort());
  await page.reload();
  await notice.getByText('Your 2.8.0 download is being replaced').waitFor({ timeout: 60000 });
  await notice.getByText('instead of 5.0 MB').waitFor();
  if (pictures) await page.screenshot({ path: `${pictures}/notice.png` });
  await page.waitForTimeout(1000);
  const interrupted = await page.evaluate(stored);
  assert.deepEqual(interrupted.oldFiles, []);
  assert.equal(interrupted.versions['2.9.1'], undefined, 'An unfinished download is deleted');
  assert.notEqual(interrupted.versions['2.8.0']?.[1], 'complete');

  await page.unroute('**/store/2.8.0-*.data');
  await page.reload();
  await notice.getByRole('button', { name: 'Cool!' }).click({ timeout: 60000 });
  await notice.waitFor({ state: 'detached' });
  await ready();
  const row = page.locator('article.dataset').filter({
    has: page.getByRole('heading', { name: '2.8.0', exact: true }),
  });
  await row.getByText('Available offline', { exact: true }).waitFor({ timeout: 120000 });
  assert.deepEqual((await page.evaluate(stored)).versions['2.8.0'], [4, 'complete']);

  await page.reload();
  await ready();
  assert.equal(await notice.count(), 0, 'It is told once');

  // A replacement that nobody asked for says what it is, and leaves the other versions usable.
  const waiting = await visit();
  await waiting.page.goto(appUrl);
  await waiting.ready();
  await waiting.page.evaluate(saveOldRecords, [[replaced], replaced.gtnhVersion]);
  await waiting.page.evaluate(saveOldRecords, [[second], second.gtnhVersion]);
  await waiting.page.evaluate(saveLeftovers);
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  await waiting.page.route('**/store/*.data', async (route) => {
    await gate;
    await route.continue().catch(() => {});
  });
  await waiting.page.reload();
  await waiting.notice.waitFor({ timeout: 60000 });
  await waiting.ready();
  const manager = waiting.page.getByRole('dialog', { name: 'Versions' });
  await manager.getByText('Replacing your old download').waitFor();
  await manager.getByText('Waiting to replace your old download').waitFor();
  assert.equal(await manager.getByRole('button', { name: 'Cancel' }).count(), 0);
  assert.equal(
    await manager.getByRole('button', { name: 'Use version', disabled: true }).count(),
    1,
  );
  if (pictures) {
    await waiting.page.waitForTimeout(1000);
    await manager.getByText('Replacing your old').scrollIntoViewIfNeeded();
    await waiting.page.screenshot({ path: `${pictures}/replacing.png` });
  }
  assert.deepEqual((await waiting.page.evaluate(stored)).oldFiles, []);
  release();
  for (const { gtnhVersion } of [replaced, second])
    await manager
      .locator('article.dataset')
      .filter({ has: waiting.page.getByRole('heading', { name: gtnhVersion, exact: true }) })
      .getByText('Available offline', { exact: true })
      .waitFor({ timeout: 120000 });

  const browsing = await visit();
  await browsing.page.goto(appUrl);
  await browsing.ready();
  await browsing.page.evaluate(saveOldRecords, [[unfinished]]);
  // The message stays until it is confirmed.
  for (let load = 0; load < 2; load++) {
    await browsing.page.reload();
    await browsing.notice
      .getByText('The old data saved on this device has been cleared.')
      .waitFor({ timeout: 60000 });
  }
  if (pictures) await browsing.page.screenshot({ path: `${pictures}/notice-browsed.png` });
  const left = await browsing.page.evaluate(stored);
  assert.deepEqual(left.oldFiles, []);
  assert.equal(left.versions['2.9.1'], undefined, 'Nothing is downloaded for them');
  await browsing.notice.getByRole('button', { name: 'Cool!' }).click();
  await browsing.notice.waitFor({ state: 'detached' });
  await browsing.page.reload();
  await browsing.ready();
  assert.equal(await browsing.notice.count(), 0, 'It is told once');

  // Then a machine's page shows where its Machine Usages went.
  const openMachine = async ({ page }, id) => {
    const url = new URL(appUrl);
    url.searchParams.set('item', `i:gregtech:gt.blockmachines:${id}`);
    await page.goto(url.href);
    await page.locator('.recipe-list article').first().waitFor({ timeout: 60000 });
    await page.waitForTimeout(500);
    return page.locator('.bubble');
  };
  const guide = await openMachine(browsing, 281);
  await guide.getByText('Machine Usages is gone').waitFor();
  const step = async (name, title) => {
    if (pictures) await browsing.page.screenshot({ path: `${pictures}/guide-${name}.png` });
    await guide.getByRole('button', { name: title ? 'Next' : 'Got it' }).click();
    if (title) await guide.getByText(title).waitFor({ timeout: 60000 });
    else await guide.waitFor({ state: 'detached' });
  };
  await step(1, 'Machine recipes');
  const active = browsing.page.locator('.machine-tab.active');
  assert.equal(await active.getAttribute('aria-label'), 'TiC Part Extruding');
  await step(2, 'Other machines');
  await step(3);
  assert.equal(await (await openMachine(browsing, 381)).count(), 0, 'It is shown once');
  const newcomer = await visit();
  assert.equal(await (await openMachine(newcomer, 281)).count(), 0, 'Newcomers never knew it');

  // New data in the same format replaces downloads too. Nothing else is said or downloaded.
  const updating = await visit();
  await updating.page.goto(appUrl);
  await updating.ready();
  await updating.page.evaluate(saveOldRecords, [[unfinished], undefined, true]);
  await updating.page.reload();
  await updating.ready();
  await updating.page.waitForTimeout(1000);
  assert.equal((await updating.page.evaluate(stored)).versions['2.9.1'], undefined);
  assert.equal(await updating.notice.count(), 0, 'Browsing goes on without a message');
  await updating.page.evaluate(saveOldRecords, [[replaced], replaced.gtnhVersion, true]);
  let proceed;
  const held = new Promise((resolve) => (proceed = resolve));
  await updating.page.route('**/store/2.8.0-*.data', async (route) => {
    await held;
    await route.continue().catch(() => {});
  });
  await updating.page.reload();
  await updating.notice
    .getByText('Your 2.8.0 download is being replaced with newer data')
    .waitFor({ timeout: 60000 });
  if (pictures) await updating.page.screenshot({ path: `${pictures}/notice-updated.png` });
  await updating.ready();
  const renewed = updating.page
    .getByRole('dialog', { name: 'Versions' })
    .locator('article.dataset')
    .filter({ has: updating.page.getByRole('heading', { name: '2.8.0', exact: true }) });
  await renewed.getByText('Replacing your old download').waitFor();
  assert.equal(await renewed.count(), 1, 'The old download has no row of its own');
  assert.deepEqual((await updating.page.evaluate(stored)).versions['2.8.0'], [4, 'complete']);
  proceed();
  await renewed.getByText('Available offline', { exact: true }).waitFor({ timeout: 120000 });
  assert.deepEqual((await updating.page.evaluate(stored)).oldFiles, []);
  await updating.page.keyboard.press('Escape');
  await updating.notice.getByRole('button', { name: 'Got it' }).click();
  assert.equal(await (await openMachine(updating, 281)).count(), 0, 'They never knew it either');

  console.log('Old downloads are deleted and downloaded again, and the visitor is told once.');
} finally {
  await browser.close();
}
