import { readFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const [base, playwrightModule, captureFile, screenshots] = process.argv.slice(2);
if (!captureFile)
  throw new Error(
    'Usage: node tests/browser/nei-parity.mjs <app-url> <playwright-module> <nei-parity.json> [screenshots]',
  );
const capture = JSON.parse(await readFile(captureFile, 'utf8'));
const definitions = JSON.parse(
  await readFile(new URL('./nei-parity-samples.json', import.meta.url), 'utf8'),
);
if (capture.error || !capture.samples?.length) throw new Error(capture.error || 'Missing samples');
const { chromium } = await import(playwrightModule);
if (screenshots) await mkdir(screenshots, { recursive: true });
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(120000);
  for (const sample of capture.samples) {
    if (sample.error) throw new Error(sample.error);
    for (const view of ['recipes', 'usages']) {
      const url = new URL(base);
      const definition = definitions.samples.find((entry) => entry.id === sample.id);
      url.searchParams.set('item', definition?.browserGoodsId ?? sample.stack.goodsId);
      url.searchParams.set('view', view);
      await page.goto(url.href);
      await page
        .locator('.type-row[data-order="nei-registry"][aria-busy="false"]')
        .waitFor({ state: 'attached' });
      const expected = sample[view].map((handler) => handler.recipeTabName || handler.recipeName);
      const actual = await page
        .locator('.type-row .machine-tab:not([data-app-only])')
        .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label')));
      const active = await page
        .locator('.type-row .machine-tab.active')
        .first()
        .evaluateAll((buttons) => buttons[0]?.getAttribute('aria-label'));
      if (!isDeepStrictEqual(actual, expected) || (expected.length && active !== expected[0])) {
        console.error({ sample: sample.id, view, expected, actual, active });
        process.exitCode = 1;
      }
      if (screenshots) {
        for (const width of [1440, 390]) {
          await page.setViewportSize({ width, height: 900 });
          await page.screenshot({
            path: join(screenshots, [sample.id, view, width].join('-') + '.png'),
          });
        }
        await page.setViewportSize({ width: 1440, height: 900 });
      }
    }
  }
} finally {
  await browser.close();
}
