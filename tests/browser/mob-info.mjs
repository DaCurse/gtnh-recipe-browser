import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { launchBrowser, publishedDataset } from './harness.mjs';
/* global document, getComputedStyle, innerWidth, HTMLCanvasElement */
const [base, screenshots] = process.argv.slice(2);
// Draws in software where the computer has no graphics card.
const browser = await launchBrowser({ args: ['--enable-unsafe-swiftshader'] });
if (screenshots) await mkdir(screenshots, { recursive: true });
const { version, manifest } = await publishedDataset(base, '2.9.3');
const recorded = manifest.parts.some(({ key }) => key.startsWith('mob:'));
/** How far colors may be apart on average, of 255. Only WebGL has soft edges. */
const ALIKE = 10;
const errors = [];
let saved = 0;

/** Opens the mobs that drop an item. */
async function open(options, { withoutWebGl = false } = {}) {
  const context = await browser.newContext({ serviceWorkers: 'block', ...options });
  if (withoutWebGl)
    await context.addInitScript(() => {
      HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
        apply: (target, canvas, args) =>
          args[0] === 'webgl2' ? null : Reflect.apply(target, canvas, args),
      });
    });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  const url = new URL(base);
  url.searchParams.set('version', version.datasetId);
  url.searchParams.set('item', 'i:minecraft:bone:0');
  url.searchParams.set('view', 'recipes');
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  const tab = page.locator('.special-tab[aria-label="Mob Info"]');
  await tab.waitFor({ timeout: 60000 });
  await tab.click();
  const save = async (name) => {
    if (screenshots) await page.screenshot({ path: `${screenshots}/${name}.png` });
  };
  return { context, page, save };
}
/** Colors of the picture in GUI pixels, each multiplied by its opacity. */
const colors = (box) =>
  box.locator('canvas').evaluate((canvas) => {
    const small = Object.assign(document.createElement('canvas'), { width: 46, height: 52 });
    const context = small.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(canvas, 0, 0, small.width, small.height);
    const { data } = context.getImageData(0, 0, small.width, small.height);
    return [...data].map((value, at) => (at % 4 === 3 ? value : (value * data[at | 3]) / 255));
  });
const boxes = (page) => page.getByRole('application', { name: 'Arrow keys turn it' });
const picture = (box) => box.locator('canvas').evaluate((canvas) => canvas.toDataURL());
/** Waits until the picture is another one, or the given one again. */
async function shows(box, isRight, message) {
  const end = Date.now() + 5000;
  while (Date.now() < end) {
    const now = await picture(box);
    if (isRight(now)) return now;
    await box.page().waitForTimeout(50);
  }
  throw new Error(message);
}
const changes = (box, from, message) => shows(box, (now) => now !== from, message);
const returns = (box, to, message) => shows(box, (now) => now === to, message);
/** Waits for the page to show what was done last. */
const settle = (page) => page.waitForTimeout(300);

