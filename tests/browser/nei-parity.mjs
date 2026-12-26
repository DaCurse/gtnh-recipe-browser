import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { launchBrowser } from './harness.mjs';

const [base, captureFile, screenshots, mode] = process.argv.slice(2);
if (!captureFile)
  throw new Error(
    'Usage: node tests/browser/nei-parity.mjs <app-url> <nei-reference.json> [screenshots] [--all-tabs]',
  );
const capture = JSON.parse(await readFile(captureFile, 'utf8'));
const definitions = JSON.parse(
  await readFile(new URL('./nei-parity-samples.json', import.meta.url), 'utf8'),
);
if (capture.error || !capture.samples?.length) throw new Error(capture.error || 'Missing samples');
if (screenshots) await mkdir(screenshots, { recursive: true });
const browser = await launchBrowser();
const WORKERS = 4;
// The capture asks NEI about its fluid icon. Forestry's pages ignore that icon but
// open for the same fluid in a tank or a filled cell; the app has one page per fluid.
const TANK_ONLY = { 'fluid usages': ['Bottler'] };
// The book's pages about an item. NEI opens them from its uses since GTNH 2.9.
const LATER = new URL(base).searchParams.get('version')?.startsWith('2.8.')
  ? { 'botania usages': ['Lexica Botania'] }
  : {};
const results = [];
const queue = capture.samples.flatMap((sample) =>
  ['recipes', 'usages'].map((view) => ({ sample, view })),
);
async function compare() {
  const page = await browser.newPage({
    serviceWorkers: 'block',
    viewport: { width: 1440, height: 900 },
  });
  page.setDefaultTimeout(120000);
  for (let next; (next = queue.shift());) {
    const { sample, view } = next;
    if (sample.error) throw new Error(sample.error);
    const url = new URL(base);
    const definition = definitions.samples.find((entry) => entry.id === sample.id);
    url.searchParams.set('item', definition?.browserGoodsId ?? sample.goodsId);
    url.searchParams.set('view', view);
    await page.goto(url.href);
    const expected = sample[view].map((handler) => handler.recipeTabName || handler.recipeName);
    await page
      .locator('.type-row .machine-tab.active, .recipe-list .empty-state')
      .first()
      .waitFor();
    await page
      .locator('.type-row[data-order="nei-registry"][aria-busy="false"]')
      .waitFor({ state: 'attached' });
    const actual = await page
      .locator('.type-row .machine-tab:not([data-app-only])')
      .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label')));
    const active = await page
      .locator('.type-row .machine-tab.active')
      .first()
      .evaluateAll((buttons) => buttons[0]?.getAttribute('aria-label'));
    const list = `${sample.id} ${view}`;
    const appOnly = [...(TANK_ONLY[list] ?? []), ...(LATER[list] ?? [])];
    const comparable = actual.filter((tab) => !appOnly.includes(tab));
    const matches =
      isDeepStrictEqual(comparable, expected) && (!expected.length || active === expected[0]);
    results.push({ sample: sample.id, view, expected, actual, active, matches });
    console.log(`${matches ? 'ok' : 'DIFFERENT'} ${sample.id} ${view}: ${comparable.length} tabs`);
    if (!matches) {
      console.error({ sample: sample.id, view, expected, actual, active });
      process.exitCode = 1;
    }
    if (screenshots) {
      const panel = page.locator('.recipe-list article.nei-panel').first();
      if (actual.length) await panel.waitFor();
      await page.evaluate(() => globalThis.document.fonts.ready);
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await page.screenshot({
          path: join(screenshots, [sample.id, view, width].join('-') + '.png'),
        });
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      if (mode === '--all-tabs') {
        const tabs = page.locator('.type-row .machine-tab:not([data-app-only])');
        for (const index of actual.keys()) {
          const button = tabs.nth(index);
          await button.click();
          await page.mouse.move(0, 0);
          await page.locator('.type-row[aria-busy="false"]').waitFor();
          await panel.waitFor();
          for (const width of [1440, 390]) {
            await page.setViewportSize({ width, height: 900 });
            await panel.scrollIntoViewIfNeeded();
            const path = join(screenshots, [sample.id, view, index, width].join('-') + '.png');
            // A tall diagram sits inside a scrolling pane. Element screenshots
            // beyond that pane include unrelated sticky controls and empty space.
            if ((await panel.boundingBox())?.height > 550) {
              await panel.evaluate((node) => node.scrollIntoView({ block: 'start' }));
              await page.screenshot({ path });
            } else await panel.screenshot({ path });
          }
          await page.setViewportSize({ width: 1440, height: 900 });
        }
      }
    }
  }
}
try {
  await Promise.all(Array.from({ length: WORKERS }, compare));
  results.sort((a, b) => `${a.sample} ${a.view}`.localeCompare(`${b.sample} ${b.view}`));
  console.log(
    `${results.filter(({ matches }) => matches).length} of ${results.length} lists match`,
  );
  if (screenshots)
    await writeFile(join(screenshots, 'results.json'), JSON.stringify(results, null, 2));
} finally {
  await browser.close();
}
