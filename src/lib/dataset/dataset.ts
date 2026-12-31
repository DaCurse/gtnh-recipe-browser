import {
  meteorOreMaterial,
  meteorProducesMaterial,
  specialGoodsForDirection,
  specialGroupMatchesItem,
} from '../special/specialMatching';
import { sharedPrefixIsPublished } from './datasetLayout';
import { ingredientGroupPreview } from '../catalog/catalogMaterialization';
import { matchesRecipeConstraints, type RecipeConstraints } from '../finder/recipeFinder';
import {
  catalogIndexes,
  prepareCatalog,
  type PreparedCatalogIndexes,
} from '../catalog/catalogPreparation';
import {
  cachePreparedCatalog,
  cachePreparedSearch,
  getPreparedCatalog,
  getPreparedSearch,
  preparedCatalogKey,
  type PreparedCatalog,
} from '../catalog/preparedCatalogCache';
import { fetchJsonNetworkFirst, storeVerified, yieldToBrowser } from './datasetAssets';
import { byPublishedOrder } from './store/recordOrder';
import { openDatasetSource, type DatasetSource } from './datasetSource';
import type {
  DatasetAsset,
  DatasetManifest,
  PackedGoodsDetail,
  PackedIngredientGroup,
  PackedOreDictionary,
  PackedRecipe,
  PackedRecipeType,
  PackedSpecialRecord,
  VersionsIndex,
} from './datasetSchema';
import { ingredientMatchesEntry } from '../items/oreDictionary';
import type { ChainReference } from '../finder/recipeChain';
import { applyGoodsDetail, descriptorForStableId } from './entryShards';
import { installOfflineAssets, missingBytes } from './offline';
import { noteOldData } from './renewal';
import { savedQuestFiles, withLinkedQuestFiles } from '../questbook/storedFiles';
import type { StoreVersion } from './store/storeFormat';
import { materializeRecipe } from '../recipes/recipeMaterialization';
import { familiarMaterialGroups, NeiHandlerRegistry } from '../recipes/neiHandlerRegistry';
import { applyFrontendPresentation } from '../recipes/recipeFrontendPresentation';
import {
  machineCanProcessVoltage,
  machineCapabilitiesByCrafter,
  recipeTypeIconId,
  propagateOreMachineCapabilities,
} from '../recipes/recipePresentation';
import { mapProgressively } from '../progressive';
import { buildCatalogSearchDocuments, type CatalogSearchDocument } from '../search/catalogSearch';
import {
  activateDataset,
  assetsWithoutDataset,
  cacheMetadata,
  getCachedMetadata,
  cachedAssetSizes,
  getDataset,
  listDatasets,
  keepRuntimeCache,
  manifestCacheKey,
  migrateObsoleteDatasetStates,
  needsCleanup,
  removeUnusedData,
  saveDataset,
} from './storage';
import type {
  CatalogBrowseEntry,
  CatalogEntry,
  DatasetState,
  DatasetVersion,
  OfflineInstallProgress,
  Recipe,
  RecipeView,
} from '../types';
import { lootBagPayload, plainLootBag } from '../special/lootBags';
import { mobInfoId, type SpecialRecord, type SpecialViewType } from '../special/specialData';
import { parseMinecraftCodes } from '../ui/minecraftText';
import {
  isLegacyDatasetState,
  isOutdatedDatasetState,
  latestVersion,
  preferredDatasetId,
  startupDatasetSelection,
  replacementDatasetActive,
  replacementFor,
  UnpublishedVersionError,
} from './datasetVersions';

function specialRecordGoodsIds(
  record: Pick<SpecialRecord, 'goodsIds' | 'productionGoodsIds' | 'usageGoodsIds' | 'payload'>,
): string[] {
  const result = new Set<string>([
    ...(record.goodsIds ?? []),
    ...(record.productionGoodsIds ?? []),
    ...(record.usageGoodsIds ?? []),
  ]);
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (value === null || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const normalizedKey = key.toLowerCase();
      if (normalizedKey.endsWith('goodsid') && typeof child === 'string') result.add(child);
      if (normalizedKey.endsWith('goodsids') && Array.isArray(child)) {
        child
          .filter((candidate): candidate is string => typeof candidate === 'string')
          .forEach((candidate) => result.add(candidate));
      }
      visit(child);
    }
  };
  visit(record.payload);
  return [...result].sort();
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

function uniqueAssetBytes(assets: readonly DatasetAsset[], hashes?: ReadonlySet<string>): number {
  const bytes = new Map<string, number>();
  for (const asset of assets) {
    if (hashes && !hashes.has(asset.sha256)) continue;
    const previous = bytes.get(asset.sha256);
    if (previous !== undefined && previous !== asset.bytes) {
      throw new Error(`Conflicting asset sizes share hash ${asset.sha256}`);
    }
    bytes.set(asset.sha256, asset.bytes);
  }
  return [...bytes.values()].reduce((total, value) => total + value, 0);
}

function uniqueAssetHashes(assets: readonly DatasetAsset[]): Set<string> {
  return new Set(assets.map((asset) => asset.sha256));
}

function abortError(): DOMException {
  return new DOMException('Operation was cancelled', 'AbortError');
}

async function withAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) throw abortError();
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(abortError());
    signal.addEventListener('abort', abort, { once: true });
    void promise.then(
      (value) => {
        signal.removeEventListener('abort', abort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', abort);
        reject(error);
      },
    );
  });
}

export interface DatasetLoadProgress {
  percent: number;
  stage: string;
  gtnhVersion?: string;
  totals?: DatasetManifest['totals'];
}

export interface RecipeLoadProgress {
  loadedShards: number;
  totalShards: number;
  batch: Recipe[];
}

const versionsUrl = () => new URL('./versions-v8.json', document.baseURI).href;

/** Saves something that browsing works without. A full or blocked storage only costs a warning. */
async function ifStorable(what: string, save: () => Promise<void>): Promise<boolean> {
  try {
    await save();
    return true;
  } catch (error) {
    console.warn(`Unable to save the ${what} on this device`, error);
    return false;
  }
}

async function savedVersionsIndex(): Promise<{ value: VersionsIndex; url: string } | null> {
  return getCachedMetadata<VersionsIndex>(`versions:${versionsUrl()}`);
}

async function loadVersionsIndex(
  cachedWaitMs?: number,
): Promise<{ value: VersionsIndex; url: string }> {
  const url = versionsUrl();
  return fetchJsonNetworkFirst<VersionsIndex>(url, `versions:${url}`, cachedWaitMs);
}

type RecipeShardDescriptor = DatasetManifest['recipeShards'][number];
type SpecialShardDescriptor = DatasetManifest['specialDataShards'][number];

const offlineAssetLoads = new Map<string, Promise<readonly DatasetAsset[]>>();

const CROP_SEED = 'i:cropsnh:genericSeed:';

/** Recipes that one tab lists: those of its recipe types, up to a voltage tier. */
interface RecipeList {
  /** The recipes' tab key (`recipeTabKey`). */
  key: string;
  typeIds: readonly string[];
  /** Highest voltage tier by recipe type. No entry means no limit. */
  limits?: ReadonlyMap<string, number | null | undefined>;
}

export interface MachineList extends RecipeList {
  iconId?: string;
  count: number;
}

export class DatasetRepository {
  readonly entries: CatalogEntry[];
  readonly browseEntries: CatalogBrowseEntry[];
  get catalogEntriesById(): ReadonlyMap<string, CatalogEntry> {
    return this.entriesById;
  }
  readonly browseEntriesById: ReadonlyMap<string, CatalogBrowseEntry>;
  private readonly searchDocumentsPromises = new Map<boolean, Promise<CatalogSearchDocument[]>>();
  private readonly runtimeCacheKey: string;
  private preparedCatalog?: PreparedCatalog;
  /** Whether startup reused the prepared catalog cache instead of rebuilding it from pages. */
  private restoredPreparedCatalog = false;

