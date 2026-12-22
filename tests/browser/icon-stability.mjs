import assert from 'node:assert/strict';
import { launchBrowser } from './harness.mjs';
/* global window, MutationObserver, Element, innerWidth, document */

// Once an icon is painted it must not turn back into a placeholder.
const [base] = process.argv.slice(2);
const browser = await launchBrowser();

/** Count placeholders that appear, and icons that go away, inside `selector`. */
const watch = (page, selector) =>
  page.evaluate((selector) => {
    window.iconObserver?.disconnect();
    window.iconChanges = { placeholders: 0, removed: 0 };
    const holds = (node, target) =>
      node instanceof Element && (node.matches(target) || node.querySelector(target));
    const within = (node, target) =>
      node instanceof Element &&
      (node.closest(selector) ? holds(node, target) : holds(node, `${selector} ${target}`));
    window.iconObserver = new MutationObserver((records) => {
      for (const { target, addedNodes, removedNodes } of records) {
        for (const node of addedNodes)
          if (within(node, '.icon-skeleton')) window.iconChanges.placeholders++;
        if (target instanceof Element && target.closest(selector))
          for (const node of removedNodes)
            if (holds(node, '.atlas-sprite')) window.iconChanges.removed++;
      }
    });
    window.iconObserver.observe(document.body, { childList: true, subtree: true });
  }, selector);
const changes = (page) => page.evaluate(() => window.iconChanges);

try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 960 },
    serviceWorkers: 'block',
  });
  const page = await context.newPage(),
    errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const url = new URL(base);
  url.search = 'page=quests&chapter=q0';
  await page.goto(url.href);
  const painted = page.locator('.quest-node .atlas-sprite').first();
  await painted.waitFor({ timeout: 120000 });
  const id = await painted.evaluate((el) => el.closest('.quest-node').dataset.quest);
  const selector = `.quest-node[data-quest="${id}"]`;
  const node = page.locator(selector);
  await watch(page, selector);
  for (const delta of [-2000, 1500, -1500, 1500, -1500]) {
    await node.hover();
    await page.mouse.wheel(0, delta);
    await page.waitForTimeout(120);
  }
  assert.deepEqual(
    await changes(page),
    { placeholders: 0, removed: 0 },
    'Zooming keeps every painted icon',
  );
  await node.click();
  await page.locator('.quest-description').waitFor();
  await watch(page, selector);
  await page.getByRole('button', { name: 'Back to quests', exact: true }).click();
  await node.locator('.atlas-sprite').waitFor();
  assert.equal((await changes(page)).placeholders, 0, 'Going back paints the icon immediately');

  await page.goto(new URL(base).href);
  await page.locator('.sequence .atlas-sprite').first().waitFor({ timeout: 120000 });
  await page.locator('.row').first().hover();
  // An item that never changes, painted and fully in view.
  const family = await page
    .waitForFunction(
      () =>
        [...document.querySelectorAll('.row:first-of-type .sequence a')].find((link) => {
          const { left, right } = link.getBoundingClientRect();
          return (
            link.dataset.family === link.dataset.item &&
            link.querySelector('.atlas-sprite') &&
            left >= 0 &&
            right <= innerWidth
          );
        })?.dataset.family,
    )
    .then((found) => found.jsonValue());
  const tile = `.row:first-of-type .sequence a[data-family="${family}"]`;
  await page.locator(tile).first().hover({ force: true });
  await watch(page, tile);
  // Longer than one turn of the changing items.
  await page.waitForTimeout(2700);
  assert.equal((await changes(page)).placeholders, 0, 'Home page icons stay painted');
  assert.deepEqual(errors, []);
  console.log('Icons stay painted through zooming, going back and the home page rotation.');
} finally {
  await browser.close();
}
