import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { launchBrowser } from './harness.mjs';
/* global document, requestAnimationFrame */
const [base, screenshots] = process.argv.slice(2);
const browser = await launchBrowser({ guided: true, args: ['--enable-unsafe-swiftshader'] });
if (screenshots) await mkdir(screenshots, { recursive: true });

async function open(options, guided) {
  const context = await browser.newContext({ serviceWorkers: 'block', ...options });
  if (!guided)
    await context.addInitScript(() => localStorage.setItem('gtnh-multiblocks-discovered', '1'));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const url = new URL(base);
  url.searchParams.set('page', 'items');
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  await page.locator('.catalog-item').first().waitFor({ timeout: 45000 });
  const shoot = async (name) => {
    if (screenshots) await page.screenshot({ path: `${screenshots}/${name}.png` });
  };
  return { context, page, errors, shoot };
}

const sizes = {
  desktop: { viewport: { width: 1280, height: 860 } },
  phone: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
};

async function checkFilter(name) {
  const { context, page, errors, shoot } = await open(sizes[name], false);
  const button = page.locator('.result-bar .select > button');
  const options = page.locator('.result-bar .select').getByRole('option');
  const count = page.locator('.result-bar > span').first();
  const choose = async (label) => {
    await button.click();
    await options.filter({ hasText: new RegExp(`^\\s*${label}\\s*$`) }).click();
  };
  const numbers = async () =>
    [...(await count.innerText()).matchAll(/[\d,]+/g)].map(([text]) =>
      Number(text.replaceAll(',', '')),
    );
  const total = async () => (await numbers())[0];

  // The multiblocks come with the version, a moment after the items.
  await button.click();
  await options.filter({ hasText: 'Multiblocks' }).waitFor();
  await shoot(`${name}-menu`);
  // It stays on its button when the page moves.
  const [from, list] = await page.locator('.result-bar').evaluate(async (bar) => {
    bar.style.padding = '30px 60px 0 0';
    for (let frame = 0; frame < 2; frame++) await new Promise(requestAnimationFrame);
    return ['.select > button', '[role="listbox"]'].map((part) => {
      const { x, y, height } = bar.querySelector(part).getBoundingClientRect();
      return { x, y, height };
    });
  });
  assert.ok(
    Math.abs(list.y - from.y - from.height) < 4,
    `The list touches its button: ${JSON.stringify([from, list])}`,
  );
  assert.ok(Math.abs(list.x - from.x) < 4 || list.x + list.width > page.viewportSize().width - 6);
  await page.locator('.result-bar').evaluate((bar) => (bar.style.padding = ''));
  await page.keyboard.press('Escape');
  assert.equal(await options.count(), 0, 'Escape closes the list');
  assert.equal(await page.locator('.guide, .bubble').count(), 0, 'No guide for who has seen it');

  const all = await total();
  assert.match(await count.innerText(), /with variants\)$/);
  assert((await numbers())[1] > all, 'Variants share an entry');
  await choose('Items & blocks');
  const items = await total();
  assert.match(await count.innerText(), /items and blocks/);
  await choose('Fluids');
  assert.match(await count.innerText(), /fluids$/, 'Fluids have no variants');
  assert.equal(items + (await total()), all, 'Everything is an item, a block or a fluid');
  await shoot(`${name}-fluids`);

  await choose('Multiblocks');
  assert.match(await count.innerText(), /3\d\d multiblocks/);
  await shoot(`${name}-multiblocks`);
  const search = page.getByRole('searchbox').or(page.locator('.search-wrap input')).first();
  await search.fill('blast furnace');
  await page.waitForFunction(() => {
    const [, found] =
      /(\d+) multiblocks?/.exec(document.querySelector('.result-bar').innerText) ?? [];
    return Number(found) > 1 && Number(found) < 30;
  });
  await search.fill('iron ingot');
  await page.getByText('No multiblocks found').waitFor();
  await shoot(`${name}-nothing`);
  await page.getByRole('button', { name: 'Show all' }).click();
  await page.locator('.catalog-item').filter({ hasText: 'Iron Ingot' }).first().waitFor();

  await search.fill('');
  await choose('Multiblocks');
  await page.locator('.item-tile').first().click();
  await page.locator('.special-tab[aria-label="Multiblock Structure"]').waitFor({ timeout: 45000 });
  assert.deepEqual(errors, []);
  await context.close();
}