  /** Search text is loaded and normalized only once a search is requested. */
  loadSearchDocuments(includeOreDictionary = false): Promise<CatalogSearchDocument[]> {
    const existing = this.searchDocumentsPromises.get(includeOreDictionary);
    if (existing) return existing;
    const cacheKey = `${this.runtimeCacheKey}:search-syntax-v6:${includeOreDictionary ? 'ore' : 'base'}`;
    const pending = (async () => {
      const cached = await getPreparedSearch(this.datasetId, cacheKey, this.browseEntries.length);
      if (cached) {
        return cached;
      }
      await yieldToBrowser();
      const oreDictionaryIds = new Map<string, string[]>();
      if (includeOreDictionary) {
        await mapProgressively(this.manifest.ingredientGroupShards, 3, async (descriptor) => {
          for (const group of await this.groupShard(descriptor)) {
            if (!group.id.startsWith('o:')) continue;
            for (const itemId of group.itemIds) {
              const names = oreDictionaryIds.get(itemId);
              if (names) names.push(group.id);
              else oreDictionaryIds.set(itemId, [group.id]);
            }
          }
        });
      }
      const documents: CatalogSearchDocument[] = [];
      for (let start = 0; start < this.browseEntries.length; start += 500) {
        documents.push(
          ...buildCatalogSearchDocuments(
            this.browseEntries.slice(start, start + 500),
            this.entries,
            this.entriesById,
            oreDictionaryIds,
          ),
        );
        await yieldToBrowser();
      }
      void cachePreparedSearch(this.datasetId, cacheKey, documents).catch((error: unknown) =>
        console.warn('Unable to cache prepared search', error),
      );
      return documents;
    })();
    this.searchDocumentsPromises.set(includeOreDictionary, pending);
    void pending.catch(() => this.searchDocumentsPromises.delete(includeOreDictionary));
    return pending;
  }
  readonly datasetId: string;
  readonly gtnhVersion: string;
  readonly revision: string;
  /** NEI special tabs supplied by the canonical pack. */
  readonly specialViewTypes: readonly SpecialViewType[];
  /** NEI's handler registry; empty (legacy tab order) for older datasets. */
  readonly neiRegistry: NeiHandlerRegistry;
  /** Service icons are deliberately not searchable catalog goods. */
  readonly specialServiceIcons: ReadonlyArray<{
    id: string;
    label: string;
    goodsId?: string;
    searchable: false;
    icon: CatalogEntry['icon'] | null;
  }>;
  private readonly manifest: DatasetManifest;
  private readonly goodsIds: Set<string>;
  private readonly types: Map<string, PackedRecipeType>;
  private readonly additionalMachineCapabilities: Map<
    string,
    import('../types').MachineRecipeCapability[]
  >;
  private readonly ingredientGroups: Map<string, PackedOreDictionary | PackedIngredientGroup>;
  private readonly entriesById: Map<string, CatalogEntry>;
  private readonly goodsDetails = new Map<string, PackedGoodsDetail>();
  private readonly hydratedGroups = new Set<string>();
  private readonly groupShards = new Map<
    string,
    Promise<Array<PackedOreDictionary | PackedIngredientGroup>>
  >();
  private readonly shards = new Map<string, Promise<PackedRecipe[]>>();
  private readonly specialShards = new Map<string, Promise<PackedSpecialRecord[]>>();
  private fortuneBags?: Promise<ReadonlyMap<string, string>>;
  private get assets(): readonly DatasetAsset[] {
    return this.source.assets;
  }

  private get manifestUrl(): string {
    return this.source.url;
  }

  /** What a worker needs to read this dataset itself. */
  get location(): { description: StoreVersion; url: string; datasetId: string } {
    const { description, url } = this.source;
    return { description, url, datasetId: this.datasetId };
  }

  get restoredFromPreparedCache(): boolean {
    return this.restoredPreparedCatalog;
  }

  get displayName(): string {
    return this.manifest.displayName;
  }

  get offlineBytes(): number {
    return uniqueAssetBytes(this.assets);
  }

  /** Physical bytes this dataset would add to the existing browser cache. */
  async uncachedOfflineBytes(): Promise<number> {
    return missingBytes(this.assets, await cachedAssetSizes());
  }

  private constructor(
    private readonly source: DatasetSource,
    runtimeCacheKey: string,
    prepared: PreparedCatalog,
    indexes: PreparedCatalogIndexes,
  ) {
    const { manifest } = source;
    this.manifest = manifest;
    this.datasetId = manifest.datasetId;
    this.gtnhVersion = manifest.gtnhVersion;
    this.revision = manifest.revision;
    this.runtimeCacheKey = runtimeCacheKey;
    const resolved = prepared.resolved;
    this.entries = resolved.entries;
    this.goodsIds = indexes.goodsIds;
    this.types = resolved.recipeTypes;
    this.additionalMachineCapabilities = machineCapabilitiesByCrafter(
      [...this.types.values()].map((type) => ({
        ...type,
        singleblocks: [],
        multiblocks: [],
        defaultCrafter: null,
      })),
    );
    this.ingredientGroups = resolved.ingredientGroups;
    this.entriesById = indexes.entriesById;
    this.browseEntries = indexes.browseEntries;
    this.browseEntriesById = indexes.browseById;
    this.neiRegistry = new NeiHandlerRegistry(prepared.neiHandlers, prepared.neiSettings);
    this.specialViewTypes = (prepared.specialViewTypes ?? []).map((viewType, order) => ({
      ...viewType,
      order,
    }));
    const entriesById = this.entriesById;
    this.specialServiceIcons = (prepared.specialServiceIcons ?? []).map((icon) => ({
      ...icon,
      icon: icon.goodsId ? (entriesById.get(icon.goodsId)?.icon ?? null) : null,
    }));
    const serviceIconIds = new Set(this.specialServiceIcons.map((icon) => icon.id));
    for (const icon of this.specialServiceIcons) {
      if (icon.goodsId && !entriesById.has(icon.goodsId)) {
        throw new Error(`Special service icon ${icon.id} references unknown goods ${icon.goodsId}`);
      }
    }
    for (const viewType of this.specialViewTypes) {
      if (!viewType.serviceIconId || !serviceIconIds.has(viewType.serviceIconId)) {
        throw new Error(
          `Special view ${viewType.id} references unknown service icon ${viewType.serviceIconId}`,
        );
      }
    }
  }

  /**
   * What the current list opens for this visit: a new release, new data of the stored version,
   * or what is open already. Captures startup intent before activation, then waits for the list.
   */
  static async startupRollout(
    requested?: string,
  ): Promise<(DatasetVersion & { rolloutEpoch?: number }) | undefined> {
    const installed = await listDatasets();
    const { value: index } = await loadVersionsIndex();
    const applied = await getCachedMetadata<number>('dataset-rollout-epoch');
    const selection = startupDatasetSelection(index, installed, requested, applied?.value);
    const version = index.versions.find((candidate) => candidate.datasetId === selection.datasetId);
    return version && { ...version, rolloutEpoch: selection.rolloutEpoch };
  }

  static async availableVersions(): Promise<DatasetVersion[]> {
    return (await loadVersionsIndex(150)).value.versions;
  }

  static async load(
    datasetId?: string,
    onProgress?: (progress: DatasetLoadProgress) => void,
    startup = false,
  ): Promise<DatasetRepository> {
    try {
      return await DatasetRepository.loadSelected(datasetId, onProgress, startup);
    } catch (error) {
      if (!startup || error instanceof UnpublishedVersionError) throw error;
      const installed = await listDatasets();
      const active = installed.find((state) => state.active && !isLegacyDatasetState(state));
      const index = await savedVersionsIndex();
      const epoch = await getCachedMetadata<number>('dataset-rollout-epoch');
      const selection =
        index && startupDatasetSelection(index.value, installed, datasetId, epoch?.value);
      if (!active || !index || !selection || selection.datasetId === active.datasetId) throw error;
      const { versions, rollout } = index.value;
      const automatic =
        (selection.rolloutEpoch && selection.datasetId === rollout?.targetDatasetId) ||
        selection.datasetId === replacementFor(versions, active)?.datasetId;
      if (!automatic) throw error;
      // Keep the usable saved data when a rollout or new data is unavailable. Retry next startup.
      return DatasetRepository.loadSelected(active.datasetId, onProgress, false, true);
    }
  }

