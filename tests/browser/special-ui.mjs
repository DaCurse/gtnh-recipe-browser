import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { launchBrowser } from './harness.mjs';
/* global document, getComputedStyle, innerWidth, Image */
const [base, screenshots] = process.argv.slice(2);
const browser = await launchBrowser();
if (screenshots) await mkdir(screenshots, { recursive: true });
const TIMEOUT = { timeout: 45_000 };
const SEED = 'i:cropsnh:genericSeed:0:4d096604a46bf1a05b02bcf08e9550d6d33e630e';

/** One tab of every page design, with the fewest goods its first page can have. */
const PAGES = [
  { name: 'crop-breeding', item: SEED, tab: /Breeding/i, goods: 3 },
  { name: 'mutation-pool', item: SEED, tab: /Mutation Pool/i, goods: 2 },
  { name: 'crop-output', item: 'i:minecraft:apple:0', tab: /\bCrops$/, goods: 2 },
  {
    name: 'meteor',
    item: 'i:appliedenergistics2:tile.BlockSkyChest:1',
    view: 'usages',
    tab: /Meteor/i,
    goods: 10,
  },
  { name: 'loot-bag', item: 'i:minecraft:apple:0', tab: /LootBag/i, goods: 2 },
  { name: 'world-loot', item: 'i:minecraft:apple:0', tab: /World.*Loot/i, goods: 2 },
  { name: 'small-ore', item: 'i:minecraft:diamond:0', tab: /Small Ore/i, goods: 3 },
  { name: 'ore-vein', item: 'o:oreDiamond', tab: /Vein/i, goods: 4 },
];

function itemUrl(item, view = 'recipes') {
  const url = new URL(base);
  url.searchParams.set('item', item);
  url.searchParams.set('view', view);
  return url.href;
}

async function newPage(width) {
  const page = await browser.newPage({ viewport: { width, height: 960 } });
  await page.route('**/*', (route) =>
    new URL(route.request().url()).hostname.includes('posthog') ? route.abort() : route.continue(),
  );
  page.on('pageerror', (error) => {
    throw error;
  });
  return page;
}

async function assertNoOverflow(page, name) {
  assert(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    `${name} must scroll inside its card, not widen the page`,
  );
}

/** Hiding the item must change the pixels: an opaque sibling can cover a visible sprite. */
async function assertItemPaints(good, name) {
  const sprite = good.locator('.atlas-sprite').first();
  await sprite.waitFor(TIMEOUT);
  await sprite.evaluate(async (element) => {
    const image = new Image();
    image.src = getComputedStyle(element).backgroundImage.slice(5, -2);
    await image.decode();
  });
  const slot = good.locator('.slot').first();
  const painted = await good.screenshot();
  await slot.evaluate((element) => (element.style.visibility = 'hidden'));
  assert(!painted.equals(await good.screenshot()), `${name}: the item is painted over`);
  await slot.evaluate((element) => (element.style.visibility = ''));
}

async function checkPage({ name, item, view, tab, goods }) {
  const page = await newPage(1280);
  await page.goto(itemUrl(item, view));
  const button = page.locator('.special-tab').filter({ hasText: tab }).first();
  await button.waitFor(TIMEOUT);
  await button.click();
  await page.locator('.special-tab.active').filter({ hasText: tab }).waitFor(TIMEOUT);
  const card = page.locator('.special-card').first();
  const slots = card.locator('.special-good, .diagram-item');
  await slots.nth(goods - 1).waitFor(TIMEOUT);
  await assertItemPaints(slots.first(), name);
  await slots.first().hover();
  await page.locator('.minecraft-tooltip').last().waitFor();
  await assertNoOverflow(page, name);
  if (screenshots) await page.screenshot({ path: `${screenshots}/${name}-desktop.png` });
  await page.mouse.move(0, 0);
  await page.setViewportSize({ width: 390, height: 844 });
  await assertNoOverflow(page, name);
  if (screenshots) await page.screenshot({ path: `${screenshots}/${name}-phone.png` });
  await page.close();
}

