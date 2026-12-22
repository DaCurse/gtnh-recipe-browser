import assert from 'node:assert/strict';
import { launchBrowser, publishedVersions } from './harness.mjs';
/* global document, history, location */

// The address, the page on screen and the browser's Back button must agree.
const [base] = process.argv.slice(2);
const item = 'i:minecraft:furnace:0';
const { versions, rollout } = await publishedVersions(base);
const other = versions.find(({ datasetId }) => datasetId !== rollout.targetDatasetId);
const browser = await launchBrowser();
const address = (search) => new URL(search, base).href;

try {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const params = () =>
    page.evaluate(() => Object.fromEntries(new URLSearchParams(location.search)));
  const shown = page.locator('.item-overview').getByText('Furnace', { exact: true }).first();

  // Another version chosen while the first is still loading keeps the linked item.
  let release;
  const held = new Promise((resolve) => (release = resolve));
  const target = versions.find(({ datasetId }) => datasetId === rollout.targetDatasetId);
  const manifest = new URL(target.packManifestUrl, address('versions-v7.json')).href;
  await page.route(manifest, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(address(`?item=${item}&view=usages`));
  await page.getByRole('button', { name: /Change version/ }).click();
  await page
    .getByRole('dialog', { name: 'Versions' })
    .locator('article')
    .filter({ has: page.getByRole('heading', { name: other.gtnhVersion, exact: true }) })
    .getByRole('button', { name: 'Use version' })
    .click();
  await shown.waitFor({ timeout: 120000 });
  release();
  await page.waitForTimeout(1500);
  assert.deepEqual(await params(), { item, view: 'usages', version: other.datasetId });
  assert.ok(await shown.isVisible(), 'The slower first load does not replace the chosen version');
  await page.unroute(manifest);

  // Searching from an item page leaves the item.
  await page.keyboard.press('Control+k');
  await page.waitForFunction(() => document.activeElement?.matches('.catalog-sidebar input'));
  await page.keyboard.type('iron');
  await page.waitForFunction(() => location.search.includes('search=iron'));
  assert.equal((await params()).item, undefined);

  // Back returns to each earlier page.
  await page.goto(address('?page=items&search=furnace'));
  await page.locator('.item-tile').first().click();
  await page.locator('.item-overview').waitFor();
  const visited = (await params()).item;
  await page.getByRole('link', { name: 'Recipe Finder' }).click();
  await page.getByRole('heading', { name: 'Recipe finder' }).waitFor();
  await page.goBack();
  await page.locator('.item-overview').waitFor();
  assert.equal((await params()).item, visited);
  await page.goBack();
  await page.locator('.home-view .item-tile').first().waitFor();
  assert.equal((await params()).search, 'furnace');

  // A quest remembers where it was opened from, also when recipes load after it.
  const origin = address(`?item=${item}`);
  await page.goto(address('?page=quests&chapter=q0&quest=q0'));
  await page.evaluate((origin) => history.replaceState({ questReturnTo: origin }, ''), origin);
  await page.reload();
  await page.waitForFunction(() => location.search.includes('version='), undefined, {
    timeout: 120000,
  });
  assert.equal(await page.evaluate(() => history.state?.questReturnTo), origin);

  // A link to a search does not flash the home page.
  await page.goto(address('?search=iron'), { waitUntil: 'commit' });
  await page.waitForFunction(() => document.body);
  assert.ok(await page.evaluate(() => 'startupTools' in document.documentElement.dataset));

  assert.deepEqual(errors, []);
  console.log('Links, version switches, search and Back agree with the page on screen.');
} finally {
  await browser.close();
}
