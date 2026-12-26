import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { launchBrowser } from './harness.mjs';
/* global HTMLCanvasElement */

// Draws every mob of quests and Mob Info as the game took a picture of it, puts the two next
// to each other, and fails on a mob that is missing or looks different. Mob Info's mobs look
// ahead once, and once at a mouse between the places that they were recorded with. Each mob is
// drawn with WebGL, and again the way that a browser without it does.
const [base, exportDirectory, figures, output, only = ''] = process.argv.slice(2);
if (!output)
  throw new Error(
    'Usage: node tests/browser/mob-pages.mjs <app-url> <export-directory> <mob-figures.json> <pictures> [name pattern]',
  );
/** Channels of a pixel may differ this much from the best of the pixels around it. */
const SAME = 24;
/** Fine textures shimmer, and smooth edges are not in the game. */
const DIFFERENT_SHARE = 0.2;
const PAGE = 40;
/** A mob that covers fewer pixels counts as if it covered this many. */
const FEW_PIXELS = 100;
/**
 * While the game measures these mobs, it also puts them on the screen: a second flame that is
 * higher and doesn't turn, or a faint square for a mob without a model. The app leaves that out.
 */
const KNOWN = new Set([
  'HardcoreEnderExpansion.ForestGhost',
  'SpecialMobs.FireSkeleton',
  'SpecialMobs.FireZombie',
  'SpecialMobs.SpitfireSkeleton',
]);
/** The box of Mob Info in the picture, in GUI pixels, and the height of the picture. */
const BOX = { left: 8, top: 8, width: 46, height: 52 };
const PICTURE_HEIGHT = 64;
const GAP = 12;
/**
 * The exporter's pictures of GTNH 2.8 light mobs differently, and have nothing or a few stray
 * pixels for quests. Shapes and colors still tell whether the app is right, but brightness doesn't.
 */
const isGtnh28 = new URL(base).searchParams.get('version')?.startsWith('2.8.');
const BRIGHTNESS = [0.5, 2.5];
const json = async (name) => JSON.parse(await readFile(join(exportDirectory, name), 'utf8'));
const { tasks } = await json('mob-requests.json');
const { quests, questYaw: yaw, infos, infoMouse } = await json('mobs.json');
const shown = JSON.parse(await readFile(figures, 'utf8'));
await mkdir(output, { recursive: true });

const pixels = (picture) =>
  sharp(picture).ensureAlpha().raw().toBuffer({ resolveWithObject: true });

async function gamePicture({ file, box }) {
  const path = join(exportDirectory, 'mob-pictures', `${file}.png`);
  if (!box) return pixels(path);
  const scale = (await sharp(path).metadata()).height / PICTURE_HEIGHT;
  const area = Object.fromEntries(Object.entries(box).map(([key, value]) => [key, value * scale]));
  return pixels(await sharp(path).extract(area).toBuffer());
}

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

const isBlank = (picture) => !picture.some((value, at) => at % 4 === 3 && value);

