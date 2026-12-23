import { decode } from '@msgpack/msgpack';
import { prepareBootstrapCatalog } from '../catalog/catalogBootstrap';
import { catalogOrderAsset } from '../catalog/catalogOrderIndex';
import type { PreparedCatalog } from '../catalog/preparedCatalogCache';
import { validateChainGraph, type ChainGraph } from '../finder/recipeChain';
import type { AssetDescriptor, CatalogEntry } from '../types';
import {
  decodeAssetPayload,
  decompress,
  fetchJsonNetworkFirst,
  fetchVerified,
  yieldToBrowser,
} from './datasetAssets';
import { physicalDescriptorsFor } from './datasetLayout';
import type {
  DatasetAsset,
  DatasetManifest,
  PackedGoodsDetail,
  PackedRecipe,
  PackedShard,
  PackedSpecialRecord,
  PackedSpecialShard,
} from './datasetSchema';
import type { DatasetSource, LoadReport, PackedGroup } from './datasetSource';
import { PACK_DATASET_CACHE_VERSION } from './datasetVersions';
import { decodeGoodsDetails, decodeIngredientGroups, descriptorForStableId } from './entryShards';
import { assetDigest, verifyAssetBytesAsync } from './integrity';
import { readPackEntry } from './packEntry';
import { specialShardRecords } from './packedSpecial';
import { cacheRuntimeData, getRuntimeCache, recordDatasetAssets } from './storage';
import { validateDatasetManifest } from './validateDatasetManifest';

/** Reads a version in format 7, which visitors may still have on their device. */
export class PackDataset implements DatasetSource {
  readonly manifest: DatasetManifest;
  readonly cacheVersion = PACK_DATASET_CACHE_VERSION;
  readonly catalogKey: string;
  readonly assets: readonly DatasetAsset[];
  readonly catalogHashes: ReadonlySet<string>;
  private readonly detailShards = new Map<
    string,
    Promise<ReadonlyMap<string, PackedGoodsDetail>>
  >();

  constructor(
    readonly description: DatasetManifest,
    readonly url: string,
    datasetId: string,
  ) {
    validateDatasetManifest(description, datasetId);
    this.manifest = description;
    const order = catalogOrderAsset(description, url);
    this.catalogKey = assetDigest(
      new TextEncoder().encode(JSON.stringify([url, description, order?.sha256])),
    );
    this.assets = [
      ...description.recordPages,
      ...description.iconSheets,
      ...(order ? [order] : []),
    ];
    this.catalogHashes = new Set(
      description.catalogAssets
        .flatMap((asset) => physicalDescriptorsFor(asset, description.recordPages))
        .map(({ sha256 }) => sha256),
    );
  }

  buildCatalog(report: LoadReport): Promise<PreparedCatalog> {
    return prepareBootstrapCatalog(this.manifest, this.url, report);
  }

  private async read<T>(shard: DatasetAsset, validate: (value: unknown) => T): Promise<T> {
    const { datasetId, recordPages } = this.manifest;
    const key = `decoded-v1:${shard.sha256}`;
    const cached = await getRuntimeCache<unknown>(datasetId, key);
    if (cached !== null) {
      try {
        return validate(cached);
      } catch {
        /* Rebuild a corrupt projection from verified bytes. */
      }
    }
    const bytes = await fetchVerified(shard, this.url, undefined, undefined, this.manifest);
    await recordDatasetAssets(datasetId, physicalDescriptorsFor(shard, recordPages));
    const raw = await decodeAssetPayload(shard, bytes);
    await yieldToBrowser();
    const value = validate(raw);
    void cacheRuntimeData(datasetId, key, raw);
    return value;
  }

