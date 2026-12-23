import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { launchBrowser, publishedDataset } from './harness.mjs';
/* global document */
const [base] = process.argv.slice(2);
const {
  version: { datasetId },
} = await publishedDataset(base, '2.9.0');
const browser = await launchBrowser();
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  await page.route('**/*', (route) =>
    new URL(route.request().url()).hostname.includes('posthog') ? route.abort() : route.continue(),
  );
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  for (const [id, currentName, category, tab = category] of [
    [262, 'Advanced Electric Furnace', 'Furnace', 'Smelting'],
    [672, 'Advanced Electric Oven', 'Furnace', 'Smelting'],
    [12699, 'Basic Bio Lab', 'Bio Lab'],
    [31033, 'Cold Trap I', 'Cold Trap'],
  ]) {
    const url = new URL(base);
    url.searchParams.set('version', datasetId);
    url.searchParams.set('item', `i:gregtech:gt.blockmachines:${id}`);
    url.searchParams.set('view', 'usages');
    await page.goto(url.href);
    await page.locator(`.machine-tab[aria-label="${tab}"]`).click({ timeout: 120000 });
    const card = page.locator('.recipe-list article.card').first();
    await card.waitFor({ timeout: 120000 });
    await page.waitForFunction(
      () => !document.querySelector('.recipe-loading, .pane-progress > *'),
    );
    assert.match(await page.locator('.view-tabs').innerText(), /Usages\s+[1-9][0-9]*/);
    assert.equal(
      await page.locator('.category-export').count(),
      1,
      'One contextual export action, without a duplicate machine download',
    );
    if (id === 262) {
      const pending = page.waitForEvent('download');
      await page.locator('.category-export').click();
      await page
        .locator('.export-choice')
        .filter({ hasText: `${tab} only` })
        .click();
      await page.getByRole('button', { name: 'Download JSON', exact: true }).click();
      const full = JSON.parse(await readFile(await (await pending).path(), 'utf8'));
      assert.equal(full.view, 'usages');
      assert.equal(full.recipeType, category);
      assert(
        full.records.length > 20,
        'Export all matching machine recipes, beyond the visible page',
      );
      assert(full.records.every((recipe) => recipe.type === category));
      await page.getByRole('textbox', { name: 'Filter usages', exact: true }).fill('glass');
      const filteredDownload = page.waitForEvent('download');
      await page.locator('.category-export').click();
      await page.locator('.export-choice').filter({ hasText: 'Matching only' }).click();
      await page
        .locator('.export-dialog')
        .getByRole('button', { name: 'Download JSON', exact: true })
        .click();
      const filtered = JSON.parse(await readFile(await (await filteredDownload).path(), 'utf8'));
      assert.equal(filtered.filter.applied, true);
      assert(filtered.records.length > 0 && filtered.records.length < full.records.length);
      const ids = new Set(full.records.map((recipe) => recipe.id));
      assert(filtered.records.every((recipe) => ids.has(recipe.id)));
      await page.getByRole('textbox', { name: 'Filter usages', exact: true }).fill('');
    }
    const crafter = card.locator('.machine-mark.interactive');
    assert.match(await crafter.getAttribute('aria-label'), new RegExp(`^${currentName}:`));
    await crafter.click();
    const modal = page.getByRole('dialog', { name: `Machines for ${category}` });
    await modal.waitFor();
    const current = modal.getByText(currentName, { exact: true });
    assert.equal(await current.count(), 1);
    assert.match(await current.locator('..').innerText(), /Used by this recipe/);
    if (category === 'Furnace') {
      assert.match(await modal.innerText(), /Basic Microwave/);
      assert.match(await modal.innerText(), /Advanced Electric Oven/);
      assert.match(await modal.innerText(), /Advanced Electric Furnace/);
    }
    await modal.getByRole('button', { name: 'Close', exact: true }).click();
    await page.waitForLoadState('networkidle');
    await context.setOffline(true);
    await page.reload();
    await page.locator('.recipe-list article.card').first().waitFor({ timeout: 120000 });
    assert.match(await page.locator('.view-tabs').innerText(), /Usages\s+[1-9][0-9]*/);
    await context.setOffline(false);
    console.log(`${currentName}: usages, complete tiered crafter list and offline reload passed.`);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
