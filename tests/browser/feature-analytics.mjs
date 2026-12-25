import assert from 'node:assert/strict';
import { collectEvents, launchBrowser, SITE_URL } from './harness.mjs';

/* global HTMLCanvasElement */
/** Usage of the multiblock view, the guides, offline downloads and secret quests. */
const [appUrl] = process.argv.slice(2);
const browser = await launchBrowser({ guided: true, args: ['--enable-unsafe-swiftshader'] });
const MULTIBLOCK = 'i:gregtech:gt.blockmachines:1000';

async function open(options = {}) {
  const context = await browser.newContext({
    serviceWorkers: 'block',
    viewport: { width: 1280, height: 960 },
  });
  const collected = await collectEvents(context, appUrl);
  if (options.script) await context.addInitScript(options.script);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return { ...collected, context, page, errors };
}

try {
  {
    const { context, page, errors, events, waitEvent } = await open();
    await page.goto(`${SITE_URL}?search=`, { waitUntil: 'domcontentloaded' });

    // The guide reports every step, and where it ended.
    const next = page.locator('.bubble').getByRole('button', { name: /Next|Got it/ });
    for (const step of [1, 2, 3, 4]) {
      await waitEvent('guide_step_viewed', (p) => p.guide === 'multiblocks' && p.step === step);
      // Moving what the bubble points at isn't another view.
      await page.setViewportSize({ width: 1280 + step * 10, height: 960 });
      await next.click();
    }
    await waitEvent('guide_finished', (p) => p.completed === true && p.step === 4);
    assert.deepEqual(
      events
        .filter(({ event }) => event === 'guide_step_viewed')
        .map(({ properties }) => properties.step),
      [1, 2, 3, 4],
    );

    // What the guide opened can be told apart from what visitors open themselves.
    const opened = (await waitEvent('special_viewed')).properties;
    assert.match(opened.special_type, /blockrenderer6343/);
    assert.equal(opened.guide, 'multiblocks');

    // Each part of the 3D view counts once per multiblock.
    const view = page.locator('.multiblock canvas');
    await view.focus();
    for (const key of ['ArrowLeft', 'ArrowRight', '+']) await view.press(key);
    const camera = await waitEvent('multiblock_used', (p) => p.part === 'camera');
    assert.equal(camera.properties.multiblock_name, 'Electric Blast Furnace');
    assert.equal(camera.properties.guide, undefined);
    for (const button of [1, 2])
      await page.getByRole('button', { name: 'Toggle hatch position highlight' }).click({
        clickCount: button,
      });
    await waitEvent('multiblock_used', (p) => p.part === 'hatches');
    const box = await view.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.45);
    await waitEvent('multiblock_used', (p) => p.part === 'block');
    await page.locator('.components .special-good').nth(1).click();
    await waitEvent('multiblock_used', (p) => p.part === 'components');
    const parts = events
      .filter(({ event }) => event === 'multiblock_used')
      .map(({ properties }) => properties.part);
    assert.equal(new Set(parts).size, parts.length, `Each part once: ${parts}`);

    // A search says which filter it ran in.
    await page.goto(SITE_URL, { waitUntil: 'domcontentloaded' });
    await page.getByRole('link', { name: 'Open item catalogue', exact: true }).click();
    await page.locator('.item-tile').first().waitFor({ timeout: 120000 });
    await page.locator('.result-bar .select > button').click();
    await page.getByRole('option', { name: 'Fluids' }).click();
    await waitEvent('catalog_filter_changed', (p) => p.filter === 'fluids');
    await page.getByRole('textbox', { name: 'Search catalog', exact: true }).fill('water');
    await waitEvent('catalog_search', (p) => p.query === 'water' && p.filter === 'fluids');

    // Downloads report how they ended.
    await page.getByRole('button', { name: /Change version/ }).click();
    await waitEvent('versions_opened', (p) => typeof p.new_version === 'boolean');
    const manager = page.getByRole('dialog', { name: 'Versions' });
    const row = manager.locator('section:visible article').filter({ hasText: '2.8.0' });
    await row.getByRole('button', { name: 'Download', exact: true }).click();
    await row.getByRole('button', { name: 'Cancel', exact: true }).click();
    const cancelled = await waitEvent('offline_download_finished');
    assert.equal(cancelled.properties.outcome, 'cancelled');
    assert.equal(cancelled.properties.trigger, 'user');
    assert.equal(cancelled.properties.failure, undefined);
    await page.route('**/store/**', (route) => route.abort());
    await row.getByRole('button', { name: /^(Download|Resume)$/ }).click();
    const failed = await waitEvent('offline_download_finished', (p) => p.outcome === 'failed');
    assert.equal(failed.properties.failure, 'network');
    await page.unroute('**/store/**');
    await row.getByRole('button', { name: 'Use version', exact: true }).click();
    await waitEvent('dataset_version_changed', (p) => p.dataset_version === '2.8.0');

    await page.goto(`${SITE_URL}?page=quests`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Kill All the Things' }).click({ timeout: 60000 });
    await page.getByRole('button', { name: 'Show secret quests' }).click();
    await waitEvent('quest_secrets_toggled', (p) => p.shown === true);

    for (const { event, properties } of events)
      if (/^(multiblock|guide|offline|dataset_version|quest_secrets)/.test(event))
        assert.doesNotMatch(JSON.stringify(properties), /i:[a-z]|\/store\//, `${event} has no IDs`);
    assert.deepEqual(errors, []);
    await context.unrouteAll({ behavior: 'ignoreErrors' });
    await context.close();
  }

  {
    const { context, page, waitEvent } = await open({
      script: () => {
        localStorage.setItem('gtnh-multiblocks-discovered', '1');
        const { getContext } = HTMLCanvasElement.prototype;
        HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
          return type === 'webgl2' ? null : getContext.call(this, type, ...rest);
        };
      },
    });
    await page.goto(`${SITE_URL}?item=${MULTIBLOCK}&view=recipes`);
    await page.getByRole('button', { name: 'Multiblock Structure' }).click({ timeout: 120000 });
    const failed = await waitEvent('multiblock_failed', (p) => p.reason === 'draw');
    assert.match(failed.properties.error_detail, /^This browser has no WebGL 2/);
    await context.unrouteAll({ behavior: 'ignoreErrors' });
    await context.close();
  }
  {
    const { context, page, waitEvent } = await open({
      script: () => localStorage.setItem('gtnh-multiblocks-discovered', '1'),
    });
    await page.goto(`${SITE_URL}?item=i:minecraft:iron_ingot:0&view=recipes`);
    await page.locator('.machine-tab:not(.special-tab)').first().click({ timeout: 120000 });
    await page.locator('.machine-tab:not(.special-tab):not(.active)').first().click();
    const tab = await waitEvent('recipe_tab_opened', (p) => p.kind === 'recipes');
    assert.equal(tab.properties.machine_recipes, false);
    await page.locator('.recipe-list .machine-mark.interactive').first().click();
    const machines = await waitEvent('machine_list_opened');
    assert.ok(machines.properties.machines > 0);
    await page.keyboard.press('Escape');
    await page.getByRole('textbox', { name: 'Filter recipes' }).fill('Block');
    await waitEvent('recipe_filter_search', (p) => p.query === 'block' && p.view === 'recipes');

    await page.route('**/store/**', (route) => route.abort());
    await page.locator(".view-tabs [data-view='usages']").click();
    const failed = await waitEvent('recipes_load_failed', (p) => p.view === 'usages');
    assert.equal(failed.properties.failure, 'network');
    await context.unrouteAll({ behavior: 'ignoreErrors' });
    await context.close();
  }
  console.log('Usage of the newer features is reported');
} finally {
  await browser.close();
}