async function checkGuide(name) {
  const { context, page, errors, shoot } = await open(sizes[name], true);
  const press = (target) => (sizes[name].hasTouch ? target.tap() : target.click());
  const bubble = page.locator('.bubble');
  const next = bubble.getByRole('button', { name: /Next|Got it/ });
  await bubble.getByText('Multiblock Structures are here').waitFor({ timeout: 45000 });
  await shoot(`${name}-guide-1`);
  await press(next);
  await bubble.getByText('Pick a multiblock').waitFor();
  assert.match(await page.locator('.result-bar').innerText(), /multiblocks/);
  await page.waitForTimeout(400);
  await shoot(`${name}-guide-2`);
  await press(next);
  await bubble.getByText('Works like in NEI').waitFor({ timeout: 45000 });
  await page.waitForTimeout(1500);
  await shoot(`${name}-guide-3`);
  assert.equal(new URL(page.url()).searchParams.get('item'), 'i:gregtech:gt.blockmachines:1000');
  await press(next);
  await bubble.getByText(/(Click|Tap) a block/).waitFor();
  const scene = page.locator('.multiblock canvas');
  const box = await scene.boundingBox();
  const middle = [box.x + box.width / 2, box.y + box.height * 0.45];
  if (sizes[name].hasTouch) await page.touchscreen.tap(...middle);
  else await page.mouse.click(...middle);
  await page.locator('.multiblock .candidates .special-good').first().waitFor();
  await page.waitForTimeout(500);
  await shoot(`${name}-guide-4`);
  await press(next);
  await bubble.waitFor({ state: 'detached' });
  await page.reload();
  await page.locator('.multiblock canvas').waitFor({ timeout: 45000 });
  assert.equal(await bubble.count(), 0, 'The guide shows once');
  assert.deepEqual(errors, []);
  await context.close();
}

/** Visitors do as they like during the guide. */
async function checkOwnWay(name) {
  const { context, page, errors } = await open(sizes[name], true);
  const bubble = page.locator('.bubble');
  const next = bubble.getByRole('button', { name: 'Next' });
  const start = () =>
    bubble.getByText('Multiblock Structures are here').waitFor({ timeout: 45000 });
  await start();
  if (sizes[name].isMobile) {
    // The first tap shows the item's tooltip, the second opens the item.
    for (let tap = 0; tap < 2; tap++) await page.locator('.item-tile').nth(7).tap();
    await page.locator('.item-overview').waitFor();
    assert.equal(await bubble.count(), 0, 'Nothing points at the hidden list');
    await page.getByRole('button', { name: 'Back to items' }).click();
    await start();
  }
  await next.click();
  await bubble.getByText('Pick a multiblock').waitFor();
  await next.click();
  await bubble.getByText('Works like in NEI').waitFor({ timeout: 45000 });
  await page.locator('.multiblock .components .special-good').nth(1).click();
  await page.locator('.multiblock').waitFor({ state: 'detached' });
  await page.goBack();
  await page.locator('.multiblock canvas').waitFor({ timeout: 45000 });
  assert.equal(await bubble.count(), 0, 'Leaving the multiblock ends the guide');
  assert.deepEqual(errors, []);
  await context.close();
}

async function checkOwnFilter() {
  const { context, page } = await open(sizes.desktop, true);
  const bubble = page.locator('.bubble');
  await bubble.getByText('Multiblock Structures are here').waitFor({ timeout: 45000 });
  await page.locator('.result-bar .select > button').click();
  await page.getByRole('option', { name: 'Fluids' }).click();
  await bubble.getByRole('button', { name: 'Close' }).click();
  await bubble.waitFor({ state: 'detached' });
  assert.match(await page.locator('.result-bar').innerText(), /fluids/, 'Their filter stays');
  await context.close();
}

try {
  await Promise.all(Object.keys(sizes).flatMap((name) => [checkFilter(name), checkGuide(name)]));
  await Promise.all([...Object.keys(sizes).map(checkOwnWay), checkOwnFilter()]);
  console.log('Item filter and multiblock guide work');
} finally {
  await browser.close();
}
