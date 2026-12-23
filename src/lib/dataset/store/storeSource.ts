import { ZSTDDecoder } from 'zstddec';
import {
  assembleCatalog,
  prepareCatalogEntries,
  unpackBootstrapGood,
} from '../../catalog/catalogBootstrap';
import { materializeCatalog } from '../../catalog/catalogMaterialization';
import type { PreparedCatalog } from '../../catalog/preparedCatalogCache';
import type { ChainGraph } from '../../finder/recipeChain';
import type { CatalogEntry } from '../../types';
import { fetchVerified } from '../datasetAssets';
import type {
  DatasetAsset,
  DatasetManifest,
  PackedCatalogMetadata,
  PackedGoods,
  PackedGoodsDetail,
  PackedRecipe,
  PackedSpecialRecord,
} from '../datasetSchema';
import type { DatasetSource, LoadReport, PackedGroup } from '../datasetSource';
import { CURRENT_DATASET_CACHE_VERSION } from '../datasetVersions';
import { applyGoodsDetail, completeGoodsDetails, descriptorForStableId } from '../entryShards';
import { expandRelations } from '../packedRelations';
import { expandSpecialRecords, type CompactSpecialRecord } from '../packedSpecial';
import { recordDatasetAssets } from '../storage';
import {
  findIcon,
  MOVING_PART,
  SHEET_PIXELS,
  sheetPath,
  STORE_VERSION,
  type CatalogOrder,
  type ChainsPart,
  type DetailsPart,
  type StartPart,
  type StorePart,
  type StoreVersion,
} from './storeFormat';
import { StoreReader } from './storeReader';

const decoder = new ZSTDDecoder();
let decoderReady: Promise<void> | undefined;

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

/** The place of an icon number on the sheets of a manifest. */
export function iconPlace(version: Pick<StoreVersion, 'sheets'>, icon: number) {
  const { sheet, index } = findIcon(version, icon);
  return { sheetId: `icons-${sheet.first}`, index };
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
    const iconSheets = description.sheets.map((sheet) => ({
      id: `icons-${sheet.first}`,
      url: sheetPath(sheet),
      bytes: sheet.bytes,
      sha256: sheet.sha256,
      encoding: 'identity' as const,
      columns: SHEET_PIXELS / description.iconSize,
    }));
    this.manifest = { ...description.manifest, iconSheets };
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
      ...iconSheets,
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
    );
    return value;
  }

  /** An icon is stored as its number. */
  private withIcon<T extends object>(value: T): T {
    const { icon } = value as { icon?: number | null };
    return { ...value, icon: typeof icon === 'number' ? iconPlace(this.description, icon) : null };
  }

  private unpackGood({ tooltipId: tooltip, ...good }: StoredRecord): PackedGoods {
    return unpackBootstrapGood(
      this.withIcon(good) as Parameters<typeof unpackBootstrapGood>[0],
      tooltip as string | null,
    );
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
    const metadata = start.metadata.map(
      ({ obsoleteRecipeRemaps: remaps, specialServiceIcons: icons, ...shard }) => ({
        ...shard,
        ...(remaps ? { obsoleteRecipeRemaps: Object.fromEntries(remaps as []) } : {}),
        ...(icons
          ? { specialServiceIcons: (icons as object[]).map((icon) => this.withIcon(icon)) }
          : {}),
      }),
    ) as unknown as PackedCatalogMetadata[];
    const catalog = assembleCatalog(
      this.manifest.datasetId,
      start.goods.map((good) => this.unpackGood(good)),
      metadata,
    );
    report(92, 'Preparing items');
    return prepareCatalogEntries(this.manifest, this.url, catalog, order);
  }

  async details(id: string): Promise<ReadonlyMap<string, PackedGoodsDetail>> {
    const key = await this.reader.detailsKey(id);
    let pending = this.detailParts.get(key);
    if (!pending) {
      pending = this.read<DetailsPart>(key).then(({ goods, goodsTooltips }) =>
        completeGoodsDetails(withLists(goods), goodsTooltips as never),
      );
      this.detailParts.set(key, pending);
      void pending.catch(() => this.detailParts.delete(key));
    }
    return pending;
  }

  async groups({
    logicalId,
  }: DatasetManifest['ingredientGroupShards'][number]): Promise<PackedGroup[]> {
    const { ingredientGroups } = await this.read<{ ingredientGroups: unknown[] }>(logicalId);
    return expandRelations(withLists<PackedGroup>(ingredientGroups));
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

  async chainGraph(signal?: AbortSignal): Promise<ChainGraph> {
    const { groups, shards } = await this.read<ChainsPart>('chains');
    signal?.throwIfAborted();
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
    return {
      groups: groups.map(({ id, members }) => [node(id), members.map(node)]),
      recipes: shards.flatMap((recipes, shard) =>
        recipes.map(({ inputs, outputs, tools }, record) => [
          shard,
          record,
          inputs.map(node),
          outputs.map(node),
          tools.map(node),
        ]),
      ) as ChainGraph['recipes'],
      shards: this.manifest.recipeShards.map(({ id }) => id),
      ids,
    };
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
      return materialize(shown ? [this.unpackGood(shown)] : [], group).at(-1);
    }
    const good = find(id);
    if (!good) return undefined;
    const detail = (await this.details(id)).get(id);
    if (!detail) throw new Error(`No details of ${id}`);
    const [entry] = materialize([this.unpackGood(good)]);
    return applyGoodsDetail(entry!, detail);
  }
}
