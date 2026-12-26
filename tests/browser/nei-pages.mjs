import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { launchBrowser } from './harness.mjs';

// Puts every page NEI drew during an export next to the browser's version of it and
// fails on a page that lost something. nei-known-differences.json lists what is
// different on purpose or not done yet, and nei-known-differences-2.8.json what else is in
// GTNH 2.8. Add to them only after looking at the pictures.
const [base, exportDirectory, output, only = '', accept] = process.argv.slice(2);
if (!output)
  throw new Error(
    'Usage: node tests/browser/nei-pages.mjs <app-url> <export-directory> <output> [tab or class pattern] [--accept]',
  );
const GAP = 12;
const WORKERS = 4;
const pictures = JSON.parse(await readFile(join(exportDirectory, 'nei-pages/index.json'), 'utf8'));
const { handlers } = JSON.parse(
  await readFile(join(exportDirectory, 'native-nei-handlers.json'), 'utf8'),
).neiRegistry;
await mkdir(output, { recursive: true });

/** NEI also lists items that melt into nothing. The export leaves those pages out. */
function meltsIntoNothing(picture, native) {
  return (
    picture.class === 'tconstruct.plugins.nei.RecipeHandlerMelting' &&
    !native.slots.some((slot) => slot.role === 'output' && slot.alternatives.length)
  );
}

async function compare(page, picture, file) {
  const handler = handlers.find(
    (entry) =>
      entry.class === picture.class &&
      entry.tabName === picture.tabName &&
      entry.overlayIdentifier === picture.overlayIdentifier &&
      entry.handlerId === picture.handlerId,
  );
  const native = handler?.pages[picture.page];
  if (!native || picture.error)
    return { error: picture.error ?? native?.error ?? 'NEI drew a page that was not captured' };
  if (meltsIntoNothing(picture, native)) return {};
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
  const texts = native.texts.map((text) => text.text);
  const seen = await page.evaluate((value) => globalThis.inspectNeiPage(value), texts);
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
  return { ...found, ...seen, file };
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
const browser = await launchBrowser();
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
const readKnown = async (file) => JSON.parse(await readFile(file, 'utf8'));
const everyVersion = new URL('./nei-known-differences.json', import.meta.url);
/** GTNH 2.8 words many lines differently, which must not hide the same mistake in later versions. */
const isGtnh28 = new URL(base).searchParams.get('version')?.startsWith('2.8.');
const knownFile = isGtnh28
  ? new URL('./nei-known-differences-2.8.json', import.meta.url)
  : everyVersion;
const known = await readKnown(knownFile);
const shared = isGtnh28 ? await readKnown(everyVersion) : {};
/** Another version shows another recipe: compare the label, not its value. */
const label = (text) =>
  text
    .replace(/§./gu, '')
    .replace(/(?<=:).*/u, '')
    .replace(/[\d.,]*\d/gu, '#');
let failures = 0;
for (const { tab, class: owner, page, error, ...found } of results) {
  const id = `${owner}|${tab}`;
  const allowed = new Set([...(known[id] ?? []), ...(shared[id] ?? [])]);
  const problems = [
    ...(error ? [error] : []),
    ...(found.unknownGoods ?? []).map((goods) => `Unknown item: ${goods}`),
    ...(found.missingText ?? []).map((text) => `Missing text: ${label(text)}`),
    ...(found.extraText ?? []).map((text) => `Text NEI does not print: ${label(text)}`),
    ...(found.overlaps ?? []).map((text) => `Overlapping text: ${text}`),
  ].filter((problem) => !allowed.has(problem));
  if (!problems.length) continue;
  if (accept === '--accept') {
    known[id] = [...new Set([...(known[id] ?? []), ...problems])].sort();
    continue;
  }
  failures += 1;
  console.log(`${id}, page ${page}:`);
  for (const problem of new Set(problems)) console.log(`  ${problem}`);
}
if (accept === '--accept') {
  const sorted = Object.entries(known).sort(([left], [right]) => (left < right ? -1 : 1));
  await writeFile(knownFile, `${JSON.stringify(Object.fromEntries(sorted), null, 2)}\n`);
}
console.log(`${results.length - failures} of ${wanted.length} pages match`);
if (failures) process.exitCode = 1;
