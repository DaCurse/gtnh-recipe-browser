import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { launchBrowser, publishedDataset } from './harness.mjs';

const [appUrl, screenshotDirectory] = process.argv.slice(2);
const { manifest } = await publishedDataset(appUrl);
const detailHashes = new Set(
  manifest.recordPages.filter((page) => page.family === 'goods-details').map((page) => page.sha256),
);
const browser = await launchBrowser();
if (screenshotDirectory) await mkdir(screenshotDirectory, { recursive: true });
try {
  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 390, height: 844 },
  ]) {
    const context = await browser.newContext({
      viewport,
      serviceWorkers: 'block',
      isMobile: viewport.width < 500,
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    let release;
    const stalled = new Promise((resolve) => {
      release = resolve;
    });
    let requested;
    const detailRequested = new Promise((resolve) => {
      requested = resolve;
    });
    await context.route('**/assets/sha256/*', async (route) => {
      if (detailHashes.has(new URL(route.request().url()).pathname.split('/').at(-1))) {
        requested();
        await stalled;
      }
      await route.continue();
    });
    await page.goto(new URL('?page=items', appUrl).href, { waitUntil: 'domcontentloaded' });
    await page.locator('.item-tile').first().waitFor({ timeout: 60_000 });
    const session = await context.newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    // A tile with variants opens the picker instead of an item page.
    await page
      .locator('.item-tile')
      .filter({ hasNot: page.locator('.item-summary.has-variants') })
      .first()
      .click();
    await Promise.race([
      detailRequested,
      new Promise((_, reject) => setTimeout(() => reject(new Error('No detail request')), 15_000)),
    ]);
    await page.locator('.detail .view-tabs').waitFor();
    await page.locator('.detail .recipe-loading .load-progress.indeterminate').waitFor();
    assert.equal(
      await page.locator('.detail > p[role="status"]').count(),
      0,
      'No unstyled loading paragraph',
    );
    assert.equal(await page.getByText('Loading item data…', { exact: true }).count(), 0);
    assert.equal(
      await page.locator('.category-export').count(),
      0,
      'Nothing can be exported before it is loaded',
    );
    await page.waitForTimeout(500);
    if (screenshotDirectory)
      await page.screenshot({ path: `${screenshotDirectory}/item-loading-${viewport.width}.png` });
    release();
    await page.locator('.recipe-loading').waitFor({ state: 'hidden', timeout: 60_000 });
    assert.equal(await page.locator('.detail .view-tabs').count(), 1);
    assert.deepEqual(await page.locator('[role="alert"]').allTextContents(), []);
    await page.locator('.detail .view-tabs button').filter({ hasText: 'Usages' }).first().click();
    await page.locator('.recipe-loading').waitFor({ state: 'hidden', timeout: 60_000 });
    const firstItemUrl = page.url();
    if (viewport.width < 500) await page.getByRole('button', { name: 'Back to items' }).click();
    await page.locator('.item-tile').nth(1).click();
    await page.locator('.recipe-loading').waitFor({ state: 'hidden', timeout: 60_000 });
    assert.notEqual(
      page.url(),
      firstItemUrl,
      'The mounted pane must follow subsequent item selections',
    );
    assert.deepEqual(await page.locator('[role="alert"]').allTextContents(), []);
    assert.deepEqual(errors, []);
    console.log(
      JSON.stringify({
        viewport,
        delayedDetailsKeepPaneVisible: true,
        noPlainLoadingText: true,
        viewSwitchWorks: true,
        subsequentItemWorks: true,
        errors,
      }),
    );
    await context.close();
  }
} finally {
  await browser.close();
}