/** The share of the mob's pixels that are like none around the same place in the other picture. */
function difference(game, app, { width, height }) {
  /** How much brighter the game's pixel is, within what light can do. */
  const light = (ours, wanted) => {
    if (!isGtnh28) return 1;
    let [both, own] = [0, 0];
    for (let channel = 0; channel < 3; channel++) {
      both += ours(channel) * wanted(channel);
      own += ours(channel) ** 2;
    }
    return Math.min(BRIGHTNESS[1], Math.max(BRIGHTNESS[0], both / (own || 1)));
  };
  const alike = (ours, wanted) => {
    const factor = light(ours, wanted);
    return [0, 1, 2].every(
      (channel) => Math.abs(Math.min(255, ours(channel) * factor) - wanted(channel)) <= SAME,
    );
  };
  const real = onPage(game, true);
  const ours = onPage(app, false);
  const matches = (x, y) => {
    const at = y * width + x;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const near = at + dy * width + dx;
        const close = (added) =>
          alike(
            (channel) => ours[near * 3 + channel],
            // The game's picture counts light that it adds as opaque, but a page shines through it.
            (channel) =>
              added ? Math.min(255, game[at * 4 + channel] + PAGE) : real[at * 3 + channel],
          );
        // Drawing something see-through on the mob makes the game's picture see-through as well.
        const solid =
          app[near * 4 + 3] === 255 &&
          alike(
            (channel) => app[near * 4 + channel],
            (channel) => game[at * 4 + channel],
          );
        if (solid || close(false) || close(true)) return true;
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
  return seen ? different / Math.max(seen, FEW_PIXELS) : undefined;
}

const questPictures = quests.flatMap(({ name, missing }, number) =>
  missing
    ? []
    : [
        {
          name,
          file: `quest-${number}`,
          request: { task: tasks.find((task) => task.mob === number), yaw },
        },
      ],
);
const infoPictures = infos.flatMap(({ name }, number) => {
  const outfit = infos.slice(0, number).filter((other) => other.name === name).length;
  return [
    { file: `info-${number}`, mouse: [0, 0] },
    { file: `info-${number}-turned`, mouse: infoMouse.at(-1) },
  ].map(({ file, mouse }) => ({
    name,
    file,
    box: BOX,
    request: shown[name] && { info: shown[name], outfit, mouse },
  }));
});
const wanted = [...questPictures, ...infoPictures].filter(({ name }) =>
  new RegExp(only, 'i').test(name),
);
const browser = await launchBrowser({ args: ['--enable-gpu', '--enable-unsafe-swiftshader'] });
const failed = new Set();
/** Mobs of Mob Info that have a picture instead of a model. */
const flat = new Set();
const blank = new Set();
const shares = [];
const paintedShares = [];
try {
  const url = new URL('tests/browser/mobs/index.html', base);
  url.search = new URL(base).search;
  const open = async (withoutWebGl) => {
    const page = await browser.newPage();
    if (withoutWebGl)
      await page.addInitScript(() => {
        HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
          apply: (target, canvas, args) =>
            args[0] === 'webgl2' ? null : Reflect.apply(target, canvas, args),
        });
      });
    await page.goto(url.href);
    await page.waitForFunction(() => globalThis.drawMob);
    return page;
  };
  const [page, painted] = await Promise.all([open(false), open(true)]);
  for (const picture of wanted) {
    const { name, file, request } = picture;
    if (!request) {
      // The export lists it as a problem.
      flat.add(name);
      continue;
    }
    const game = await gamePicture(picture);
    const { width, height } = game.info;
    const [drawn, drawnWithout] = await Promise.all(
      [page, painted].map((from) =>
        from.evaluate(([mob, size]) => globalThis.drawMob(mob, size), [request, { width, height }]),
      ),
    );
    if (!drawn) {
      failed.add(name);
      console.log(`${name}: the dataset has no model of it`);
      continue;
    }
    const { data: app } = await pixels(Buffer.from(drawn, 'base64'));
    // Some boxes of Mob Info are empty in the game. Anything else has to show something.
    const empty = request.info?.parts.length === 0;
    if (isGtnh28 && !empty && !isBlank(app) && (request.task || isBlank(game.data))) {
      blank.add(name);
      continue;
    }
    const share = difference(game.data, app, game.info) ?? (empty ? 0 : 1);
    shares.push({ share, file, name });
    if (share > DIFFERENT_SHARE && !KNOWN.has(name)) {
      failed.add(name);
      console.log(`${name} (${file}): ${Math.round(share * 100)}% of it looks different`);
    }
    const { data: other } = await pixels(Buffer.from(drawnWithout, 'base64'));
    const otherShare = difference(game.data, other, game.info) ?? (empty ? 0 : 1);
    paintedShares.push({ share: otherShare, file, name });
    if (otherShare > DIFFERENT_SHARE && !KNOWN.has(name)) {
      failed.add(name);
      console.log(
        `${name} (${file}): ${Math.round(otherShare * 100)}% of it looks different without WebGL 2`,
      );
    }
    const raw = { width, height, channels: 3 };
    const beside = await sharp(onPage(app, false), { raw }).png().toBuffer();
    await sharp(onPage(game.data, true), { raw })
      .extend({ right: width + GAP, background: '#000' })
      .composite([{ input: beside, left: width + GAP, top: 0 }])
      .png()
      .toFile(join(output, `mob-${file}-${name.replace(/[^A-Za-z0-9]+/g, '-')}.png`));
  }
} finally {
  await browser.close();
}
for (const [way, all] of [
  ['most different', shares],
  ['most different without WebGL 2', paintedShares],
]) {
  all.sort((one, other) => other.share - one.share);
  for (const { share, file, name } of all.slice(0, 5))
    console.log(
      `${way}${KNOWN.has(name) ? ' for a known reason' : ''}: ${name} (${file}), ${(share * 100).toFixed(1)}%`,
    );
}
const names = new Set(wanted.map(({ name }) => name));
console.log(
  `${names.size - failed.size - flat.size} of ${names.size} mobs look as in the game, and ` +
    `${flat.size} have a picture: ${[...flat].join(', ')}`,
);
if (blank.size)
  console.log(`The game's picture of ${blank.size} mobs is empty: ${[...blank].join(', ')}`);
if (failed.size) process.exitCode = 1;
