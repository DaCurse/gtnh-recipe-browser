/**
 * Proves that a store holds exactly the data of a pack. Staging runs it for every new version.
 *
 *   npx tsx tools/shared-store/verify.ts <store> <pack directory>
 *
 * Every shard is rebuilt from the store, encoded again and compared with the
 * SHA-256 in the manifest of the pack. Every icon looks the same, or for an item
 * that moves, shows the same item in another version.
 */
import { encode } from '@msgpack/msgpack';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  CHANCES_PART,
  GAINS_PART,
  RECYCLING_PART,
  VOLTAGES_PART,
  MOVING_PART,
  type DetailsPart,
  type MovingItem,
  type StartPart,
  type StoreVersion,
} from '../../src/lib/dataset/store/storeFormat';
import type { StoreReader } from '../../src/lib/dataset/store/storeReader';
import type { ImmutableAsset } from '../pack-builder/manifest';
import { sharedPartitionPrefix } from '../pack-builder/sharedLayout';
import { LineIcons } from './icons';
import { gainsPart } from './gains';
import {
  chainsPart,
  chancesPart,
  recyclingPart,
  voltagesPart,
  goodsMasks,
  groupMask,
  recipeMask,
  storedManifest,
} from './partValues';
import { iconCells, PackDataset, type IconPlace, type Shard } from './packDataset';
import {
  byId,
  mapIcons,
  restoreRelations,
  restoreSpecial,
  restoreTooltips,
  tooltipId,
} from './shardTransform';
import type { IconPixels } from './sheets';
import { looksSame } from './stills';
import { openStore, sha256, storedVersions } from './storeFiles';

type Row = Record<string, unknown> & { id: string };

interface IconUse {
  icon: number;
  cell: string;
  goodsId: string | undefined;
}

