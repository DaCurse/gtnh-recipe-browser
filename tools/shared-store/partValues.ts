/** The values of every part of one version. */
import type { GoodsTable } from '../../src/lib/dataset/store/columns';
import type {
  DatasetManifest,
  PackedRecipe,
  RecipeCount,
} from '../../src/lib/dataset/datasetSchema';
import { MULTIBLOCKS_PART, type MultiblockIndex } from '../../src/lib/multiblocks/format';
import {
  CHANCES_PART,
  GAINS_PART,
  RECYCLING_PART,
  VOLTAGES_PART,
  DETAILS_PER_PART,
  type CatalogOrder,
  type ChainsPart,
  type ChancesPart,
  type RecyclingPart,
  type VoltagesPart,
} from '../../src/lib/dataset/store/storeFormat';
import { isRecycling } from '../../src/lib/recipes/recycling';
import { chainGraph } from './chainGraph';
import { gainsPart } from './gains';
import type { IconPlace, PackDataset, Shard } from './packDataset';
import { joinMasks, nameMask, type SearchMask } from './searchMasks';
import { inlineRelations, inlineSpecial, mapIcons } from './shardTransform';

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

/** Descriptors without the place of their records in the format 7 files. */
const withoutPlaces = (assets: ReadonlyArray<object>) =>
  assets.map((asset) =>
    Object.fromEntries(
      Object.entries(asset).filter(
        ([key]) => !['segments', 'sha256', 'url', 'bytes'].includes(key),
      ),
    ),
  );

/** `DatasetManifest.recipeCounts` */
async function recipeCounts<T extends { recipeTypeId: string }>(
  shards: readonly T[],
  read: (shard: T) => Promise<unknown>,
): Promise<Record<string, RecipeCount[]>> {
  const counts: Record<string, RecipeCount[]> = {};
  for (const shard of shards) {
    const rows = (counts[shard.recipeTypeId] ??= []);
    const { recipes } = (await read(shard)) as {
      recipes: Array<{ neiHandlerId?: string; gt?: { voltageTier?: number } | null }>;
    };
    for (const { neiHandlerId = null, gt } of recipes) {
      const tier = gt?.voltageTier ?? null;
      const row = rows.find((other) => other[1] === neiHandlerId && other[2] === tier);
      if (row) row[0]++;
      else rows.push([1, neiHandlerId, tier]);
    }
  }
  return counts;
}

export async function storedManifest(dataset: PackDataset): Promise<DatasetManifest> {
  const { manifest } = dataset;
  const multiblocks = new Map(await dataset.readyParts()).get(MULTIBLOCKS_PART) as
    MultiblockIndex | undefined;
  return {
    ...manifest,
    totals: {
      ...manifest.totals,
      ...(multiblocks && { multiblocks: multiblocks.multiblocks.length }),
    },
    recordPages: [],
    iconSheets: [],
    catalogAssets: withoutPlaces(manifest.catalogAssets),
    goodsDetailShards: withoutPlaces(manifest.goodsDetailShards),
    ingredientGroupShards: withoutPlaces(manifest.ingredientGroupShards),
    recipeShards: withoutPlaces(manifest.recipeShards),
    specialDataShards: withoutPlaces(manifest.specialDataShards),
    recipeCounts: await recipeCounts(manifest.recipeShards, (shard) => dataset.shard(shard)),
  } as unknown as DatasetManifest;
}

export async function chainsPart(dataset: PackDataset): Promise<ChainsPart> {
  const { ids, groups, recipes, shards } = await chainGraph(dataset.manifest, (asset) =>
    dataset.shard(asset),
  );
  const names = (nodes: readonly number[]) => nodes.map((node) => ids[node]!);
  const part: ChainsPart = {
    groups: groups.map(([id, members]) => ({ id: ids[id]!, members: names(members) })),
    shards: shards.map(() => []),
  };
  for (const [shard, , inputs, outputs, tools] of recipes)
    part.shards[shard]!.push({
      inputs: names(inputs),
      outputs: names(outputs),
      tools: names(tools),
    });
  return part;
}

