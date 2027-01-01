/** Turns the stored records of items into those of the app. */
import {
  assembleCatalog,
  prepareCatalogEntries,
  unpackBootstrapGood,
} from '../../catalog/catalogBootstrap';
import type { PreparedCatalog } from '../../catalog/preparedCatalogCache';
import type { ChainGraph } from '../../finder/recipeChain';
import type {
  DatasetManifest,
  PackedCatalogMetadata,
  PackedGoods,
  PackedGoodsDetail,
} from '../datasetSchema';
import type { PackedGroup } from '../datasetSource';
import { completeGoodsDetails } from '../entryShards';
import { expandRelations } from '../packedRelations';
import {
  findIcon,
  SHEET_PIXELS,
  sheetPath,
  type CatalogOrder,
  type ChainsPart,
  type ChancesPart,
  type GainsPart,
  type RecyclingPart,
  type VoltagesPart,
  type DetailsPart,
  type StartPart,
  type StoreVersion,
} from './storeFormat';

type StoredRecord = Record<string, unknown> & { id: string };

/** The store keeps shared lists in the records that use them. */
function withLists<T extends { id: string }>(records: readonly unknown[]): T[] {
  return (records as Array<StoredRecord & { listRefs?: object }>).map(
    ({ listRefs, ...record }) => ({
      ...record,
      ...listRefs,
    }),
  ) as unknown as T[];
}

/** The place of an icon number on the sheets of a manifest. */
function iconPlace(version: Pick<StoreVersion, 'sheets'>, icon: number) {
  const { sheet, index } = findIcon(version, icon);
  return { sheetId: `icons-${sheet.first}`, index };
}

/** An icon is stored as its number. */
function withIcon<T extends object>(version: StoreVersion, value: T): T {
  const { icon } = value as { icon?: number | null };
  return { ...value, icon: typeof icon === 'number' ? iconPlace(version, icon) : null };
}

function storeIconSheets({ sheets, iconSize }: StoreVersion) {
  return sheets.map((sheet) => ({
    id: `icons-${sheet.first}`,
    url: sheetPath(sheet),
    bytes: sheet.bytes,
    sha256: sheet.sha256,
    encoding: 'identity' as const,
    columns: SHEET_PIXELS / iconSize,
  }));
}

/** The manifest with the icon sheets of the store. */
export const storeManifest = (version: StoreVersion): DatasetManifest => ({
  ...version.manifest,
  iconSheets: storeIconSheets(version),
});

export function unpackStoredGood(
  version: StoreVersion,
  { tooltipId: tooltip, ...good }: StoredRecord,
): PackedGoods {
  return unpackBootstrapGood(
    withIcon(version, good) as Parameters<typeof unpackBootstrapGood>[0],
    tooltip as string | null,
  );
}

export function prepareStoreCatalog(
  version: StoreVersion,
  url: string,
  { goods, metadata }: StartPart,
  order?: CatalogOrder,
): PreparedCatalog {
  const manifest = storeManifest(version);
  const catalog = assembleCatalog(
    manifest.datasetId,
    goods.map((good) => unpackStoredGood(version, good)),
    metadata.map(({ obsoleteRecipeRemaps: remaps, specialServiceIcons: icons, ...shard }) => ({
      ...shard,
      ...(remaps ? { obsoleteRecipeRemaps: Object.fromEntries(remaps as []) } : {}),
      ...(icons
        ? { specialServiceIcons: (icons as object[]).map((icon) => withIcon(version, icon)) }
        : {}),
    })) as unknown as PackedCatalogMetadata[],
  );
  return prepareCatalogEntries(manifest, url, catalog, order);
}

export const storedDetails = ({
  goods,
  goodsTooltips,
}: DetailsPart): ReadonlyMap<string, PackedGoodsDetail> =>
  completeGoodsDetails(withLists(goods), goodsTooltips as never);

export const storedGroups = (groups: readonly unknown[]): PackedGroup[] =>
  expandRelations(withLists<PackedGroup>(groups));

/** The graph that Recipe Chain searches, with numbers in place of IDs. */
export function chainGraphOf(
  { groups, shards }: ChainsPart,
  { recipeShards }: Pick<DatasetManifest, 'recipeShards'>,
  chances?: ChancesPart,
  gains?: GainsPart,
  recycling?: RecyclingPart,
  voltages?: VoltagesPart,
): ChainGraph {
  const known = chances?.shards.map(
    (rows) => new Map(rows.map((row) => [row.record, row.chances])),
  );
  const ids: string[] = [];
  const numbers = new Map<string, number>();
  const node = (id: string) => {
    let number = numbers.get(id);
    if (number === undefined) {
      number = ids.push(id) - 1;
      numbers.set(id, number);
    }
    return number;
  };
  const starts: number[] = [];
  let count = 0;
  for (const recipes of shards) {
    starts.push(count);
    count += recipes.length;
  }
  const recipeAt = ([shard, record]: [number, number]) => starts[shard]! + record;
  const recycled = recycling?.shards.flatMap((runs, shard) => {
    let next = starts[shard]!;
    return runs.flatMap(({ skip, count }) => {
      const first = next + skip;
      next = first + count;
      return Array.from({ length: count }, (_, index) => first + index);
    });
  });
  return {
    groups: groups.map(({ id, members }) => [node(id), members.map(node)]),
    recipes: shards.flatMap((recipes, shard) =>
      recipes.map(({ inputs, outputs, tools }, record) => [
        shard,
        record,
        inputs.map(node),
        outputs.map(node),
        tools.map(node),
        known?.[shard]?.get(record),
      ]),
    ) as ChainGraph['recipes'],
    shards: recipeShards.map(({ id }) => id),
    machines: recipeShards.map(({ recipeTypeId }) => recipeTypeId),
    ids,
    gains: gains?.gains.map(({ item, first, last }) => [
      node(item),
      recipeAt(first),
      recipeAt(last),
    ]),
    recycling: recycled,
    tiers: voltages?.shards.flatMap((runs) =>
      runs.flatMap(({ tier, count }) => new Array<number>(count).fill(tier)),
    ),
  };
}
