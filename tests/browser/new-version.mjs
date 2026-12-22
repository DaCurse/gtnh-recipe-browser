import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

// The version button carries the navigation's "new" dot until its window was opened.
const [base, playwrightModule, screenshots] = process.argv.slice(2);
if (!playwrightModule)
  throw new Error(
    'Usage: node tests/browser/new-version.mjs <app-url> <playwright-module> [screenshots]',
  );
const { chromium } = await import(playwrightModule);
if (screenshots) await mkdir(screenshots, { recursive: true });
const browser = await chromium.launch({ headless: true });

async function check(name, viewport) {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport });
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  const shot = async (step) => {
    if (screenshots) await page.screenshot({ path: join(screenshots, `${name}-${step}.png`) });
  };
  const version = page.locator('header .version');
  const dot = version.locator('.feature-blip');
  const open = async (path) => {
    await page.goto(new URL(path, base).href);
    await page.locator('.item-tile').first().waitFor();
  };

  await open('?page=items');
  await dot.waitFor();
  const latest = /(\S+) is new/.exec(await version.getAttribute('title'))?.[1];
  assert.ok(latest, 'The button names the new version');
  const before = await version.boundingBox();
  const finder = page.locator('.primary-nav .feature-blip').first();
  const corner = async (locator, button) => {
    const [mark, box] = [await locator.boundingBox(), await button.boundingBox()];
    return [Math.round(box.x + box.width - mark.x - mark.width), Math.round(mark.y - box.y)];
  };
  assert.deepEqual(
    await corner(dot, version),
    await corner(finder, page.locator('.primary-nav .mc-button:has(.feature-blip)').first()),
    'Both dots sit in the same corner',
  );
  await shot('new');
  await version.click();
  await page.getByRole('dialog').waitFor();
  assert.equal(await dot.count(), 0);
  await shot('window');
  await page.keyboard.press('Escape');
  assert.deepEqual(await version.boundingBox(), before, 'The button keeps its size');
  await page.reload();
  await page.locator('.item-tile').first().waitFor();
  await page.waitForTimeout(1500);
  assert.equal(await dot.count(), 0, 'A version is only new once');

  await page.evaluate(() => localStorage.setItem('gtnh-version-seen', '2.8.0'));
  await page.reload();
  await dot.waitFor();
  await context.close();
  return latest;
}

try {
  const [latest] = await Promise.all([
    check('desktop', { width: 1280, height: 800 }),
    check('mobile', { width: 390, height: 844 }),
  ]);
  console.log(`The version button announced GTNH ${latest} once on desktop and mobile`);
} finally {
  await browser.close();
}
