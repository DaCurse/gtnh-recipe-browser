import assert from 'node:assert/strict';

const [appUrl, playwrightModule] = process.argv.slice(2);
if (!appUrl || !playwrightModule)
  throw new Error('Usage: node tests/browser/dataset-download.mjs <app-url> <playwright-module>');

const { chromium } = await import(playwrightModule);
const browser = await chromium.launch();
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
  const older = page.locator('article.dataset').filter({
    has: page.getByRole('heading', { name: '2.9.1', exact: true }),
  });
  let releaseManifest;
  const manifestGate = new Promise((resolve) => (releaseManifest = resolve));
  await page.route('**/data/2.9.1-*/pack-manifest.json', async (route) => {
    await manifestGate;
    await route.continue();
  });

  await older.getByRole('button', { name: 'Download offline' }).click();
  const progress = older.getByRole('progressbar', { name: 'Offline download progress' });
  await progress.waitFor();
  await older.getByText('Preparing download…', { exact: true }).waitFor();
  assert.equal(await progress.getAttribute('aria-valuenow'), null);
  assert.equal(await selected.getByRole('progressbar').count(), 0);
  releaseManifest();

  await older.locator('[role="progressbar"][aria-valuenow]').waitFor({ timeout: 120000 });
  await older.getByText('Available offline', { exact: true }).waitFor({ timeout: 240000 });
  assert.equal(await progress.count(), 0);
  assert.equal(await selected.getByText('Selected', { exact: true }).isVisible(), true);
  console.log('Unselected download shows preparation, transfer progress, and offline completion.');
} finally {
  await browser.close();
}
