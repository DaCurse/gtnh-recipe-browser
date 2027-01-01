import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { datasetReads, launchBrowser, publishedDataset } from './harness.mjs';
/* global document, getComputedStyle, innerWidth */
const [base, screenshots] = process.argv.slice(2);
const { manifest } = await publishedDataset(base);
const readBy = datasetReads(manifest);
const browser = await launchBrowser();
if (screenshots) await mkdir(screenshots, { recursive: true });
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => (resolve = done));
  return { promise, resolve };
};
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const indexGate = deferred(),
    bootstrapGate = deferred(),
    detailGate = deferred(),
    iconGate = deferred(),
    bootstrapStarted = deferred();
  let delayDetails = true;
  let delayIcons = true;
  await context.route('**/versions-v8.json', async (route) => {
    await indexGate.promise;
    await route.continue();
  });
  await context.route('**/store/**', async (route) => {
    const family = readBy(route.request());
    if (family === 'start') {
      bootstrapStarted.resolve();
      await bootstrapGate.promise;
    }
    if (delayDetails && family === 'details') await detailGate.promise;
    if (delayIcons && family === 'icons') await iconGate.promise;
    await route.continue();
  });
  await page.goto(base);
  await page.locator('.showcase-loading').waitFor();
  assert((await page.locator('.showcase-loading .showcase-placeholder').count()) > 0);
  assert.equal(await page.locator('.showcase a').count(), 0, 'Loading slots are inert');
  assert.equal(await page.locator('.showcase').getAttribute('aria-busy'), 'true');
  if (screenshots) await page.screenshot({ path: `${screenshots}/cold-start-mobile.png` });
  indexGate.resolve();
  await bootstrapStarted.promise;
  assert.equal(
    await page.locator('.showcase-loading').count(),
    1,
    'Placeholders persist through bootstrap download',
  );
  bootstrapGate.resolve();
  await page.locator('.sequence a').first().waitFor({ timeout: 45_000 });
  await page.locator('.showcase-loading').waitFor({ state: 'hidden' });
  assert.equal(
    await page.locator('.sequence a .icon-skeleton').count(),
    await page.locator('.sequence a').count(),
    'A skeleton covers every pending sprite download',
  );
  assert.equal(
    await page.locator('.sequence a .sprite').count(),
    0,
    'Pending images never show the old glyph placeholder',
  );
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(
    await page
      .locator('.icon-skeleton>span')
      .first()
      .evaluate((node) => getComputedStyle(node).animationName),
    'none',
  );
  if (screenshots) await page.screenshot({ path: `${screenshots}/pending-icons-mobile.png` });
  delayIcons = false;
  iconGate.resolve();
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll('.sequence a')].every((node) =>
        node.querySelector('.atlas-sprite'),
      ),
    undefined,
    { timeout: 45_000 },
  );
  const linkIndex = await page.locator('.sequence a').evaluateAll((nodes) =>
    nodes.findIndex((node) => {
      const rect = node.getBoundingClientRect();
      return rect.left >= 12 && rect.right <= innerWidth - 12;
    }),
  );
  const tile = page.locator('.sequence a').nth(linkIndex);
  const box = await tile.boundingBox();
  await page.touchscreen.tap(box.x + 32, box.y + 32);
  const preview = page.locator('.touch-tooltip');
  await preview.locator('.tooltip-skeleton').waitFor();
  assert.equal((await preview.innerText()).trim(), '', 'Loading tooltip has no visible text');
  if (screenshots) await page.screenshot({ path: `${screenshots}/tooltip-skeleton-mobile.png` });
  detailGate.resolve();
  delayDetails = false;
  await preview.locator('.minecraft-tooltip:not(.tooltip-skeleton)').waitFor({ timeout: 45_000 });
  assert.match(await preview.innerText(), /Tap item again to open/);
  assert.match(await preview.innerText(), /Hold for actions/);
  assert.equal(
    await preview.locator('.tooltip-action').evaluate((node) => getComputedStyle(node).fontSize),
    '12px',
  );
  await page.keyboard.press('Escape');

  const itemUrl = new URL(base);
  itemUrl.searchParams.set('item', 'i:gregtech:gt.blockmachines:262');
  await page.goto(itemUrl.href);
  const slot = page.locator('.ingredient').first();
  await slot.waitFor({ timeout: 45_000 });
  await slot.tap();
  await preview.locator('.minecraft-tooltip:not(.tooltip-skeleton)').waitFor();
  const second = await slot.boundingBox();
  await page.touchscreen.tap(second.x + 24, second.y + 24);
  await page.locator('.ore-choice').waitFor();
  await page.locator('.ore-choice').getByRole('button', { name: 'Close', exact: true }).click();
  await slot.tap();
  await preview.locator('.minecraft-tooltip:not(.tooltip-skeleton)').waitFor();
  assert.doesNotMatch(await preview.innerText(), /Tap item again to open/);
  assert.match(
    await preview.innerText(),
    /Hold for actions/,
    'Each gesture has its own completion',
  );
  await page.keyboard.press('Escape');
  const single = page
    .locator('.ingredient')
    .filter({ hasNot: page.locator('.ore-count') })
    .first();
  const cdp = await context.newCDPSession(page);
  await single.scrollIntoViewIfNeeded();
  const held = await single.boundingBox();
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: held.x + 24, y: held.y + 24 }],
  });
  await page.waitForTimeout(650);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const dialog = page.locator('.item-action-dialog');
  await dialog.waitFor();
  await dialog.locator('.minecraft-tooltip:not(.tooltip-skeleton)').waitFor();
  assert.equal(await dialog.locator('h2').count(), 1, 'The window is titled after the item');
  assert.equal(await dialog.locator('.tooltip-header').count(), 1);
  assert.equal(await dialog.locator('header .icon .atlas-sprite').count(), 1);
  assert.equal(
    await dialog.locator('header .icon button, header .icon a, header .icon [tabindex]').count(),
    0,
  );
  assert.equal(
    await dialog.locator('.tooltip-registry').evaluate((node) => getComputedStyle(node).userSelect),
    'none',
  );
  assert.equal(await page.evaluate(() => document.getSelection()?.toString()), '');
  if (screenshots) await page.screenshot({ path: `${screenshots}/item-actions-mobile.png` });
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await slot.tap();
  await preview.locator('.minecraft-tooltip:not(.tooltip-skeleton)').waitFor();
  assert.equal(
    await preview.locator('.tooltip-action').count(),
    0,
    'Completed tutorial has no hint line',
  );
  await page.reload();
  await slot.waitFor({ timeout: 45_000 });
  await slot.tap();
  await preview.locator('.minecraft-tooltip:not(.tooltip-skeleton)').waitFor();
  assert.equal(
    await preview.locator('.tooltip-action').count(),
    0,
    'Gesture progress survives reload',
  );
  assert.deepEqual(
    await page.evaluate(() => JSON.parse(localStorage.getItem('gtnh-touch-tutorial-v1'))),
    { opened: true, held: true, clicked: false, rightClicked: false, dragged: false },
  );

  const desktop = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const desktopPage = await desktop.newPage();
  desktopPage.on('pageerror', (error) => errors.push(error.message));
  await desktopPage.goto(itemUrl.href);
  await desktopPage.locator('.ingredient').first().waitFor({ timeout: 45_000 });
  await desktopPage.locator('.ingredient').first().hover();
  await desktopPage
    .locator('.floating-tooltip .minecraft-tooltip:not(.tooltip-skeleton)')
    .waitFor();
  await desktopPage.locator('.floating-tooltip .tooltip-action').waitFor();
  assert.equal(
    await desktopPage
      .locator('.floating-tooltip .tooltip-action')
      .evaluate((node) => getComputedStyle(node).fontSize),
    '12px',
  );
  if (screenshots)
    await desktopPage.screenshot({ path: `${screenshots}/tooltip-help-desktop.png` });

  // With a mouse too, each hint goes once the visitor did what it says.
  const hint = desktopPage.locator('.floating-tooltip .tooltip-action');
  const plainSlot = desktopPage.locator('.recipe-list .ingredient:not(:has(.ore-count))').first();
  const inspect = async () => {
    await desktopPage.mouse.move(2, 2);
    await plainSlot.hover();
    await desktopPage
      .locator('.floating-tooltip .minecraft-tooltip:not(.tooltip-skeleton)')
      .waitFor();
    return (await hint.count()) ? hint.innerText() : undefined;
  };
  const listed = desktopPage.locator('.item-listed').first();
  if (await listed.isVisible()) await listed.click({ button: 'right' });
  assert.equal(await inspect(), 'Left-click: Recipes · Right-click: Usages');
  const usages = desktopPage.waitForURL((url) => url.searchParams.get('view') === 'usages');
  await plainSlot.click({ button: 'right' });
  await usages;
  await desktopPage.goto(itemUrl.href);
  await plainSlot.waitFor({ timeout: 45_000 });
  assert.equal(await inspect(), 'Left-click: Recipes');
  await plainSlot.click();
  await desktopPage.goto(itemUrl.href);
  await plainSlot.waitFor({ timeout: 45_000 });
  assert.equal(await inspect(), undefined, 'Nothing is left to explain');
  assert.deepEqual(errors, []);
  console.log(
    'Cold-start carousel placeholders, text-free tooltip skeletons, independent persistent gesture hints, smaller help, inert modal icon, single title and touch selection prevention passed.',
  );
} finally {
  await browser.close();
}