try {
  if (!recorded) {
    const { context, page, save } = await open({ viewport: { width: 1280, height: 960 } });
    await page.locator('.header img').first().waitFor({ timeout: 45000 });
    assert.equal(await boxes(page).count(), 0);
    await save('portraits');
    await context.close();
  } else {
    {
      const { context, page, save } = await open({ viewport: { width: 1280, height: 960 } });
      const box = boxes(page).first();
      await box.locator('canvas').waitFor({ timeout: 45000 });
      await settle(page);
      const count = await boxes(page).count();
      assert(count > 1, 'The page has several mobs');
      const { x, y, width, height } = await box.boundingBox();
      const middle = [x + width / 2, y + height / 2];
      await page.mouse.move(x + width * 4, y);
      await settle(page);
      const right = await picture(box);
      await save('desktop-right');
      await page.waitForTimeout(400);
      assert((await picture(box)) === right, 'A mob stands still while the mouse does');
      await page.mouse.move(x - width, y + height * 2);
      await changes(box, right, 'A mob looks at the mouse');
      await save('desktop-left');

      await page.mouse.move(...middle);
      await settle(page);
      const near = await picture(box);
      const top = () => box.evaluate((node) => node.getBoundingClientRect().top);
      const before = await top();
      for (let step = 0; step < 5; step++) await page.mouse.wheel(0, -100);
      await changes(box, near, 'The wheel zooms');
      await settle(page);
      assert.equal(await top(), before, 'The wheel leaves the page where it is');
      await save('desktop-zoom');
      for (let step = 0; step < 5; step++) await page.mouse.wheel(0, 100);
      await returns(box, near, 'The wheel zooms out again');

      await box.focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      assert.notEqual(
        await box.evaluate((node) => getComputedStyle(node).outlineStyle),
        'none',
        'The keyboard shows where it is',
      );
      await page.keyboard.press('Enter');
      await settle(page);
      const ahead = await picture(box);
      for (let press = 0; press < 3; press++) await page.keyboard.press('ArrowLeft');
      await changes(box, ahead, 'Arrow keys turn a mob');
      await page.keyboard.press('Enter');
      await returns(box, ahead, 'Enter makes it look ahead');
      await page.keyboard.press('+');
      await changes(box, ahead, 'Plus zooms');

      // Spawners and the like take turns in a slot. All of them are there to choose from.
      await page.locator('.special-good:has(.special-choices)').first().click();
      const picker = page.getByRole('dialog');
      await picker.getByRole('heading', { name: 'Items with this mob' }).waitFor();
      assert((await picker.locator('.variant-row').count()) > 2);
      await page.waitForTimeout(500);
      await save('desktop-picker');
      await picker.locator('.variant-row').first().click();
      await page.waitForURL((address) => address.searchParams.get('item') !== 'i:minecraft:bone:0');
      saved = count;
      await context.close();
    }
    {
      const { context, page, save } = await open({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      });
      const box = boxes(page).first();
      await box.locator('canvas').waitFor({ timeout: 45000 });
      await box.evaluate((node) => node.scrollIntoView({ block: 'center' }));
      await settle(page);
      await save('mobile');
      const ahead = await picture(box);
      const { x, y, width, height } = await box.boundingBox();
      const touch = await context.newCDPSession(page);
      const drag = async (toX, toY) => {
        const from = [x + width / 2, y + height / 2];
        const point = (share) => ({
          x: from[0] + toX * share,
          y: from[1] + toY * share,
        });
        const send = (type, touchPoints) =>
          touch.send('Input.dispatchTouchEvent', { type, touchPoints });
        await send('touchStart', [point(0)]);
        for (const share of [0.25, 0.5, 0.75, 1]) await send('touchMove', [point(share)]);
        await send('touchEnd', []);
        await page.waitForTimeout(300);
      };
      const top = () => box.evaluate((node) => node.getBoundingClientRect().top);
      const before = await top();
      await drag(100, 0);
      await changes(box, ahead, 'A finger turns a mob');
      assert.equal(await top(), before);
      await save('mobile-turned');

      const turnedMob = await picture(box);
      /** Two fingers move apart from the middle of the box, or together, up and down or sideways. */
      const pinch = async (from, to, down = 0) => {
        const [middleX, middleY] = [x + width / 2, y + height / 2];
        const send = (type, half) =>
          touch.send('Input.dispatchTouchEvent', {
            type,
            touchPoints: half
              ? [-half, half].map((way, id) => ({
                  x: middleX + way * (1 - down),
                  y: middleY + way * down,
                  id,
                }))
              : [],
          });
        await send('touchStart', from);
        for (const share of [0.25, 0.5, 0.75, 1])
          await send('touchMove', from + (to - from) * share);
        await send('touchEnd');
        await page.waitForTimeout(300);
      };
      await pinch(30, 100);
      const near = await changes(box, turnedMob, 'Two fingers zoom in, also next to the box');
      await save('mobile-zoom');
      await pinch(60, 15, 1);
      await changes(box, near, 'Two fingers zoom out');
      assert.equal(await top(), before, 'Two fingers leave the page where it is');
      assert.equal(await page.evaluate(() => globalThis.visualViewport.scale), 1);
      await drag(0, -150);
      assert.notEqual(await top(), before, 'A finger scrolls the page');
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await context.close();
    }
    {
      const { context, page, save } = await open(
        { viewport: { width: 390, height: 844 } },
        { withoutWebGl: true },
      );
      const box = boxes(page).first();
      await box.locator('canvas').waitFor({ timeout: 45000 });
      await box.evaluate((node) => node.scrollIntoView({ block: 'center' }));
      await settle(page);
      await save('mobile-without-3d');
      const other = await open({ viewport: { width: 390, height: 844 } });
      const count = await boxes(page).count();
      const differences = [];
      for (let index = 0; index < count; index++) {
        const pictures = [];
        for (const from of [page, other.page]) {
          const mob = boxes(from).nth(index);
          await mob.waitFor({ timeout: 45000 });
          await mob.evaluate((node) => node.scrollIntoView({ block: 'center' }));
          await mob.locator('canvas').waitFor();
          await settle(from);
          pictures.push(await colors(mob));
        }
        const [painted, wanted] = pictures;
        const filled = wanted.filter((value, at) => at % 4 === 3 && value > 0).length;
        assert(filled, `Mob ${index + 1} is there`);
        const sum = wanted.reduce((total, value, at) => total + Math.abs(value - painted[at]), 0);
        differences.push(sum / filled / 4);
      }
      await other.context.close();
      assert(
        differences.every((difference) => difference < ALIKE),
        `Mobs look the same without WebGL 2: ${differences.map((value) => value.toFixed(1))}`,
      );
      await box.evaluate((node) => node.scrollIntoView({ block: 'center' }));
      await settle(page);
      const ahead = await picture(box);
      await box.focus();
      await page.keyboard.press('ArrowLeft');
      await changes(box, ahead, 'A mob turns without WebGL 2');
      await context.close();
    }
  }
  assert.deepEqual(errors, []);
  console.log(
    recorded
      ? `${saved} mobs of Mob Info look at the mouse, zoom, and turn with fingers or keys.`
      : 'Pictures of Mob Info passed. This version has no models of mobs.',
  );
} finally {
  await browser.close();
}
