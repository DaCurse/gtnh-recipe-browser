import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { launchBrowser, publishedDataset, publishedVersions } from './harness.mjs';
/* global document, getComputedStyle, innerWidth, innerHeight, Image, HTMLCanvasElement */
const [appUrl, screenshots] = process.argv.slice(2);
const versions = await publishedVersions(appUrl);
const recipeDataset = (version) =>
  versions.versions.find((row) => row.gtnhVersion === version).datasetId;
const base = new URL(appUrl);
base.searchParams.set('version', recipeDataset('2.9.0'));
const browser = await launchBrowser();
if (screenshots) await mkdir(screenshots, { recursive: true });
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  const errors = [],
    questRequests = [],
    failures = [];
  page.on('pageerror', (error) => errors.push(error.message));
  context.on('request', (request) => {
    if (/\/quests\/(?:versions\.json|[a-f0-9]{64}\.mpk)$/.test(new URL(request.url()).pathname))
      questRequests.push(request.url());
  });
  context.on('requestfailed', (request) => {
    if (new URL(request.url()).pathname.endsWith('.mpk')) failures.push(request.url());
  });
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  await context.route('**/quests/*.mpk', async (route) => {
    await gate;
    await route.continue();
  });
  await page.goto(base.href, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.getByRole('link', { name: 'Open item catalogue', exact: true }).click();
  await page.locator('.item-tile').first().waitFor({ timeout: 120000 });
  assert.equal(
    questRequests.length,
    0,
    'Recipe browsing does not fetch quest data or its version index',
  );
  const finderLink = page.getByRole('link', { name: 'Recipe Finder', exact: true });
  const finderWidth = (await finderLink.boundingBox()).width;
  await finderLink.click();
  await page.waitForURL((url) => url.searchParams.get('page') === 'finder');
  assert.equal(
    (await finderLink.boundingBox()).width,
    finderWidth,
    'Acknowledging the finder blip preserves button width',
  );
  const questLink = page.getByRole('link', { name: 'Questbook Browser', exact: true });
  const questWidth = (await questLink.boundingBox()).width;
  await questLink.click();
  await page.getByRole('progressbar', { name: 'Questbook loading' }).waitFor();
  await page.getByRole('link', { name: 'Items', exact: true }).click();
  await questLink.click();
  await page.getByRole('progressbar', { name: 'Questbook loading' }).waitFor();
  release();
  await page.locator('.quest-node').first().waitFor({ timeout: 60000 });
  await page.locator('.quest-node').evaluateAll(async (nodes) => {
    for (const node of nodes) {
      const css = getComputedStyle(node, '::before').backgroundImage;
      const image = new Image();
      image.src = css.slice(5, -2);
      await image.decode();
      if (!image.naturalWidth) throw new Error('Quest frame failed to decode');
    }
  });

  assert.equal(
    (await questLink.boundingBox()).width,
    questWidth,
    'Acknowledging the questbook blip preserves button width',
  );
  assert.equal(
    questRequests.filter((url) => url.endsWith('.mpk')).length,
    1,
    'Navigating away does not restart a quest download',
  );
  assert.deepEqual(failures, []);
  assert.equal(await page.locator('.quest-total').innerText(), '3,814 quests');
  assert.equal(await page.locator('.quest-chapter').count(), 46);
  assert.equal(
    await page.getByRole('button', { name: 'Chapters', exact: true }).isVisible(),
    false,
  );
  assert(
    await page
      .locator('.chapter-title')
      .evaluate(
        (node) =>
          node.querySelector('small').getBoundingClientRect().left -
            node.querySelector('h1').getBoundingClientRect().right <
          24,
      ),
    'Chapter count sits next to its title',
  );
  const node = page.locator('.quest-node').first();
  await node.hover();
  const tooltip = page.locator('.quest-tooltip');
  await tooltip.waitFor();
  assert.match(await tooltip.innerText(), /Requires: \((?:AND|OR|XOR|NAND|NOR|XNOR)\)/);
  assert.doesNotMatch(await tooltip.innerText(), /Tasks Complete|\d+\s*\/\s*\d+/i);
  assert(
    await tooltip
      .locator('.requirements')
      .evaluate(
        (node) =>
          getComputedStyle(node).color === 'rgb(170, 170, 170)' &&
          getComputedStyle(node.querySelector('.logic')).color === 'rgb(0, 0, 255)' &&
          getComputedStyle(node).textDecorationLine === 'none',
      ),
    'Requires stays gray; operator uses the native quest-detail highlight',
  );
  const map = page.locator('.quest-world');
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  const zoomed = await map.getAttribute('style');
  await node.click();
  await page.locator('.quest-detail').waitFor();
  assert.equal(
    await page.locator('.quest-title h1').textContent(),
    (await page.locator('.quest-title h1').textContent()).trim(),
    'Title renderer adds no leading or trailing spaces',
  );
  const rewardRow = page.locator('.quest-rewards .special-good-cell').first();
  await rewardRow.waitFor();
  assert.equal(await rewardRow.evaluate((node) => getComputedStyle(node).flexDirection), 'row');
  assert(
    await rewardRow.locator('.special-good-label').isVisible(),
    'Item names remain visible beside their slots',
  );
  assert.equal(
    await page.locator('.quest-chapters').count(),
    0,
    'Quest details replace the whole chapter view',
  );
  assert.equal(await page.getByRole('button', { name: /^(Detect|Submit|Claim)/i }).count(), 0);
  const checkbox = page.locator('[data-section-type="checkbox"] img');
  await checkbox.waitFor();
  await checkbox.evaluate((image) => image.decode());
  assert(
    await checkbox.evaluate((image) => image.complete && image.naturalWidth === 16),
    'Checkbox uses the native mod icon',
  );
  if (screenshots) await page.screenshot({ path: `${screenshots}/quest-details-desktop.png` });
  await page.locator('.quest-back').click();
  await node.waitFor();
  assert.equal(await map.getAttribute('style'), zoomed, 'Back preserves the chapter camera');
  const search = page
    .getByRole('textbox', { name: 'Search all quests', exact: true })
    .filter({ visible: true });
  await search.fill('wheat');
  await page.locator('.quest-search-result').first().waitFor();
  assert.equal(
    await page.locator('.quest-chapter').count(),
    46,
    'Search preserves the chapter sidebar',
  );
  assert(
    (await page.locator('.quest-search-result small').first().innerText()).length > 0,
    'Results include their chapter',
  );
  await search.fill('');
  await page.getByRole('button', { name: 'Fit chapter', exact: true }).click();
  await page.mouse.move(1400, 980);
  if (screenshots) await page.screenshot({ path: `${screenshots}/quest-map-desktop.png` });
  await page.reload();
  await page.locator('.quest-node').first().waitFor({ timeout: 60000 });
  assert.equal(
    questRequests.filter((url) => url.endsWith('.mpk')).length,
    1,
    'Reload reads the verified quest pack from local storage',
  );
  const showSecrets = page.getByRole('button', { name: 'Show secret quests', exact: true });
  const secretQuests = page.locator('.quest-node.secret');
  const chapterCount = page.locator('.chapter-title small');
  assert.equal(await showSecrets.count(), 0, 'Chapters without secret quests have no eye button');
  const fullscreen = page.getByRole('button', { name: 'Fullscreen', exact: true });
  const toolX = (await fullscreen.boundingBox()).x;
  await page.getByRole('button', { name: 'Kill All the Things' }).click();
  await showSecrets.waitFor();
  assert.equal((await fullscreen.boundingBox()).x, toolX, 'The other tools stay put');
  assert.equal((await showSecrets.boundingBox()).height, 40, 'The eye is as tall as the others');
  assert.equal(await secretQuests.count(), 0, 'Secret quests start hidden');
  assert.equal(await chapterCount.innerText(), '80 quests');
  const hiddenCamera = await map.getAttribute('style');
  if (screenshots) await page.screenshot({ path: `${screenshots}/secrets-hidden-desktop.png` });
  await showSecrets.click();
  assert.equal(await secretQuests.count(), 3);
  assert.equal(await chapterCount.innerText(), '83 quests');
  assert.equal(await map.getAttribute('style'), hiddenCamera, 'Showing them keeps the camera');
  if (screenshots) await page.screenshot({ path: `${screenshots}/secrets-shown-desktop.png` });
  const secretName = (await secretQuests.first().getAttribute('aria-label')).replace(
    ' (Secret quest)',
    '',
  );
  await page.reload();
  await secretQuests.first().waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: 'Hide secret quests', exact: true }).click();
  assert.equal(await secretQuests.count(), 0);
  await search.fill(secretName);
  await page
    .getByRole('button', { name: `Show in chapter: ${secretName}`, exact: true })
    .first()
    .click();
  await page.locator('.quest-node.secret.located').waitFor();
  const detailUrl = new URL(page.url());
  detailUrl.searchParams.set('quest-version', '2.9.0');
  const otherRecipes = new URL(base);
  otherRecipes.searchParams.set('version', recipeDataset('2.8.0'));
  await page.goto(otherRecipes.href, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /GTNH 2\.8\.0\. Change version/ }).click();
  const manager = page.getByRole('dialog', { name: 'Versions' });
  await manager.getByRole('button', { name: 'Questbook', exact: true }).click();
  const selectedQuestbook = manager
    .getByRole('region', { name: 'Questbook' })
    .locator('article.active');
  await selectedQuestbook.getByText('Available offline').waitFor();
  assert.equal(await selectedQuestbook.getByRole('heading').innerText(), '2.9.0');
  assert(await selectedQuestbook.getByRole('button', { name: 'Selected' }).isDisabled());
  await manager.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('link', { name: 'Questbook Browser', exact: true }).click();
  await page.locator('.quest-node').first().waitFor({ timeout: 60000 });
  assert.equal(await page.locator('.quest-total').innerText(), '3,814 quests');
  assert.equal(questRequests.filter((url) => url.endsWith('.mpk')).length, 1);

  detailUrl.searchParams.set('quest', '00000000-0000-0000-0000-00000000000a');
  await page.goto(detailUrl.href);
  const desktopDescription = page.getByRole('region', { name: 'Quest description', exact: true });
  await desktopDescription.waitFor();
  const shortHeight = await desktopDescription.evaluate((node) => node.clientHeight);
  assert(
    await desktopDescription.evaluate((node) => node.scrollHeight === node.clientHeight),
    'Short descriptions fit their content without unnecessary scrolling',
  );
  assert(
    await page.locator('.task-logic').evaluate((node) => {
      const style = getComputedStyle(node),
        heading = getComputedStyle(node.parentElement);
      return (
        style.display === 'inline' &&
        style.fontFamily === heading.fontFamily &&
        style.fontSize === heading.fontSize &&
        style.color !== heading.color
      );
    }),
    'Task logic stays inline with matching Minecraft font size and a muted color',
  );
  detailUrl.searchParams.set('quest', '00000000-0000-0000-0000-000000000b0f');
  await page.goto(detailUrl.href);
  await desktopDescription.waitFor();
  assert(
    await desktopDescription.evaluate(
      (node) =>
        node.clientHeight <= node.parentElement.clientHeight * 0.4 + 1 &&
        node.scrollHeight > node.clientHeight,
    ),
    'Long desktop descriptions scroll at the reduced height cap',
  );
  assert(
    shortHeight < (await desktopDescription.evaluate((node) => node.clientHeight)),
    'Short descriptions leave more room for rewards',
  );
  assert.deepEqual(errors, []);

  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  });
  const mobile = await phone.newPage();
  const mobileErrors = [];
  mobile.on('pageerror', (error) => mobileErrors.push(error.message));
  const url = new URL(base);
  url.searchParams.set('page', 'quests');
  url.searchParams.set('quest-version', '2.9.0');
  await mobile.goto(url.href);
  await mobile.locator('.quest-node').first().waitFor({ timeout: 120000 });
  assert(
    await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'Phone layout fits the viewport',
  );
  assert(
    await mobile.locator('.primary-nav').evaluate((node) => node.scrollWidth <= node.clientWidth),
    'Phone navigation and quest version fit without horizontal scrolling',
  );
  if (screenshots) {
    const chapterUrl = new URL(page.url());
    const secretUrl = new URL(url);
    secretUrl.searchParams.set('chapter', chapterUrl.searchParams.get('chapter'));
    await mobile.goto(secretUrl.href);
    await mobile.getByRole('button', { name: 'Show secret quests', exact: true }).waitFor();
    await mobile.screenshot({ path: `${screenshots}/secrets-hidden-mobile.png` });
    await mobile.goto(url.href);
    await mobile.locator('.quest-node').first().waitFor();
  }
  const mobileNode = mobile.locator('.quest-node').first();
  const originalUrl = mobile.url();
  await mobileNode.tap();
  await mobile.locator('.touch-tooltip .quest-tooltip').waitFor();
  assert.equal(mobile.url(), originalUrl, 'First touch previews without navigation');
  if (screenshots) await mobile.screenshot({ path: `${screenshots}/quest-preview-mobile.png` });
  await mobileNode.tap();
  await mobile.locator('.quest-detail').waitFor();
  assert(
    await mobile.locator('.quest-title .quest-icon').isVisible(),
    'Phone quest title keeps its item icon',
  );
  assert.equal(
    await mobile.locator('.quest-back svg').count(),
    1,
    'Back uses the shared scaled arrow',
  );
  assert.equal(
    await mobile.locator('.quest-back span').isVisible(),
    false,
    'Phone back button is icon-only',
  );
  const swipeTitle = mobile.locator('.quest-title h1');
  await swipeTitle.dispatchEvent('pointerdown', {
    pointerType: 'touch',
    pointerId: 41,
    isPrimary: true,
    clientX: 100,
    clientY: 180,
  });
  await swipeTitle.dispatchEvent('pointermove', {
    pointerType: 'touch',
    pointerId: 41,
    isPrimary: true,
    clientX: 105,
    clientY: 260,
  });
  await swipeTitle.dispatchEvent('pointerup', {
    pointerType: 'touch',
    pointerId: 41,
    isPrimary: true,
    clientX: 105,
    clientY: 260,
  });
  assert(
    await mobile.locator('.quest-detail').isVisible(),
    'Vertical movement does not navigate back',
  );
  await swipeTitle.dispatchEvent('pointerdown', {
    pointerType: 'touch',
    pointerId: 42,
    isPrimary: true,
    clientX: 100,
    clientY: 180,
  });
  await swipeTitle.dispatchEvent('pointermove', {
    pointerType: 'touch',
    pointerId: 42,
    isPrimary: true,
    clientX: 240,
    clientY: 184,
  });
  await swipeTitle.dispatchEvent('pointerup', {
    pointerType: 'touch',
    pointerId: 42,
    isPrimary: true,
    clientX: 240,
    clientY: 184,
  });
  await mobile.locator('.quest-node').first().waitFor();
  assert.equal(
    new URL(mobile.url()).searchParams.get('quest'),
    null,
    'Right swipe returns to the chapter',
  );
  await mobile.goForward();
  await mobile.locator('.quest-detail').waitFor();
  assert(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const longQuestUrl = new URL(mobile.url());
  longQuestUrl.searchParams.set('quest', '00000000-0000-0000-0000-000000000b0f');
  await mobile.goto(longQuestUrl.href);
  const description = mobile.getByRole('region', { name: 'Quest description', exact: true });
  await description.waitFor();
  assert(
    await description.evaluate((node) => node.scrollHeight > node.clientHeight),
    'Long quest text overflows its own bounded phone panel',
  );
  assert(
    await description.evaluate((node) => node.clientHeight <= innerHeight * 0.4 + 1),
    'Phone descriptions use the reduced height cap',
  );
  const detailScroll = await mobile
    .locator('.quest-detail-columns')
    .evaluate((node) => node.scrollTop);
  await description.evaluate((node) => {
    node.scrollTop = 150;
  });
  assert(
    await description.evaluate((node) => node.scrollTop > 0),
    'Quest text can scroll independently',
  );
  assert.equal(
    await mobile.locator('.quest-detail-columns').evaluate((node) => node.scrollTop),
    detailScroll,
    'Scrolling text preserves the surrounding detail position',
  );
  if (screenshots) await mobile.screenshot({ path: `${screenshots}/quest-description-mobile.png` });
  await mobile.locator('.quest-back').tap();
  await mobileNode.waitFor();
  await mobile.getByRole('button', { name: 'Chapters', exact: true }).tap();
  await mobile.locator('.quest-chapters.mobile-open').waitFor();
  await mobile.locator('.quest-chapter').nth(2).tap();
  await mobile.locator('.quest-chapters.mobile-open').waitFor({ state: 'hidden' });
  await mobile
    .getByRole('textbox', { name: 'Search all quests', exact: true })
    .filter({ visible: true })
    .fill('iron ingot');
  await mobile.locator('.quest-search-result').first().waitFor();
  assert.equal(
    await mobile.locator('.quest-chapters.mobile-open').count(),
    0,
    'Mobile search is available outside the chapter drawer',
  );
  assert(
    await mobile
      .locator('.quest-search-result')
      .first()
      .evaluate((node) => getComputedStyle(node).minWidth === '0px'),
  );
  if (screenshots) await mobile.screenshot({ path: `${screenshots}/quest-search-mobile.png` });
  const locationUrl = new URL(mobile.url());
  locationUrl.searchParams.set('quest', '00000000-0000-0000-0000-00000000096c');
  await mobile.goto(locationUrl.href);
  const locationMap = mobile.getByRole('img', { name: 'Location map', exact: true });
  await locationMap.waitFor();
  const mapBox = await locationMap.boundingBox();
  assert.equal(mapBox.width, 48);
  assert.equal(mapBox.height, 48);
  assert.equal(
    await locationMap.locator('.unknown').innerText(),
    '?',
    'Location cue uses the native unknown-position marker without inventing player coordinates',
  );
  // A kill task shows its mob as the game does, if the version has it, or else its portrait.
  const { version, manifest } = await publishedDataset(appUrl, '2.9.3');
  const recorded = manifest.parts.some(({ key }) => key === 'quest-mobs');
  const mobUrl = (quest) => {
    const address = new URL(url);
    address.searchParams.set('version', version.datasetId);
    address.searchParams.set('quest-version', '2.9.3');
    address.searchParams.set('quest', quest);
    return address.href;
  };
  const enderman = '00000000-0000-0000-0000-000000000393';
  const picture = (canvas) => canvas.evaluate((node) => node.toDataURL());
  /** The mob is drawn, and stands in the middle of its area. */
  const checkMob = async (canvas) => {
    await canvas.scrollIntoViewIfNeeded();
    const [drawn, offset] = await canvas.evaluate((node) => {
      const { data } = node.getContext('2d').getImageData(0, 0, node.width, node.height);
      const mob = node.getBoundingClientRect(),
        area = node.parentElement.getBoundingClientRect();
      return [
        data.some((value, index) => index % 4 === 3 && value > 0),
        Math.abs(mob.top + mob.height / 2 - (area.top + area.height / 2)),
      ];
    });
    assert(drawn, 'The mob is drawn');
    assert(offset < 1, 'The mob stands in the middle of its area');
  };
  /** Opens a quest and gives the mobs of its tasks. */
  const openMobs = async (view, quest, texts, count, kind) => {
    await view.goto(mobUrl(quest));
    const mobs = view.locator(`.mob-task canvas.${kind}`);
    await mobs.first().waitFor({ timeout: 120000 });
    await view.waitForFunction(() => !document.querySelector('.mob-area.loading'));
    assert.deepEqual(await view.locator('.mob-task p').allInnerTexts(), texts);
    assert.equal(await mobs.count(), count);
    assert.equal(await view.locator('.mob-task canvas').count(), count);
    return mobs;
  };
  for (const [name, view] of [
    ['mobile', mobile],
    ['desktop', page],
  ])
    for (const [quest, texts, portraits] of [
      ['00000000-0000-0000-0000-00000000039b', ['Kill Evolved Slime Boss 0/1'], 1],
      [
        enderman,
        [
          'Kill Enderman 0/4',
          recorded ? 'Kill Enderman 0/6' : 'Kill SpecialMobs.SpecialEnderman 0/6',
        ],
        1,
      ],
      ['00000000-0000-0000-0000-000000000386', ['Kill Naga 0/1'], 1],
      ['4ef55e16-1b58-4024-a695-e91509d00369', ['Meet Pech Forager x1'], 1],
    ]) {
      const mobs = await openMobs(
        view,
        quest,
        texts,
        recorded ? texts.length : portraits,
        recorded ? 'figure' : 'portrait',
      );
      for (const mob of await mobs.all()) await checkMob(mob);
      if (recorded) {
        const before = await picture(mobs.first());
        await view.waitForTimeout(500);
        assert.notEqual(await picture(mobs.first()), before, 'The mob turns');
      }
      assert(await view.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (screenshots)
        await view.screenshot({ path: `${screenshots}/quest-mob-${quest.slice(-3)}-${name}.png` });
    }
  if (recorded) {
    const texts = ['Kill Enderman 0/4', 'Kill Enderman 0/6'];
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const still = await openMobs(page, enderman, texts, 2, 'figure');
    await checkMob(still.first());
    const before = await picture(still.first());
    await page.waitForTimeout(500);
    assert.equal(await picture(still.first()), before, 'With reduced motion the mob stands still');

    await page.addInitScript(() => {
      HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
        apply: (target, canvas, args) =>
          args[0] === 'webgl2' ? null : Reflect.apply(target, canvas, args),
      });
    });
    await page.goto(mobUrl(enderman));
    const portraits = page.locator('.mob-task canvas.portrait');
    const notes = page.locator('.mob-task').getByText('This browser can’t show mobs in 3D');
    await portraits.or(notes).nth(1).waitFor({ timeout: 120000 });
    assert.deepEqual(
      await page
        .locator('.mob-task p')
        .allInnerTexts()
        .then((all) => all.filter((line) => line.startsWith('Kill'))),
      texts,
    );
    for (const mob of await portraits.all()) await checkMob(mob);
    if (screenshots) await page.screenshot({ path: `${screenshots}/quest-mob-without-3d.png` });
  }
  console.log(
    recorded
      ? 'Turning mobs, reduced motion and browsers without WebGL 2 passed.'
      : 'Mob portraits passed. This version has no models of mobs, so nothing turns.',
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(mobileErrors, []);
  console.log(
    'Quest-only lazy download/cache, navigation during loading, stable blip widths, native layouts, tooltips, zoom/back, search, mobile preview/open and chapter drawer passed.',
  );
} finally {
  await browser.close();
}
