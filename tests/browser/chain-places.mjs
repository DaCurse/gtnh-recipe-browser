import assert from 'node:assert/strict';
import { launchBrowser } from './harness.mjs';

/* global document, getSelection, location */
/** Items in the steps of a chain go to its inputs, its middle or its outputs: dragged, or from their menu. */
const [base, screenshots] = process.argv.slice(2);
const browser = await launchBrowser();
const errors = [];
const gas = 'f:gregtech:prismaticgas';

async function open(options, output = gas) {
  const context = await browser.newContext({ serviceWorkers: 'block', ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(new URL(`?page=finder&finder-mode=chain&output=${output}`, base).href);
  await page
    .locator('.chain-steps li')
    .nth(output === gas ? 3 : 0)
    .waitFor();
  const asked = (name) => new URL(page.url()).searchParams.getAll(name);
  const settle = async (name, ids) => {
    for (let tries = 0; tries < 50 && asked(name).join() !== ids.join(); tries++)
      await page.waitForTimeout(100);
    assert.deepEqual(asked(name), ids);
    // The search starts over, and so does the page.
    await page.waitForFunction(
      () => document.querySelector('.finder-constraints').getBoundingClientRect().top >= 0,
    );
  };
  return { page, asked, settle };
}
/** A slot that holds one exact item, in a step further down. */
const slotIn = (page, step) =>
  page.locator('.chain-steps > li').nth(step).locator('.ingredient:not(:has(.ore-count))').first();

async function mouse() {
  const { page, asked, settle } = await open({ viewport: { width: 1280, height: 800 } });
  const drag = async (slot, side) => {
    await slot.scrollIntoViewIfNeeded();
    const id = await slot.getAttribute('data-item');
    const from = await slot.boundingBox();
    await page.mouse.move(from.x + 20, from.y + 20);
    await page.mouse.down();
    await page.mouse.move(from.x + 40, from.y + 40, { steps: 3 });
    const target = page.locator(`[data-item-place="${side}"]`);
    const to = await target.boundingBox();
    assert(to.y >= 0 && to.y + to.height <= 800, 'The sides stay in view');
    await page.mouse.move(to.x + 60, to.y + 20, { steps: 5 });
    await page.locator('.dragged').waitFor();
    assert(await target.evaluate((element) => element.classList.contains('over')));
    return id;
  };
  const slot = slotIn(page, 3);
  await slot.hover();
  await page.getByText('Drag: Add to search').waitFor();
  const first = await drag(slot, 'through');
  if (screenshots) await page.screenshot({ path: `${screenshots}/chain-drag.png` });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.equal(await page.locator('.dragged').count(), 0);
  assert.deepEqual(asked('through'), [], 'Escape lets go of it');

  await page.mouse.move(0, 0);
  await drag(slot, 'through');
  await page.mouse.up();
  await settle('through', [first]);
  assert.deepEqual(asked('output'), [gas]);

  await page.goBack();
  await page.locator('.chain-steps li').nth(3).waitFor();
  // The tooltip explains dragging until it was done once.
  await slotIn(page, 2).hover();
  await page.getByText('Left-click: Recipes · Right-click: Usages').waitFor();
  assert.equal(await page.getByText('Drag:').count(), 0);
  const output = await drag(slotIn(page, 2), 'outputs');
  await page.mouse.up();
  await settle('output', [output]);

  // What is on a side already moves the same way, and trades places where only one fits.
  const chip = page.locator('.ingredient-chip');
  const carry = async (from, to) => {
    const start = await page.locator(`[data-item-place="${from}"] .ingredient-chip`).boundingBox();
    const end = await page.locator(`[data-item-place="${to}"]`).boundingBox();
    await page.mouse.move(start.x + 80, start.y + 20);
    await page.mouse.down();
    await page.mouse.move(end.x + 60, end.y + 30, { steps: 6 });
    await page.mouse.up();
  };
  await carry('outputs', 'inputs');
  await settle('input', [output]);
  assert.deepEqual(asked('output'), []);
  await carry('inputs', 'through');
  await settle('through', [output]);
  await carry('through', 'outputs');
  await settle('output', [output]);
  assert.equal(await chip.count(), 1);
  assert.equal(await page.evaluate(() => String(getSelection())), '', 'Names aren’t selected');

  // Dropped anywhere else, nothing happens. A plain click still opens the item.
  await page.locator('.chain-steps .ingredient').first().waitFor();
  const before = page.url();
  await drag(slotIn(page, 0), 'inputs');
  await page.mouse.move(5, 790);
  await page.mouse.up();
  assert.equal(page.url(), before);
  await slotIn(page, 0).click();
  await page.locator('.recipe-list').waitFor();
  await page.context().close();
}

/** A vein shows its ore as the block, and the chain goes on with the raw ore that it breaks into. */
async function ore() {
  const { page, asked } = await open(
    { viewport: { width: 1280, height: 800 } },
    'i:gregtech:gt.metaitem.01:2043',
  );
  // The slot goes through the stones that the ore is found in.
  const slot = page.locator('.chain-steps .special-good[aria-label$="Pollucite Ore"]').first();
  await slot.waitFor();
  await slot.scrollIntoViewIfNeeded();
  const from = await slot.boundingBox();
  await page.mouse.move(from.x + 15, from.y + 15);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 40, { steps: 3 });
  const to = await page.locator('[data-item-place="through"]').boundingBox();
  await page.mouse.move(to.x + 60, to.y + 20, { steps: 5 });
  await page.mouse.up();
  await page.waitForFunction(() => new URL(location.href).searchParams.has('through'));
  assert.match(asked('through').join(), /^i:gregtech:gt\.blockores\d:\d?919$/);
  await page.locator('.chain-steps').getByText('Find Raw Pollucite Ore').waitFor();
  if (screenshots) await page.screenshot({ path: `${screenshots}/chain-ore.png` });
  await page.context().close();
}

const PHONE = { viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true };
async function hold(page, slot) {
  const cdp = await page.context().newCDPSession(page);
  await slot.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  const { x, y, width, height } = await slot.boundingBox();
  const touchPoints = [{ x: x + width / 2, y: y + height / 2 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints });
  await page.waitForTimeout(700);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
/** Presses a place in the menu, which has room for all of them. */
async function pick(menu, name) {
  const button = menu.getByRole('button', { name });
  await button.waitFor();
  await menu.evaluate((window) =>
    Promise.all(window.getAnimations({ subtree: true }).map(({ finished }) => finished)),
  );
  for (const place of await menu.locator('section:has(> h3) button').all()) {
    const { x, width, height } = await place.boundingBox();
    assert(x >= 0 && x + width <= PHONE.viewport.width - 16 && height >= 40, 'The buttons fit');
  }
  await button.tap();
}

async function touch() {
  const { page, settle } = await open(PHONE);
  const slot = slotIn(page, 3);
  const id = await slot.getAttribute('data-item');
  await hold(page, slot);
  const menu = page.locator('dialog.item-action-dialog');
  await menu.getByRole('button', { name: 'Inputs' }).waitFor();
  if (screenshots) await page.screenshot({ path: `${screenshots}/chain-hold.png` });
  await pick(menu, 'Inputs');
  await settle('input', [id]);
  assert.equal(await menu.count(), 0);

  // Closing the menu gives the slot its focus back, which shows a tooltip only to a keyboard.
  await slot.waitFor();
  await hold(page, slot);
  await menu.waitFor();
  await page.waitForTimeout(1600);
  await menu.getByRole('button', { name: /close/i }).tap();
  await menu.waitFor({ state: 'detached' });
  await page.waitForTimeout(200);
  assert(await slot.evaluate((element) => element === document.activeElement));
  assert.equal(await page.locator('.minecraft-tooltip').count(), 0);
  await page.keyboard.press('Tab');
  await page.locator('.minecraft-tooltip').getByText('Left-click').waitFor();

  // Elsewhere, the menu has nowhere to put an item.
  await page.goto(new URL('?item=i:minecraft:furnace:0&view=recipes', base).href);
  const elsewhere = page.locator('.recipe-list .ingredient').first();
  await elsewhere.waitFor();
  await hold(page, elsewhere);
  await page.locator('dialog').getByRole('button', { name: 'Recipes' }).first().waitFor();
  assert.equal(await page.getByRole('heading', { name: /^Add/ }).count(), 0);
  await page.context().close();
}

/** A slot that takes any of several items offers the one that it shows. */
async function touchGroup() {
  const { page } = await open(PHONE, 'i:minecraft:piston:0');
  const group = page.locator('.chain-steps .ingredient:has(.ore-count)').first();
  await group.waitFor();
  await hold(page, group);
  const choice = page.locator('dialog.ore-choice');
  const count = Number((await group.locator('.ore-count').innerText()).replace('+', ''));
  await choice.getByText(`Any of ${count} items`).waitFor();
  await choice.getByRole('button', { name: 'Through' }).waitFor();
  if (screenshots) await page.screenshot({ path: `${screenshots}/chain-hold-group.png` });
  await pick(choice, 'Through');
  await page.waitForFunction(() => new URL(location.href).searchParams.has('through'));

  await page.context().close();
}

try {
  await Promise.all([mouse(), ore(), touch(), touchGroup()]);
  assert.deepEqual(errors, []);
  console.log('Chain places: dragging with a mouse and the menu on touch passed');
} finally {
  await browser.close();
}
