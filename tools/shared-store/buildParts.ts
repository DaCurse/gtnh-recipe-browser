/** Turns one published version into uncompressed parts. Runs as its own process. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { iconCells, type IconLibrary, type VersionIcons } from './buildIcons';
import { dropCalculatedIds } from './calculatedIds';
import { encodeColumns, type GoodsTable } from './columns';
import { PublishedDataset, type Shard } from './published';
import { groupSimilarRecords } from './recordOrder';
import { joinMasks, nameMask, type SearchMask } from './searchMasks';
import { inlineRelations, inlineSpecial, mapIcons } from './shardTransform';
import { DETAILS_PER_PART } from './storeFormat';

type Row = Record<string, unknown> & { id: string };

const NO_NAME: SearchMask = [0, 0, 0, 0];

/** `searchMask` stays only where the names do not give the same value. */
function withoutMask(record: Row, derived: SearchMask): Row {
  if (String(record.searchMask) !== String(derived)) return record;
  return Object.fromEntries(Object.entries(record).filter(([key]) => key !== 'searchMask')) as Row;
}

export function groupMask(
  group: Record<string, unknown>,
  names: ReadonlyMap<string, SearchMask>,
): SearchMask {
  const items = (group.itemIds ??
    (group.listRefs as Record<string, string[]> | undefined)?.itemIds ??
    []) as string[];
  return joinMasks(items.map((id) => names.get(id) ?? NO_NAME));
}

export function recipeMask(
  recipe: Record<string, unknown>,
  masks: ReadonlyMap<string, SearchMask>,
): SearchMask {
  const sides = [recipe.inputs, recipe.outputs] as Array<Array<{ goodsId: string }>>;
  return joinMasks(sides.flat().map(({ goodsId }) => masks.get(goodsId) ?? NO_NAME));
}

export function goodsMasks(goods: ReadonlyArray<Record<string, unknown>>): Map<string, SearchMask> {
  const byName = new Map<string, SearchMask>();
  return new Map(
    goods.map(({ id, name }) => {
      let mask = byName.get(name as string);
      if (!mask) byName.set(name as string, (mask = nameMask(name as string)));
      return [id as string, mask];
    }),
  );
}

