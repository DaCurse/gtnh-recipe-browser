import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { datasetReads, launchBrowser, publishedDataset } from './harness.mjs';
/* global document, getComputedStyle, innerWidth */
const [base, screenshots] = process.argv.slice(2);
const { manifest } = await publishedDataset(base);
const readBy = datasetReads(manifest);
const isBootstrap = (request) => ['ids', 'order', 'start'].includes(readBy(request));
const browser = await launchBrowser();
if (screenshots) await mkdir(screenshots, { recursive: true });
let release;
const gate = new Promise((resolve) => (release = resolve));
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  });
  await context.route('https://**.posthog.com/**', (route) => route.abort());
  const page = await context.newPage();
  const errors = [],
    failed = [],
    requests = new Map();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('requestfailed', (request) => {
    if (isBootstrap(request)) failed.push(request.url());
  });
  await context.route('**/store/**', async (route) => {
    const request = route.request();
    if (isBootstrap(request)) {
      const read = `${request.url()} ${request.headers().range}`;
      requests.set(read, (requests.get(read) ?? 0) + 1);
      // Let the small parts finish on the landing page, keeping the items in flight.
      if (readBy(request) === 'start') await gate;
    }
    await route.continue();
  });
  await page.goto(base);
  const progress = page.getByRole('progressbar', { name: 'Item catalogue loading', exact: true });
  await page.waitForFunction(
    () =>
      Number(
        document.querySelector('.landing-load [role="progressbar"]')?.getAttribute('aria-valuenow'),
      ) > 12,
    undefined,
    { timeout: 120000 },
  );
  await page.waitForTimeout(200);
  const originalProgress = Number(await progress.getAttribute('aria-valuenow'));
  assert(requests.size > 1, 'Network downloads start before opening the catalogue');
  assert.equal(await page.locator('.showcase-loading').count(), 1);
  assert.equal(await page.locator('.showcase-loading .row').count(), 5);
  assert.equal(await page.locator('.showcase-loading .row *').count(), 0);
  assert.equal(await progress.evaluate((node) => getComputedStyle(node).height), '12px');
  assert.match(
    await page.locator('.landing-load').innerText(),
    /You can open them while this finishes/,
  );
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (screenshots) await page.screenshot({ path: `${screenshots}/landing-download-mobile.png` });

  await page.getByRole('link', { name: 'Open item catalogue', exact: true }).click();
  const catalogueLoader = page.locator('main.state-main .loading-progress');
  await catalogueLoader.waitFor();
  const catalogueProgress = Number(
    await catalogueLoader.getByRole('progressbar').getAttribute('aria-valuenow'),
  );
  assert(catalogueProgress >= originalProgress, 'Opening the catalogue must not reset progress');
  assert(
    [...requests.values()].every((count) => count === 1),
    'Opening the catalogue does not restart physical downloads',
  );
  if (screenshots) await page.screenshot({ path: `${screenshots}/catalogue-download-mobile.png` });

  const home = page.getByRole('link', { name: 'GTNH Recipe Browser home', exact: true });
  await home.click();
  await progress.waitFor();
  assert(
    Number(await progress.getAttribute('aria-valuenow')) >= catalogueProgress,
    'Returning home shares the same progress',
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  const loadingHeight = (await page.locator('.showcase').boundingBox()).height;
  if (screenshots) await page.screenshot({ path: `${screenshots}/landing-download-desktop.png` });
  await page.getByRole('link', { name: 'Open item catalogue', exact: true }).click();
  await catalogueLoader.waitFor();
  release();
  await page.locator('.item-tile').first().waitFor({ timeout: 120000 });
  assert.equal(await catalogueLoader.count(), 0);
  await home.click();
  await page.locator('.sequence a').first().waitFor();
  assert.equal(await page.locator('.showcase-loading').count(), 0);
  assert.equal((await page.locator('.showcase').boundingBox()).height, loadingHeight);
  assert.equal(await page.locator('.landing-load').isVisible(), false);
  assert(
    [...requests.values()].every((count) => count === 1),
    'Each bootstrap page was requested once across view changes',
  );
  assert.deepEqual(failed, [], 'View changes do not abort bootstrap requests');
  assert.deepEqual(errors, []);
  console.log(
    `Landing started downloading before navigation (${originalProgress}%). Catalogue/home switches retained progress; ${requests.size} bootstrap pages downloaded once with no aborts.`,
  );

  // A new visitor whose browser has no WebAssembly, on the page and in the worker that unpacks.
  const limited = await browser.newPage({
    serviceWorkers: 'block',
    viewport: { width: 390, height: 844 },
  });
  await limited.route('https://**.posthog.com/**', (route) => route.abort());
  const removal = 'delete globalThis.WebAssembly;';
  await limited.addInitScript(removal);
  await limited.route('**/catalogBootstrap.worker*.js', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: removal + (await response.text()) });
  });
  await limited.goto(base);
  await limited.getByRole('alert').getByText('WebAssembly is turned off').waitFor();
  assert.equal(await limited.locator('.showcase').count(), 0);
  if (screenshots) await limited.screenshot({ path: `${screenshots}/landing-blocked.png` });
  console.log('Without WebAssembly, the landing page says why there are no items.');
} finally {
  release();
  await browser.close();
}