/** The chance of each different output, unless a recipe always gives all of them. */
function outputChances({ outputs }: Pick<PackedRecipe, 'outputs'>): number[] | undefined {
  const chances = new Map<string, number>();
  for (const { goodsId, amount, probability } of outputs)
    if (amount > 0 && probability > 0)
      chances.set(goodsId, Math.min(1, (chances.get(goodsId) ?? 0) + probability));
  const list = [...chances.values()];
  return list.some((chance) => chance < 1) ? list : undefined;
}

export async function chancesPart<Asset>(
  assets: readonly Asset[],
  read: (asset: Asset) => Promise<unknown>,
): Promise<ChancesPart> {
  const shards: ChancesPart['shards'] = [];
  for (const asset of assets) {
    const { recipes } = (await read(asset)) as { recipes: PackedRecipe[] };
    shards.push(
      recipes.flatMap((recipe, record) => {
        const chances = outputChances(recipe);
        return chances ? [{ record, chances }] : [];
      }),
    );
  }
  return { shards };
}

/** Which recipes NEI lists under a category for recycling, such as those that grind a machine. */
export async function recyclingPart<Asset>(
  assets: readonly Asset[],
  read: (asset: Asset) => Promise<unknown>,
): Promise<RecyclingPart> {
  const shards: RecyclingPart['shards'] = [];
  for (const asset of assets) {
    const { recipes } = (await read(asset)) as { recipes: PackedRecipe[] };
    const runs: RecyclingPart['shards'][number] = [];
    let skip = 0;
    let running = false;
    for (const { neiHandlerId } of recipes) {
      const recycles = isRecycling(neiHandlerId);
      if (!recycles) skip++;
      else if (running) runs.at(-1)!.count++;
      else {
        runs.push({ skip, count: 1 });
        skip = 0;
      }
      running = recycles;
    }
    shards.push(runs);
  }
  return { shards };
}

export async function voltagesPart<Asset>(
  assets: readonly Asset[],
  read: (asset: Asset) => Promise<unknown>,
): Promise<VoltagesPart> {
  const shards: VoltagesPart['shards'] = [];
  for (const asset of assets) {
    const { recipes } = (await read(asset)) as { recipes: PackedRecipe[] };
    const runs: VoltagesPart['shards'][number] = [];
    for (const { gt } of recipes) {
      const tier = gt?.voltageTier ?? 0;
      const last = runs.at(-1);
      if (last?.tier === tier) last.count++;
      else runs.push({ tier, count: 1 });
    }
    shards.push(runs);
  }
  return { shards };
}

interface PartOptions {
  goods: GoodsTable;
  iconNumber: (place: IconPlace, goodsId: string | undefined) => number;
  /** The registry IDs that sort the item list. */
  order: CatalogOrder;
}

export async function* partValues(
  dataset: PackDataset,
  { goods: goodsTable, iconNumber, order }: PartOptions,
): AsyncGenerator<[key: string, value: unknown]> {
  const { manifest } = dataset;
  const number = (id: string) => goodsTable.numbers.get(id)!;
  const byNumber = (left: { id: string }, right: { id: string }) =>
    number(left.id) - number(right.id);
  const numberIcons = (value: unknown) =>
    mapIcons(value, (place, goodsId) => iconNumber(place as IconPlace, goodsId));

  yield ['order', order];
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
  const chains = await chainsPart(dataset);
  yield ['chains', chains];
  yield [CHANCES_PART, await chancesPart(manifest.recipeShards, (asset) => dataset.shard(asset))];
  yield [
    GAINS_PART,
    await gainsPart(manifest.recipeShards, (asset) => dataset.shard(asset), chains),
  ];
  yield [
    RECYCLING_PART,
    await recyclingPart(manifest.recipeShards, (asset) => dataset.shard(asset)),
  ];
  yield [VOLTAGES_PART, await voltagesPart(manifest.recipeShards, (asset) => dataset.shard(asset))];
  yield* await dataset.readyParts();
}
