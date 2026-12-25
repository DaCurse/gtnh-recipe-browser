import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { launchBrowser } from './harness.mjs';

// Draws every mob that quests ask for from the side that the game took a picture of, puts
// the two next to each other, and fails on a mob that is missing or looks different.
const [base, exportDirectory, output, only = ''] = process.argv.slice(2);
if (!output)
  throw new Error(
    'Usage: node tests/browser/quest-mob-pages.mjs <app-url> <export-directory> <pictures> [name pattern]',
  );
/** Channels of a pixel may differ this much from the best of the pixels around it. */
const SAME = 24;
/** Fine textures shimmer, and smooth edges are not in the game. */
const DIFFERENT_SHARE = 0.15;
const PAGE = 40;
const GAP = 12;
const json = async (name) => JSON.parse(await readFile(join(exportDirectory, name), 'utf8'));
const { tasks } = await json('quest-mob-requests.json');
const { mobs, pictureYaw: yaw } = await json('quest-mobs.json');
await mkdir(output, { recursive: true });

const pixels = (picture) =>
  sharp(picture).ensureAlpha().raw().toBuffer({ resolveWithObject: true });

/** Both pictures on the color of a page. The game's colors are multiplied by their opacity. */
function onPage(data, multiplied) {
  const shown = Buffer.alloc((data.length / 4) * 3);
  for (let at = 0, to = 0; at < data.length; at += 4)
    for (let channel = 0; channel < 3; channel++) {
      const alpha = data[at + 3] / 255;
      const color = data[at + channel] * (multiplied ? 1 : alpha);
      shown[to++] = Math.min(255, Math.round(color + PAGE * (1 - alpha)));
    }
  return shown;
}

/** The share of the mob's pixels that are like none around the same place in the other picture. */
function difference(game, app, { width, height }) {
  const real = onPage(game, true);
  const ours = onPage(app, false);
  const matches = (x, y) => {
    const at = y * width + x;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const near = at + dy * width + dx;
        const close = (light) =>
          [0, 1, 2].every((channel) => {
            // The game's picture counts light that it adds as opaque, but a page shines through it.
            const wanted = light
              ? Math.min(255, game[at * 4 + channel] + PAGE)
              : real[at * 3 + channel];
            return Math.abs(ours[near * 3 + channel] - wanted) <= SAME;
          });
        if (close(false) || close(true)) return true;
      }
    return false;
  };
  let seen = 0;
  let different = 0;
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      const at = (y * width + x) * 4;
      if (!game[at + 3] && !app[at + 3]) continue;
      seen++;
      if (!matches(x, y)) different++;
    }
  return seen ? different / seen : 1;
}

const wanted = mobs
  .map((mob, number) => ({ ...mob, number, task: tasks.find((task) => task.mob === number) }))
  .filter(({ name, missing }) => !missing && new RegExp(only, 'i').test(name));
const browser = await launchBrowser({ args: ['--enable-gpu', '--enable-unsafe-swiftshader'] });
let failed = 0;
try {
  const page = await browser.newPage();
  const url = new URL('tests/browser/quest-mobs/index.html', base);
  url.search = new URL(base).search;
  await page.goto(url.href);
  await page.waitForFunction(() => globalThis.drawQuestMob);
  for (const { name, number, task } of wanted) {
    const game = await pixels(join(exportDirectory, 'quest-mob-pictures', `${number}.png`));
    const { width, height } = game.info;
    const drawn = await page.evaluate(
      ([task, view]) => globalThis.drawQuestMob(task, view),
      [task, { width, height, yaw }],
    );
    if (!drawn) {
      failed++;
      console.log(`${name}: the dataset has no model of it`);
      continue;
    }
    const app = await pixels(Buffer.from(drawn, 'base64'));
    const share = difference(game.data, app.data, game.info);
    if (share > DIFFERENT_SHARE) {
      failed++;
      console.log(`${name}: ${Math.round(share * 100)}% of it looks different`);
    }
    const raw = { width, height, channels: 3 };
    const beside = await sharp(onPage(app.data, false), { raw }).png().toBuffer();
    await sharp(onPage(game.data, true), { raw })
      .extend({ right: width + GAP, background: '#000' })
      .composite([{ input: beside, left: width + GAP, top: 0 }])
      .png()
      .toFile(join(output, `quest-mob-${number}-${name.replace(/[^A-Za-z0-9]+/g, '-')}.png`));
  }
} finally {
  await browser.close();
}
console.log(`${wanted.length - failed} of ${wanted.length} mobs of quests look as in the game`);
if (failed) process.exitCode = 1;
