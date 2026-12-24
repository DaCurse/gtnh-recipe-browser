import { encode } from '@msgpack/msgpack';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { decode } from '@msgpack/msgpack';
import {
  VarintWriter,
  type MultiblockAsset,
  type MultiblockIndex,
  type MultiblockSprite,
  type MultiblockVersions,
} from '../../src/lib/multiblocks/format';
import { compareGtnhVersions } from '../../src/lib/dataset/datasetVersions';
import { packStructure, type PackReport } from './pack';
import type { RawMultiblock, RawSprite } from './raw';
import { readTexture, TextureSheets } from './textures';

const readJson = async <T>(path: string): Promise<T> =>
  JSON.parse(await readFile(path, 'utf8')) as T;

const pack = (value: unknown): Buffer => gzipSync(encode(value), { level: 9 });

/** Files named by their content, so versions share what did not change. */
function store(directory: string) {
  return async (bytes: Buffer, extension: string): Promise<MultiblockAsset> => {
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const url = `${sha256.slice(0, 20)}.${extension}`;
    if (!existsSync(join(directory, url))) await writeFile(join(directory, url), bytes);
    return {
      id: `multiblocks/${url}`,
      url,
      sha256,
      bytes: bytes.length,
      encoding: extension === 'mpk' ? 'gzip' : 'identity',
    };
  };
}

/** Deletes files that no version uses anymore. */
async function removeUnused(directory: string, versions: MultiblockVersions): Promise<void> {
  const used = new Set(['versions.json']);
  for (const { root } of versions.versions) {
    used.add(root.url);
    const index = decode(gunzipSync(await readFile(join(directory, root.url)))) as MultiblockIndex;
    for (const { url } of index.sheets) used.add(url);
    for (const { part } of index.multiblocks) used.add(part.url);
  }
  for (const name of await readdir(directory)) if (!used.has(name)) await rm(join(directory, name));
}

/** Packs a recording into public/multiblocks and lists it for its version. */
export async function packMultiblocks(options: {
  root: string;
  version: string;
  source: string;
  log: (message: string) => void;
}): Promise<void> {
  const { version, source, log } = options;
  const directory = join(options.root, 'public/multiblocks');
  await mkdir(directory, { recursive: true });
  const save = store(directory);
  const list = await readJson<Array<{ file: string }>>(join(source, 'index.json'));
  const descriptions = await readJson<RawSprite[]>(join(source, 'sprites.json'));
  const textures = await Promise.all(
    descriptions.map((sprite) => readTexture(join(source, 'sprites', sprite.file), sprite)),
  );
  const sheets = new TextureSheets();
  const sprite = (number: number): MultiblockSprite => sheets.add(textures[number]!);
  const marks = await readJson<Record<'hovered' | 'selected' | 'both', number>>(
    join(source, 'marks.json'),
  );
  const marked = {
    hovered: sprite(marks.hovered),
    selected: sprite(marks.selected),
    both: sprite(marks.both),
  };

  const goods = new Map<string, number>();
  const goodsNumber = (id: string): number => {
    if (!goods.has(id)) goods.set(id, goods.size);
    return goods.get(id)!;
  };
  const channels: string[] = [];
  const items = new Map<number, Array<[multiblock: number, tier: number, channels: number[]]>>();
  const multiblocks: MultiblockIndex['multiblocks'] = [];
  const reports: PackReport[] = [];
  for (const [number, { file }] of list.entries()) {
    const raw = await readJson<RawMultiblock>(join(source, file));
    const { data, report } = packStructure(raw, sprite);
    reports.push(report);
    const part = await save(pack(data), 'mpk');
    multiblocks.push({
      name: raw.name,
      handler: raw.handler,
      controller: goodsNumber(raw.controller),
      part,
      contents: [...new Set(raw.blocks.flatMap(({ item }) => (item ? [goodsNumber(item)] : [])))],
    });
    for (const [id, tier = 0, ...names] of raw.components) {
      const numbers = names.map((name) => {
        if (!channels.includes(name)) channels.push(name);
        return channels.indexOf(name);
      });
      const goodsId = goodsNumber(id);
      items.set(goodsId, [...(items.get(goodsId) ?? []), [number, tier, numbers]]);
    }
    const invisible = report.missing.filter((name) => name.endsWith('(invisible)'));
    log(
      `${raw.name}: ${report.blocks.toLocaleString()} blocks, ${report.states} settings, ` +
        `${(part.bytes / 1000).toFixed(1)} kB` +
        (report.mismatches.length
          ? `; ${report.mismatches.length} settings differ from the game: ` +
            JSON.stringify(report.mismatches.slice(0, 4))
          : '') +
        (report.candidateDifferences
          ? `; ${report.candidateDifferences} settings list other candidates`
          : '') +
        (report.faceDifferences ? `; ${report.faceDifferences} faces differ` : '') +
        (invisible.length ? `; missing here: ${invisible.join(', ')}` : ''),
    );
  }

  const writer = new VarintWriter();
  for (const [id, uses] of items) {
    writer.write(id).write(uses.length);
    for (const [number, tier, numbers] of uses) {
      writer.write(number).write(tier).write(numbers.length);
      for (const channel of numbers) writer.write(channel);
    }
  }
  const index: MultiblockIndex = {
    schemaVersion: 1,
    gtnhVersion: version,
    goods: [...goods.keys()],
    channels,
    marks: marked,
    sheets: await sheets.write(save),
    multiblocks,
    items: writer.finish(),
  };
  const root = await save(pack(index), 'mpk');
  const versionsFile = join(directory, 'versions.json');
  const previous = existsSync(versionsFile)
    ? (await readJson<MultiblockVersions>(versionsFile)).versions
    : [];
  const versions: MultiblockVersions = {
    schemaVersion: 1,
    versions: [
      ...previous.filter((entry) => entry.gtnhVersion !== version),
      { gtnhVersion: version, root },
    ].sort((left, right) => compareGtnhVersions(left.gtnhVersion, right.gtnhVersion)),
  };
  await writeFile(versionsFile, `${JSON.stringify(versions, null, 2)}\n`);
  await removeUnused(directory, versions);
  await writeFile(join(source, 'report.json'), `${JSON.stringify(reports, null, 2)}\n`);
  const size = (assets: readonly MultiblockAsset[]) =>
    `${(assets.reduce((total, { bytes }) => total + bytes, 0) / 1000).toFixed(1)} kB`;
  log(
    `packed ${multiblocks.length} multiblocks: ${size(multiblocks.map(({ part }) => part))}, ` +
      `${sheets.count} textures: ${size(index.sheets)}, index: ${size([root])}`,
  );
}