  /** Read another version's entry without installing or activating its catalogue. */
  static async comparisonEntry(
    datasetId: string,
    id: string,
    active: DatasetRepository,
    report: (percent: number) => void,
    signal: AbortSignal,
  ): Promise<CatalogEntry | undefined> {
    if (datasetId === active.datasetId) return active.entryFor(id, signal);
    const { value: index, url: indexUrl } = await withAbort(loadVersionsIndex(150), signal);
    const version = index.versions.find((candidate) => candidate.datasetId === datasetId);
    if (!version) throw new Error('Comparison dataset is unavailable');
    report(8);
    const source = await withAbort(
      DatasetRepository.openSource(new URL(version.packManifestUrl, indexUrl).href, datasetId),
      signal,
    );
    report(15);
    return withAbort(source.entry(id, report, signal), signal);
  }

  /** Everything that offline use of a version needs. */
  static async offlineAssets(version: DatasetVersion): Promise<readonly DatasetAsset[]> {
    const { url: indexUrl } = await loadVersionsIndex(0);
    const url = new URL(version.packManifestUrl, indexUrl).href;
    let pending = offlineAssetLoads.get(url);
    if (!pending) {
      pending = (async () => {
        const source = await DatasetRepository.openSource(url, version.datasetId);
        return source.assets;
      })();
      offlineAssetLoads.set(url, pending);
      pending.catch(() => offlineAssetLoads.delete(url));
    }
    return pending;
  }

  /** Deletes prepared copies of other versions, and files that nothing uses anymore. */
  async removeLeftovers(versions: readonly DatasetVersion[]): Promise<void> {
    await keepRuntimeCache(this.datasetId, this.runtimeCacheKey);
    const { url: indexUrl } = await loadVersionsIndex(0);
    const urls = versions.map((version) => new URL(version.packManifestUrl, indexUrl).href);
    const quests = await savedQuestFiles();
    const published = [...urls, ...quests].join(' ');
    if (!(await needsCleanup(published, urls))) return;
    const kept = await withLinkedQuestFiles(quests);
    for (const { sha256 } of this.assets) kept.add(sha256);
    let unused = await assetsWithoutDataset(kept);
    if (unused.length) {
      // A download in progress isn't on record yet, so everything published stays.
      const assets = await Promise.all(versions.map(DatasetRepository.offlineAssets));
      const used = new Set(assets.flat().map(({ sha256 }) => sha256));
      unused = unused.filter((hash) => !used.has(hash));
    }
    await removeUnusedData(published, urls, unused);
  }

  private static async openSource(url: string, datasetId: string): Promise<DatasetSource> {
    const description = await fetchJsonNetworkFirst<StoreVersion>(url, manifestCacheKey(url), 0);
    return openDatasetSource(description.value, description.url, datasetId);
  }

  private static async loadSelected(
    datasetId?: string,
    onProgress?: (progress: DatasetLoadProgress) => void,
    startup = false,
    /** Open exactly the given stored dataset, even if there is newer data. */
    exact = false,
  ): Promise<DatasetRepository> {
    const progressContext: Pick<DatasetLoadProgress, 'gtnhVersion' | 'totals'> = {};
    let lastPercent = 0;
    const report = (percent: number, stage: string) => {
      lastPercent = Math.max(lastPercent, Math.min(100, percent));
      onProgress?.({
        percent: lastPercent,
        stage,
        ...progressContext,
      });
    };
    report(3, 'Checking for updates');
    let versionsResult = await loadVersionsIndex(150);
    const installed = await listDatasets();
    // A link can name a version or revision published after the cached index.
    if (
      datasetId &&
      !installed.some((state) => state.datasetId === datasetId) &&
      !versionsResult.value.versions.some((version) =>
        [version.datasetId, version.gtnhVersion].includes(datasetId),
      )
    )
      versionsResult = await loadVersionsIndex();
    const versions = versionsResult.value;
    await ifStorable('note of old data', () => noteOldData(installed, versions.versions));
    const applied = startup ? await getCachedMetadata<number>('dataset-rollout-epoch') : null;
    const selection = startup
      ? startupDatasetSelection(versions, installed, datasetId, applied?.value)
      : {
          datasetId: exact
            ? datasetId
            : preferredDatasetId(versions.versions, installed, datasetId),
          // An explicit manager choice takes precedence over a pending automatic switch.
          rolloutEpoch: exact
            ? undefined
            : startupDatasetSelection(versions, installed, datasetId, applied?.value).rolloutEpoch,
        };
    const selectedId = selection.datasetId;
    const published = versions.versions.find((version) => version.datasetId === selectedId);
    const installedSelection = installed.find(
      (dataset) =>
        dataset.datasetId === selectedId &&
        !isLegacyDatasetState(dataset) &&
        !dataset.datasetId.includes('-v6-'),
    );
    const selected =
      published ??
      (installedSelection && {
        datasetId: installedSelection.datasetId,
        gtnhVersion: installedSelection.gtnhVersion,
        revision: installedSelection.revision,
        packManifestUrl: installedSelection.manifestUrl,
      });
    if (!selected) {
      const latest = latestVersion(versions.versions);
      if (datasetId && latest) throw new UnpublishedVersionError(datasetId, latest);
      throw new Error('No published GTNH datasets are available');
    }
    progressContext.gtnhVersion = selected.gtnhVersion;
    report(5, 'Opening this version');
    const manifestUrl = new URL(selected.packManifestUrl, versionsResult.url).href;
    report(8, 'Opening this version');
    const source = await DatasetRepository.openSource(manifestUrl, selected.datasetId);
    const { manifest } = source;
    progressContext.totals = manifest.totals;
    const obsoleteStates = installed.filter(
      (state) =>
        state.gtnhVersion === manifest.gtnhVersion && isOutdatedDatasetState(state, [manifest]),
    );
    report(12, 'Opening saved items');
    const cacheKey = preparedCatalogKey(source);
    let prepared = await getPreparedCatalog(manifest.datasetId, cacheKey);
    const wasCached = Boolean(prepared);
    let needsCache = !prepared;
    if (!prepared) prepared = await prepareCatalog(source, report);
    report(94, 'Preparing items');
    let repository: DatasetRepository;
    const create = async (data: PreparedCatalog) =>
      new DatasetRepository(source, cacheKey, data, await catalogIndexes(data));
    try {
      repository = await create(prepared);
    } catch (error) {
      if (!wasCached) throw error;
      // A damaged prepared cache is disposable; immutable source pages remain verified.
      prepared = await prepareCatalog(source, report);
      needsCache = true;
      repository = await create(prepared);
    }
    repository.restoredPreparedCatalog = !needsCache;
    if (needsCache)
      repository.preparedCatalog = {
        ...prepared,
        resolved: {
          entries: repository.entries,
          recipeTypes: repository.types,
          ingredientGroups: repository.ingredientGroups,
        },
      };
    const previous = await getDataset(manifest.datasetId).catch(() => null);
    const manifestAssetHashes = new Set(repository.assets.map((asset) => asset.sha256));
    const assetHashes = new Set(
      (previous?.assetHashes ?? []).filter((hash) => manifestAssetHashes.has(hash)),
    );
    const cachedSizes = await cachedAssetSizes();
    for (const asset of repository.assets) {
      if (cachedSizes.get(asset.sha256) === asset.bytes) assetHashes.add(asset.sha256);
    }
    const allAssets = repository.assets;
    const { catalogHashes } = source;
    const storedBytes = uniqueAssetBytes(allAssets, assetHashes);
    const complete = [...uniqueAssetHashes(allAssets)].every((hash) => assetHashes.has(hash));
    await ifStorable('version', async () => {
      await saveDataset({
        datasetId: manifest.datasetId,
        gtnhVersion: manifest.gtnhVersion,
        revision: manifest.revision,
        displayName: manifest.displayName,
        manifestUrl: source.url,
        cacheVersion: source.cacheVersion,
        status: complete
          ? 'complete'
          : allAssets.some(
                (asset) => !catalogHashes.has(asset.sha256) && assetHashes.has(asset.sha256),
              )
            ? 'partial'
            : 'catalog',
        storedBytes,
        totalBytes: repository.offlineBytes,
        active: replacementDatasetActive(previous ?? undefined, obsoleteStates, installed),
        assetHashes: [...assetHashes],
        updatedAt: Date.now(),
      });
      // Only a saved replacement may take the place of old data.
      if (obsoleteStates.length > 0) {
        report(97, 'Updating saved data');
        await migrateObsoleteDatasetStates(manifest.datasetId, obsoleteStates);
      }
    });
    repository.pendingRolloutEpoch = selection.rolloutEpoch;
    report(100, 'Ready');
    return repository;
  }

