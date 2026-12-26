import assert from 'node:assert/strict';
import { launchBrowser } from './harness.mjs';
// Languages order letters in different ways. Recipes and other pages open in each of them.
const [base] = process.argv.slice(2);
const LANGUAGES = ['cs-CZ', 'da-DK', 'lt-LT', 'tr-TR'];
const PAGES = [
  {
    item: 'i:minecraft:iron_ingot:0',
    tab: '.machine-tab:not(.special-tab)',
    shows: 'article.card:not(.special-card)',
  },
  {
    item: 'i:minecraft:bone:0',
    tab: '.special-tab[aria-label="Mob Info"]',
    shows: '.special-card',
  },
];
const TIMEOUT = { timeout: 45_000 };
const browser = await launchBrowser();
try {
  for (const locale of LANGUAGES) {
    const context = await browser.newContext({ serviceWorkers: 'block', locale });
    await Promise.all(
      PAGES.map(async ({ item, tab, shows }) => {
        const page = await context.newPage();
        const url = new URL(base);
        url.searchParams.set('item', item);
        url.searchParams.set('view', 'recipes');
        await page.goto(url.href, { waitUntil: 'domcontentloaded' });
        const failed = page.getByText(/didn.t load/).first();
        await page.locator(tab).first().or(failed).first().waitFor(TIMEOUT);
        assert.equal(await failed.count(), 0, `${item} opens in ${locale}`);
        await page.locator(tab).first().click();
        await page.locator(shows).first().or(failed).first().waitFor(TIMEOUT);
        assert.equal(await failed.count(), 0, `${item} opens in ${locale}`);
      }),
    );
    await context.close();
  }
  console.log(`Recipes and special pages open in ${LANGUAGES.join(', ')}.`);
} finally {
  await browser.close();
}
