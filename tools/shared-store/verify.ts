/**
 * Proves that a store holds exactly the published datasets.
 *
 *   npx tsx tools/shared-store/verify.ts <store> <version> [data|icons]
 *
 * Every shard is rebuilt from the store, encoded again and compared with the
 * SHA-256 in the published manifest. The pixels of every icon are
 * compared by SHA-256 as well.
 */
import { encode } from '@msgpack/msgpack';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sharedPartitionPrefix } from '../pack-builder/sharedLayout';
import type { ImmutableAsset } from '../pack-builder/manifest';
import { goodsMasks, groupMask, recipeMask } from './buildParts';
import { iconCells, type IconLibrary } from './buildIcons';
import { PublishedDataset, type Shard } from './published';
import {
  byId,
  mapIcons,
  restoreRelations,
  restoreSpecial,
  restoreTooltips,
  tooltipId,
} from './shardTransform';
import { ICONS_PER_PACK, type DetailsPart } from './storeFormat';
import { openStore } from './openStore';
import type { StoreReader } from './storeReader';

type Row = Record<string, unknown> & { id: string };
const pixelHash = (icon: Uint32Array) => createHash('sha256').update(icon).digest('base64');
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

async function readNumbers(file: string, version: string) {
  const { versions } = JSON.parse(await readFile(file, 'utf8')) as IconLibrary;
  const { numbers, stills } = versions.find((entry) => entry.version === version)!;
  return { numbers, stills, versions: versions.map((entry) => entry.version) };
}