async function* versionParts(
  dataset: PublishedDataset,
  goodsTable: GoodsTable,
  { numbers, stills }: VersionIcons,
): AsyncGenerator<[key: string, value: unknown]> {
  const { manifest } = dataset;
  const cellOf = iconCells(dataset);
  const number = (id: string) => goodsTable.numbers.get(id)!;
  const byNumber = (left: { id: string }, right: { id: string }) =>
    number(left.id) - number(right.id);
  const numberIcons = (value: unknown) =>
    mapIcons(value, (place, goodsId) => {
      const still = goodsId === undefined ? undefined : stills[goodsId];
      const icon = still ?? numbers[cellOf(place as { sheetId: string; index: number })];
      if (icon === undefined) throw new Error('An icon is not in the library');
      return icon;
    });

  const catalog = async (role: string) =>
    dataset.shards(manifest.catalogAssets.filter((asset) => asset.role === role));
  const tooltips = new Map(
    (await catalog('goodsSearch')).flatMap((shard) =>
      (shard.tooltips as Array<{ id: string; text: string }>).map(({ id, text }) => [id, text]),
    ),
  );
  const goods = (await catalog('goods')).flatMap((shard) => shard.goods as Row[]).sort(byNumber);
  const metadata = [];
  for (const role of ['core', 'recipeTypes', 'recipeRemaps', 'specialMetadata'])
    metadata.push(...(await catalog(role)));
  const descriptors = (assets: ReadonlyArray<object>) =>
    assets.map((asset) =>
      Object.fromEntries(
        Object.entries(asset).filter(
          ([key]) => !['segments', 'sha256', 'url', 'bytes'].includes(key),
        ),
      ),
    );
  yield [
    'start',
    {
      goods: numberIcons(
        goods.map((entry) => ({
          ...entry,
          tooltipId: entry.tooltipId === null ? null : tooltips.get(entry.tooltipId as string)!,
        })),
      ),
      metadata: metadata.map((shard) =>
        numberIcons(
          shard.obsoleteRecipeRemaps
            ? { ...shard, obsoleteRecipeRemaps: Object.entries(shard.obsoleteRecipeRemaps) }
            : shard,
        ),
      ),
      manifest: {
        ...manifest,
        recordPages: [],
        iconSheets: [],
        catalogAssets: descriptors(manifest.catalogAssets),
        goodsDetailShards: descriptors(manifest.goodsDetailShards),
        ingredientGroupShards: descriptors(manifest.ingredientGroupShards),
        recipeShards: descriptors(manifest.recipeShards),
        specialDataShards: descriptors(manifest.specialDataShards),
      },
    },
  ];

  const details = await dataset.shards(manifest.goodsDetailShards);
  const ranges = new Map<number, { goods: Row[]; goodsTooltips: Row[] }>();
  const range = (id: string) => {
    const index = Math.floor(number(id) / DETAILS_PER_PART);
    let entry = ranges.get(index);
    if (!entry) ranges.set(index, (entry = { goods: [], goodsTooltips: [] }));
    return entry;
  };
  for (const shard of details) {
    for (const record of inlineRelations(shard.goods as Row[], shard.lists as never) as Row[])
      range(record.id).goods.push(record);
    for (const record of shard.goodsTooltips as Row[]) range(record.id).goodsTooltips.push(record);
  }
  details.length = 0;
  for (const [index, value] of [...ranges].sort(([left], [right]) => left - right)) {
    value.goods.sort(byNumber);
    value.goodsTooltips.sort(byNumber);
    yield [`details-${index}`, value];
  }
  ranges.clear();

  const names = goodsMasks(goods);
  const masks = new Map(names);
  for (const asset of manifest.ingredientGroupShards) {
    const { lists, ...shard } = await dataset.shard(asset);
    const groups = inlineRelations(shard.ingredientGroups as Row[], lists as never) as Row[];
    yield [
      asset.logicalId,
      {
        ...shard,
        ingredientGroups: groups.map((group) => {
          const mask = groupMask(group, names);
          masks.set(group.id, mask);
          return withoutMask(group, mask);
        }),
      },
    ];
  }
  for (const asset of manifest.recipeShards) {
    const shard: Shard = await dataset.shard(asset);
    yield [
      asset.logicalId,
      {
        ...shard,
        recipes: (shard.recipes as Row[]).map((recipe) =>
          withoutMask(recipe, recipeMask(recipe, masks)),
        ),
      },
    ];
  }
  for (const asset of manifest.specialDataShards)
    yield [asset.logicalId, inlineSpecial(await dataset.shard(asset))];
}

/** Arguments: public directory, version, goods file, icon library, output path. */
async function main([publicDirectory, version, goodsFile, iconFile, output]: string[]) {
  const dataset = await PublishedDataset.open(publicDirectory!, version!);
  const ids = JSON.parse(await readFile(goodsFile!, 'utf8')) as string[];
  const goods: GoodsTable = { ids, numbers: new Map(ids.map((id, index) => [id, index])) };
  const library = JSON.parse(await readFile(iconFile!, 'utf8')) as IconLibrary;
  const icons = library.versions.find((entry) => entry.version === version)!;
  const parts: Array<[string, number]> = [];
  const chunks: Uint8Array[] = [];
  for await (const [key, value] of versionParts(dataset, goods, icons)) {
    const bytes = encodeColumns(
      [dropCalculatedIds(groupSimilarRecords(value, goods.numbers))],
      goods,
    );
    parts.push([key, bytes.length]);
    chunks.push(bytes);
  }
  await writeFile(`${output}.columns`, Buffer.concat(chunks));
  await writeFile(`${output}.json`, JSON.stringify(parts));
}

if (process.argv[1] && join(process.argv[1]) === import.meta.filename)
  await main(process.argv.slice(2));
