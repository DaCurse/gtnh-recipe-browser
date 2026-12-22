import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
/* global document, location, history, dispatchEvent, PopStateEvent, window, getComputedStyle, Image */

const [appUrl, playwrightModule] = process.argv.slice(2);
if (!playwrightModule)
  throw new Error('Usage: node tests/browser/analytics.mjs <app-url> <playwright-module>');
const { chromium } = await import(playwrightModule);
const browser = await chromium.launch({ headless: true });
const production = 'https://dacurse.github.io/gtnh-recipe-browser';
const fallbackVisit =
  /^https:\/\/(?:feedback\.example|gtnh-feedback\.dacurse\.workers\.dev)\/visit$/;

async function serve(context) {
  await context.route(`${production}/**`, async (route) => {
    const requested = new URL(route.request().url());
    const response = await route.fetch({
      url: new URL(
        requested.href.slice(`${production}/`.length),
        appUrl.endsWith('/') ? appUrl : `${appUrl}/`,
      ).href,
    });
    if (requested.pathname.includes('/assets/index-') && requested.pathname.endsWith('.js')) {
      // PostHog intentionally filters automated browsers. Enable test capture
      // only in this intercepted local response; production bot filtering stays on.
      const body = (await response.text()).replace(
        'respect_dnt:!0',
        'opt_out_useragent_filter:!0,respect_dnt:!0',
      );
      await route.fulfill({ response, body });
    } else await route.fulfill({ response });
  });
}

