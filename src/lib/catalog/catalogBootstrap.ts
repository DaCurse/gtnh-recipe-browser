import { applyCatalogOrder } from './catalogOrderIndex';
import { markSubtypes } from './itemSubtypes';
import { goodsIdentityFromId } from '../items/goodsIdentity';
import { materializeCatalog } from './catalogMaterialization';
import { buildCatalogBrowseEntries } from './catalogVariants';
import type { PreparedCatalog } from './preparedCatalogCache';
import type { CatalogEntry } from '../types';
import type { CatalogOrder } from '../dataset/store/storeFormat';
import type {
  DatasetManifest,
  PackedCatalog,
  PackedCatalogGoods,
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