  static loadLatest(
    onProgress?: (progress: DatasetLoadProgress) => void,
  ): Promise<DatasetRepository> {
    return DatasetRepository.load(undefined, onProgress);
  }

  private pendingRolloutEpoch?: number;

  async activate(): Promise<void> {
    const saved = await ifStorable('choice of version', () => activateDataset(this.datasetId));
    // Without a record there is nothing to prepare for, and the next visit starts like this one.
    if (!saved) {
      this.preparedCatalog = undefined;
      this.pendingRolloutEpoch = undefined;
      return;
    }
    // Only the open version keeps a prepared copy. It takes more space than the download itself.
    if (this.preparedCatalog) {
      void cachePreparedCatalog(this.datasetId, this.runtimeCacheKey, this.preparedCatalog).catch(
        (error: unknown) => console.warn('Unable to cache prepared items', error),
      );
      this.preparedCatalog = undefined;
    }
    if (this.pendingRolloutEpoch !== undefined) {
      await this.acknowledgeRollout(this.pendingRolloutEpoch);
      this.pendingRolloutEpoch = undefined;
    }
  }

  /** Acknowledge only after this verified repository is successfully active. */
  async acknowledgeRollout(epoch: number): Promise<void> {
    const applied = await getCachedMetadata<number>('dataset-rollout-epoch');
    if ((applied?.value ?? 0) < epoch) {
      await cacheMetadata('dataset-rollout-epoch', this.manifestUrl, epoch);
    }
  }

  private groupShard(
    descriptor: NonNullable<DatasetManifest['ingredientGroupShards']>[number],
  ): Promise<Array<PackedOreDictionary | PackedIngredientGroup>> {
    let pending = this.groupShards.get(descriptor.id);
    if (pending) return pending;
    pending = this.source.groups(descriptor);
    this.groupShards.set(descriptor.id, pending);
    void pending.catch(() => this.groupShards.delete(descriptor.id));
    return pending;
  }

  loadedTooltipEntry(id: string): CatalogEntry | undefined {
    if (this.goodsDetails.has(id) || this.hydratedGroups.has(id)) return this.entriesById.get(id);
    return undefined;
  }

  /** Resolve the requested entry from its shared detail partition. */
  async entryFor(id: string, signal?: AbortSignal): Promise<CatalogEntry | undefined> {
    let entry = await this.loadEntry(id, signal);
    if (!entry) return undefined;
    const plainBag = plainLootBag(id);
    if (plainBag && !entry.specialUsageCounts?.['loot-bag']) {
      const pages = (await this.loadEntry(plainBag, signal))?.specialUsageCounts?.['loot-bag'];
      if (pages) {
        entry = {
          ...this.entriesById.get(id)!,
          specialUsageCounts: { ...entry.specialUsageCounts, 'loot-bag': pages },
          specialUsageCount: (entry.specialUsageCount ?? 0) + pages,
        };
        this.entriesById.set(id, entry);
      }
    }
    let additional = this.additionalMachineCapabilities.get(id);
    if (!additional && entry.members) {
      const members = new Map(
        entry.members.flatMap((member) => {
          const capabilities = this.additionalMachineCapabilities.get(member);
          return capabilities ? [[member, capabilities] as const] : [];
        }),
      );
      additional =
        propagateOreMachineCapabilities(members, [{ id, itemIds: entry.members }]).get(id) ?? [];
      this.additionalMachineCapabilities.set(id, additional);
    }
    if (!additional?.length) return entry;
    const capabilities = new Map(
      (entry.machineCapabilities ?? []).map((value) => [value.recipeTypeId, value]),
    );
    for (const value of additional) capabilities.set(value.recipeTypeId, value);
    const updated = { ...entry, machineCapabilities: [...capabilities.values()] };
    this.entriesById.set(id, updated);
    return updated;
  }

  private async loadEntry(id: string, signal?: AbortSignal): Promise<CatalogEntry | undefined> {
    if (signal?.aborted) throw new DOMException('Operation was cancelled', 'AbortError');
    const entry = this.entriesById.get(id);
    if (!entry) return undefined;
    if (this.goodsIds.has(id)) {
      if (!this.goodsDetails.has(id)) {
        const details = await withAbort(this.source.details(id), signal);
        if (this.goodsDetails.has(id)) return this.entriesById.get(id);
        const detail = details.get(id);
        if (!detail) throw new Error(`Missing details of ${id}`);
        this.goodsDetails.set(detail.id, detail);
        const target = entry;
        this.entriesById.set(detail.id, applyGoodsDetail(target, detail));
      }
      return this.entriesById.get(id);
    }
    const stub = this.ingredientGroups.get(id);
    if (!stub) return undefined;
    if (!this.hydratedGroups.has(id)) {
      const descriptor = descriptorForStableId(
        this.manifest.ingredientGroupShards ?? [],
        'oreDictionaries',
        id,
      );
      if (!descriptor) throw new Error(`No ingredient-group partition contains ${id}`);
      const groups = await withAbort(this.groupShard(descriptor), signal);
      if (this.hydratedGroups.has(id)) return this.entriesById.get(id);
      for (const group of groups) {
        this.ingredientGroups.set(group.id, group);
        this.hydratedGroups.add(group.id);
        const target = this.entriesById.get(group.id);
        if (!target)
          throw new Error(`${descriptor.id}: group references unknown entry ${group.id}`);
        this.entriesById.set(group.id, {
          ...target,
          ...ingredientGroupPreview(group.itemIds, this.entriesById),
          productionShards: group.productionShards ?? [],
          usageShards: group.usageShards ?? [],
          productionCount: group.productionCount,
          usageCount: group.usageCount,
          specialProductionShards: group.specialProductionShards ?? [],
          specialUsageShards: group.specialUsageShards ?? [],
          specialProductionLookupIds: group.specialProductionLookupIds ?? [],
          specialUsageLookupIds: group.specialUsageLookupIds ?? [],
          specialProductionCounts: group.specialProductionCounts,
          specialUsageCounts: group.specialUsageCounts,
          specialProductionCount: group.specialProductionCount ?? 0,
          specialUsageCount: group.specialUsageCount ?? 0,
          machineCapabilities: group.machineCapabilities,
        });
      }
    }
    return this.entriesById.get(id);
  }

