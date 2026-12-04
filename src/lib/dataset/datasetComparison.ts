import { readCatalogAsset, unpackBootstrapGood } from '../catalog/catalogBootstrap';
import { materializeCatalog } from '../catalog/catalogMaterialization';
import { registerHighResolutionIcons } from '../items/highResolutionIcons';
import type { CatalogEntry } from '../types';
import { decodeAssetPayload, fetchJsonNetworkFirst, fetchVerified } from './datasetAssets';
import type {
  DatasetAsset,
  DatasetManifest,
  PackedGoods,
  PackedIngredientGroup,
  PackedOreDictionary,
  VersionsIndex,
} from './datasetSchema';
import {
  applyGoodsDetail,
  decodeGoodsDetails,
  decodeIngredientGroups,
  descriptorForStableId,
} from './entryShards';
import { validateDatasetManifest } from './validateDatasetManifest';

export async function readComparisonEntry(
  index: { value: VersionsIndex; url: string },
  datasetId: string,
  id: string,
  report: (percent: number) => void,
  signal: AbortSignal,
): Promise<CatalogEntry | undefined> {
  const version = index.value.versions.find((candidate) => candidate.datasetId === datasetId);
  if (!version) throw new Error('Comparison dataset is unavailable');
  if (index.value.highResolutionIcons) registerHighResolutionIcons(index.value.highResolutionIcons);
  report(8);
  const manifestUrl = new URL(version.packManifestUrl, index.url).href;
  const { value: manifest, url } = await fetchJsonNetworkFirst<DatasetManifest>(
    manifestUrl,
    `manifest:${manifestUrl}`,
    0,
  );
  signal.throwIfAborted();
  validateDatasetManifest(manifest, datasetId);
  report(15);

  const goodsAssets = manifest.catalogAssets.filter(
    (asset): asset is DatasetManifest['catalogAssets'][number] & { prefix: string } =>
      asset.role === 'goods' && typeof asset.prefix === 'string',
  );
  const transfer = new Map<string, number>();
  const read = async (asset: DatasetAsset, weight = 0) => {
    signal.throwIfAborted();
    // Verified in-flight pages are shared with normal browsing; cancel only this consumer.
    const bytes = await fetchVerified(
      asset,
      url,
      ({ loaded, total }) => {
        if (signal.aborted || !weight) return;
        transfer.set(asset.id, (weight * loaded) / Math.max(1, total));
        report(15 + Math.round([...transfer.values()].reduce((sum, ratio) => sum + ratio, 0)));
      },
      undefined,
      manifest,
    );
    signal.throwIfAborted();
    return bytes;
  };
  const readGoods = async (asset: (typeof goodsAssets)[number], weight = 0) => {
    const goods = await readCatalogAsset(manifest, url, asset, () => read(asset, weight));
    if (
      goods.kind !== 'goods' ||
      !Array.isArray(goods.goods) ||
      goods.goods.length !== asset.goodsCount
    )
      throw new Error('Comparison goods partition is invalid');
    return goods.goods;
  };

  const materialize = (goods: PackedGoods[], group?: PackedIngredientGroup | PackedOreDictionary) =>
    materializeCatalog(
      manifest,
      url,
      {
        datasetId,
        goods,
        recipeTypes: [],
        oreDictionaries: group && group.kind !== 'itemGroup' ? [group] : [],
        ingredientGroups: group?.kind === 'itemGroup' ? [group] : [],
      },
      false,
    ).entries;

  if (!/^[if]:/.test(id)) {
    const descriptor = descriptorForStableId(manifest.ingredientGroupShards, 'oreDictionaries', id);
    if (!descriptor) return undefined;
    const raw = await decodeAssetPayload(descriptor, await read(descriptor, 50));
    const group = decodeIngredientGroups(raw, descriptor, (groupId) => groupId === id, id)[0];
    if (!group) return undefined;
    const goodsByAsset = new Map<string, Awaited<ReturnType<typeof readGoods>>>();
    for (const [index, memberId] of group.itemIds.entries()) {
      const asset = descriptorForStableId(goodsAssets, 'goods', memberId);
      if (!asset) throw new Error('Comparison group points to an unknown item');
      let goods = goodsByAsset.get(asset.id);
      if (!goods) {
        goods = await readGoods(asset);
        goodsByAsset.set(asset.id, goods);
      }
      const member = goods.find((entry) => entry.id === memberId);
      if (!member) throw new Error('Comparison group points to an unknown item');
      if (member.icon) return materialize([unpackBootstrapGood(member, null)], group).at(-1);
      report(65 + Math.round((30 * (index + 1)) / group.itemIds.length));
    }
    return materialize([], group)[0];
  }

  const goodsAsset = descriptorForStableId(goodsAssets, 'goods', id);
  if (!goodsAsset) return undefined;
  const detailAsset = descriptorForStableId(manifest.goodsDetailShards, 'goods', id);
  if (!detailAsset) throw new Error('Comparison dataset has no matching goods-detail partition');
  const [goods, rawDetails] = await Promise.all([
    readGoods(goodsAsset, 35),
    read(detailAsset, 35).then((bytes) => decodeAssetPayload(detailAsset, bytes)),
  ]);
  const packed = goods.find((entry) => entry.id === id);
  if (!packed) return undefined;
  const goodsIds = new Set(goods.map((entry) => entry.id));
  const detail = decodeGoodsDetails(
    rawDetails,
    detailAsset,
    (entryId) => goodsIds.has(entryId),
    id,
  ).get(id);
  if (!detail) throw new Error('Comparison item details are unavailable');
  report(88);

  let tooltip = detail.tooltip ?? null;
  if (tooltip === null && packed.tooltipId) {
    const searchAsset = manifest.catalogAssets.find(
      (asset) => asset.role === 'goodsSearch' && asset.prefix === goodsAsset.prefix,
    );
    if (!searchAsset) throw new Error('Comparison dataset has no matching tooltip partition');
    const search = await readCatalogAsset(manifest, url, searchAsset, read);
    const match =
      search.kind === 'goodsSearch'
        ? search.tooltips.find((entry) => entry.id === packed.tooltipId)
        : undefined;
    if (!match) throw new Error('Comparison search tooltip is unavailable');
    tooltip = match.text;
  }
  const [entry] = materialize([unpackBootstrapGood(packed, tooltip)]);
  return applyGoodsDetail(entry!, detail);
}
