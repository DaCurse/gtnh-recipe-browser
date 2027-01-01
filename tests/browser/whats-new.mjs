import assert from 'node:assert/strict';
import { launchBrowser } from './harness.mjs';

/** The list of changes, the dot that points at it, and the pages that its lines open. */
const [base] = process.argv.slice(2);
const browser = await launchBrowser({ guided: true });
const errors = [];

async function open(path, { returning = true, ...options } = {}) {
  const context = await browser.newContext({
    serviceWorkers: 'block',
    viewport: { width: 1280, height: 800 },
    ...options,
  });
  if (returning)
    await context.addInitScript(() => localStorage.setItem('gtnh-multiblocks-discovered', '1'));
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(new URL(path, base).href, { waitUntil: 'domcontentloaded' });
  return {
    page,
    link: page.getByRole('button', { name: 'What’s new' }).filter({ visible: true }),
    dot: page.locator('.project-links .feature-blip').filter({ visible: true }),
    lines: page.locator('.whats-new a'),
  };
}

async function firstVisit() {
  const { page, link, dot } = await open('?page=items', { returning: false });
  await page.locator('.item-tile').first().waitFor();
  await link.waitFor();
  assert.equal(await dot.count(), 0, 'Nothing is news on a first visit');
  await page.reload();
  await page.locator('.item-tile').first().waitFor();
  assert.equal(await dot.count(), 0, 'Nor on the next one');
  await page.context().close();
}

async function phone() {
  const { page, link, dot, lines } = await open('', { viewport: { width: 390, height: 844 } });
  await page.locator('.sequence a').first().waitFor();
  await dot.waitFor();
  // Every width has the link, and room for the others beside it.
  for (const width of [320, 360, 390, 800, 1020, 1021, 1390, 1391]) {
    await page.setViewportSize({ width, height: 800 });
    assert.equal(await link.count(), 1, `${width}px`);
    const last = await page.locator('footer .project-links a').last().boundingBox();
    assert(last.x + last.width <= width - 4, `The links fit in ${width}px`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await link.click();
  await lines.first().waitFor();
  assert.equal(await dot.count(), 0, 'Whoever opened the list has seen it');
  await page.keyboard.press('Escape');
  await page.reload();
  await page.locator('.sequence a').first().waitFor();
  await link.waitFor();
  assert.equal(await dot.count(), 0);
  await page.context().close();
}

/** Opens the lines one after the other, starting from any page. */
async function follow() {
  const { page, link, lines } = await open('?page=items');
  await link.click();
  await lines.first().waitFor();
  const count = await lines.count();
  for (let index = 0; index < count; index++) {
    if (index) await link.click();
    const line = lines.nth(index);
    const title = await line.innerText();
    const target = new URL(await line.getAttribute('href'));
    await line.click();
    await lines.first().waitFor({ state: 'detached' });
    for (const [name, value] of target.searchParams)
      assert.equal(new URL(page.url()).searchParams.get(name), value, `${title}: ${name}`);
    const special = target.searchParams.get('special');
    const shown = special
      ? '.special-tab.active'
      : target.searchParams.has('item')
        ? '.recipe-list'
        : target.searchParams.has('output')
          ? '.chain-sources .choices'
          : { finder: '.finder-page', quests: '.quest-canvas', items: '.item-tile' }[
              target.searchParams.get('page')
            ];
    await page.locator(shown).first().waitFor();
  }
  await page.goBack();
  await page.locator('.quest-canvas').waitFor();
  await page.context().close();
}

try {
  await Promise.all([firstVisit(), phone(), follow()]);
  assert.deepEqual(errors, []);
  console.log('What’s new: dot, widths and every line passed');
} finally {
  await browser.close();
}