  async installOffline(
    onProgress?: (progress: OfflineInstallProgress) => void,
    signal?: AbortSignal,
    /** Hashes of what to download before the rest. */
    first: ReadonlySet<string> = new Set(),
  ): Promise<DatasetState> {
    const current = await getDataset(this.datasetId);
    const assets = this.assets;
    const totalBytes = uniqueAssetBytes(assets);
    const { catalogHashes } = this.source;
    const completed = new Set<string>();
    const cachedSizes = await cachedAssetSizes();
    for (const asset of assets) {
      if (cachedSizes.get(asset.sha256) === asset.bytes) {
        completed.add(asset.sha256);
      }
    }
    const persist = async (hashes: ReadonlySet<string>, complete: boolean) => {
      const storedBytes = complete ? totalBytes : uniqueAssetBytes(assets, hashes);
      await saveDataset({
        datasetId: this.datasetId,
        gtnhVersion: this.gtnhVersion,
        revision: this.revision,
        displayName: this.displayName,
        manifestUrl: this.manifestUrl,
        cacheVersion: this.source.cacheVersion,
        status: complete
          ? 'complete'
          : assets.some((asset) => !catalogHashes.has(asset.sha256) && hashes.has(asset.sha256))
            ? 'partial'
            : 'catalog',
        storedBytes,
        totalBytes,
        active: current?.active ?? false,
        assetHashes: [...hashes],
        updatedAt: Date.now(),
      });
    };
    await installOfflineAssets({
      assets: [
        ...assets.filter((asset) => first.has(asset.sha256)),
        ...assets.filter((asset) => !first.has(asset.sha256)),
      ],
      completedHashes: completed,
      concurrency: 16,
      attempts: 3,
      signal,
      load: async (asset, progress, assetSignal) => {
        await storeVerified(asset, this.manifestUrl, ({ loaded }) => progress(loaded), assetSignal);
      },
      persist,
      onProgress,
    });
    return (await getDataset(this.datasetId))!;
  }

  private validateRecipeRecords(
    descriptor: RecipeShardDescriptor,
    recipes: PackedRecipe[],
  ): PackedRecipe[] {
    if (!Array.isArray(recipes) || recipes.length !== descriptor.recipeCount) {
      throw new Error(`${descriptor.id}: recipe count mismatch`);
    }
    if (
      !sharedPrefixIsPublished(
        this.manifest,
        'recipeTypes',
        descriptor.recipeTypeId,
        descriptor.prefix,
      )
    ) {
      throw new Error(`${descriptor.id}: recipe shard prefix is not in the published layout`);
    }
    if (!this.types.has(descriptor.recipeTypeId)) {
      throw new Error(`${descriptor.id}: recipe shard references an unknown recipe type`);
    }
    let previousId: string | undefined;
    for (const recipe of recipes) {
      if (
        !recipe ||
        typeof recipe.id !== 'string' ||
        recipe.recipeTypeId !== descriptor.recipeTypeId
      ) {
        throw new Error(`${descriptor.id}: recipe has an invalid or mismatched identity`);
      }
      if (previousId !== undefined && byPublishedOrder(recipe.id, previousId) < 0) {
        throw new Error(`${descriptor.id}: recipes are not sorted`);
      }
      previousId = recipe.id;
    }
    return recipes;
  }

  private loadShard(id: string): Promise<PackedRecipe[]> {
    let pending = this.shards.get(id);
    if (pending) return pending;
    const descriptor = this.manifest.recipeShards.find((shard) => shard.id === id);
    if (!descriptor) throw new Error(`Unknown recipe shard ${id}`);
    pending = this.source
      .recipes(descriptor)
      .then((recipes) => this.validateRecipeRecords(descriptor, recipes));
    this.shards.set(id, pending);
    void pending.catch(() => this.shards.delete(id));
    return pending;
  }

  private validateSpecialRecords(
    descriptor: SpecialShardDescriptor,
    records: PackedSpecialRecord[],
  ): PackedSpecialRecord[] {
    if (
      !sharedPrefixIsPublished(
        this.manifest,
        'specialViews',
        descriptor.specialViewTypeId,
        descriptor.prefix,
      )
    ) {
      throw new Error(`${descriptor.id}: special-data prefix is not in the published layout`);
    }
    if (!Array.isArray(records) || records.length !== descriptor.recordCount) {
      throw new Error(`${descriptor.id}: special-data record count mismatch`);
    }
    const serviceIconIds = new Set(this.specialServiceIcons.map((icon) => icon.id));
    let previousId: string | undefined;
    for (const record of records) {
      if (
        !record ||
        typeof record.id !== 'string' ||
        typeof record.category !== 'string' ||
        typeof record.title !== 'string' ||
        typeof record.searchText !== 'string' ||
        !isStringArray(record.goodsIds) ||
        (record.productionGoodsIds !== undefined && !isStringArray(record.productionGoodsIds)) ||
        (record.usageGoodsIds !== undefined && !isStringArray(record.usageGoodsIds)) ||
        typeof record.recipesLookupId !== 'string' ||
        typeof record.usagesLookupId !== 'string' ||
        typeof record.serviceIconId !== 'string' ||
        record.payload === null ||
        typeof record.payload !== 'object' ||
        Array.isArray(record.payload)
      ) {
        throw new Error(`${descriptor.id}: invalid special record`);
      }
      if (record.category !== descriptor.specialViewTypeId) {
        throw new Error(`${descriptor.id}: record ${record.id} has the wrong special category`);
      }
      if (previousId !== undefined && byPublishedOrder(record.id, previousId) < 0) {
        throw new Error(`${descriptor.id}: special records are not sorted`);
      }
      previousId = record.id;
      if (!serviceIconIds.has(record.serviceIconId)) {
        throw new Error(
          `${descriptor.id}: record ${record.id} references unknown service icon ${record.serviceIconId}`,
        );
      }
      if (record.recipesLookupId.length === 0 || record.usagesLookupId.length === 0) {
        throw new Error(`${descriptor.id}: record ${record.id} has an empty lookup ID`);
      }
      for (const goodsId of specialRecordGoodsIds(record)) {
        if (!this.goodsIds.has(goodsId) && !this.ingredientGroups.has(goodsId)) {
          throw new Error(
            `${descriptor.id}: record ${record.id} references unknown goods ${goodsId}`,
          );
        }
      }
    }
    return records;
  }

  private loadSpecialShardById(id: string): Promise<PackedSpecialRecord[]> {
    let pending = this.specialShards.get(id);
    if (pending) return pending;
    const descriptor = this.manifest.specialDataShards.find((shard) => shard.id === id);
    if (!descriptor) throw new Error(`Unknown special-data shard ${id}`);
    pending = this.source
      .special(descriptor)
      .then((records) => this.validateSpecialRecords(descriptor, records));
    this.specialShards.set(id, pending);
    void pending.catch(() => this.specialShards.delete(id));
    return pending;
  }

  private specialRecordIds(entryId: string, view: RecipeView): Set<string> | null {
    const detail = this.goodsDetails.get(entryId);
    const group = this.ingredientGroups.get(entryId);
    const ids =
      view === 'recipes'
        ? (detail?.specialProductionMatchIds ?? group?.specialProductionMatchIds)
        : (detail?.specialUsageMatchIds ?? group?.specialUsageMatchIds);
    if (!ids) return null;
    const matches = new Set(ids);
    // Counts project explicit group references onto their registered members.
    // Use the same aliases here when filtering records from those shards.
    const item = this.entriesById.get(entryId);
    if (item)
      for (const id of detail?.oreDictionaryIds ?? []) {
        if (specialGroupMatchesItem(id, item)) matches.add(id);
      }
    return matches;
  }

  private specialShardIdsForViewType(viewType: string): string[] {
    return this.manifest.specialDataShards
      .filter((descriptor) => descriptor.specialViewTypeId === viewType)
      .sort(
        (left, right) =>
          left.specialViewTypeOrder - right.specialViewTypeOrder ||
          left.part - right.part ||
          left.id.localeCompare(right.id),
      )
      .map((descriptor) => descriptor.id);
  }

