import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { launchBrowser } from './harness.mjs';
/* global document, innerWidth, HTMLCanvasElement, KeyboardEvent, WebGL2RenderingContext, WheelEvent */
const [base, screenshots] = process.argv.slice(2);
// Draws in software where the computer has no graphics card.
const browser = await launchBrowser({ args: ['--enable-unsafe-swiftshader'] });
if (screenshots) await mkdir(screenshots, { recursive: true });

async function open(options, item) {
  const context = await browser.newContext({ serviceWorkers: 'block', ...options });
  // Some phones hold no more layers than this in one texture.
  await context.addInitScript(() => {
    const { texImage3D } = WebGL2RenderingContext.prototype;
    WebGL2RenderingContext.prototype.texImage3D = function (...args) {
      if (args[5] > 256) throw new Error(`${args[5]} texture layers`);
      return texImage3D.apply(this, args);
    };
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const url = new URL(base);
  url.searchParams.set('item', item);
  url.searchParams.set('view', 'recipes');
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  const tab = page.locator('.special-tab[aria-label="Multiblock Structure"]');
  await tab.waitFor({ timeout: 45000 });
  await tab.click();
  const view = page.locator('.multiblock canvas');
  await view.waitFor({ timeout: 45000 });
  await page.locator('.multiblock .components .special-good').first().waitFor();
  await view.evaluate((node) => node.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(500);
  const picture = async () => (await view.screenshot()).toString('base64');
  const amounts = () => page.locator('.multiblock .components .special-amount').allInnerTexts();
  const slider = (name) => page.locator('.multiblock').getByRole('slider', { name });
  /** A point of the view, given as shares of its size. */
  const point = async (x, y) => {
    const box = await view.boundingBox();
    return [box.x + box.width * x, box.y + box.height * y];
  };
  return { context, page, errors, view, picture, amounts, slider, point };
}

try {
  {
    const { context, page, errors, view, picture, amounts, slider, point } = await open(
      { viewport: { width: 1280, height: 960 } },
      'i:gregtech:gt.blockmachines:1000',
    );
    // The game's own list for the Electric Blast Furnace: controller, coils, casings, hatches.
    assert.deepEqual((await amounts()).slice(0, 3), ['1', '16', '10']);
    const first = await picture();
    if (screenshots) await page.screenshot({ path: `${screenshots}/desktop.png` });

    await page.mouse.move(...(await point(0.5, 0.5)));
    await page.locator('.minecraft-tooltip:visible').getByText('Coil Block').first().waitFor();
    await page.mouse.down();
    await page.mouse.move(...(await point(0.7, 0.4)), { steps: 5 });
    await page.mouse.up();
    assert.notEqual(await picture(), first, 'Dragging turns the multiblock');
    assert.equal(await page.locator('.candidates').count(), 0, 'Dragging selects nothing');
    const outline = () =>
      view.evaluate((node) => node.ownerDocument.defaultView.getComputedStyle(node).outlineStyle);
    assert.equal(await outline(), 'none', 'The mouse shows no outline');
    await page.keyboard.press('ArrowLeft');
    assert.equal(await outline(), 'solid', 'The keys turn it after a click, with an outline');

    const coil = slider('Coil');
    assert.equal(await coil.getAttribute('aria-valuetext'), 'Not set');
    await coil.fill('3');
    assert.equal(await coil.getAttribute('aria-valuetext'), '3');
    await page.locator('.components [aria-label^="Nichrome Coil Block"]').waitFor();
    await slider('Layer').fill('2');
    await page.waitForFunction(
      () => document.querySelectorAll('.multiblock .components .special-good').length === 1,
    );
    assert.deepEqual(await amounts(), ['8']);
    await slider('Layer').fill('0');

    const keyTaken = (key, ctrlKey) =>
      page.locator('.multiblock canvas').evaluate(
        (node, init) => {
          const event = new KeyboardEvent('keydown', { ...init, cancelable: true, bubbles: true });
          node.dispatchEvent(event);
          return event.defaultPrevented;
        },
        { key, ctrlKey },
      );
    assert.equal(await keyTaken('-', true), false, 'The page zooms with the usual keys');
    assert.equal(await keyTaken('-', false), true);
    // One swipe on a touchpad.
    await coil.evaluate((node) => {
      for (let part = 0; part < 30; part++)
        node.dispatchEvent(
          new WheelEvent('wheel', { deltaY: -6, bubbles: true, cancelable: true }),
        );
    });
    assert.equal(await coil.getAttribute('aria-valuetext'), '4', 'A swipe is one step');

    const plain = await picture();
    const hatches = page.getByRole('button', { name: 'Toggle hatch position highlight' });
    await hatches.click();
    assert.equal(await hatches.getAttribute('aria-pressed'), 'true');
    assert.notEqual(await picture(), plain, 'H colors the hatch positions');
    if (screenshots) await page.screenshot({ path: `${screenshots}/hatches.png` });

    // Several hatches take turns in a slot. All of them are there to choose from.
    await page.mouse.click(...(await point(0.5, 0.32)));
    const cycling = page.locator('.candidates .special-good:has(.special-choices)').first();
    await cycling.click();
    const picker = page.getByRole('dialog');
    await picker.getByRole('heading', { name: 'Blocks that fit' }).waitFor();
    assert.ok((await picker.locator('.variant-row').count()) > 3);
    if (screenshots) {
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${screenshots}/picker.png` });
    }
    await picker.locator('.variant-row').nth(2).click();
    // Output Hatch (MV)
    await page.waitForURL(
      (url) => url.searchParams.get('item') === 'i:gregtech:gt.blockmachines:62',
    );
    await page.goBack();
    await page.locator('.multiblock .components .special-good').first().waitFor();

    await page.locator('.components .special-good').first().click();
    await page.waitForURL((url) => url.searchParams.get('item')?.includes('gt.blockmachines:1000'));
    assert.deepEqual(errors, []);
    await context.close();
  }
  {
    // The blocks that fit a hatch at the bottom reach down to the finger that tapped it.
    const { context, page, errors, point } = await open(
      { viewport: { width: 412, height: 780 }, hasTouch: true, isMobile: true },
      'i:gregtech:gt.blockmachines:1000',
    );
    const [x, y] = await point(0.68, 0.62);
    const address = page.url();
    await page.touchscreen.tap(x, y);
    const list = page.locator('.multiblock .candidates');
    await list.waitFor();
    const box = await list.boundingBox();
    assert.ok(x > box.x && y < box.y + box.height, 'The list is under the finger');
    await page.waitForTimeout(500);
    assert.equal(page.url(), address, 'A tap on a block opens no item');
    assert.equal(await page.getByRole('dialog').count(), 0);
    // Another tap is for the list.
    await list.locator('.special-good').first().tap();
    await page.getByText('Tap item again to open').waitFor();
    assert.deepEqual(errors, []);
    await context.close();
  }
  {
    const { context, page, errors, slider, point } = await open(
      { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
      'i:gregtech:gt.blockmachines:13106',
    );
    await page.touchscreen.tap(...(await point(0.5, 0.68)));
    await page.locator('.minecraft-tooltip:visible').getByText('Hint dot: 1').waitFor();
    assert.ok((await page.locator('.candidates .special-good').count()) > 3);
    if (screenshots) await page.screenshot({ path: `${screenshots}/phone.png` });
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'The tab fits a phone',
    );
    for (const name of ['Tier', 'Layer', 'Glass', 'Capacitor'])
      assert.ok((await slider(name).boundingBox()).height >= 40, `${name} is easy to tap`);
    // The tier makes it taller, and the glass has to follow.
    await slider('Tier').fill('10');
    await slider('Glass').fill('5');
    await page.locator('.components [aria-label^="Iridium"]').waitFor();
    assert.equal(await page.locator('.components [aria-label*="Glass"]').count(), 1);
    assert.deepEqual(errors, []);
    await context.close();
  }
  {
    const { context, page, errors, view } = await open(
      { viewport: { width: 1280, height: 960 } },
      'i:gregtech:gt.blockmachines:1000',
    );
    assert.ok(await page.locator('.category-export').isDisabled(), 'A model has no download');
    // Enter picks the block in the middle, and lets go of it.
    const fits = page.locator('.multiblock .candidates .special-good');
    await view.press('Enter');
    await fits.first().waitFor();
    await view.press('Enter');
    await fits.first().waitFor({ state: 'detached' });
    // A browser that ends the view, and at first has nothing left to start another one.
    await view.evaluate((node) => {
      const { getContext } = HTMLCanvasElement.prototype;
      HTMLCanvasElement.prototype.getContext = () => null;
      node.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
      setTimeout(() => (HTMLCanvasElement.prototype.getContext = getContext), 500);
    });
    await page.getByText('The 3D view stopped').waitFor();
    await page.waitForTimeout(600);
    await page.locator('.multiblock').getByRole('button', { name: 'Try again' }).click();
    await view.waitFor();
    await view.press('Enter');
    await fits.first().waitFor();
    assert.deepEqual(errors, []);
    await context.close();
  }
  {
    // The list of blocks works without WebGL.
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.addInitScript(() => {
      HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
        apply: (target, canvas, args) =>
          args[0] === 'webgl2' ? null : Reflect.apply(target, canvas, args),
      });
    });
    const page = await context.newPage();
    const url = new URL(base);
    url.searchParams.set('item', 'i:gregtech:gt.blockmachines:1000');
    url.searchParams.set('view', 'recipes');
    await page.goto(url.href);
    await page.locator('.special-tab[aria-label="Multiblock Structure"]').click();
    await page.getByText('This browser can’t show the 3D view').waitFor();
    assert.ok((await page.locator('.multiblock .components .special-good').count()) > 3);
    if (screenshots) await page.screenshot({ path: `${screenshots}/no-webgl.png` });
    await context.close();
  }
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 960 } });
    const page = await context.newPage();
    const openTab = async () => {
      const tab = page.locator('.special-tab[aria-label="Multiblock Structure"]');
      await tab.waitFor({ timeout: 45000 });
      await tab.click();
    };
    const url = new URL(base);
    url.searchParams.set('item', 'i:gregtech:gt.blockmachines:1000');
    url.searchParams.set('view', 'recipes');
    await page.goto(url.href);
    await page.locator('.special-tab[aria-label="Multiblock Structure"]').waitFor();
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await context.setOffline(true);
    await openTab();
    await page.getByText('this version isn’t downloaded').waitFor();
    if (screenshots) await page.screenshot({ path: `${screenshots}/offline.png` });
    await context.setOffline(false);
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.locator('.multiblock .components .special-good').first().waitFor();

    await page.getByRole('button', { name: /Change version/ }).click();
    const version = page
      .getByRole('region', { name: 'Items & recipes' })
      .locator('article.dataset')
      .filter({ has: page.getByRole('button', { name: 'Selected', exact: true }) });
    await version.getByRole('button', { name: /^(Download|Resume)$/ }).click();
    await version.getByText('Available offline', { exact: true }).waitFor({ timeout: 240000 });
    await context.setOffline(true);
    // Another multiblock than the one that was open.
    url.searchParams.set('item', 'i:gregtech:gt.blockmachines:13106');
    await page.goto(url.href);
    await openTab();
    await page.locator('.multiblock .components .special-good').first().waitFor();
    if (screenshots) await page.screenshot({ path: `${screenshots}/downloaded.png` });
    await context.close();
  }
} finally {
  await browser.close();
}
