import { applyCatalogOrder, readCatalogOrder } from './catalogOrderIndex';
import { markSubtypes } from './itemSubtypes';
import {
  decodeAssetPayload,
  decodePhysicalRecordPage,
  fetchVerified,
} from '../dataset/datasetAssets';
import { goodsIdentityFromId } from '../items/goodsIdentity';
import { physicalDescriptorsFor, sharedPrefixIsPublished } from '../dataset/datasetLayout';
import { mapProgressively } from '../progressive';
import { materializeCatalog } from './catalogMaterialization';
import { buildCatalogBrowseEntries } from './catalogVariants';
import type { PreparedCatalog } from './preparedCatalogCache';
import type { CatalogEntry } from '../types';
import type { CatalogOrder } from '../dataset/store/storeFormat';
import type {
  DatasetAsset,
  DatasetManifest,
  PackedCatalog,
  PackedCatalogGoods,
  PackedCatalogGoodsSearch,
  PackedCatalogMetadata,
  PackedGoods,
} from '../dataset/datasetSchema';

/** Bootstrap rows deliberately omit relations until their detail shards are requested. */
function clearBootstrapRelations(entries: CatalogEntry[]): void {
  for (const entry of entries) {
    entry.productionShards = undefined;
    entry.usageShards = undefined;
    entry.productionCount = undefined;
    entry.usageCount = undefined;
    entry.specialProductionShards = undefined;
    entry.specialUsageShards = undefined;
    entry.specialProductionLookupIds = undefined;
    entry.specialUsageLookupIds = undefined;
    entry.specialProductionCount = undefined;
    entry.specialUsageCount = undefined;
    entry.productionOreDictionaryId = undefined;
    entry.oreDictionaryIds = undefined;
    entry.machineCapabilities = undefined;
    entry.members = undefined;
  }
}

export async function prepareBootstrapCatalog(
  manifest: DatasetManifest,
  manifestUrl: string,
  report: (percent: number, stage: string) => void,
  readAsset?: (asset: DatasetAsset) => Promise<Uint8Array>,
): Promise<PreparedCatalog> {
  const catalog = await loadCatalogBootstrap(manifest, manifestUrl, report, readAsset);
  report(92, 'Preparing items');
  const order = await readCatalogOrder(manifest, manifestUrl, readAsset);
  return prepareCatalogEntries(manifest, manifestUrl, catalog, order);
}

export function prepareCatalogEntries(
  manifest: DatasetManifest,
  manifestUrl: string,
  catalog: PackedCatalog,
  order?: CatalogOrder,
): PreparedCatalog {
  const resolved = materializeCatalog(manifest, manifestUrl, catalog, false);
  if (order) applyCatalogOrder(resolved.entries, order);
  markSubtypes(resolved.entries);
  clearBootstrapRelations(resolved.entries);
  const browse = buildCatalogBrowseEntries(resolved.entries);
  return {
    resolved: {
      entries: resolved.entries,
      recipeTypes: resolved.recipeTypes,
      ingredientGroups: resolved.ingredientGroups,
    },
    browseRows: browse.map(({ id, variantIds, variantCount, variantKind, variantLabels }) => ({
      id,
      variantIds,
      variantCount,
      variantKind,
      variantLabels,
    })),
    specialViewTypes: catalog.specialViewTypes,
    specialServiceIcons: catalog.specialServiceIcons,
    neiHandlers: catalog.neiHandlers,
    neiSettings: catalog.neiSettings,
  };
}

type DecodedBootstrapAsset = PackedCatalogGoods | PackedCatalogGoodsSearch | PackedCatalogMetadata;

export async function readCatalogAsset(
  manifest: DatasetManifest,
  manifestUrl: string,
  asset: DatasetManifest['catalogAssets'][number],
  readAsset?: (asset: DatasetAsset) => Promise<Uint8Array>,
): Promise<DecodedBootstrapAsset> {
  const value = (await decodeAssetPayload(
    asset,
    await (readAsset
      ? readAsset(asset)
      : fetchVerified(asset, manifestUrl, undefined, undefined, manifest)),
  )) as DecodedBootstrapAsset;
  if (
    value.schemaVersion !== 6 ||
    value.kind !== asset.role ||
    value.logicalId !== asset.logicalId
  ) {
    throw new Error(`${asset.id}: bootstrap logical identity mismatch`);
  }
  if (
    (asset.role === 'goods' || asset.role === 'goodsSearch') &&
    (('prefix' in value ? value.prefix : undefined) !== asset.prefix ||
      !sharedPrefixIsPublished(manifest, 'goods', 'goods', asset.prefix))
  ) {
    throw new Error(`${asset.id}: bootstrap partition identity mismatch`);
  }
  return value;
}

