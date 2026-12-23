import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { launchBrowser } from './harness.mjs';
/* global document, getComputedStyle, innerWidth */
const [base, screenshots] = process.argv.slice(2);
const browser = await launchBrowser();
if (screenshots) await mkdir(screenshots, { recursive: true });
const itemUrl = (id, view = 'recipes') => {
  const url = new URL(base);
  url.searchParams.set('item', id);
  url.searchParams.set('view', view);
  return url.href;
};
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 960 },
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  const errors = [],
    fullQuestRequests = [];
  page.on('pageerror', (error) => errors.push(error.message));
  context.on('request', (request) => {
    if (/\/quests\/[a-f0-9]{64}\.mpk$/.test(new URL(request.url()).pathname))
      fullQuestRequests.push(request.url());
  });
  await page.goto(itemUrl('i:minecraft:apple:0'), { waitUntil: 'domcontentloaded' });
  const questTab = page.locator('.special-tab[aria-label="Quests"]');
  await questTab.waitFor({ timeout: 45000 });
  await questTab.click();
  const linked = page.locator('.quest-linked-icon').first();
  await linked.waitFor({ timeout: 45000 });
  await page.locator('.quest-name-link').first().hover();
  await page.locator('.quest-tooltip').waitFor();
  assert.equal(await page.getByText(/Rewards this item/).count(), 0);
  const questPage = page.locator('.special-card .stage').first();
  await questPage.locator('.special-good .atlas-sprite').first().waitFor();
  assert.match(await questPage.locator('.special-amount').first().innerText(), /^[0-9]+$/);
  assert.equal(await page.locator('.special-tab[aria-label="BetterQuesting"]').count(), 0);
  await linked.hover();
  await page.locator('.quest-tooltip').waitFor();
  await page.locator('.quest-tooltip .task-count').waitFor();
  assert.equal(await linked.evaluate((el) => getComputedStyle(el).outlineStyle), 'none');
  assert.equal(
    fullQuestRequests.length,
    0,
    'Item quest tabs and hover previews do not fetch the full questbook',
  );
  if (screenshots) await page.screenshot({ path: `${screenshots}/quest-rewards-tab.png` });
  await linked.click();
  await page.locator('.quest-description').waitFor({ timeout: 45000 });
  assert.match(new URL(page.url()).searchParams.get('quest'), /^q[0-9a-z]+$/);
  const taskHeading = page.locator('.quest-tasks .quest-section h3').first();
  assert.match(await taskHeading.innerText(), /^1\. .+ Task$/);
  assert.equal(await taskHeading.evaluate((el) => getComputedStyle(el).textAlign), 'center');
  assert.equal(
    await taskHeading.evaluate((el) => getComputedStyle(el).color),
    'rgb(255, 255, 255)',
  );
  const toolQuest = new URL(base);
  toolQuest.search = 'page=quests&chapter=q1&quest=q10';
  await page.goto(toolQuest.href, { waitUntil: 'domcontentloaded' });
  const hammer = page
    .locator('.quest-tasks')
    .getByRole('button', { name: /Hammer/ })
    .first();
  await hammer.waitFor({ timeout: 45000 });
  await hammer.hover();
  await page.locator('.minecraft-tooltip:visible').first().waitFor();
  assert.equal(await page.locator('.nbt-tree').count(), 0);
  await page.keyboard.down('Shift');
  await page.locator('.nbt-tree').waitFor();
  await page.keyboard.up('Shift');
  await page.locator('.nbt-tree').waitFor({ state: 'detached' });
  await hammer.click();
  await page.waitForURL(
    (url) =>
      url.searchParams.get('item') ===
      'i:gregtech:gt.metatool.01:12:303388477f39f6c9ee5460198b32269e81610dd3',
  );
  await page.locator('.recipe-list article.card').first().waitFor({ timeout: 45000 });
  await page
    .getByRole('button', { name: /^Usages/ })
    .first()
    .click();
  await page.locator('.special-tab[aria-label="Quests"]').waitFor();
  await page.locator('.special-tab[aria-label="Quests"]').click();
  await page.locator('.quest-name-link').first().waitFor();
  if (screenshots) await page.screenshot({ path: `${screenshots}/quest-usages-tab.png` });
  const orQuest = new URL(base);
  orQuest.search = 'page=quests&chapter=q7&quest=q136';
  await page.goto(orQuest.href, { waitUntil: 'domcontentloaded' });
  const separator = page.locator('.special-row-separator').first();
  await separator.waitFor({ timeout: 45000 });
  assert.equal(await separator.innerText(), 'OR');
  assert.equal(await separator.evaluate((el) => getComputedStyle(el).color), 'rgb(0, 0, 255)');
  const separatorBox = await separator.boundingBox(),
    slotBox = await page.locator('.quest-tasks .special-good').first().boundingBox();
  assert(Math.abs(separatorBox.x + separatorBox.width / 2 - slotBox.x - slotBox.width / 2) < 1);
  assert.equal(
    await page.getByText('Any one of these items is required (OR).', { exact: true }).count(),
    0,
  );
  assert.equal(await page.getByText('Choose one reward.', { exact: true }).count(), 0);
  if (screenshots) await page.screenshot({ path: `${screenshots}/native-task-or.png` });
  await page.goto(itemUrl('i:IC2:itemCellEmpty:0', 'usages'), { waitUntil: 'domcontentloaded' });
  const vending = page.locator('.special-tab[aria-label*="Vending"]').first();
  await vending.waitFor({ timeout: 45000 });
  await vending.click();
  const requiredQuest = page.locator('.special-card .stage .line.quest button').first();
  await requiredQuest.waitFor({ timeout: 45000 });
  await requiredQuest.hover();
  await page.locator('.quest-tooltip').waitFor();
  const trade = page.locator('.special-card .stage').first();
  assert((await trade.locator('.special-good').count()) >= 2);
  const corner = page.locator('.special-mark').first();
  await corner.hover();
  assert.equal(await corner.evaluate((el) => getComputedStyle(el).outlineStyle), 'none');
  if (screenshots) await page.screenshot({ path: `${screenshots}/vending-required-quests.png` });
  for (const [item, view] of [
    ['o:netherrack', 'usages'],
    ['i:minecraft:blaze_rod:0', 'recipes'],
  ]) {
    const cropUrl = new URL(itemUrl(item, view));
    cropUrl.searchParams.set('special', 'crop-output');
    await page.goto(cropUrl.href, { waitUntil: 'domcontentloaded' });
    await page
      .locator('.special-card')
      .getByRole('button', { name: 'Netherrack', exact: true })
      .first()
      .locator('.atlas-sprite')
      .waitFor({ timeout: 45000 });
  }
  if (screenshots) await page.screenshot({ path: `${screenshots}/crop-netherrack.png` });
  assert.deepEqual(errors, []);
  await context.close();

  // An item only quests use opens on them, however late they load.
  const late = await browser.newPage({ serviceWorkers: 'block' });
  await late.route('**/quests/*.links.mpk', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  await late.goto(itemUrl('i:HardcoreEnderExpansion:charm:79', 'usages'));
  await late.locator('.quest-name-link').first().waitFor({ timeout: 45000 });
  assert.equal(await late.locator('.recipe-list .empty-state').count(), 0);
  await late.close();

  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  });
  const mobile = await phone.newPage();
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  await phone.route('**/quests/*.mpk', async (route) => {
    if (/\/[a-f0-9]{64}\.mpk$/.test(new URL(route.request().url()).pathname)) await gate;
    await route.continue();
  });
  await mobile.goto(itemUrl('i:minecraft:apple:0'), { waitUntil: 'domcontentloaded' });
  const mobileTab = mobile.locator('.special-tab[aria-label="Quests"]');
  await mobileTab.waitFor({ timeout: 45000 });
  await mobileTab.tap();
  const mobileQuest = mobile.locator('.quest-name-link').first();
  await mobileQuest.waitFor();
  await mobileQuest.tap();
  await mobile.locator('.touch-tooltip .quest-tooltip').waitFor();
  const navHeight = (await mobile.locator('.primary-nav').boundingBox()).height;
  if (screenshots) await mobile.screenshot({ path: `${screenshots}/quest-link-phone-preview.png` });
  await mobileQuest.tap();
  await mobile.getByRole('progressbar', { name: 'Questbook loading' }).waitFor();
  assert.equal(
    (await mobile.locator('.primary-nav').boundingBox()).height,
    navHeight,
    'Questbook loading preserves navbar height',
  );
  release();
  await mobile.locator('.quest-description').waitFor({ timeout: 45000 });
  assert.equal(
    (await mobile.locator('.primary-nav').boundingBox()).height,
    navHeight,
    'Loaded version picker preserves navbar height',
  );
  assert(
    await mobile
      .locator('.primary-nav img')
      .evaluateAll(
        (images) =>
          images.length === 3 && images.every((image) => image.complete && image.naturalWidth > 0),
      ),
  );
  if (screenshots)
    await mobile.screenshot({ path: `${screenshots}/quest-linked-phone-detail.png` });
  await mobile.goto(itemUrl('i:IC2:itemCellEmpty:0', 'usages'), { waitUntil: 'domcontentloaded' });
  const mobileVending = mobile.locator('.special-tab[aria-label*="Vending"]').first();
  await mobileVending.waitFor({ timeout: 45000 });
  await mobileVending.tap();
  await mobile.locator('.special-card .stage .special-good').first().waitFor();
  assert(
    await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'A trade scrolls inside its card on a phone',
  );
  if (screenshots) await mobile.screenshot({ path: `${screenshots}/vending-phone.png` });
  await phone.close();
  console.log(
    'Quest reward/requirement tabs, vending quest requirements, shared hover/touch previews, native OR layout, compact IDs, Shift NBT and stable navbar passed.',
  );
} finally {
  await browser.close();
}
