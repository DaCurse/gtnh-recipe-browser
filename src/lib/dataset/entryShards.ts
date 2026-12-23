import { assetDigest } from './integrity';
import { expandRelations } from './packedRelations';
import { restoreMinecraftFormatting } from '../ui/minecraftText';
import type { CatalogEntry } from '../types';
import type {
  DatasetManifest,
  PackedGoodsDetail,
  PackedGoodsDetailsShard,
  PackedIngredientGroupsShard,
} from './datasetSchema';

export function descriptorForStableId<T extends { prefix: string }>(
  descriptors: readonly T[],
  namespace: string,
  id: string,
): T | undefined {
  const hash = assetDigest(new TextEncoder().encode(`${namespace}\0${id}`));
  return [...descriptors]
    .filter((descriptor) => hash.startsWith(descriptor.prefix))
    .sort((left, right) => right.prefix.length - left.prefix.length)[0];
}

export function decodeGoodsDetails(
  raw: unknown,
  descriptor: DatasetManifest['goodsDetailShards'][number],
  validGoods: (id: string) => boolean,
  only?: string,
): ReadonlyMap<string, PackedGoodsDetail> {
  const value = raw as PackedGoodsDetailsShard;
  if (
    value.schemaVersion !== 6 ||
    value.kind !== 'goodsDetails' ||
    value.logicalId !== descriptor.logicalId ||
    value.prefix !== descriptor.prefix ||
    !Array.isArray(value.goods) ||
    value.goods.length !== descriptor.recordCount
  ) {
    throw new Error(`${descriptor.id}: goods-detail identity mismatch`);
  }
  for (const detail of value.goods) {
    if (!validGoods(detail.id)) {
      throw new Error(`${descriptor.id}: invalid goods-detail membership ${detail.id}`);
    }
  }
  return completeGoodsDetails(
    only ? value.goods.filter((record) => record.id === only) : value.goods,
    value.goodsTooltips,
    value.lists,
    value.goodsMetadata,
  );
}

/** Adds what the stored records leave out. */
export function completeGoodsDetails(
  goods: readonly PackedGoodsDetail[],
  goodsTooltips: PackedGoodsDetailsShard['goodsTooltips'] = [],
  lists: PackedGoodsDetailsShard['lists'] = [],
  goodsMetadata: PackedGoodsDetailsShard['goodsMetadata'] = [],
): ReadonlyMap<string, PackedGoodsDetail> {
  const numericIds = new Map(goodsMetadata.map((record) => [record.id, record.numericId]));
  const tooltips = new Map(goodsTooltips.map((record) => [record.id, record.formats]));
  return new Map(
    expandRelations(goods, lists).map((record) => [
      record.id,
      {
        ...record,
        numericId: numericIds.get(record.id) ?? record.numericId,
        tooltipFormats: tooltips.get(record.id) ?? [],
        productionCount: record.productionCount ?? 0,
        usageCount: record.usageCount ?? 0,
        specialProductionCount: record.specialProductionCount ?? 0,
        specialUsageCount: record.specialUsageCount ?? 0,
      },
    ]),
  );
}

export function applyGoodsDetail(target: CatalogEntry, detail: PackedGoodsDetail): CatalogEntry {
  return {
    ...target,
    numericId: detail.numericId ?? target.numericId,
    unlocalizedName: detail.unlocalizedName,
    nbt: detail.nbt ?? target.nbt,
    rawTooltip: detail.tooltip ?? target.rawTooltip,
    formattedTooltip: detail.tooltipFormats?.length
      ? restoreMinecraftFormatting(detail.tooltip ?? target.rawTooltip ?? '', detail.tooltipFormats)
      : undefined,
    productionShards: detail.productionShards,
    usageShards: detail.usageShards,
    productionCount: detail.productionOreDictionaryId ? undefined : detail.productionCount,
    usageCount: detail.usageCount,
    specialProductionShards: detail.specialProductionShards,
    specialUsageShards: detail.specialUsageShards,
    specialProductionLookupIds: detail.specialProductionLookupIds,
    specialUsageLookupIds: detail.specialUsageLookupIds,
    specialProductionCounts: detail.specialProductionCounts,
    specialUsageCounts: detail.specialUsageCounts,
    specialProductionCount: detail.specialProductionCount,
    specialUsageCount: detail.specialUsageCount,
    productionOreDictionaryId: detail.productionOreDictionaryId,
    oreDictionaryIds: detail.oreDictionaryIds,
    container: detail.container,
    containerItemIds: detail.containerItemIds,
    machineCapabilities: detail.machineCapabilities,
  };
}

export function decodeIngredientGroups(
  raw: unknown,
  descriptor: DatasetManifest['ingredientGroupShards'][number],
  validGroup: (id: string, itemIds: string[]) => boolean,
  only?: string,
) {
  const value = raw as PackedIngredientGroupsShard;
  if (
    value.schemaVersion !== 6 ||
    value.kind !== 'ingredientGroups' ||
    value.logicalId !== descriptor.logicalId ||
    value.prefix !== descriptor.prefix ||
    !Array.isArray(value.ingredientGroups) ||
    value.ingredientGroups.length !== descriptor.recordCount
  )
    throw new Error(`${descriptor.id}: ingredient-group identity mismatch`);

  const groups = expandRelations(
    only ? value.ingredientGroups.filter((group) => group.id === only) : value.ingredientGroups,
    value.lists,
  );
  for (const group of groups) {
    if (
      !Array.isArray(group.itemIds) ||
      !group.itemIds.every((id) => typeof id === 'string') ||
      !validGroup(group.id, group.itemIds)
    )
      throw new Error(`${descriptor.id}: invalid ingredient-group membership ${group.id}`);
  }
  return groups;
}
