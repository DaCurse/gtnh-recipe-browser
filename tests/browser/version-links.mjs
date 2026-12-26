import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { launchBrowser, publishedVersions } from './harness.mjs';
/* global location */

// Links name versions and items in many ways. Each opens the right thing or says why it can't.
const [base, pictures] = process.argv.slice(2);
const { versions, rollout } = await publishedVersions(base);
const latest = versions.find(({ datasetId }) => datasetId === rollout.targetDatasetId);
const old = versions.find(({ gtnhVersion }) => gtnhVersion === '2.8.0');
const FURNACE = 'i:minecraft:furnace:0';
/** Only later versions than 2.8.0 have it. */
const BEAM_CRAFTER = 'i:gregtech:gt.blockmachines:3015';
/** World Breaker, as datasets before 22 December 2026 named it. */
const RENAMED = 'i:Avaritia:Infinity_Pickaxe:0:a38674ad326b' + '0'.repeat(28);
const browser = await launchBrowser();
if (pictures) await mkdir(pictures, { recursive: true });

async function visit(viewport, check) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
  try {
    const page = await context.newPage();
    await check({
      page,
      open: (search) => page.goto(new URL(search, base).href),
      params: () => page.evaluate(() => Object.fromEntries(new URLSearchParams(location.search))),
      overview: (name) =>
        page
          .locator('.item-overview')
          .getByText(name, { exact: true })
          .first()
          .waitFor({ timeout: 120_000 }),
      title: (text) => page.getByText(text, { exact: true }).waitFor({ timeout: 120_000 }),
      button: (name) => page.getByRole('button', { name, exact: true }),
      picture: (name) =>
        pictures &&
        page.screenshot({
          path: join(pictures, `${name}-${viewport.width}.png`),
          animations: 'disabled',
        }),
    });
  } finally {
    await context.close();
  }
}
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

try {
  await visit(DESKTOP, async ({ open, params, overview }) => {
    await open(`?version=2.8.0&item=${FURNACE}`);
    await overview('Furnace');
    assert.equal((await params()).version, old.datasetId, 'A plain version opens its dataset');

    await open(`?version=${latest.gtnhVersion}-v7-r000000000000&item=${FURNACE}`);
    await overview('Furnace');
    assert.equal((await params()).version, latest.datasetId, 'An old dataset ID opens the newest');

    await open(`?version=${latest.gtnhVersion}&item=${RENAMED}`);
    await overview('World Breaker');
    assert.notEqual((await params()).item, RENAMED, 'A renamed item opens under its new ID');
  });

  for (const viewport of [DESKTOP, PHONE])
    await visit(viewport, async ({ page, open, params, overview, title, button, picture }) => {
      const openLatest = button(`Open ${latest.gtnhVersion}`);
      const openThere = button(`Open in ${latest.gtnhVersion}`);

      // A new visitor, then one who has a version stored.
      for (const visitor of ['new', 'returning']) {
        await open(`?version=2.6.1&item=${FURNACE}&view=usages`);
        await title('GTNH 2.6.1 isn’t available here');
        assert.equal(await page.getByText(/connection/i).count(), 0);
        if (visitor === 'new') await picture('unpublished-version');
        await openLatest.click();
        await overview('Furnace');
        const { item, view, version } = await params();
        assert.deepEqual([item, view, version], [FURNACE, 'usages', latest.datasetId]);
      }
      await open('?version=2.6.1');
      await title('GTNH 2.6.1 isn’t available here');
      await picture('unpublished-version-landing');

      await open(`?version=2.8.0&item=${BEAM_CRAFTER}&view=usages`);
      await title('This item isn’t in 2.8.0');
      await openThere.waitFor({ timeout: 60_000 });
      assert.deepEqual(await params(), {
        version: old.datasetId,
        item: BEAM_CRAFTER,
        view: 'usages',
      });
      await picture('missing-item');
      if (viewport === PHONE) {
        const { width, height } = await openThere.boundingBox();
        assert.ok(width >= 40 && height >= 40, 'The button is easy to tap');
      }

      // The list still works from there, and Back returns to the note.
      await page.getByRole('link', { name: 'Recipe Finder' }).click();
      await page.getByRole('heading', { name: 'Recipe finder' }).waitFor();
      await page.goBack();
      await title('This item isn’t in 2.8.0');
      await openThere.click();
      await overview('Beam Crafter');
      assert.equal((await params()).version, latest.datasetId);

      await open(`?version=2.8.0&item=i:fixture:nothing:0`);
      await title('This item isn’t in 2.8.0');
      await page.getByText('Looking for it').waitFor({ state: 'detached', timeout: 60_000 });
      await page.waitForTimeout(500);
      assert.equal(await openThere.count(), 0, 'No version has the item, so none is offered');
      await button('Back to items').click();
      await page.locator('.home-view .item-tile').first().waitFor();
      assert.equal((await params()).item, undefined);
    });
  console.log('Links to versions and items open them, or say what is missing.');
} finally {
  await browser.close();
}
