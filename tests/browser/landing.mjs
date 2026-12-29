import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { launchBrowser } from './harness.mjs';
/* global getComputedStyle, document, innerWidth */
const [base, screenshots] = process.argv.slice(2);
if (screenshots) await mkdir(screenshots, { recursive: true });
const browser = await launchBrowser({ guided: true });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addInitScript(() => localStorage.setItem('gtnh-multiblocks-discovered', '1'));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', (route) =>
    new URL(route.request().url()).hostname.includes('posthog') ? route.abort() : route.continue(),
  );
  await page.goto(base);
  await page.locator('.sequence a').first().waitFor({ timeout: 120000 });
  const firstItems = await page
    .locator('.sequence')
    .first()
    .locator('a')
    .evaluateAll((links) => links.map((link) => link.getAttribute('href')));
  await page.reload();
  await page.locator('.sequence a').first().waitFor({ timeout: 120000 });
  const refreshedItems = await page
    .locator('.sequence')
    .first()
    .locator('a')
    .evaluateAll((links) => links.map((link) => link.getAttribute('href')));
  assert.notDeepEqual(refreshedItems, firstItems, 'Refresh should choose a new showcase');
  assert.equal(await page.locator('header .project-links').count(), 0);
  assert.equal(await page.locator('.landing footer .project-links a').count(), 2);
  assert.equal(await page.locator('.row').count(), 5);
  assert.equal(await page.locator('.row.reverse').count(), 2);
  assert.equal(await page.locator('.primary-nav').count(), 0);
  const firstRow = page.locator('.row').first();
  await firstRow.hover();
  await firstRow.locator('.sequence a').nth(2).hover();
  await page.locator('.floating-tooltip').waitFor();
  assert.equal(
    await page
      .locator('.track')
      .first()
      .evaluate((e) => getComputedStyle(e).animationPlayState),
    'paused',
  );
  await page.getByRole('link', { name: /Open item catalogue/ }).click();
  await page.locator('.item-tile').first().waitFor();
  assert.equal(await page.locator('header .project-links a').count(), 2);
  assert.equal(new URL(page.url()).searchParams.get('page'), 'items');
  assert.equal(await page.locator('.hero').count(), 0);
  const finder = page.getByRole('link', { name: 'Recipe Finder', exact: true });
  const finderBlip = finder.locator('.feature-blip');
  assert.equal(await finderBlip.count(), 1);
  await finder.click();
  await page.getByRole('heading', { name: 'Recipe finder', exact: true }).waitFor();
  assert.equal(await finderBlip.count(), 0);
  await page.locator('.bubble').getByRole('button', { name: 'Close' }).click();
  const home = page.getByRole('link', { name: 'GTNH Recipe Browser home', exact: true });
  await home.click();
  await page.locator('.hero').waitFor();
  await page.goBack();
  await page.getByRole('heading', { name: 'Recipe finder', exact: true }).waitFor();
  await page.reload();
  await page
    .getByRole('heading', { name: 'Recipe finder', exact: true })
    .waitFor({ timeout: 120000 });
  assert.equal(await finderBlip.count(), 0);
  await page.goto(base + '?page=items');
  await page.locator('.item-tile').first().waitFor({ timeout: 120000 });
  await home.click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.hero').waitFor();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByRole('link', { name: 'Recipe Finder', exact: true }).click();
  await page.getByRole('heading', { name: 'Recipe finder', exact: true }).waitFor();
  const mobileFooter = page.locator('footer .project-links');
  await mobileFooter.waitFor({ state: 'visible' });
  assert.equal(await mobileFooter.locator('a').count(), 2);
  await home.click();
  await page.locator('.hero').waitFor();
  if (screenshots)
    await page.screenshot({ path: `${screenshots}/landing-mobile.png`, fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  if (screenshots)
    await page.screenshot({ path: `${screenshots}/landing-desktop.png`, fullPage: true });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(
    await page
      .locator('.track')
      .first()
      .evaluate((e) => getComputedStyle(e).animationName),
    'none',
  );
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  // The preview server's 404 has no body, and Chrome may count that as a failed navigation.
  const directoryPage = await context.newPage();
  const [directory] = await Promise.all([
    directoryPage.waitForResponse(base + 'assets/'),
    directoryPage.goto(base + 'assets/').catch(() => undefined),
  ]);
  assert.equal(directory.status(), 404);
  assert.equal(directory.fromServiceWorker(), false);
  await directoryPage.close();
  const sitemap = await page.goto(base + 'sitemap.xml');
  assert((await sitemap.text()).includes('<urlset'));
  await context.setOffline(true);
  await page.goto(base + '?page=finder');
  await page
    .getByRole('heading', { name: 'Recipe finder', exact: true })
    .waitFor({ timeout: 120000 });
  assert.deepEqual(errors, []);
  console.log(
    'Landing, catalogue/finder navigation, history, tooltips, pause, persisted blip, mobile and reduced motion passed',
  );
} finally {
  await browser.close();
}