try {
  const context = await browser.newContext({
    serviceWorkers: 'block',
    acceptDownloads: true,
    hasTouch: true,
  });
  await serve(context);
  await context.route(fallbackVisit, async (route) => {
    assert.fail(`Unexpected fallback with working PostHog: ${route.request().url()}`);
  });
  const events = [],
    paths = [],
    errors = [];
  await context.route('https://us.i.posthog.com/**', async (route) => {
    const request = route.request();
    paths.push(new URL(request.url()).pathname);
    const bytes = request.postDataBuffer();
    if (bytes) {
      const body = bytes[0] === 31 && bytes[1] === 139 ? gunzipSync(bytes) : bytes;
      const payload = JSON.parse(body.toString());
      assert.match(payload.api_key, /^phc_/);
      events.push(...payload.batch);
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":1}' });
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  const waitEvent = async (name, predicate = () => true, occurrence = 1) => {
    const deadline = Date.now() + 120000;
    const matching = () =>
      events.filter((event) => event.event === name && predicate(event.properties));
    while (matching().length < occurrence) {
      if (Date.now() > deadline)
        throw new Error(
          `Missing event: ${name}; received ${events.map((event) => event.event).join(', ')}`,
        );
      await page.waitForTimeout(100);
    }
    console.log(`Verified analytics: ${name}`);
    return matching()[occurrence - 1];
  };
  const verifyComparison = async (subject) => {
    await page.getByRole('button', { name: 'Compare versions', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Compare versions' });
    const opened = await waitEvent(
      'version_comparison_opened',
      (props) => props.subject === subject,
    );
    const finished = await waitEvent(
      'version_comparison_finished',
      (props) => props.subject === subject && props.trigger === 'default',
    );
    assert.equal(finished.properties.from_version, opened.properties.from_version);
    assert.notEqual(finished.properties.from_version, finished.properties.to_version);
    assert.equal(finished.properties.outcome, 'loaded');
    assert.equal(finished.properties.item_id, undefined);
    assert.equal(finished.properties.quest_id, undefined);
    if (subject === 'item') {
      await dialog.getByLabel('Compare with').selectOption({ index: 1 });
      const alternate = await waitEvent(
        'version_comparison_finished',
        (props) => props.subject === subject && props.trigger === 'selected',
      );
      assert.notEqual(alternate.properties.to_version, finished.properties.to_version);
      assert.equal(alternate.properties.outcome, 'loaded');
    }
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
  };
  await page.goto(`${production}/?search=IRon#private-route`, { waitUntil: 'domcontentloaded' });
  await page.locator('.item-tile').first().waitFor({ timeout: 120000 });
  await waitEvent('$pageview', (properties) => properties.screen === 'catalog');
  await page.evaluate(() => {
    window.dispatchEvent(new Event('appinstalled'));
    window.dispatchEvent(new Event('appinstalled'));
  });
  await waitEvent('pwa_installed');
  assert.equal(events.filter((e) => e.event === 'catalog_search').length, 0);
  await page.getByRole('textbox', { name: 'Search catalog', exact: true }).fill('ir');
  await page.getByRole('textbox', { name: 'Search catalog', exact: true }).fill('iro');
  await page.getByRole('textbox', { name: 'Search catalog', exact: true }).fill('IRON');
  await waitEvent('catalog_search', (properties) => properties.query === 'iron');
  assert.equal(events.filter((e) => e.event === 'pwa_installed').length, 1);
  assert.equal(events.filter((e) => e.event === 'catalog_search').length, 1);
  assert(
    !events.some(
      (event) => event.event === 'catalog_search' && ['ir', 'iro'].includes(event.properties.query),
    ),
  );
  await page.evaluate(() => {
    const url = new URL(location.href);
    url.searchParams.set('item', 'i:minecraft:iron_ingot:0');
    url.searchParams.set('view', 'recipes');
    history.pushState({}, '', url);
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await page.locator('.recipe-list article').first().waitFor({ timeout: 120000 });
  await page.waitForFunction(() => !document.querySelector('.recipe-loading'), undefined, {
    timeout: 120000,
  });
  await waitEvent('item_viewed', (properties) => properties.item_name === 'Iron Ingot');
  await verifyComparison('item');
  // The first tab can be an NEI page, which has its own downloads.
  await page.locator('.machine-tab:not(.special-tab)').first().click();
  const downloaded = page.waitForEvent('download');
  await page.locator('.category-export').click();
  await page.locator('.export-choice').filter({ hasText: 'Everything' }).click();
  await page
    .locator('.export-dialog')
    .getByRole('button', { name: 'Download', exact: true })
    .click();
  await downloaded;
  await waitEvent('data_export_clicked', (properties) => properties.target === 'category');
  const exported = await waitEvent(
    'data_export_completed',
    (properties) => properties.record_count > 20,
  );
  assert.equal(exported.properties.choice, 'all');
  assert.equal(exported.properties.records, undefined);
  await page.evaluate(() => {
    window.originalExportUrl = URL.createObjectURL;
    URL.createObjectURL = (blob) => {
      if (blob.type.startsWith('application/json')) throw new Error('Synthetic export failure');
      return window.originalExportUrl(blob);
    };
  });
  await page.locator('.category-export').click();
  await page.locator('.export-choice').filter({ hasText: 'Everything' }).click();
  await page
    .locator('.export-dialog')
    .getByRole('button', { name: 'Download', exact: true })
    .click();
  await waitEvent('data_export_failed', (properties) => properties.target === 'category');
  await page.evaluate(() => {
    URL.createObjectURL = window.originalExportUrl;
  });
  await page.getByRole('link', { name: 'Recipe Finder', exact: true }).click();
  await page.getByRole('button', { name: '+ Add output', exact: true }).click();
  const picker = page.locator('dialog.finder-picker');
  await picker
    .getByRole('textbox', { name: 'Search catalog', exact: true })
    .fill('i:minecraft:iron_ingot:0');
  await picker
    .getByRole('button', { name: 'Iron Ingot', exact: true })
    .first()
    .waitFor({ timeout: 120000 });
  await picker.getByRole('button', { name: 'Iron Ingot', exact: true }).first().click();
  await picker.waitFor({ state: 'detached' });
  await waitEvent(
    'finder_ingredient_added',
    (properties) => properties.ingredient_name === 'Iron Ingot',
  );
  await waitEvent(
    'recipe_search_completed',
    (properties) => properties.output_names === 'Iron Ingot',
  );
  await page.getByRole('button', { name: 'Recipe chain', exact: true }).click();
  await page.evaluate(() => {
    const url = new URL(location.href);
    url.searchParams.set('input', 'f:gregtech:molten.iron');
    url.searchParams.set('output', 'i:gregtech:gt.metaitem.01:2032');
    history.pushState({}, '', url);
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await page.locator('.chain-steps > li').first().waitFor({ timeout: 120000 });
  await waitEvent(
    'chain_search_completed',
    (properties) =>
      properties.input_names === 'Molten Iron' && properties.output_names === 'Iron Dust',
  );
  const choices = page.getByRole('navigation', {
    name: 'Alternative routes to Iron Dust',
    exact: true,
  });
  await choices.getByRole('button', { name: 'Next route', exact: true }).click();
  await waitEvent('chain_route_viewed', (properties) => properties.route_number === 2);
  await page.getByRole('button', { name: 'Find more', exact: true }).click();
  await page.getByRole('button', { name: 'Stop looking', exact: true }).click();
  await waitEvent('chain_more_requested');
  await waitEvent('chain_more_stopped');
  await page.goto(`${production}/?page=quests&quest-version=2.9.0&chapter=q0&quest=q0`);
  await page.locator('.quest-description').waitFor({ timeout: 120000 });
  await waitEvent('questbook_loaded');
  await waitEvent(
    'quest_viewed',
    (properties) =>
      properties.quest_name === 'Your First Night' &&
      properties.chapter_name &&
      properties.quest_version === '2.9.0',
  );
  await verifyComparison('quest');
  await page.getByRole('button', { name: 'Back to quests', exact: true }).click();
  await waitEvent('quest_chapter_viewed');
  await page.locator('.quest-node').first().waitFor();
  await page.locator('.quest-node').evaluateAll(async (nodes) => {
    for (const node of nodes) {
      const css = getComputedStyle(node, '::before').backgroundImage;
      const image = new Image();
      image.src = css.slice(5, -2);
      await image.decode();
      if (!image.naturalWidth) throw new Error('Production quest frame failed to decode');
    }
  });
  const chapterViews = () => events.filter((row) => row.event === 'quest_chapter_viewed').length;
  const beforeSearch = chapterViews();
  await page.getByRole('button', { name: 'Fullscreen', exact: true }).click();
  await waitEvent('quest_map_fullscreen', (props) => props.enabled === true);
  await page.evaluate(() => document.exitFullscreen());
  await waitEvent(
    'quest_map_fullscreen',
    (props) => props.enabled === false && props.trigger === 'browser',
  );
  await page.locator('.desktop-search input').fill('hammer');
  await waitEvent(
    'quest_search',
    (properties) => properties.query === 'hammer' && properties.result_count > 0,
  );
  assert.equal(chapterViews(), beforeSearch);
  assert.deepEqual(
    events
      .filter((row) => row.event === 'quest_map_fullscreen')
      .map((row) => row.properties.enabled),
    [true, false],
  );
  await page.locator('.desktop-search input').fill('');
  await page.waitForFunction(() => !!document.querySelector('.quest-node'));
  await waitEvent('quest_chapter_viewed', () => true, beforeSearch + 1);
  assert.equal(chapterViews(), beforeSearch + 1);
  const originalSize = page.viewportSize();
  await page.setViewportSize({ width: 900, height: 400 });
  await waitEvent('quest_map_fullscreen', (p) => p.trigger === 'landscape' && p.enabled);
  await page
    .locator('.quest-chapter:not(.selected)')
    .first()
    .evaluate((button) => button.click());
  await waitEvent('quest_chapter_viewed', () => true, beforeSearch + 2);
  await page.setViewportSize(originalSize);
  await waitEvent('quest_map_fullscreen', (p) => p.trigger === 'landscape' && !p.enabled);
  assert.deepEqual(
    events
      .filter(
        (row) => row.event === 'quest_map_fullscreen' && row.properties.trigger === 'landscape',
      )
      .map((row) => row.properties.enabled),
    [true, false],
  );
  await page.getByRole('button', { name: /Change version/ }).click();
  const manager = page.getByRole('dialog', { name: 'Versions' });
  await manager.getByRole('button', { name: 'Questbook', exact: true }).click();
  const choose = manager
    .locator('section:visible article')
    .filter({ hasText: '2.8.0' })
    .getByRole('button', { name: 'Use version' });
  const blockQuest = '**/quests/*.mpk';
  await page.route(blockQuest, (route) => route.abort());
  await choose.click();
  await waitEvent('questbook_load_failed');
  assert.equal(events.filter((row) => row.event === 'quest_version_changed').length, 0);
  await page.unroute(blockQuest);
  await choose.click();
  await waitEvent(
    'quest_version_changed',
    (props) => props.previous_version === '2.9.0' && props.quest_version === '2.8.0',
  );
  assert.equal(events.filter((row) => row.event === 'quest_version_changed').length, 1);
  await page.goto(
    `${production}/?version=2.9.0-v7-ra1cc5062aef3&item=i:minecraft:apple:0&view=recipes`,
  );
  const questTab = page.locator('.special-tab[aria-label="Quests"]');
  await questTab.waitFor({ timeout: 120000 });
  await questTab.click();
  await waitEvent('special_viewed', (properties) => properties.special_type === 'quests');
  const questName = page.locator('.quest-name-link').first();
  await questName.waitFor();
  const questLabel = (await questName.innerText()).trim();
  await questTab.click();
  await questName.waitFor();
  await questName.tap();
  await waitEvent(
    'quest_touch_preview',
    (properties) =>
      properties.quest_name === questLabel &&
      properties.chapter_name &&
      properties.quest_version === '2.9.0',
  );
  assert.equal(
    events.filter(
      (row) => row.event === 'special_viewed' && row.properties.special_type === 'quests',
    ).length,
    1,
  );
  await page
    .locator('.special-tab')
    .filter({ hasText: /LootBags/i })
    .click();
  await waitEvent('special_viewed', (props) => props.special_type !== 'quests');
  await questTab.click();
  await waitEvent('special_viewed', (props) => props.special_type === 'quests', 2);
  await questName.tap();
  await questName.tap();
  await waitEvent(
    'quest_link_opened',
    (properties) =>
      properties.source === 'item_recipes' &&
      properties.quest_name === questLabel &&
      properties.chapter_name &&
      properties.quest_version === '2.9.0',
  );
  await page.goto(
    `${production}/?version=2.9.0-v7-ra1cc5062aef3&item=i:minecraft:apple:0&view=recipes&special=quests`,
  );
  const reward = page.locator('.quest-linked-goods .special-good').first();
  await reward.waitFor({ timeout: 120000 });
  await reward.tap();
  await waitEvent('item_touch_interaction', (properties) => properties.action === 'preview');
  const box = await reward.boundingBox();
  await reward.dispatchEvent('pointerdown', {
    pointerId: 77,
    pointerType: 'touch',
    isPrimary: true,
    clientX: box.x + 10,
    clientY: box.y + 10,
  });
  await page.locator('.item-action-dialog').waitFor();
  await page.dispatchEvent('body', 'pointerup', { pointerId: 77, pointerType: 'touch' });
  await waitEvent('item_touch_interaction', (properties) => properties.action === 'hold');
  await page
    .locator('.item-action-dialog')
    .getByRole('button', { name: 'Recipes', exact: true })
    .click();
  await waitEvent('item_action_selected', (properties) => properties.view === 'recipes');
  for (const event of events) {
    for (const [key, value] of Object.entries(event.properties)) {
      if (key.toLowerCase().includes('url') && typeof value === 'string') {
        assert.doesNotMatch(
          value,
          /[?&](search|item|input|output|version|recipe-filter|quest|chapter|quest-search|quest-version)=|private-route/,
        );
      }
    }
  }
  assert(paths.every((path) => path === '/e/'));
  assert(
    !events.some((event) => ['$autocapture', '$snapshot', '$exception'].includes(event.event)),
  );
  assert.deepEqual(errors, []);
  await context.unrouteAll({ behavior: 'wait' });
  await context.close();

  for (const preference of ['blocked', 'dnt', 'gpc']) {
    const isolated = await browser.newContext({ serviceWorkers: 'block' });
    await serve(isolated);
    if (preference === 'dnt')
      await isolated.addInitScript(() =>
        Object.defineProperty(navigator, 'doNotTrack', { get: () => '1' }),
      );
    if (preference === 'gpc')
      await isolated.addInitScript(() =>
        Object.defineProperty(navigator, 'globalPrivacyControl', { get: () => true }),
      );
    let requests = 0;
    let fallbackVisits = 0;
    await isolated.route(fallbackVisit, (route) => {
      fallbackVisits++;
      assert.equal(route.request().method(), 'GET');
      assert.equal(route.request().postData(), null);
      return route.fulfill({
        status: 204,
        headers: { 'Access-Control-Allow-Origin': 'https://dacurse.github.io' },
      });
    });
    await isolated.route('https://us.i.posthog.com/**', (route) => {
      requests++;
      return route.abort('blockedbyclient');
    });
    const tab = await isolated.newPage();
    const pageErrors = [];
    tab.on('pageerror', (error) => pageErrors.push(error.message));
    await tab.goto(`${production}/`, { waitUntil: 'domcontentloaded' });
    await tab.getByRole('link', { name: 'Open item catalogue', exact: true }).click();
    await tab.locator('.item-tile').first().waitFor({ timeout: 120000 });
    await tab.waitForTimeout(3500);
    const expectsFallback = process.env.EXPECT_ANALYTICS_FALLBACK === '1';
    if (preference !== 'blocked') {
      assert.equal(requests, 0);
      assert.equal(fallbackVisits, 0);
    } else {
      assert(requests > 0);
      if (expectsFallback) {
        assert.equal(requests, 1, 'Blocked browsers only try the reachability check');
        assert.equal(fallbackVisits, 1, 'One visit survives multiple in-app navigations');
      }
    }
    assert.deepEqual(pageErrors, []);
    await isolated.unrouteAll({ behavior: 'wait' });
    await isolated.close();
  }
  console.log(
    JSON.stringify({
      manualPageviews: true,
      popularSearchesAndIngredients: true,
      featureEvents: true,
      exportClickCompletionAndFailure: true,
      noPartialKeystrokes: true,
      urlsSanitized: true,
      noReplayOrAutocapture: true,
      blockedAnalyticsKeepsAppUsable: true,
      doNotTrack: true,
      events: [...new Set(events.map((event) => event.event))],
      errors,
    }),
  );
} finally {
  await browser.close();
}