async function verifyData(dataset: PublishedDataset, reader: StoreReader, numbersFile: string) {
  const { manifest } = dataset;
  let shards = 0;
  let bytes = 0;
  const check = (asset: ImmutableAsset, value: Shard) => {
    const encoded = encode(value);
    if (sha256(encoded) !== asset.sha256) throw new Error(`${asset.id} differs`);
    shards++;
    bytes += encoded.length;
  };
  const start = await reader.start();

  // An icon number replaces a place on a sheet, so the original place comes from the source.
  const { numbers, stills } = await readNumbers(numbersFile, manifest.gtnhVersion);
  const cellOf = iconCells(dataset);
  const withPlaces = (stored: unknown, source: unknown): unknown => {
    const places: Array<{ sheetId: string; index: number }> = [];
    mapIcons(source, (place) => places.push(place as (typeof places)[number]));
    let next = 0;
    return mapIcons(stored, (icon, goodsId) => {
      const place = places[next++]!;
      if ((stills[goodsId!] ?? numbers[cellOf(place)]) !== icon)
        throw new Error('An icon number differs');
      return place;
    });
  };

  const byPrefix = (rows: readonly Row[], assets: ReadonlyArray<{ prefix?: string }>) => {
    const longest = Math.max(...assets.map(({ prefix }) => prefix!.length));
    const groups = new Map<string, Row[]>(assets.map(({ prefix }) => [prefix!, []]));
    for (const row of rows) {
      let prefix = sharedPartitionPrefix('goods', row.id, longest);
      while (!groups.has(prefix) && prefix) prefix = prefix.slice(0, -1);
      groups.get(prefix)!.push(row);
    }
    for (const group of groups.values()) group.sort(byId);
    return groups;
  };

  const role = (name: string) => manifest.catalogAssets.filter((asset) => asset.role === name);
  const catalog = byPrefix(start.goods, role('goods'));
  const head = { schemaVersion: 6 };
  for (const asset of role('goods')) {
    const goods = catalog.get(asset.prefix!)!.map((entry) => ({
      ...entry,
      tooltipId: entry.tooltipId === null ? null : tooltipId(entry.tooltipId as string),
    }));
    const { logicalId, prefix } = asset;
    const value = { ...head, kind: 'goods', logicalId, prefix, goods };
    check(asset, withPlaces(value, await dataset.shard(asset)) as Shard);
  }
  for (const asset of role('goodsSearch')) {
    const { logicalId, prefix } = asset;
    const tooltips = restoreTooltips(catalog.get(prefix!)!);
    check(asset, { ...head, kind: 'goodsSearch', logicalId, prefix, tooltips });
  }
  for (const shard of start.metadata) {
    const asset = manifest.catalogAssets.find(({ logicalId }) => logicalId === shard.logicalId)!;
    const value = shard.obsoleteRecipeRemaps
      ? {
          ...shard,
          obsoleteRecipeRemaps: Object.fromEntries(
            shard.obsoleteRecipeRemaps as Array<[string, string]>,
          ),
        }
      : shard;
    check(asset, withPlaces(value, await dataset.shard(asset)) as Shard);
  }

  const details: DetailsPart = { goods: [], goodsTooltips: [] };
  for (const { key } of reader.version.parts) {
    if (!key.startsWith('details-')) continue;
    const part = (await reader.part(key)) as DetailsPart;
    details.goods.push(...part.goods);
    details.goodsTooltips.push(...part.goodsTooltips);
  }
  const goodsDetails = byPrefix(details.goods, manifest.goodsDetailShards);
  const formats = byPrefix(details.goodsTooltips as Row[], manifest.goodsDetailShards);
  for (const asset of manifest.goodsDetailShards) {
    const { logicalId, prefix } = asset;
    const { records, lists } = restoreRelations(goodsDetails.get(prefix)!, logicalId);
    const goodsTooltips = formats.get(prefix)!;
    const kind = 'goodsDetails';
    check(asset, { ...head, kind, logicalId, prefix, goods: records, lists, goodsTooltips });
  }

  const names = goodsMasks(start.goods);
  const masks = new Map(names);
  const withMask = (record: Row, searchMask: number[]) => {
    const { id, ...rest } = record;
    return { id, searchMask, ...rest };
  };
  for (const asset of manifest.ingredientGroupShards) {
    const part = (await reader.part(asset.logicalId)) as Shard;
    const groups = (part.ingredientGroups as Row[]).map((group) => {
      const mask = groupMask(group, names);
      masks.set(group.id, mask);
      return withMask(group, mask);
    });
    const { records, lists } = restoreRelations(groups, asset.logicalId);
    check(asset, { ...part, ingredientGroups: records, lists });
  }
  for (const asset of manifest.recipeShards) {
    const part = (await reader.part(asset.logicalId)) as Shard;
    const recipes = (part.recipes as Row[]).map((recipe) =>
      withMask(recipe, recipeMask(recipe, masks)),
    );
    check(asset, { ...part, recipes });
  }
  for (const asset of manifest.specialDataShards)
    check(asset, restoreSpecial((await reader.part(asset.logicalId)) as Shard));

  const expected =
    manifest.catalogAssets.length +
    manifest.goodsDetailShards.length +
    manifest.ingredientGroupShards.length +
    manifest.recipeShards.length +
    manifest.specialDataShards.length;
  if (shards !== expected) throw new Error(`Checked ${shards} of ${expected} shards`);
  console.log(
    `${manifest.gtnhVersion}: all ${shards} shards identical (${(bytes / 1e6).toFixed(0)} MB of records)`,
  );
}