export function unpackBootstrapGood(
  value: PackedCatalogGoods['goods'][number],
  tooltip: string | null,
): PackedGoods {
  const identity = goodsIdentityFromId(value.id);
  return {
    ...identity,
    ...value,
    tooltip,
    numericId: value.numericId,
    damage: value.damage ?? identity.damage ?? 0,
    unlocalizedName: value.unlocalizedName ?? '',
    searchMask: value.searchMask ?? [],
    productionShards: [],
    usageShards: [],
    productionCount: 0,
    usageCount: 0,
  };
}

async function loadCatalogBootstrap(
  manifest: DatasetManifest,
  manifestUrl: string,
  report: (percent: number, stage: string) => void,
  readAsset?: (asset: DatasetAsset) => Promise<Uint8Array>,
): Promise<PackedCatalog> {
  if (manifest.catalogAssets.length === 0) throw new Error('Pack manifest has no bootstrap assets');
  const assetsToDecode = manifest.catalogAssets;
  const pages = [
    ...new Map(
      assetsToDecode
        .flatMap((asset) => physicalDescriptorsFor(asset, manifest.recordPages))
        .map((page) => [page.sha256, page] as const),
    ).values(),
  ];
  const loaded = new Array(pages.length).fill(0) as number[];
  const totalBytes = pages.reduce((total, page) => total + page.bytes, 0);
  if (!readAsset)
    await mapProgressively(
      pages,
      3,
      async (page, index) =>
        decodePhysicalRecordPage(page, manifestUrl, ({ loaded: count, cached }) => {
          loaded[index] = Math.max(loaded[index]!, Math.min(page.bytes, count));
          const ratio = loaded.reduce((total, value) => total + value, 0) / Math.max(1, totalBytes);
          report(12 + Math.round(ratio * 58), cached ? 'Opening items' : 'Downloading items');
        }),
      ({ completed, total }) =>
        report(
          12 + Math.round((completed / Math.max(1, total)) * 58),
          `Loading items, part ${completed.toLocaleString()} of ${total.toLocaleString()}`,
        ),
    );
  const decoded = await mapProgressively(
    manifest.catalogAssets,
    3,
    async (asset) => {
      return readCatalogAsset(manifest, manifestUrl, asset, readAsset);
    },
    ({ completed, total }) =>
      report(71 + Math.round((completed / Math.max(1, total)) * 20), 'Preparing search'),
  );
  const goodsAssets = decoded.filter(
    (value): value is PackedCatalogGoods => value.kind === 'goods',
  );
  if (goodsAssets.length === 0) throw new Error('Bootstrap requires at least one goods asset');
  const searchAssets = decoded.filter(
    (value): value is PackedCatalogGoodsSearch => value.kind === 'goodsSearch',
  );
  const tooltips = new Map(
    searchAssets.flatMap((asset) => asset.tooltips.map((value) => [value.id, value.text] as const)),
  );
  for (const value of goodsAssets.flatMap((asset) => asset.goods)) {
    if (value.tooltipId && !tooltips.has(value.tooltipId))
      throw new Error(`${value.id}: missing search tooltip`);
  }
  const goods = goodsAssets.flatMap((asset) =>
    asset.goods.map((value) =>
      unpackBootstrapGood(value, tooltips.get(value.tooltipId ?? '') ?? null),
    ),
  );
  return assembleCatalog(
    manifest.datasetId,
    goods,
    decoded.filter(
      (value): value is PackedCatalogMetadata =>
        value.kind !== 'goods' && value.kind !== 'goodsSearch',
    ),
  );
}

export function assembleCatalog(
  datasetId: string,
  goods: PackedGoods[],
  metadata: readonly PackedCatalogMetadata[],
): PackedCatalog {
  const exactlyOne = <Kind extends PackedCatalogMetadata['kind']>(kind: Kind) => {
    const values = metadata.filter(
      (value): value is Extract<PackedCatalogMetadata, { kind: Kind }> => value.kind === kind,
    );
    if (values.length !== 1) throw new Error(`Bootstrap requires exactly one ${kind} asset`);
    return values[0]!;
  };
  const core = exactlyOne('core');
  const { specialViewTypes, specialServiceIcons, neiHandlers, neiSettings } =
    exactlyOne('specialMetadata');
  return {
    datasetId,
    goods,
    recipeTypes: exactlyOne('recipeTypes').recipeTypes,
    oreDictionaries: [],
    ingredientGroups: core.ingredientGroups ?? [],
    serviceItemIds: core.serviceItemIds,
    obsoleteRecipeRemaps: exactlyOne('recipeRemaps').obsoleteRecipeRemaps,
    specialViewTypes,
    specialServiceIcons,
    neiHandlers,
    neiSettings,
  };
}