/** Tab counts add up, and browsing a whole tab leaves the item's own totals alone. */
async function checkTotals() {
  const page = await newPage(1280);
  await page.goto(itemUrl(SEED));
  const card = page.locator('.special-card').first();
  await card.waitFor(TIMEOUT);
  // Quests load last and count too.
  await page.locator('.machine-tab[aria-label="Quests"]').waitFor(TIMEOUT);
  const total = await page
    .locator('.machine-tab')
    .evaluateAll((tabs) =>
      tabs.reduce((sum, tab) => sum + Number(tab.title.match(/\((\d+)\)$/)?.[1] ?? 0), 0),
    );
  const totals = await page.locator('.view-tabs').innerText();
  assert.match(totals, new RegExp(`Recipes\\s+${total}\\b`));
  await card.locator('.special-mark').click();
  await page.locator('.special-card').nth(1).waitFor(TIMEOUT);
  assert.equal(await page.locator('.view-tabs').innerText(), totals);
  await page.locator('.special-card .special-mark').first().click();
  await page.locator('.special-card .special-good').first().click();
  await page.waitForURL((next) => next.searchParams.get('item') !== SEED);
  await page.close();
}

/** A crafting table opens tens of thousands of recipes. Only the open tab loads. */
async function checkCatalyst() {
  const page = await newPage(390);
  await page.goto(itemUrl('i:minecraft:crafting_table:0', 'usages'));
  const summary = page.locator('.pane-toolbar small');
  // The tab knows its number before its list loads.
  for (const name of ['Shaped Crafting', 'Shapeless Crafting']) {
    const tab = page.getByTitle(new RegExp(`^${name}.*\\(\\d{4,}\\)$`));
    await tab.click(TIMEOUT);
    const [, count] = (await tab.getAttribute('title')).match(/\((\d+)\)$/);
    const shown = Number(count).toLocaleString('en-US');
    await summary.filter({ hasText: `${shown} usages` }).waitFor({ timeout: 90_000 });
  }
  await page.locator('.recipe-list article.card').first().waitFor(TIMEOUT);
  await page.close();
}

/** The slots show how Fortune changes a bag. III leaves out the other bag, also on the enchanted bag's own page. */
async function checkFortuneBag() {
  const page = await newPage(390);
  await page.goto(itemUrl('i:enhancedlootbags:lootbag:6', 'usages'));
  await page
    .locator('.special-tab')
    .filter({ hasText: /LootBag/i })
    .click(TIMEOUT);
  const card = page.locator('.special-card').first();
  const fortune = card.getByRole('button', { name: /^Fortune level/ });
  const level = async (name) => {
    await fortune.click();
    await page.getByRole('option', { name, exact: true }).click();
  };
  const chance = async () => parseFloat(await card.locator('.special-chance').first().innerText());
  const otherBag = card.getByText('Also has loot from:');
  await otherBag.waitFor(TIMEOUT);
  const plain = await card.locator('.special-good-cell').count();
  const chances = [await chance()];
  for (const name of ['Fortune I', 'Fortune II', 'Fortune III']) {
    assert.equal(await otherBag.count(), 1);
    await level(name);
    chances.push(await chance());
  }
  assert.deepEqual(
    chances,
    [...new Set(chances)].sort((a, b) => a - b),
    'Each level has more',
  );
  await otherBag.waitFor({ state: 'detached' });
  assert.equal(await card.locator('.special-good-cell').count(), plain);
  await assertNoOverflow(page, 'fortune-bag');
  if (screenshots) await page.screenshot({ path: `${screenshots}/fortune-bag-phone.png` });
  // The enchanted bag is an item of its own. NEI opens the same page for it.
  await card.locator('.special-good').first().click();
  await page.waitForURL((url) => /:lootbag:6:\w+$/.test(url.searchParams.get('item')));
  await page.goto(itemUrl(new URL(page.url()).searchParams.get('item'), 'usages'));
  await page
    .locator('.special-tab')
    .filter({ hasText: /LootBag/i })
    .click(TIMEOUT);
  await fortune.waitFor(TIMEOUT);
  assert.match(await fortune.innerText(), /Fortune III$/);
  assert.equal(await otherBag.count(), 0);
  await page.close();
}

try {
  const queue = [
    checkTotals,
    checkCatalyst,
    checkFortuneBag,
    ...PAGES.map((page) => () => checkPage(page)),
  ];
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      for (let check = queue.shift(); check; check = queue.shift()) await check();
    }),
  );
  console.log(
    `${PAGES.length} page designs, item sprites, tooltips, tab totals, machine lists, Fortune III bags and phone width passed.`,
  );
} finally {
  await browser.close();
}
