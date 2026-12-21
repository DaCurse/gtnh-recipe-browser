import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';

// Packs the NEI handler backgrounds captured by BrowserNeiParityExporter
// (each handler's own drawBackground(0) rendered at GUI scale 1 with the
// pinned Shadow UI 5.47 pack) into one lossless atlas for the browser.
const [captureDir, gtnhVersion] = process.argv.slice(2);
if (!captureDir || !gtnhVersion)
  throw new Error(
    'Usage: node tools/machine-ui-export/nei-handler-art.mjs <capture-dir> <gtnh-version>',
  );
const hash = (value) => createHash('sha256').update(value).digest('hex');
const SHADOW_UI_SHA256 = 'dbff3a014e64703df3cd82c0ae46ca8762d7da851bafe2e18752dc46c6eff273';
const options = await readFile(
  join(captureDir, '..', 'client-instance', '.minecraft', 'options.txt'),
  'utf8',
).catch(() => '');
if (!options.includes('Shadow.UI.v5.47.zip'))
  throw new Error('The capture client must run with the pinned Shadow UI 5.47 resource pack');
const index = JSON.parse(await readFile(join(captureDir, 'backgrounds', 'index.json'), 'utf8'));
const crops = [];
for (const entry of index) {
  if (!entry.file) continue;
  const bytes = await readFile(join(captureDir, 'backgrounds', entry.file));
  const { data, info } = await sharp(bytes)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  // A handler that paints nothing (pure code-drawn text) has no background.
  let opaque = false;
  for (let index = 3; index < data.length; index += 4) if (data[index] > 0) opaque = true;
  if (!opaque) continue;
  crops.push({ ...entry, bytes, width: info.width, height: info.height });
}
// Shelf packing in capture order keeps the atlas deterministic.
const ATLAS_WIDTH = 1024;
let x = 0;
let y = 0;
let shelf = 0;
for (const crop of crops) {
  if (x + crop.width > ATLAS_WIDTH) {
    x = 0;
    y += shelf + 1;
    shelf = 0;
  }
  crop.x = x;
  crop.y = y;
  x += crop.width + 1;
  shelf = Math.max(shelf, crop.height);
}
const height = y + shelf;
const atlas = await sharp({
  create: { width: ATLAS_WIDTH, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
})
  .composite(crops.map((crop) => ({ input: crop.bytes, left: crop.x, top: crop.y })))
  .png({ compressionLevel: 9, palette: false })
  .toBuffer();
const atlasName = `nei-handlers-${hash(atlas).slice(0, 20)}.png`;
const publicDir = 'public/assets/machine-ui';
const pack = join(
  captureDir,
  '..',
  'client-instance',
  '.minecraft',
  'resourcepacks',
  'Shadow.UI.v5.47.zip',
);
if (hash(await readFile(pack)) !== SHADOW_UI_SHA256) throw new Error('Unexpected Shadow UI pack');
const { registry } = JSON.parse(await readFile(join(captureDir, 'nei-parity.json'), 'utf8'));
const icons = {};
for (const handler of [...registry.crafting, ...registry.usage]) {
  const image = handler.handlerInfo?.image;
  if (!image?.resourceLocation) continue;
  const key = handler.class + '|' + handler.recipeTabName;
  if (icons[key]) continue;
  const path = 'assets/' + image.resourceLocation.replace(':', '/');
  const source = sharp(execFileSync('unzip', ['-p', pack, path]));
  const metadata = await source.metadata();
  const scaleX = metadata.width / image.textureWidth;
  const scaleY = metadata.height / image.textureHeight;
  const icon = await source
    .extract({
      left: image.x * scaleX,
      top: image.y * scaleY,
      width: image.width * scaleX,
      height: image.height * scaleY,
    })
    .png()
    .toBuffer();
  icons[key] = 'nei-tab-' + hash(icon).slice(0, 20) + '.png';
  await writeFile(join(publicDir, icons[key]), icon);
}
for (const name of await readdir(publicDir))
  if (/^nei-handlers-[0-9a-f]{20}\.png$/.test(name)) await rm(join(publicDir, name));
await writeFile(join(publicDir, atlasName), atlas);
const handlers = {};
for (const crop of crops)
  handlers[`${crop.class}|${crop.tabName}`] = [crop.x, crop.y, crop.width, crop.height];
await writeFile(
  'src/lib/recipes/neiHandlerArt.json',
  `${JSON.stringify(
    {
      gtnhVersion,
      resourcePack: 'Shadow UI 5.47',
      resourcePackSha256: SHADOW_UI_SHA256,
      atlas: atlasName,
      width: ATLAS_WIDTH,
      height,
      icons,
      handlers,
    },
    null,
    2,
  )}\n`,
);
await mkdir('assets/source/machine-ui/nei-handlers', { recursive: true });
await writeFile(
  'assets/source/machine-ui/nei-handlers/provenance.json',
  `${JSON.stringify(
    {
      source: 'BrowserNeiParityExporter: TemplateRecipeHandler.drawBackground(0) at GUI scale 1',
      gtnhVersion,
      resourcePack: 'Shadow UI 5.47',
      resourcePackSha256: SHADOW_UI_SHA256,
      license: 'CC-BY-NC-SA-4.0 (Shadow UI) over the mods’ own GUI textures',
      atlas: atlasName,
      atlasSha256: hash(atlas),
      icons,
      crops: crops.map((crop) => ({
        handler: `${crop.class}|${crop.tabName}`,
        sha256: hash(crop.bytes),
        rect: [crop.x, crop.y, crop.width, crop.height],
      })),
      skipped: index
        .filter((entry) => entry.error)
        .map((entry) => ({ handler: `${entry.class}|${entry.tabName}`, error: entry.error })),
    },
    null,
    2,
  )}\n`,
);
console.log(
  `${crops.length} handler backgrounds → ${atlasName} (${ATLAS_WIDTH}×${height}, ${atlas.length} bytes)`,
);
