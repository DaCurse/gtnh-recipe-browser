import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { launchBrowser } from './harness.mjs';

// Opens every multiblock of an export in the app and fails on one that shows an error,
// nothing at all or no components. Those the game took pictures of end up next to them.
const [base, run, output, only = ''] = process.argv.slice(2);
if (!output)
  throw new Error(
    'Usage: node tests/browser/multiblock-pages.mjs <app-url> <export-run> <pictures> [name pattern]',
  );
/* global document, history, PopStateEvent, dispatchEvent, requestAnimationFrame */
const WORKERS = 2;
const GAP = 12;
const TAB = '.special-tab[aria-label="Multiblock Structure"]';
const { multiblocks: all, problems } = JSON.parse(
  await readFile(join(run, 'multiblocks.json'), 'utf8'),
);
/** Some of their blocks are only drawn by the game, which can be all blocks of the first tier. */
const partlyDrawn = new Set(
  problems.filter(({ error }) => error.startsWith('not drawn')).map(({ subject }) => subject),
);
const multiblocks = all.filter(({ name }) => new RegExp(only, 'i').test(name));
const pictures = join(run, 'multiblocks/pictures');
const drawn = new Set(existsSync(pictures) ? await readdir(pictures) : []);
await mkdir(output, { recursive: true });

async function show(page, item, special = {}) {
  await page.evaluate(
    ([item, special]) => {
      const url = new URL(document.location.href);
      for (const name of ['special', 'special-scope']) url.searchParams.delete(name);
      for (const [name, value] of Object.entries({ item, view: 'recipes', ...special }))
        url.searchParams.set(name, value);
      history.pushState(null, '', url);
      dispatchEvent(new PopStateEvent('popstate'));
    },
    [item, special],
  );
}

async function isEmpty(picture) {
  const { channels } = await sharp(picture).stats();
  return channels.every(({ stdev }) => stdev < 1);
}

async function open(page, { name, handler, controller }) {
  await show(page, controller);
  await page.waitForFunction(
    (item) => document.querySelector('.multiblock')?.dataset.controller !== item,
    controller,
  );
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done))));
  // NEI hides some controllers, which have no page of their own.
  if (await page.getByText('Back to items').isVisible()) await page.locator(TAB).click();
  else {
    const other = all.find((entry) => entry.handler === handler);
    await show(page, other.controller, {
      special: `nei-${handler}`,
      'special-scope': 'all',
    });
    // Opening a tab clears its filter.
    await page.locator(`.multiblock[data-controller="${other.controller}"]`).waitFor();
    await page.getByLabel('Filter Multiblock Structure').fill(name);
  }
  const view = page.locator(`.multiblock[data-controller="${controller}"]`);
  await view.locator('.components .special-good').first().waitFor();
  const canvas = view.locator('canvas');
  await canvas.scrollIntoViewIfNeeded();
  // A tooltip would cover the picture.
  await page.mouse.move(0, 0);
  const picture = await canvas.screenshot();
  if (await isEmpty(picture)) {
    const tier = view.getByRole('slider', { name: 'Tier' });
    if (partlyDrawn.has(name)) await tier.fill(await tier.getAttribute('max'));
    if (await isEmpty(await canvas.screenshot())) throw new Error('It shows nothing');
  }
  const file = `${name.replace(/[^A-Za-z0-9]+/g, '-')}.png`;
  if (!drawn.has(file)) return;
  const game = await sharp(join(pictures, file)).metadata();
  const browser = await sharp(picture).metadata();
  await sharp({
    create: {
      width: game.width + browser.width + GAP,
      height: Math.max(game.height, browser.height),
      channels: 3,
      background: '#000',
    },
  })
    .composite([
      { input: join(pictures, file), left: 0, top: 0 },
      { input: picture, left: game.width + GAP, top: 0 },
    ])
    .png()
    .toFile(join(output, `multiblock-${file}`));
}

const queue = [...multiblocks];
let failed = 0;
// Draws on the graphics card, or on the processor if there is none.
const browser = await launchBrowser({ args: ['--enable-gpu', '--enable-unsafe-swiftshader'] });
try {
  await Promise.all(
    Array.from({ length: WORKERS }, async () => {
      const context = await browser.newContext({
        serviceWorkers: 'block',
        viewport: { width: 1280, height: 960 },
      });
      const page = await context.newPage();
      page.setDefaultTimeout(60_000);
      let errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const url = new URL(base);
      url.searchParams.set('item', all[0].controller);
      url.searchParams.set('view', 'recipes');
      await page.goto(url.href);
      await page.locator(TAB).waitFor();
      page.setDefaultTimeout(15_000);
      for (let next = queue.shift(); next; next = queue.shift()) {
        errors = [];
        await open(page, next).catch((error) => errors.push(error.message.split('\n')[0]));
        if (!errors.length) continue;
        failed++;
        console.log(`${next.name}: ${errors.join('; ')}`);
      }
    }),
  );
} finally {
  await browser.close();
}
console.log(`${multiblocks.length - failed} of ${multiblocks.length} multiblocks open`);
if (failed) process.exitCode = 1;
