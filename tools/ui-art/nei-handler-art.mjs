import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import sharp from 'sharp';

// Packs the handler backgrounds an export captured with BrowserNeiHandlerArt
// (each handler's own drawBackground(0) rendered at GUI scale 1 with the
// pinned Shadow UI 5.47 pack) into one lossless atlas for the browser.
//
//   npm run ui:nei-art -- <gtnh-version> [--add]
//
// --add keeps every picture there is and adds the tabs that only this version has.
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { add: { type: 'boolean', default: false } },
});
const [gtnhVersion] = positionals;
if (!gtnhVersion) throw new Error('Usage: npm run ui:nei-art -- <gtnh-version> [--add]');
const exported = join('.export-work/runs', gtnhVersion, 'export');
const captureDir = join(exported, 'nei-art');
const hash = (value) => createHash('sha256').update(value).digest('hex');
const SHADOW_UI_SHA256 = 'dbff3a014e64703df3cd82c0ae46ca8762d7da851bafe2e18752dc46c6eff273';
/** Minecraft's window color, #C6C6C6. */
const LIGHT_PANEL = 0xc6c6c6ff;
const index = JSON.parse(await readFile(join(captureDir, 'index.json'), 'utf8'));
const publicDir = 'public/assets/machine-ui';
const artFile = 'src/lib/recipes/neiHandlerArt.json';
const provenanceFile = 'assets/source/machine-ui/nei-handlers/provenance.json';
const crops = [];
let icons = {};
let skipped = [];
let versions = [gtnhVersion];
if (values.add) {
  const present = JSON.parse(await readFile(artFile, 'utf8'));
  const provenance = JSON.parse(await readFile(provenanceFile, 'utf8'));
  const captured = new Map(provenance.crops.map((crop) => [crop.handler, crop.sha256]));
  for (const [key, [left, top, width, height]] of Object.entries(present.handlers)) {
    const [className, tabName] = key.split('|');
    const bytes = await sharp(join(publicDir, present.atlas))
      .extract({ left, top, width, height })
      .png()
      .toBuffer();
    crops.push({ class: className, tabName, bytes, width, height, sha256: captured.get(key) });
  }
  icons = present.icons;
  skipped = provenance.skipped;
  versions = [...new Set([...present.gtnhVersions, gtnhVersion])];
}
const nameOf = (entry) => `${entry.class}|${entry.tabName}`;
const taken = new Set(crops.map(nameOf));
const names = index.map(nameOf);
for (const entry of index) {
  if (!entry.file || taken.has(nameOf(entry))) continue;
  // Pages of tabs that share a name draw their own slots.
  if (values.add && names.indexOf(nameOf(entry)) !== names.lastIndexOf(nameOf(entry))) continue;
  const captured = await readFile(join(captureDir, entry.file));
  const { data, info } = await sharp(captured)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  // A handler that paints nothing (pure code-drawn text) has no background.
  const drawn = [];
  for (let at = 0; at < data.length; at += 4) if (data[at + 3] > 0) drawn.push(at);
  if (!drawn.length) continue;
  // Some handlers draw a piece of a light window that Shadow UI doesn't have. The app has its own.
  const panel = drawn.filter((at) => data.readUIntBE(at, 4) === LIGHT_PANEL);
  const inPanel = panel.length > drawn.length / 2;
  if (inPanel) for (const at of panel) data.fill(0, at, at + 4);
  const bytes = inPanel ? await sharp(data, { raw: info }).png().toBuffer() : captured;
  crops.push({
    ...entry,
    bytes,
    width: info.width,
    height: info.height,
    sha256: hash(captured),
  });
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
const pack = '.export-work/direct-export-cache/resource-packs/Shadow.UI.v5.47.zip';
if (hash(await readFile(pack)) !== SHADOW_UI_SHA256) throw new Error('Unexpected Shadow UI pack');
const { neiRegistry } = JSON.parse(
  await readFile(join(exported, 'native-nei-handlers.json'), 'utf8'),
);
for (const handler of neiRegistry.handlers) {
  const image = handler.iconImage;
  if (!image?.resourceLocation) continue;
  const key = handler.class + '|' + handler.tabName;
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
  artFile,
  `${JSON.stringify(
    {
      gtnhVersions: versions,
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
  provenanceFile,
  `${JSON.stringify(
    {
      source: 'BrowserNeiHandlerArt: TemplateRecipeHandler.drawBackground(0) at GUI scale 1',
      gtnhVersions: versions,
      resourcePack: 'Shadow UI 5.47',
      resourcePackSha256: SHADOW_UI_SHA256,
      license: 'CC-BY-NC-SA-4.0 (Shadow UI) over the mods’ own GUI textures',
      atlas: atlasName,
      atlasSha256: hash(atlas),
      icons,
      crops: crops.map((crop) => ({
        handler: `${crop.class}|${crop.tabName}`,
        sha256: crop.sha256,
        rect: [crop.x, crop.y, crop.width, crop.height],
      })),
      skipped: [
        ...skipped,
        ...index
          .filter((entry) => entry.error && !taken.has(nameOf(entry)))
          .map((entry) => ({ handler: nameOf(entry), error: entry.error })),
      ],
    },
    null,
    2,
  )}\n`,
);
console.log(
  `${crops.length} handler backgrounds → ${atlasName} (${ATLAS_WIDTH}×${height}, ${atlas.length} bytes)`,
);
