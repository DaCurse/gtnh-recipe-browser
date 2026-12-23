/** Turns the stored records of items into those of the app. */
import {
  assembleCatalog,
  prepareCatalogEntries,
  unpackBootstrapGood,
} from '../../catalog/catalogBootstrap';
import type { PreparedCatalog } from '../../catalog/preparedCatalogCache';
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
