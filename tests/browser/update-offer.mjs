import assert from 'node:assert/strict';
import { launchBrowser, publishedVersions } from './harness.mjs';

/* global indexedDB */
const [appUrl] = process.argv.slice(2);
const { versions } = await publishedVersions(appUrl);
const version = versions.find(({ gtnhVersion }) => gtnhVersion === '2.9.2');

/** Stores the record that an offline copy in the old format leaves. */
function saveOldCopy({ datasetId, gtnhVersion, revision, packManifestUrl }) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('gtnh-recipe-browser');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const transaction = request.result.transaction('datasets', 'readwrite');
      transaction.objectStore('datasets').put({
        ...{ datasetId, gtnhVersion, revision, manifestUrl: packManifestUrl },
        ...{ cacheVersion: 3, status: 'complete', active: false, displayName: gtnhVersion },
        ...{ storedBytes: 0, totalBytes: 0, assetHashes: [], updatedAt: 1 },
      });
      transaction.oncomplete = () => {
        request.result.close();
        resolve();
      };
    };
  });
}

const browser = await launchBrowser();
try {
  const page = await browser.newPage({
    serviceWorkers: 'block',
    viewport: { width: 390, height: 844 },
  });
  await page.route('https://**.posthog.com/**', (route) => route.abort());
  const offer = page.getByRole('dialog', { name: 'Smaller downloads' });
  const selected = page.getByRole('button', { name: 'Selected', exact: true });
  const openVersions = async () => {
    await page.getByRole('button', { name: /Change version/ }).click();
    await selected.waitFor();
  };

  // A new visitor has nothing to update.
  await page.goto(appUrl);
  await openVersions();
  assert.equal(await offer.count(), 0);
  await page.evaluate(saveOldCopy, version);

  await page.reload();
  await offer.getByText('Your 2.9.2 download uses').waitFor({ timeout: 60000 });
  await offer.getByRole('button', { name: 'Keep old' }).click();
  await offer.waitFor({ state: 'detached' });
  await page.reload();
  await openVersions();
  const row = page.locator('article.dataset').filter({
    has: page.getByRole('heading', { name: '2.9.2', exact: true }),
  });
  await row.getByRole('button', { name: 'Update', exact: true }).waitFor();
  assert.equal(await offer.count(), 0, 'It asks once');

  await page.evaluate(() => localStorage.removeItem('gtnh-shared-data-offer'));
  await page.reload();
  await offer.getByRole('button', { name: 'Update' }).click({ timeout: 60000 });
  await row.getByRole('progressbar').first().waitFor({ timeout: 60000 });
  await row.getByText('Update available').waitFor({ state: 'detached' });
  await row.getByText('Available offline', { exact: true }).waitFor({ timeout: 120000 });
  console.log('Visitors with an old offline copy are asked once and can keep or update it.');
} finally {
  await browser.close();
}