  private materializeSpecialRecord(
    record: PackedSpecialRecord,
    view: RecipeView,
    order: number,
  ): SpecialRecord {
    return {
      ...record,
      category: record.category,
      title: record.title,
      searchText: record.searchText,
      lookupId: view === 'recipes' ? record.recipesLookupId : record.usagesLookupId,
      recipesLookupId: record.recipesLookupId,
      usagesLookupId: record.usagesLookupId,
      goodsIds: record.goodsIds,
      productionGoodsIds: record.productionGoodsIds ?? record.goodsIds,
      usageGoodsIds: record.usageGoodsIds ?? record.goodsIds,
      serviceIconId: record.serviceIconId,
      payload: record.payload as SpecialRecord['payload'],
      order,
    };
  }

  /** Tells each loot bag its stack with Fortune III, the one with a recipe if there are several. */
  private async addFortuneBags(records: SpecialRecord[]): Promise<void> {
    this.fortuneBags ??= (async () => {
      const bags = new Map<string, string>();
      for (const id of [...this.entriesById.keys()].filter(plainLootBag)) {
        const plain = plainLootBag(id)!;
        const crafted = (await this.source.details(id)).get(id)?.productionCount;
        if (crafted || !bags.has(plain)) bags.set(plain, id);
      }
      return bags;
    })();
    const bags = await this.fortuneBags.catch((error: unknown) => {
      this.fortuneBags = undefined;
      throw error;
    });
    for (const record of records) {
      const { bagGoodsId = '' } = lootBagPayload(record);
      record.payload = { ...record.payload, fortuneBagGoodsId: bags.get(bagGoodsId) };
    }
  }

  private async specialFromShards(
    shardIds: readonly string[],
    view: RecipeView,
    viewType: string,
    matches: (record: PackedSpecialRecord) => boolean,
    onProgress?: (progress: {
      loadedShards: number;
      totalShards: number;
      batch: SpecialRecord[];
    }) => void,
    signal?: AbortSignal,
  ): Promise<SpecialRecord[]> {
    onProgress?.({ loadedShards: 0, totalShards: shardIds.length, batch: [] });
    const batches = await mapProgressively(
      shardIds,
      2,
      async (shardId, shardIndex) => {
        const records = await this.loadSpecialShardById(shardId);
        const batch = records
          .filter((record) => record.category === viewType)
          .filter(matches)
          .map((record, recordIndex) =>
            this.materializeSpecialRecord(record, view, shardIndex * 1_000_000 + recordIndex),
          );
        // Special slots may reference groups absent from the current item's
        // detail partition. Load their member lists before publishing the card.
        const groups = new Set(
          batch
            .flatMap((record) => specialRecordGoodsIds(record))
            .filter((id) => this.ingredientGroups.has(id)),
        );
        await Promise.all([...groups].map((id) => this.entryFor(id, signal)));
        if (viewType === 'loot-bag') await this.addFortuneBags(batch);
        await yieldToBrowser();
        return batch;
      },
      ({ completed, total, value }) => {
        onProgress?.({ loadedShards: completed, totalShards: total, batch: value });
      },
      signal,
    );
    const unique = new Map<string, SpecialRecord>();
    for (const record of batches.flat()) unique.set(record.id, record);
    return [...unique.values()].sort(
      (left, right) => (left.order ?? 0) - (right.order ?? 0) || left.id.localeCompare(right.id),
    );
  }

  /** A mob by the name the game registers it under. Versions without Mob Info have none. */
  mob(name: string): Promise<{ title: string; portrait?: string } | undefined> | undefined {
    const shards = this.manifest.specialDataShards.filter(
      ({ specialViewTypeId }) => specialViewTypeId === 'mob-info',
    );
    const id = mobInfoId(name);
    const shard = descriptorForStableId(shards, 'mob-info', id);
    return (
      shard &&
      this.loadSpecialShardById(shard.id).then((records) => {
        const record = records.find((candidate) => candidate.id === id);
        const portrait = (record?.payload as { portraitPng?: string } | undefined)?.portraitPng;
        return record && { title: record.title, portrait };
      })
    );
  }

  /** The multiblocks and other data that only some versions have. */
  optionalPart<T>(key: string): Promise<T | undefined> {
    return this.source.optionalPart<T>(key);
  }

  async specialFor(
    entryId: string,
    view: RecipeView,
    viewType: string,
    onProgress?: (progress: {
      loadedShards: number;
      totalShards: number;
      batch: SpecialRecord[];
    }) => void,
    signal?: AbortSignal,
  ): Promise<SpecialRecord[]> {
    // LootBagRecipeHandler.loadUsageRecipes compares bags without their enchantment.
    const plainBag = view === 'usages' && viewType === 'loot-bag' && plainLootBag(entryId);
    if (plainBag) return this.specialFor(plainBag, view, viewType, onProgress, signal);
    await this.entryFor(entryId, signal);
    const fallbackId =
      view === 'recipes' ? this.goodsDetails.get(entryId)?.productionOreDictionaryId : undefined;
    if (fallbackId) await this.entryFor(fallbackId, signal);
    const entryIds = this.specialRecordIds(entryId, view);
    const material = meteorOreMaterial(entryId);
    if (
      viewType === 'meteor-ritual' &&
      view === 'recipes' &&
      material !== undefined &&
      this.neiRegistry.available
    ) {
      return this.specialFromShards(
        this.specialShardIdsForViewType(viewType),
        view,
        viewType,
        (record) => meteorProducesMaterial(record.payload, material),
        onProgress,
        signal,
      );
    }
    // NEI queries a fluid display stack. A trade for a filled cell does not
    // match that stack. Keep the wider container search for legacy datasets.
    if (entryIds && this.neiRegistry.available && this.entriesById.get(entryId)?.kind === 'fluid') {
      entryIds.clear();
      entryIds.add(entryId);
    }
    if (entryIds && fallbackId) {
      for (const id of this.ingredientGroups.get(fallbackId)?.itemIds ?? []) entryIds.add(id);
    }
    if (!entryIds) {
      onProgress?.({ loadedShards: 0, totalShards: 0, batch: [] });
      return [];
    }
    const scopedShardIds = [
      ...new Set([
        ...((view === 'recipes'
          ? this.entriesById.get(entryId)?.specialProductionShards
          : this.entriesById.get(entryId)?.specialUsageShards) ?? []),
        ...(fallbackId
          ? (this.ingredientGroups.get(fallbackId)?.specialProductionShards ?? [])
          : []),
      ]),
    ];
    const shardIds = scopedShardIds.filter((id) => {
      const descriptor = this.manifest.specialDataShards.find((shard) => shard.id === id);
      return descriptor?.specialViewTypeId === viewType;
    });
    return this.specialFromShards(
      shardIds,
      view,
      viewType,
      (record) => {
        const goodsIds = specialGoodsForDirection(record, view);
        return goodsIds.some((goodsId) => entryIds.has(goodsId));
      },
      onProgress,
      signal,
    );
  }

  async specialForAll(
    view: RecipeView,
    viewType: string,
    onProgress?: (progress: {
      loadedShards: number;
      totalShards: number;
      batch: SpecialRecord[];
    }) => void,
    signal?: AbortSignal,
  ): Promise<SpecialRecord[]> {
    return this.specialFromShards(
      this.specialShardIdsForViewType(viewType),
      view,
      viewType,
      () => true,
      onProgress,
      signal,
    );
  }

  /** Some of NEI's pages of one kind, in the order asked for. */
  async specialPages(
    viewType: string,
    ids: readonly string[],
    signal?: AbortSignal,
  ): Promise<SpecialRecord[]> {
    const wanted = new Set(ids);
    const records = await this.specialFromShards(
      this.specialShardIdsForViewType(viewType),
      'recipes',
      viewType,
      ({ id }) => wanted.has(id),
      undefined,
      signal,
    );
    return records.sort((one, other) => ids.indexOf(one.id) - ids.indexOf(other.id));
  }

