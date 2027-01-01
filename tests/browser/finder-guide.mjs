import assert from 'node:assert/strict';
import { launchBrowser } from './harness.mjs';

/* global location */
/** The dot on the Recipe Finder and the guide behind it. */
const [base] = process.argv.slice(2);
const browser = await launchBrowser({ guided: true });
const TIMEOUT = { timeout: 120000 };

async function open(search) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.addInitScript(() => {
    localStorage.setItem('gtnh-multiblocks-discovered', '1');
    // Whoever opened the finder before it changed.
    localStorage.setItem('gtnh-finder-discovered', '1');
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(new URL(search, base).href, { waitUntil: 'domcontentloaded' });
  const finder = page.getByRole('link', { name: 'Recipe Finder', exact: true });
  await finder.waitFor(TIMEOUT);
  const bubble = page.locator('.bubble');
  return {
    page,
    finder,
    bubble,
    isNew: async () => /New feature/.test(await finder.getAttribute('title')),
    step: (step) => bubble.getByText(`${step} of 4`).waitFor(TIMEOUT),
    next: () => bubble.getByRole('button', { name: /^(Next|Got it)$/ }).click(),
    asked: () => {
      const { searchParams } = new URL(page.url());
      return [...searchParams.getAll('input'), ...searchParams.getAll('output')];
    },
    done: async () => {
      assert.deepEqual(errors, []);
      await context.close();
    },
  };
}

try {
  {
    const { page, finder, bubble, isNew, step, next, asked, done } = await open('?page=items');
    assert.equal(await isNew(), true, 'Returning visitors get the dot again');
    await finder.click();
    for (const number of [1, 2, 3, 4]) {
      await step(number);
      await next();
    }
    await bubble.waitFor({ state: 'detached' });
    assert.equal(asked().length, 1, 'The example stays');
    assert.equal(await isNew(), false);
    await page.reload();
    await page.locator('.chain-steps').waitFor(TIMEOUT);
    assert.equal(await isNew(), false);
    assert.equal(await bubble.count(), 0, 'The guide shows once');
    await done();
  }
  {
    // So does the line about it under What's new.
    const { page, bubble, isNew, step, next, asked, done } = await open('?page=items');
    await page.getByRole('button', { name: 'What’s new' }).filter({ visible: true }).click();
    await page.getByRole('link', { name: 'Reworked Recipe Chain' }).click();
    for (const number of [1, 2, 3, 4]) {
      await step(number);
      await next();
    }
    await bubble.waitFor({ state: 'detached' });
    assert.equal(asked().length, 1);
    assert.equal(await isNew(), false);
    await done();
  }
  {
    // A shared link opens without the guide, which gives it back afterwards.
    const shared = 'i:minecraft:iron_ingot:0';
    const { page, finder, bubble, isNew, step, asked, done } = await open(
      `?page=finder&output=${shared}`,
    );
    await page.locator('.finder-recipes article').first().waitFor(TIMEOUT);
    assert.equal(await isNew(), true);
    assert.equal(await bubble.count(), 0);
    await finder.click();
    await step(1);
    // The button that the bubble points at does the same as the one in it.
    await page.getByRole('button', { name: 'Recipe chain', exact: true }).click();
    await step(2);
    assert.notDeepEqual(asked(), [shared]);
    await bubble.getByRole('button', { name: 'Close' }).click();
    await bubble.waitFor({ state: 'detached' });
    assert.deepEqual(asked(), [shared]);
    assert.equal(new URL(page.url()).searchParams.has('finder-mode'), false);
    await done();
  }
  {
    // Whoever goes on alone is left alone.
    const { page, finder, bubble, step, next, asked, done } = await open('?page=items');
    await finder.click();
    await step(1);
    await next();
    await step(2);
    await page.getByRole('button', { name: 'Clear all' }).click();
    await bubble.waitFor({ state: 'detached' });
    assert.deepEqual(asked(), []);
    await done();
  }
  {
    // The last step is about dragging, and doing it ends the guide.
    const { page, finder, bubble, step, next, done } = await open('?page=items');
    await finder.click();
    for (const number of [1, 2, 3]) {
      await step(number);
      await next();
    }
    await step(4);
    await bubble.getByText('Drag any item').waitFor();
    const slot = page.locator('.chain-steps .ingredient').first();
    await slot.scrollIntoViewIfNeeded();
    const from = await slot.boundingBox();
    await page.mouse.move(from.x + 20, from.y + 20);
    await page.mouse.down();
    await page.mouse.move(from.x + 40, from.y + 40, { steps: 3 });
    const to = await page.locator('[data-item-place="through"]').boundingBox();
    await page.mouse.move(to.x + 30, to.y + 20, { steps: 5 });
    await page.mouse.up();
    await page.waitForFunction(() => new URL(location.href).searchParams.has('through'));
    await bubble.waitFor({ state: 'detached' });
    await done();
  }
  console.log('The finder shows as new once, and its guide leads through an example');
} finally {
  await browser.close();
}