  async details(id: string): Promise<ReadonlyMap<string, PackedGoodsDetail>> {
    const shards = this.manifest.goodsDetailShards;
    const shard = descriptorForStableId(shards, 'goods', id);
    if (!shard) throw new Error(`No goods-detail partition contains ${id}`);
    let pending = this.detailShards.get(shard.id);
    if (!pending) {
      pending = this.read(shard, (raw) =>
        decodeGoodsDetails(
          raw,
          shard,
          (member) => descriptorForStableId(shards, 'goods', member)?.id === shard.id,
        ),
      );
      this.detailShards.set(shard.id, pending);
      void pending.catch(() => this.detailShards.delete(shard.id));
    }
    return pending;
  }

  groups(shard: DatasetManifest['ingredientGroupShards'][number]): Promise<PackedGroup[]> {
    const shards = this.manifest.ingredientGroupShards;
    return this.read(shard, (raw) =>
      decodeIngredientGroups(
        raw,
        shard,
        (id) => descriptorForStableId(shards, 'oreDictionaries', id)?.id === shard.id,
      ),
    );
  }

  recipes(shard: DatasetManifest['recipeShards'][number]): Promise<PackedRecipe[]> {
    return this.read(shard, (raw) => {
      const value = raw as PackedShard;
      if (
        value.schemaVersion !== 5 ||
        value.kind !== 'recipeShard' ||
        value.logicalId !== shard.logicalId ||
        value.recipeTypeId !== shard.recipeTypeId ||
        value.prefix !== shard.prefix
      )
        throw new Error(`${shard.id}: shared recipe shard identity mismatch`);
      return value.recipes;
    });
  }

  special(shard: DatasetManifest['specialDataShards'][number]): Promise<PackedSpecialRecord[]> {
    return this.read(shard, (raw) => {
      const value = raw as PackedSpecialShard;
      if (
        (value.schemaVersion !== 5 && value.schemaVersion !== 6) ||
        value.kind !== 'special' ||
        value.logicalId !== shard.logicalId ||
        value.specialViewTypeId !== shard.specialViewTypeId ||
        value.prefix !== shard.prefix
      )
        throw new Error(`${shard.id}: special-data identity mismatch`);
      return specialShardRecords(value);
    });
  }

  async chainGraph(signal?: AbortSignal): Promise<ChainGraph> {
    const { datasetId } = this.manifest;
    const registryUrl = new URL('../../recipe-chain-index.json', this.url).href;
    const registry = await fetchJsonNetworkFirst<{
      schemaVersion: number;
      indexes: Record<string, AssetDescriptor & { manifestSha256: string }>;
    }>(registryUrl, `chain-index:${registryUrl}`, 150);
    signal?.throwIfAborted();
    const asset = registry.value.indexes?.[datasetId];
    if (
      registry.value.schemaVersion !== 1 ||
      !asset ||
      !/^[a-f0-9]{64}$/.test(asset.manifestSha256)
    )
      throw new Error('A matching recipe chain index is not available for this dataset');
    const { manifestSha256 } = asset;
    const manifestBytes = new TextEncoder().encode(JSON.stringify(this.manifest));
    await verifyAssetBytesAsync(
      { id: 'Chain source manifest', bytes: manifestBytes.length, sha256: manifestSha256 },
      manifestBytes,
    );
    const key = `chain-index-v1:${asset.sha256}`;
    let bytes = await getRuntimeCache<Uint8Array>(datasetId, key);
    try {
      if (!(bytes instanceof Uint8Array)) throw new Error('Not saved');
      await verifyAssetBytesAsync(asset, bytes);
    } catch {
      const response = await fetch(new URL(asset.url, registry.url), { signal });
      if (!response.ok)
        throw new Error(`Unable to load recipe chain index: HTTP ${response.status}`);
      bytes = new Uint8Array(await response.arrayBuffer());
      await verifyAssetBytesAsync(asset, bytes);
      await cacheRuntimeData(datasetId, key, bytes);
    }
    signal?.throwIfAborted();
    return validateChainGraph(decode(await decompress(bytes)), datasetId, manifestSha256);
  }

  entry(
    id: string,
    report: (percent: number) => void,
    signal: AbortSignal,
  ): Promise<CatalogEntry | undefined> {
    return readPackEntry(this.manifest, this.url, id, report, signal);
  }
}
