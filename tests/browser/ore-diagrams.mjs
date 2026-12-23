import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { launchBrowser, publishedDataset } from './harness.mjs';
/* global document, innerWidth, getComputedStyle */
const [base, screenshots] = process.argv.slice(2);
const {
  version: { datasetId },
} = await publishedDataset(base);
const browser = await launchBrowser();
if (screenshots) await mkdir(screenshots, { recursive: true });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1800 } });
  const page = await context.newPage();
  await page.route('**/*', (route) =>
    new URL(route.request().url()).hostname.includes('posthog') ? route.abort() : route.continue(),
  );
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const download = async (choose) => {
    const pending = page.waitForEvent('download');
    await page.locator('.category-export').click();
    // A whole tab has one choice and downloads at once.
    if (choose) {
      await page.locator('.export-choice').first().click();
      await page
        .locator('.export-dialog')
        .getByRole('button', { name: 'Download JSON', exact: true })
        .click();
    }
    return JSON.parse(await readFile(await (await pending).path(), 'utf8')).records;
  };
  // Every diagram of the dataset, as the app itself loads them.
  const all = new URL(base);
  all.searchParams.set('version', datasetId);
  all.searchParams.set('item', 'i:gregtech:gt.blockores2:32');
  all.searchParams.set('view', 'usages');
  all.searchParams.set('special', 'gt-ore-processing');
  await page.goto(all.href);
  await page.locator('.native-ore-diagram').first().waitFor({ timeout: 120000 });
  await page.locator('.special-mark').first().click();
  await page.locator('.recipe-pagination').waitFor();
  const diagrams = await download(false);
  assert(diagrams.length > 300, `Only ${diagrams.length} diagrams`);
  for (const { id, payload } of diagrams) {
    const { slots, groups, paths } = payload.nativeScene;
    assert(
      paths.every(({ a, b }) => a[0] === b[0] || a[1] === b[1]),
      `${id} has a slanted line`,
    );
    assert(
      groups.every(
        ({ pos, components }) =>
          components.length > 0 &&
          slots.some((slot) => slot.pos[0] === pos[0] && slot.pos[1] === pos[1]),
      ),
      `${id} has items without a slot`,
    );
  }
  const cases = [
    [
      'chemical-baths',
      (keys) =>
        keys.has('crushed-ore-bath-mercury') && keys.has('crushed-ore-bath-sodium-persulfate'),
    ],
    ['sifting', (keys) => keys.has('purified-ore-sift')],
    [
      'split-thermal',
      (keys) =>
        keys.has('ore-thermal-centrifuge-crushed') && keys.has('ore-thermal-centrifuge-purified'),
    ],
    ['additional-recipes', (keys) => keys.has('additional-recipe-outputs')],
  ];
  let lastUrl;
  for (const [name, matches] of cases) {
    const {
      id: recordId,
      payload: { nativeScene: scene },
    } = diagrams.find(({ payload }) =>
      matches(new Set(payload.nativeScene.slots.map((slot) => slot.key))),
    );
    const slot = scene.slots.find((slot) => slot.key === 'raw-ore');
    const item = scene.groups.find(
      (group) => group.pos[0] === slot.pos[0] && group.pos[1] === slot.pos[1],
    ).components[0].id;
    const url = new URL(base);
    url.searchParams.set('version', datasetId);
    url.searchParams.set('item', item);
    url.searchParams.set('view', 'usages');
    url.searchParams.set('special', 'gt-ore-processing');
    await page.goto(url.href);
    lastUrl = url.href;
    const card = page.locator(`[data-record-id="${recordId}"]`);
    await card.waitFor({ timeout: 120000 });
    assert.equal(
      await page.locator('.type-row .special-tab small').first().innerText(),
      'GregTech Ore Processing',
    );
    const chart = card.locator('.native-ore-diagram');
    assert(
      await card.evaluate((element) => {
        const card = element.getBoundingClientRect(),
          list = element.parentElement.getBoundingClientRect();
        return Math.abs((card.left + card.right) / 2 - (list.left + list.right) / 2) < 1;
      }),
      'A single diagram should be centered in the available width',
    );
    assert.equal(await chart.locator('.diagram-segment').count(), scene.paths.length);
    assert.equal(await chart.locator('svg image').count(), scene.slots.length);
    assert.equal(
      await chart.locator('.diagram-item:not(.diagram-machine)').count(),
      scene.groups.length,
    );
    assert.equal(await chart.locator('.diagram-machine').count(), scene.labels.length);
    await page.waitForFunction(
      (element) =>
        [...element.querySelectorAll('.diagram-item')].every((item) =>
          item.querySelector('.atlas-sprite'),
        ),
      await chart.elementHandle(),
      { timeout: 120000 },
    );
    await page.waitForLoadState('networkidle');
    assert.equal(await chart.locator('.slot:not(.frameless)').count(), 0);
    if (screenshots) await card.screenshot({ path: `${screenshots}/${name}-desktop.png` });
    const machine = chart.locator('.diagram-machine').first();
    await machine.hover();
    await page.locator('.floating-tooltip').waitFor();
    await page.mouse.move(0, 0);
    for (const tab of await page.locator('.type-row .machine-tab').all()) {
      const count = tab.locator('.machine-tab-count');
      assert.equal(
        (await count.innerText()).replaceAll(',', ''),
        (await tab.getAttribute('title')).match(/\((\d+)\)$/)[1],
      );
      assert(
        await count.evaluate((element) => {
          const count = element.getBoundingClientRect(),
            icon = element.parentElement.getBoundingClientRect();
          return (
            count.left >= icon.left && count.right <= icon.right && count.bottom <= icon.bottom
          );
        }),
        'Recipe count should stay inside the icon rather than float above it',
      );
    }
    if (screenshots)
      await page
        .locator('.type-row')
        .screenshot({ path: `${screenshots}/${name}-ruler-desktop.png` });
    assert.match(
      await page
        .locator('.machine-tab small')
        .first()
        .evaluate((element) => getComputedStyle(element).fontFamily),
      /Minecraft/,
    );
    await page.setViewportSize({ width: 390, height: 844 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert(
      await chart
        .locator('.diagram-scroll')
        .evaluate((element) => element.scrollWidth > element.clientWidth),
    );
    if (screenshots)
      await page
        .locator('.type-row')
        .screenshot({ path: `${screenshots}/${name}-ruler-mobile.png` });
    if (screenshots) await page.screenshot({ path: `${screenshots}/${name}-mobile.png` });
    await page.setViewportSize({ width: 1440, height: 1800 });
    console.log(
      `${name}: ${item}, ${scene.groups.length} item groups, ${scene.paths.length} native segments`,
    );
  }
  const chart = page.locator('.native-ore-diagram').first();
  const ingredient = chart.locator('.diagram-item:not(.diagram-machine)').first();
  await ingredient.hover();
  assert.equal(
    await ingredient.evaluate((element) => getComputedStyle(element).outlineStyle),
    'none',
    'Ore processing hover does not add an outline',
  );
  const itemId = await ingredient.getAttribute('data-goods-id');
  await ingredient.click();
  await page.waitForURL(
    (url) => url.searchParams.get('item') === itemId && url.searchParams.get('view') === 'recipes',
  );
  await page.goto(lastUrl);
  await page.locator('.native-ore-diagram').first().waitFor({ timeout: 120000 });
  const itemTotals = await page.locator('.view-tabs').innerText();
  await page.locator('.special-mark').first().click();
  await page.locator('.recipe-pagination').waitFor();
  assert.equal(
    await page.locator('.native-ore-diagram').count(),
    1,
    'Mount one complete diagram at a time',
  );
  // The count grows while the tab loads.
  await page
    .locator('.recipe-pagination')
    .filter({ hasText: `of ${diagrams.length}` })
    .waitFor({ timeout: 60000 });
  const firstRecord = await page.locator('.special-card').getAttribute('data-record-id');
  await page
    .locator('.recipe-pagination')
    .getByRole('button', { name: 'Next page', exact: true })
    .click();
  assert.notEqual(await page.locator('.special-card').getAttribute('data-record-id'), firstRecord);
  assert.equal(await page.locator('.view-tabs').innerText(), itemTotals);
  await page.setViewportSize({ width: 1920, height: 1100 });
  await page.waitForFunction(() => document.querySelectorAll('.native-ore-diagram').length === 2);
  assert(
    await page
      .locator('.diagram-scroll')
      .evaluateAll((elements) =>
        elements.every((element) => element.scrollWidth <= element.clientWidth),
      ),
    'Two diagrams must fit at native size without horizontal scrolling',
  );
  const twoCards = await page.locator('.special-card').evaluateAll((elements) =>
    elements.map((element) => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top };
    }),
  );
  assert(Math.abs(twoCards[0].top - twoCards[1].top) < 1 && twoCards[0].right <= twoCards[1].left);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => document.querySelectorAll('.native-ore-diagram').length === 1);
  await page.setViewportSize({ width: 1440, height: 1800 });
  await page.locator('.special-mark').first().click();
  await page.locator('.native-ore-diagram').first().waitFor();
  const exported = await download(true);
  assert(exported.some((record) => record.payload.nativeScene?.paths.length > 0));
  await page.waitForLoadState('networkidle');
  await context.setOffline(true);
  await page.reload();
  await page.locator('.native-ore-diagram').first().waitFor({ timeout: 120000 });
  await context.setOffline(false);
  const specialOnly = new URL(base);
  specialOnly.searchParams.set('item', 'i:gregtech:gt.blockores2:86');
  specialOnly.searchParams.set('view', 'recipes');
  await page.goto(specialOnly.href);
  await page.locator('.special-card').first().waitFor({ timeout: 120000 });
  assert.equal(await page.locator('.recipe-list .empty-state').count(), 0);
  const firstSpecial = page.locator('.special-tab').first();
  assert(
    await firstSpecial.evaluate((element) => element.classList.contains('active')),
    'Special-only items default to the first available special tab',
  );
  await page
    .locator('.view-tabs')
    .getByRole('button', { name: /^Usages/ })
    .click();
  await page.waitForURL((url) => url.searchParams.get('view') === 'usages');
  await page.locator('.special-tab.active').waitFor();
  assert(
    await page
      .locator('.machine-tab')
      .first()
      .evaluate((element) => element.classList.contains('active')),
    'Usages open the first tab too, like the game',
  );
  await page
    .locator('.view-tabs')
    .getByRole('button', { name: /^Recipes/ })
    .click();
  await page.waitForURL(
    (url) => url.searchParams.get('view') === 'recipes' && Boolean(url.searchParams.get('special')),
  );
  await page.locator('.special-card').first().waitFor();
  assert(
    await firstSpecial.evaluate((element) => element.classList.contains('active')),
    'Switching back to Recipes selects its first special tab',
  );
  await page
    .locator('.view-tabs')
    .getByRole('button', { name: /^Recipes/ })
    .click();
  await page.waitForURL((url) => Boolean(url.searchParams.get('special')));
  await page.locator('.special-card').first().waitFor();
  assert(
    await firstSpecial.evaluate((element) => element.classList.contains('active')),
    'Clicking the current Recipes direction keeps its special default',
  );
  await page.locator('.pane-toolbar input').fill('no-such-recipe-348726');
  await page.locator('.recipe-list .empty-state').waitFor();
  assert.equal(
    await page.locator('.recipe-list .empty-state svg, .recipe-list .empty-state img').count(),
    0,
    'Empty state must not use a decorative glyph',
  );
  assert.deepEqual(errors, []);
  console.log(
    'Native routes, geometry, icons, tooltips, clean ruler labels, special-only defaults, empty state, mobile layout, navigation, pagination, exports and offline rendering passed.',
  );
} finally {
  await browser.close();
}
