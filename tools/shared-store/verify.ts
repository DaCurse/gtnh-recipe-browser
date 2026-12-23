/**
 * Proves that a store holds exactly the published datasets.
 *
 *   npx tsx tools/shared-store/verify.ts <store> [version]
 *
 * Every shard is rebuilt from the store, encoded again and compared with the
 * SHA-256 in the published manifest. Every icon has the published pixels, or
 * for an item that moves, those of the same item in another version.
 */
import { encode } from '@msgpack/msgpack';
import { join } from 'node:path';
import {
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
import { chainsPart, goodsMasks, groupMask, recipeMask, storedManifest } from './partValues';
import {
  iconCells,
  publishedOrder,
  PublishedDataset,
  type IconPlace,
  type Shard,
} from './published';
import {
  byId,
  mapIcons,
  restoreRelations,
  restoreSpecial,
  restoreTooltips,
  tooltipId,
} from './shardTransform';
import { pixelHash } from './stills';
import { openStore, sha256, storedVersions } from './storeFiles';

type Row = Record<string, unknown> & { id: string };

interface IconUse {
  icon: number;
  cell: string;
  goodsId: string | undefined;
}

/** Returns every use of an icon together with its published `sheet:cell`. */
async function verifyData(dataset: PublishedDataset, reader: StoreReader): Promise<IconUse[]> {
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
  const order = reader.has('order') ? await reader.part('order') : undefined;
  if (JSON.stringify(order) !== JSON.stringify(await publishedOrder('public', dataset)))
    throw new Error('The order of the item list differs');
  if (JSON.stringify(await reader.part('chains')) !== JSON.stringify(await chainsPart(dataset)))
    throw new Error('The recipe chain data differs');
  if (JSON.stringify(reader.version.manifest) !== JSON.stringify(storedManifest(dataset)))
    throw new Error('The manifest differs');
  console.log(
    `${manifest.gtnhVersion}: all ${shards} shards identical (${(bytes / 1e6).toFixed(0)} MB of records)`,
  );
  return uses;
}

/** The pixels of the wanted `sheet:cell`s. */
async function publishedPictures(dataset: PublishedDataset, wanted: ReadonlySet<string>) {
  const pictures = new Map<string, string>();
  for (const sheet of dataset.manifest.iconSheets) {
    const icons = await dataset.sheet(sheet);
    icons.forEach((icon, index) => {
      const cell = `${sheet.sha256}:${index}`;
      if (wanted.has(cell)) pictures.set(cell, pixelHash(icon));
    });
  }
  return pictures;
}

async function verifyIcons(
  store: string,
  reader: StoreReader,
  dataset: PublishedDataset,
  uses: readonly IconUse[],
  line: readonly StoreVersion[],
) {
  const stored = new Map<number, string>();
  const icons = new LineIcons(reader.version.iconSize, store, reader.version.sheets);
  await icons.read((icon, pixels) => stored.set(icon, pixelHash(pixels)));
  const published = await publishedPictures(dataset, new Set(uses.map(({ cell }) => cell)));
  const stills = new Map<string, string>();
  for (const { icon, cell, goodsId } of uses) {
    const picture = stored.get(icon);
    if (picture === undefined) throw new Error(`Icon ${icon} is on no sheet of this version`);
    if (picture === published.get(cell)) continue;
    if (goodsId === undefined) throw new Error(`Icon ${icon} differs from ${cell}`);
    stills.set(goodsId, picture);
  }
  const { moving } = (await reader.part(MOVING_PART)) as { moving: MovingItem[] };
  const known = new Set(moving.map(({ id }) => id));
  for (const id of stills.keys())
    if (!known.has(id)) throw new Error(`${id} does not move and shows another picture`);
  const missing = new Map(stills);
  for (const { manifest } of missing.size ? line : []) {
    const source = await PublishedDataset.open('public', manifest.datasetId);
    const cellOf = iconCells(source);
    const cells = new Map<string, string>();
    for (const { id, icon } of await source.goods())
      if (icon && missing.has(id)) cells.set(id, cellOf(icon));
    const pictures = await publishedPictures(source, new Set(cells.values()));
    for (const [id, cell] of cells) if (pictures.get(cell) === missing.get(id)) missing.delete(id);
  }
  const names = new Set(line.map(({ manifest }) => manifest.datasetId));
  const removed = reader.version.line.filter((id) => !names.has(id));
  if (missing.size && !removed.length)
    throw new Error(`${missing.size} pictures are not of their item`);
  if (missing.size)
    console.log(`${missing.size} pictures come from a removed version: ${removed.join(', ')}`);
  console.log(
    `${reader.version.manifest.gtnhVersion}: all icons identical, ${stills.size} of them captured in another version`,
  );
}

if (process.argv[1] && join(process.argv[1]) === import.meta.filename) {
  const [store, name] = process.argv.slice(2);
  if (!store) throw new Error('Usage: verify.ts <store> [version]');
  const stored = (await storedVersions(store)).map(({ version }) => version);
  const checked = stored.filter((version) => !name || version.manifest.gtnhVersion === name);
  if (!checked.length) throw new Error(`The store has no version ${name}`);
  for (const version of checked) {
    const { reader, close } = openStore(store, version);
    const dataset = await PublishedDataset.open('public', version.manifest.datasetId);
    const uses = await verifyData(dataset, reader);
    const line = stored.filter((other) => other.line[0] === version.line[0]);
    await verifyIcons(store, reader, dataset, uses, line);
    await close();
  }
}