  async chainRecipes(references: ChainReference[], signal?: AbortSignal): Promise<Recipe[]> {
    return mapProgressively(
      references,
      2,
      async (reference, index) => {
        const descriptor = this.manifest.recipeShards.find(
          (asset) => asset.id === reference.shardId,
        );
        if (
          !descriptor ||
          !Number.isSafeInteger(reference.record) ||
          reference.record < 0 ||
          reference.record >= descriptor.recipeCount
        ) {
          throw new Error('Invalid chain recipe reference');
        }
        const recipe = (await this.loadShard(reference.shardId))[reference.record];
        if (!recipe) throw new Error('Chain recipe is missing');
        const groups = new Set(
          [...recipe.inputs, ...recipe.outputs]
            .filter((io) => io.kind === 'oreDict' || io.kind === 'itemGroup')
            .map((io) => io.goodsId),
        );
        await Promise.all([...groups].map((id) => this.entryFor(id, signal)));
        return this.withNeiTab(
          applyFrontendPresentation(
            materializeRecipe(recipe, index, this.types, this.ingredientGroups, this.gtnhVersion),
          ),
        );
      },
      undefined,
      signal,
    );
  }

  /** Use the narrowest indexed ingredient, then verify the complete subset on both sides. */
  async findRecipes(
    constraints: RecipeConstraints,
    onProgress?: (progress: RecipeLoadProgress) => void,
    signal?: AbortSignal,
  ): Promise<Recipe[]> {
    const candidates = [
      ...constraints.inputs.map((id) => ({ id, view: 'usages' as const })),
      ...constraints.outputs.map((id) => ({ id, view: 'recipes' as const })),
    ];
    if (!candidates.length) return [];
    const hydrated = await Promise.all(
      candidates.map(async (candidate) => {
        const entry = await this.entryFor(candidate.id, signal);
        const fallback =
          candidate.view === 'recipes' && entry?.productionOreDictionaryId
            ? await this.entryFor(entry.productionOreDictionaryId, signal)
            : undefined;
        const source = fallback ?? entry;
        const shards =
          candidate.view === 'recipes' ? source?.productionShards : source?.usageShards;
        return { ...candidate, entry, shardCount: shards?.length ?? 0 };
      }),
    );
    if (hydrated.some((candidate) => !candidate.entry || candidate.shardCount === 0)) {
      onProgress?.({ loadedShards: 0, totalShards: 0, batch: [] });
      return [];
    }
    hydrated.sort((a, b) => a.shardCount - b.shardCount);
    const anchor = hydrated[0]!;
    const matches = (recipe: Recipe) => matchesRecipeConstraints(recipe, constraints);
    const recipes = await this.recipesFor(
      anchor.id,
      anchor.view,
      (progress) => {
        onProgress?.({ ...progress, batch: progress.batch.filter(matches) });
      },
      signal,
    );
    return recipes.filter(matches);
  }

  async recipesFor(
    entryId: string,
    view: RecipeView,
    onProgress?: (progress: RecipeLoadProgress) => void,
    signal?: AbortSignal,
    matchMode: 'exact' | 'nei' = 'exact',
  ): Promise<Recipe[]> {
    await this.entryFor(entryId, signal);
    const isGoods = this.goodsIds.has(entryId);
    const fallbackId =
      view === 'recipes' ? this.goodsDetails.get(entryId)?.productionOreDictionaryId : undefined;
    if (fallbackId) await this.entryFor(fallbackId, signal);
    const selectedGroup = this.ingredientGroups.get(entryId);
    if (!isGoods && !selectedGroup) return [];
    const catalogEntry = this.entriesById.get(entryId);
    const lazyDetail = this.goodsDetails.get(entryId);
    const baseShards = selectedGroup
      ? view === 'recipes'
        ? (catalogEntry?.productionShards ?? [])
        : (catalogEntry?.usageShards ?? [])
      : view === 'recipes'
        ? ((fallbackId
            ? this.ingredientGroups.get(fallbackId)?.productionShards
            : catalogEntry?.productionShards) ?? [])
        : (catalogEntry?.usageShards ?? []);
    const selectedMembers = selectedGroup
      ? new Set(selectedGroup.itemIds)
      : new Set(
          view === 'recipes'
            ? ((fallbackId
                ? this.ingredientGroups.get(fallbackId)?.itemIds
                : lazyDetail?.productionMatchIds) ?? [entryId])
            : (lazyDetail?.usageMatchIds ?? [entryId]),
        );
    const gtMembers = new Set(selectedMembers);
    const breederOutputs = new Set<string>();
    const seedInputTypes = new Set<string>();
    const shards = new Set(baseShards);
    if (matchMode === 'nei' && this.neiRegistry.available) {
      // GTNEIDefaultHandler expands fluid containers. Ordinary crafting
      // handlers receive the fluid display itself, not every filled cell.
      if (catalogEntry?.kind === 'fluid') {
        selectedMembers.clear();
        selectedMembers.add(entryId);
      }
      if (view === 'usages')
        for (const seed of await this.seedsBredWith(entryId, signal)) {
          breederOutputs.add(seed.id);
          for (const shard of seed.productionShards ?? []) shards.add(shard);
        }
      const entries = await Promise.all(
        this.neiAliases(entryId, view).map((id) => this.entryFor(id, signal)),
      );
      for (const alias of entries) {
        if (!alias) continue;
        for (const id of alias.members ?? [alias.id]) gtMembers.add(id);
        const extra = view === 'recipes' ? alias.productionShards : alias.usageShards;
        for (const id of extra ?? []) shards.add(id);
      }
      // Some scanning handlers expose the same seed pages from both
      // directions. Use the native query result, scoped to its recipe map.
      if (view === 'recipes' && entryId.startsWith(CROP_SEED)) {
        for (const handler of this.neiRegistry.handlers) {
          if (!handler.seedRecipeInputs?.some((id) => gtMembers.has(id))) continue;
          for (const type of handler.recipeTypeIds) seedInputTypes.add(type);
        }
        if (seedInputTypes.size) {
          for (const candidate of [catalogEntry, ...entries])
            for (const id of candidate?.usageShards ?? []) shards.add(id);
        }
      }
    }
    const breederMatch = (recipe: PackedRecipe) =>
      breederOutputs.size > 0 &&
      recipe.outputs.some((io) => breederOutputs.has(io.goodsId)) &&
      this.neiRegistry.handlerForRecipe({
        neiHandlerId: recipe.neiHandlerId,
        typeId: recipe.recipeTypeId,
      })?.gtRecipeMap === 'cropsnh.recipes.cropBreeder';
    const matches = (recipe: PackedRecipe) => {
      if (
        seedInputTypes.has(recipe.recipeTypeId) &&
        recipe.inputs.some((io) =>
          ingredientMatchesEntry(io, entryId, gtMembers, this.ingredientGroups),
        )
      )
        return true;
      if (breederMatch(recipe)) return true;
      if (
        matchMode === 'nei' &&
        view === 'usages' &&
        !this.neiRegistry.acceptsUsage(
          { neiHandlerId: recipe.neiHandlerId, typeId: recipe.recipeTypeId },
          entryId,
        )
      )
        return false;
      return (view === 'recipes' ? recipe.outputs : recipe.inputs).some((io) => {
        return ingredientMatchesEntry(
          io,
          entryId,
          recipe.gt ? gtMembers : selectedMembers,
          this.ingredientGroups,
        );
      });
    };
    return this.displayRecipes(
      [...shards],
      async (recipes) => {
        const matchingIngredients = (recipe: PackedRecipe) =>
          view === 'recipes' && !seedInputTypes.has(recipe.recipeTypeId)
            ? recipe.outputs
            : recipe.inputs;
        const directMatch = (recipe: PackedRecipe) =>
          matchingIngredients(recipe).some(
            (io) =>
              io.kind !== 'oreDict' && io.kind !== 'itemGroup' && selectedMembers.has(io.goodsId),
          );
        // Only the matching side can decide whether a recipe belongs to this item.
        const groupIds = new Set(
          recipes
            .filter((recipe) => !directMatch(recipe))
            .flatMap(matchingIngredients)
            .filter((io) => io.kind === 'oreDict' || io.kind === 'itemGroup')
            .map((io) => io.goodsId),
        );
        await Promise.all([...groupIds].map((groupId) => this.entryFor(groupId, signal)));
        const matched = recipes.filter(matches);
        return matched;
      },
      undefined,
      onProgress,
      signal,
    );
  }