async function verifyIcons(dataset: PublishedDataset, reader: StoreReader, numbersFile: string) {
  const { numbers, stills, versions } = await readNumbers(
    numbersFile,
    dataset.manifest.gtnhVersion,
  );
  // A moving item may show a picture from any version of the line, also a later one.
  const datasets = await Promise.all(
    (Object.keys(stills).length ? versions : [dataset.manifest.gtnhVersion]).map((version) =>
      PublishedDataset.open('public', version),
    ),
  );
  const sheets = new Map(
    datasets.flatMap(({ manifest }) => manifest.iconSheets.map((sheet) => [sheet.sha256, sheet])),
  );
  const cells = new Map<string, Array<[index: number, icon: number]>>();
  for (const [cell, icon] of Object.entries(numbers)) {
    const [sheet, index] = cell.split(':') as [string, string];
    const list = cells.get(sheet);
    if (list) list.push([Number(index), icon]);
    else cells.set(sheet, [[Number(index), icon]]);
  }
  const needed = new Set(Object.values(numbers));
  const stored = new Map<number, string>();
  for (const [line, { first, count }] of reader.version.icons.entries())
    for (let start = 0; start < count; start += ICONS_PER_PACK) {
      const inPack = Array.from({ length: ICONS_PER_PACK }, (_, index) => first + start + index);
      if (!inPack.some((icon) => needed.has(icon))) continue;
      const icons = await reader.readIconPack(line, start / ICONS_PER_PACK);
      icons.forEach((icon, index) => stored.set(first + start + index, pixelHash(icon)));
    }
  let checked = 0;
  for (const sheet of sheets.values()) {
    const wanted = cells.get(sheet.sha256);
    if (!wanted) continue;
    const pixels = await dataset.sheet(sheet);
    for (const [index, icon] of wanted) {
      if (stored.get(icon) !== pixelHash(pixels[index]!))
        throw new Error(`Icon ${icon} differs from ${sheet.sha256}:${index}`);
      checked++;
    }
  }
  if (checked !== Object.keys(numbers).length) throw new Error('Some icons were not checked');
  const missing = new Set(
    (await reader.start()).goods.map(({ id }) => id).filter((id) => stills[id] !== undefined),
  );
  const shown = missing.size;
  for (const source of missing.size ? datasets : []) {
    const cellOf = iconCells(source);
    const assets = source.manifest.catalogAssets.filter(({ role }) => role === 'goods');
    for (const shard of await source.shards(assets))
      for (const { id, icon } of shard.goods as Array<{ id: string; icon: never }>)
        if (missing.has(id) && icon && numbers[cellOf(icon)] === stills[id]) missing.delete(id);
  }
  if (missing.size) throw new Error(`${missing.size} pictures are not of their item`);
  if (shown) console.log(`${shown} moving items show themselves as captured in another version`);
  console.log(`${dataset.manifest.gtnhVersion}: all ${checked} icons identical`);
}

/** What a browser must get from the same store. */
async function writeHashes(store: string, reader: StoreReader) {
  const parts: Record<string, string> = {};
  for (const { key } of reader.version.parts)
    if (key && !/^(?:ids|packs):/.test(key)) parts[key] = sha256(encode(await reader.part(key)));
  const icons: string[][] = [];
  for (const [line, { count }] of reader.version.icons.entries()) {
    icons.push([]);
    for (let pack = 0; pack * ICONS_PER_PACK < count; pack++) {
      const hash = createHash('sha256');
      for (const icon of await reader.readIconPack(line, pack)) hash.update(icon);
      icons[line]!.push(hash.digest('hex'));
    }
  }
  const file = join(store, 'work', `${reader.version.version}.hashes.json`);
  await writeFile(file, JSON.stringify({ parts, icons }));
}

/** Craftable items from all over the version, for the speed test in a browser. */
async function writeSampleItems(store: string, dataset: PublishedDataset) {
  const items: Array<{ id: string; prefix: string }> = [];
  const { goodsDetailShards, gtnhVersion } = dataset.manifest;
  for (let index = 3; index < goodsDetailShards.length; index += 17) {
    const { goods } = await dataset.shard(goodsDetailShards[index]!);
    const craftable = (goods as Row[]).filter(
      ({ productionShards, listRefs }) =>
        productionShards || (listRefs as Record<string, string> | undefined)?.productionShards,
    );
    const item = craftable[Math.floor((craftable.length * ((index * 37) % 100)) / 100)];
    if (item) items.push({ id: item.id, prefix: goodsDetailShards[index]!.prefix });
  }
  await writeFile(join(store, 'work', `${gtnhVersion}.items.json`), JSON.stringify(items));
}

if (process.argv[1] && join(process.argv[1]) === import.meta.filename) {
  const [store, version, only] = process.argv.slice(2);
  if (!store || !version) throw new Error('Usage: verify.ts <store> <version> [data|icons]');
  const { reader, close } = await openStore(store, version);
  const dataset = await PublishedDataset.open('public', version);
  const numbersFile = join(store, 'work', `icons-${reader.version.line[0]}.json`);
  if (only !== 'icons') {
    await verifyData(dataset, reader, numbersFile);
    await writeHashes(store, reader);
    await writeSampleItems(store, dataset);
  }
  if (only !== 'data') await verifyIcons(dataset, reader, numbersFile);
  await close();
}