/** Returns every use of an icon together with its `sheet:cell` in the pack. */
async function verifyData(dataset: PackDataset, reader: StoreReader): Promise<IconUse[]> {
  const { manifest } = dataset;
  let shards = 0;
  let bytes = 0;
  const check = (asset: ImmutableAsset, value: Shard) => {
    const encoded = encode(value);
    if (sha256(encoded) !== asset.sha256) throw new Error(`${asset.id} differs`);
    shards++;
    bytes += encoded.length;
  };
  const start = (await reader.part('start')) as StartPart;

  // An icon number replaces a place on a sheet, so the original place comes from the source.
  const uses: IconUse[] = [];
  const cellOf = iconCells(dataset);
  const withPlaces = (stored: unknown, source: unknown): unknown => {
    const places: IconPlace[] = [];
    mapIcons(source, (place) => places.push(place as IconPlace));
    let next = 0;
    return mapIcons(stored, (icon, goodsId) => {
      const place = places[next++]!;
      uses.push({ icon: icon as number, cell: cellOf(place), goodsId });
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
  if (JSON.stringify(await reader.part('order')) !== JSON.stringify(await dataset.order()))
    throw new Error('The order of the item list differs');
  const chains = await chainsPart(dataset);
  if (JSON.stringify(await reader.part('chains')) !== JSON.stringify(chains))
    throw new Error('The recipe chain data differs');
  const chances = await chancesPart(manifest.recipeShards, (asset) => dataset.shard(asset));
  if (!isDeepStrictEqual(await reader.part(CHANCES_PART), chances))
    throw new Error('The chances of recipes differ');
  const gains = await gainsPart(manifest.recipeShards, (asset) => dataset.shard(asset), chains);
  if (!isDeepStrictEqual(await reader.part(GAINS_PART), gains))
    throw new Error('The recipes that multiply an ingredient differ');
  const recycling = await recyclingPart(manifest.recipeShards, (asset) => dataset.shard(asset));
  if (!isDeepStrictEqual(await reader.part(RECYCLING_PART), recycling))
    throw new Error('The recipes that recycle differ');
  const voltages = await voltagesPart(manifest.recipeShards, (asset) => dataset.shard(asset));
  if (!isDeepStrictEqual(await reader.part(VOLTAGES_PART), voltages))
    throw new Error('The voltages of recipes differ');
  for (const [key, value] of await dataset.readyParts())
    if (!isDeepStrictEqual(await reader.part(key), value)) throw new Error(`${key} differs`);
  if (JSON.stringify(reader.version.manifest) !== JSON.stringify(await storedManifest(dataset)))
    throw new Error('The manifest differs');
  console.log(
    `${manifest.gtnhVersion}: all ${shards} shards identical (${(bytes / 1e6).toFixed(0)} MB of records)`,
  );
  return uses;
}

/** Those whose picture in the store visibly differs from the one in the pack. */
async function lookingDifferent<T extends { icon: number; cell: string }>(
  dataset: PackDataset,
  icons: LineIcons,
  uses: readonly T[],
): Promise<T[]> {
  const pictures = new Map<string, IconPixels>();
  for await (const [cell, pixels] of dataset.pictures(new Set(uses.map((use) => use.cell))))
    pictures.set(cell, pixels.slice());
  const byIcon = Map.groupBy(uses, ({ icon }) => icon);
  const different: T[] = [];
  await icons.read(byIcon, (icon, pixels) => {
    for (const use of byIcon.get(icon)!)
      if (!looksSame(pictures.get(use.cell)!, pixels)) different.push(use);
  });
  return different;
}

async function verifyIcons(
  store: string,
  reader: StoreReader,
  dataset: PackDataset,
  uses: readonly IconUse[],
  others: readonly StoreVersion[],
) {
  const icons = new LineIcons(reader.version.iconSize, store, reader.version.sheets);
  const stored = await icons.hashes();
  const pictures = await dataset.pictureHashes(uses.map(({ cell }) => cell.slice(0, 64)));
  const stills = new Map<string, number>();
  const changed = new Map<string, { icon: number; cell: string; goodsId?: string }>();
  for (const { icon, cell, goodsId } of uses) {
    const picture = stored.get(icon);
    if (picture === undefined) throw new Error(`Icon ${icon} is on no sheet of this version`);
    if (picture === pictures.get(cell.slice(0, 64))![Number(cell.slice(65))]) continue;
    changed.set(`${icon} ${cell}`, { icon, cell, goodsId });
  }
  const { moving } = (await reader.part(MOVING_PART)) as { moving: MovingItem[] };
  const known = new Set(moving.map(({ id }) => id));
  const redrawn = await lookingDifferent(dataset, icons, [...changed.values()]);
  for (const { icon, cell, goodsId } of redrawn) {
    if (goodsId === undefined || !known.has(goodsId))
      throw new Error(`${goodsId ?? cell} does not move and shows another picture`);
    stills.set(goodsId, icon);
  }
  const missing = new Map(stills);
  for (const other of missing.size ? others : []) {
    const older = openStore(store, other);
    const { goods } = (await older.reader.part('start')) as StartPart;
    await older.close();
    for (const { id, icon } of goods) if (missing.get(id) === icon) missing.delete(id);
  }
  const names = new Set([reader.version, ...others].map((version) => version.line.at(-1)));
  const removed = reader.version.line.filter((id) => !names.has(id));
  if (missing.size && !removed.length)
    throw new Error(`${missing.size} pictures are not of their item`);
  if (missing.size)
    console.log(`${missing.size} pictures come from a removed version: ${removed.join(', ')}`);
  console.log(
    `${reader.version.manifest.gtnhVersion}: all icons match. ${changed.size - redrawn.length} ` +
      `differ invisibly and ${stills.size} moving items were captured in another version`,
  );
}

export async function verifyVersion(store: string, dataset: PackDataset): Promise<void> {
  const { datasetId } = dataset.manifest;
  const stored = (await storedVersions(store)).map(({ version }) => version);
  const version = stored.find(({ manifest }) => manifest.datasetId === datasetId);
  if (!version) throw new Error(`The store has no ${datasetId}`);
  const { reader, close } = openStore(store, version);
  try {
    const uses = await verifyData(dataset, reader);
    const others = stored.filter((other) => other !== version && other.line[0] === version.line[0]);
    await verifyIcons(store, reader, dataset, uses, others);
  } finally {
    await close();
  }
}

if (process.argv[1] && join(process.argv[1]) === import.meta.filename) {
  const [store, pack] = process.argv.slice(2);
  if (!store || !pack) throw new Error('Usage: verify.ts <store> <pack directory>');
  await verifyVersion(store, await PackDataset.open(pack));
}