  /** Tag a recipe with the NEI tab that lists it. */
  private async withNeiTab(pending: Recipe | Promise<Recipe>): Promise<Recipe> {
    const recipe = await pending;
    const handler = this.neiRegistry.handlerForRecipe(recipe);
    if (handler) {
      recipe.tab = handler.id;
      recipe.tabLabel = parseMinecraftCodes(handler.name).plainText;
    }
    return recipe;
  }

  /**
   * What a machine runs, one list per tab. NEI answers a machine's Usages with the handler's
   * whole list, up to the machine's tier (`GTNEIDefaultHandler.getUsageAndCatalystHandler`).
   * Without NEI's registry, every recipe type of the machine has a list.
   */
  machineLists(machine: CatalogEntry): MachineList[] {
    const capabilities = machine.machineCapabilities ?? [];
    const limits = new Map(
      capabilities.map(({ recipeTypeId, maxVoltageTier }) => [recipeTypeId, maxVoltageTier]),
    );
    const typeIds = new Map<string, readonly string[]>();
    if (this.neiRegistry.available)
      for (const id of machine.members ?? [machine.id])
        for (const handler of this.neiRegistry.catalystHandlers(id, 'usages'))
          typeIds.set(handler.id, handler.recipeTypeIds);
    else
      for (const { recipeTypeId, recipeTypeName: name } of capabilities)
        typeIds.set(name, [...(typeIds.get(name) ?? []), recipeTypeId]);
    return [...typeIds]
      .map(([key, ids]) => {
        const list = { key, typeIds: ids, limits };
        const type = this.types.get(ids[0] ?? '');
        return { ...list, iconId: type && recipeTypeIconId(type), count: this.countListed(list) };
      })
      .filter(({ count }) => count > 0);
  }

  /** The machine of a recipe type, with the icon that its tab has. */
  machineOf(typeId: string): { name: string; icon?: CatalogEntry } | undefined {
    const type = this.types.get(typeId);
    return type && { name: type.name, icon: this.entriesById.get(recipeTypeIconId(type) ?? '') };
  }

  private isListed(
    { key, limits }: RecipeList,
    typeId: string,
    neiHandlerId: string | undefined,
    voltageTier: number | undefined,
  ): boolean {
    const tab = this.neiRegistry.available
      ? this.neiRegistry.handlerForRecipe({ neiHandlerId, typeId })?.id
      : this.types.get(typeId)?.name;
    return (
      tab === key && machineCanProcessVoltage({ maxVoltageTier: limits?.get(typeId) }, voltageTier)
    );
  }

  private countListed(list: RecipeList): number {
    let total = 0;
    for (const typeId of list.typeIds)
      for (const [count, handler, tier] of this.manifest.recipeCounts?.[typeId] ?? [])
        if (this.isListed(list, typeId, handler ?? undefined, tier ?? undefined)) total += count;
    return total;
  }

  /** The recipes of a list, shown on the given machine if it can be chosen for them. */
  async recipesInList(
    list: RecipeList,
    machineId?: string,
    onProgress?: (progress: RecipeLoadProgress) => void,
    signal?: AbortSignal,
  ): Promise<Recipe[]> {
    const typeIds = new Set(list.typeIds);
    return this.displayRecipes(
      this.manifest.recipeShards
        .filter((shard) => typeIds.has(shard.recipeTypeId))
        .map((shard) => shard.id),
      (recipes) =>
        recipes.filter((recipe) =>
          this.isListed(list, recipe.recipeTypeId, recipe.neiHandlerId, recipe.gt?.voltageTier),
        ),
      (recipe) => {
        if (machineId && recipe.crafters?.some((crafter) => crafter.id === machineId))
          recipe.crafterId = machineId;
      },
      onProgress,
      signal,
    );
  }

  /** Load shards two at a time and hand over the selected recipes, ready to draw. */
  private async displayRecipes(
    shardIds: readonly string[],
    select: (recipes: PackedRecipe[]) => PackedRecipe[] | Promise<PackedRecipe[]>,
    adjust?: (recipe: Recipe) => void,
    onProgress?: (progress: RecipeLoadProgress) => void,
    signal?: AbortSignal,
  ): Promise<Recipe[]> {
    onProgress?.({ loadedShards: 0, totalShards: shardIds.length, batch: [] });
    const batches = await mapProgressively(
      shardIds,
      2,
      async (shardId, shardIndex) => {
        const selected = await select(await this.loadShard(shardId));
        // Load alternatives only for recipes that are drawn.
        const groups = new Set(
          selected
            .flatMap((recipe) => [...recipe.inputs, ...recipe.outputs])
            .filter((io) => io.kind === 'oreDict' || io.kind === 'itemGroup')
            .map((io) => io.goodsId),
        );
        await Promise.all([...groups].map((groupId) => this.entryFor(groupId, signal)));
        const batch = await Promise.all(
          selected.map((packed, index) => {
            const recipe = materializeRecipe(
              packed,
              shardIndex * 1_000_000 + index,
              this.types,
              this.ingredientGroups,
              this.gtnhVersion,
            );
            adjust?.(recipe);
            return this.withNeiTab(applyFrontendPresentation(recipe));
          }),
        );
        await yieldToBrowser();
        return batch;
      },
      ({ completed, total, value }) => {
        onProgress?.({ loadedShards: completed, totalShards: total, batch: value });
      },
      signal,
    );
    return batches.flat().sort((left, right) => (left.order ?? 0) - (right.order ?? 0));
  }

  /** Other goods whose recipes NEI's handlers also return for an item. */
  private neiAliases(entryId: string, view: RecipeView): string[] {
    const detail = this.goodsDetails.get(entryId);
    const aliases = familiarMaterialGroups(detail?.oreDictionaryIds ?? []);
    // The native Seed Generator and Crop Breeder queries return seeds with
    // different growth and scan tags. Reuse the pack's crop ID grouping
    // while keeping other seed species and non-GT recipes distinct.
    if (entryId.startsWith(CROP_SEED))
      for (const id of detail?.specialUsageMatchIds ?? [])
        if (id !== entryId && id.startsWith(CROP_SEED)) aliases.push(id);
    const ore = /^i:(gregtech:gt\.blockores\d*):(\d+)$/.exec(entryId);
    if (ore && view === 'recipes')
      for (let host = 0; host < 8; host++)
        aliases.push(`i:${ore[1]}:${(Number(ore[2]) % 1000) + host * 1000}`);
    return aliases;
  }

  /**
   * CropsNH's getBreedingMachineCatalystsForNEI supplies the full block
   * choices. NESQL can retain just one wildcard family (e.g. Chisel copper
   * blocks), so find the mutation's output seeds, whose GT recipe it is.
   */
  private async seedsBredWith(entryId: string, signal?: AbortSignal): Promise<CatalogEntry[]> {
    if (entryId.startsWith(CROP_SEED)) return [];
    if (!this.entriesById.get(entryId)?.specialUsageCounts?.['crop-breeding']) return [];
    const seeds: CatalogEntry[] = [];
    for (const mutation of await this.specialFor(
      entryId,
      'usages',
      'crop-breeding',
      undefined,
      signal,
    )) {
      const data = mutation.payload as {
        outputSeed?: { goodsId: string };
        machineCatalysts?: { goodsId: string }[][];
      };
      const seed = data.outputSeed?.goodsId;
      if (!seed || !data.machineCatalysts?.flat().some((item) => item.goodsId === entryId))
        continue;
      await this.entryFor(seed, signal);
      for (const id of this.goodsDetails.get(seed)?.specialUsageMatchIds ?? [seed]) {
        const variant = id.startsWith(CROP_SEED) ? await this.entryFor(id, signal) : undefined;
        if (variant) seeds.push(variant);
      }
    }
    return seeds;
  }
}
