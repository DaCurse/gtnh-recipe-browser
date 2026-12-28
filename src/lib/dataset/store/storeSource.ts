import { ZSTDDecoder } from 'zstddec';
import { materializeCatalog } from '../../catalog/catalogMaterialization';
import type { PreparedCatalog } from '../../catalog/preparedCatalogCache';
import type { ChainGraph } from '../../finder/recipeChain';
import type { CatalogEntry } from '../../types';
import { fetchVerified } from '../datasetAssets';
import type {
  DatasetAsset,
  DatasetManifest,
  PackedGoods,
  PackedGoodsDetail,
  PackedRecipe,
  PackedSpecialRecord,
} from '../datasetSchema';
import type { DatasetSource, LoadReport, PackedGroup } from '../datasetSource';
import { CURRENT_DATASET_CACHE_VERSION } from '../datasetVersions';
import { applyGoodsDetail, descriptorForStableId } from '../entryShards';
import { expandSpecialRecords, type CompactSpecialRecord } from '../packedSpecial';
import { recordDatasetAssets } from '../storage';
import {
  CHANCES_PART,
  GAINS_PART,
  RECYCLING_PART,
  VOLTAGES_PART,
  MOVING_PART,
  STORE_VERSION,
  type CatalogOrder,
  type ChainsPart,
  type ChancesPart,
  type GainsPart,
  type RecyclingPart,
  type VoltagesPart,
  type DetailsPart,
  type StartPart,
  type StorePart,
  type StoreVersion,
} from './storeFormat';
import {
  chainGraphOf,
  prepareStoreCatalog,
  storedDetails,
  storedGroups,
  storeManifest,
  unpackStoredGood,
} from './storeCatalog';
import { StoreReader } from './storeReader';

const decoder = new ZSTDDecoder();
let decoderReady: Promise<void> | undefined;

function partAsset({ files }: StoreVersion, part: StorePart): DatasetAsset {
  return {
    id: part.key || `base of ${part.sha256.slice(0, 8)}`,
    url: files[part.file]!.name,
    offset: part.offset,
    bytes: part.length,
    sha256: part.sha256,
    encoding: 'identity',
  };
}

function validate(version: StoreVersion, datasetId: string): void {
  const { storeVersion, manifest, files, parts, sheets } = version;
  if (storeVersion !== STORE_VERSION)
    throw new Error(`Unsupported dataset store ${String(storeVersion)}`);
  if (manifest?.datasetId !== datasetId) throw new Error('Dataset identity mismatch');
  const size = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;
  const hash = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
  if (
    !files.every(({ name }) => /^[\w.-]+\.data$/.test(name)) ||
    !parts.every(
      (part, index) =>
        files[part.file] &&
        size(part.offset) &&
        size(part.length) &&
        size(part.size) &&
        hash(part.sha256) &&
        (part.prefix === undefined || (size(part.prefix) && part.prefix < index)),
    ) ||
    !sheets.every(
      ({ first, count, bytes, sha256 }) => [first, count, bytes].every(size) && hash(sha256),
    )
  )
    throw new Error('Invalid dataset description');
}

/** Reads a version of the shared store. */
export class StoreDataset implements DatasetSource {
  readonly manifest: DatasetManifest;
  readonly cacheVersion = CURRENT_DATASET_CACHE_VERSION;
  readonly catalogKey: string;
  readonly assets: readonly DatasetAsset[];
  readonly catalogHashes: ReadonlySet<string>;
  private readonly reader: StoreReader;
  private readonly detailParts = new Map<string, Promise<ReadonlyMap<string, PackedGoodsDetail>>>();
  private onLoaded?: (part: StorePart, loaded: number) => void;

  constructor(
    readonly description: StoreVersion,
    readonly url: string,
    datasetId: string,
  ) {
    validate(description, datasetId);
    this.catalogKey = `store-v1:${url}`;
    this.manifest = storeManifest(description);
    this.reader = new StoreReader(description, {
      read: async (part) => {
        const asset = partAsset(description, part);
        const bytes = await fetchVerified(asset, url, ({ loaded }) =>
          this.onLoaded?.(part, loaded),
        );
        decoderReady ??= decoder.init();
        await decoderReady;
        return bytes;
      },
      decompress: (frame, size) => decoder.decode(frame, size),
    });
    this.assets = [
      ...description.parts
        .filter(({ key }) => key !== MOVING_PART)
        .map((part) => partAsset(description, part)),
      ...this.manifest.iconSheets,
    ];
    this.catalogHashes = new Set(this.catalogParts().map(({ sha256 }) => sha256));
  }

  private catalogParts(): StorePart[] {
    const keys = ['start', 'order'].filter((key) => this.reader.has(key));
    return [...new Set(keys.flatMap((key) => this.reader.needed(key)))];
  }

