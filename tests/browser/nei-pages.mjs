import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';

// Puts every page NEI drew during an export next to the browser's version of it.
const [base, playwrightModule, exportDirectory, output, only = ''] = process.argv.slice(2);
if (!output)
  throw new Error(
    'Usage: node tests/browser/nei-pages.mjs <app-url> <playwright-module> <export-directory> <output> [tab or class pattern]',
  );
const GAP = 12;
const WORKERS = 4;
const pictures = JSON.parse(await readFile(join(exportDirectory, 'nei-pages/index.json'), 'utf8'));
const { handlers } = JSON.parse(
  await readFile(join(exportDirectory, 'native-nei-handlers.json'), 'utf8'),
).neiRegistry;
const { chromium } = await import(playwrightModule);
await mkdir(output, { recursive: true });

async function compare(page, picture, file) {
  const handler = handlers.find(
    (entry) =>
      entry.class === picture.class &&
      entry.tabName === picture.tabName &&
      entry.overlayIdentifier === picture.overlayIdentifier,
  );
  const native = handler?.pages[picture.page];
  if (!native || picture.error)
    return { error: picture.error ?? native?.error ?? 'NEI drew a page that was not captured' };
  const found = await page.evaluate((value) => globalThis.showNeiPage(value), {
    page: picture.page,
    class: picture.class,
    tabName: picture.tabName,
    key: handler.orderKey || handler.overlayIdentifier || handler.handlerId,
    slots: native.slots.map((slot) => slot.alternatives.map((stack) => stack.goodsId)),
    texts: native.texts.map((text) => text.text),
    positions: JSON.stringify(
      native.slots.filter((slot) => slot.alternatives.length).map(({ x, y }) => [x, y]),
    ),
  });
  if (!found) return { error: 'The dataset has no such page' };
  await page.evaluate(() => globalThis.document.fonts.ready);
  await page.waitForFunction(() => !globalThis.document.querySelector('.icon-skeleton'));
  const card = await page.locator('#app > *').first().screenshot();
  const drawn = join(exportDirectory, 'nei-pages', picture.file);
  const game = await sharp(drawn).metadata();
  const browser = await sharp(card).metadata();
  await sharp({
    create: {
      width: game.width + browser.width + GAP,
      height: Math.max(game.height, browser.height),
      channels: 3,
      background: '#000',
    },
  })
    .composite([
      { input: drawn, left: 0, top: 0 },
      { input: card, left: game.width + GAP, top: 0 },
    ])
    .png()
    .toFile(join(output, file));
  return { ...found, file };
}

const pattern = new RegExp(only, 'i');
const wanted = pictures.filter(
  (picture) => pattern.test(picture.tabName) || pattern.test(picture.class),
);
// Pages of one handler stay together: each worker loads a handler's records once.
const groups = Map.groupBy(wanted, (picture) => `${picture.class}|${picture.tabName}`);
const queue = [...groups.values()];
const results = [];
const url = new URL('/tests/browser/nei-pages/index.html', base);
url.search = new URL(base).search;
const browser = await chromium.launch({ headless: true });
try {
  await Promise.all(
    Array.from({ length: Math.min(WORKERS, queue.length) }, async () => {
      const context = await browser.newContext({
        serviceWorkers: 'block',
        viewport: { width: 1200, height: 1400 },
      });
      const page = await context.newPage();
      page.setDefaultTimeout(120000);
      await page.goto(url.href);
      await page.locator('body[data-ready]').waitFor({ state: 'attached' });
      for (let group = queue.shift(); group; group = queue.shift())
        for (const picture of group) {
          const place = pictures.indexOf(picture);
          const { tabName: tab, page: number } = picture;
          const result = await compare(page, picture, `${String(place).padStart(4, '0')}.png`);
          results.push({ place, tab, class: picture.class, page: number, ...result });
        }
    }),
  );
} finally {
  await browser.close();
  results.sort((left, right) => left.place - right.place);
  await writeFile(join(output, 'results.json'), JSON.stringify(results, null, 2));
}
const missing = results.filter((result) => result.error);
console.log(`${results.length - missing.length} of ${wanted.length} pages compared`);
for (const { tab, class: owner, page, error } of missing)
  console.log(`${tab} (${owner}, page ${page}): ${error}`);