  private async read<T>(key: string): Promise<T> {
    const value = (await this.reader.part(key)) as T;
    await recordDatasetAssets(
      this.manifest.datasetId,
      this.reader.needed(key).map(({ length, sha256 }) => ({ bytes: length, sha256 })),
    ).catch((error: unknown) => console.warn(`Unable to record ${key} as saved`, error));
    return value;
  }

  async buildCatalog(report: LoadReport): Promise<PreparedCatalog> {
    const parts = this.catalogParts();
    const total = parts.reduce((sum, { length }) => sum + length, 0);
    const loaded = new Map<StorePart, number>();
    this.onLoaded = (part, bytes) => {
      loaded.set(part, bytes);
      const share = [...loaded.values()].reduce((sum, value) => sum + value, 0) / total;
      report(12 + Math.round(share * 58), 'Downloading items');
    };
    const [start, order] = await Promise.all([
      this.reader.part('start') as Promise<StartPart>,
      this.reader.has('order') ? (this.reader.part('order') as Promise<CatalogOrder>) : undefined,
    ]);
    this.onLoaded = undefined;
    report(80, 'Preparing items');
    const catalog = prepareStoreCatalog(this.description, this.url, start, order);
    report(92, 'Preparing items');
    return catalog;
  }

  async details(id: string): Promise<ReadonlyMap<string, PackedGoodsDetail>> {
    const key = await this.reader.detailsKey(id);
    let pending = this.detailParts.get(key);
    if (!pending) {
      pending = this.read<DetailsPart>(key).then(storedDetails);
      this.detailParts.set(key, pending);
      void pending.catch(() => this.detailParts.delete(key));
    }
    return pending;
  }

  async groups({
    logicalId,
  }: DatasetManifest['ingredientGroupShards'][number]): Promise<PackedGroup[]> {
    const { ingredientGroups } = await this.read<{ ingredientGroups: unknown[] }>(logicalId);
    return storedGroups(ingredientGroups);
  }

  async recipes({ logicalId }: DatasetManifest['recipeShards'][number]): Promise<PackedRecipe[]> {
    return (await this.read<{ recipes: PackedRecipe[] }>(logicalId)).recipes;
  }

  async special({
    logicalId,
  }: DatasetManifest['specialDataShards'][number]): Promise<PackedSpecialRecord[]> {
    const { schemaVersion, records } = await this.read<{
      schemaVersion: number;
      records: CompactSpecialRecord[];
    }>(logicalId);
    return schemaVersion === 6
      ? expandSpecialRecords(records)
      : (records as unknown as PackedSpecialRecord[]);
  }

  async optionalPart<T>(key: string): Promise<T | undefined> {
    return this.reader.has(key) ? this.read<T>(key) : undefined;
  }

  async chainGraph(signal?: AbortSignal): Promise<ChainGraph> {
    // Downloads from before these parts work without them.
    const optional = <T>(key: string) =>
      this.optionalPart<T>(key).catch((error: unknown) => {
        console.warn(`Unable to read the ${key} of recipes`, error);
        return undefined;
      });
    const [part, chances, gains, recycling, voltages] = await Promise.all([
      this.read<ChainsPart>('chains'),
      optional<ChancesPart>(CHANCES_PART),
      optional<GainsPart>(GAINS_PART),
      optional<RecyclingPart>(RECYCLING_PART),
      optional<VoltagesPart>(VOLTAGES_PART),
    ]);
    signal?.throwIfAborted();
    return chainGraphOf(part, this.manifest, chances, gains, recycling, voltages);
  }

  async entry(
    id: string,
    report: (percent: number) => void,
    signal: AbortSignal,
  ): Promise<CatalogEntry | undefined> {
    const { goods } = await this.read<StartPart>('start');
    signal.throwIfAborted();
    report(65);
    const find = (wanted: string) => goods.find((good) => good.id === wanted);
    const materialize = (values: PackedGoods[], group?: PackedGroup) =>
      materializeCatalog(
        this.manifest,
        this.url,
        {
          datasetId: this.manifest.datasetId,
          goods: values,
          recipeTypes: [],
          oreDictionaries: group && group.kind !== 'itemGroup' ? [group] : [],
          ingredientGroups: group?.kind === 'itemGroup' ? [group] : [],
        },
        false,
      ).entries;
    if (!/^[if]:/.test(id)) {
      const shard = descriptorForStableId(
        this.manifest.ingredientGroupShards,
        'oreDictionaries',
        id,
      );
      const group = shard && (await this.groups(shard)).find((entry) => entry.id === id);
      if (!group) return undefined;
      const shown = group.itemIds.map(find).find((member) => member?.icon !== null);
      return materialize(shown ? [unpackStoredGood(this.description, shown)] : [], group).at(-1);
    }
    const good = find(id);
    if (!good) return undefined;
    const detail = (await this.details(id)).get(id);
    if (!detail) throw new Error(`No details of ${id}`);
    const [entry] = materialize([unpackStoredGood(this.description, good)]);
    return applyGoodsDetail(entry!, detail);
  }
}
