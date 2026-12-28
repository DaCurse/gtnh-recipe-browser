import { openDB, type IDBPTransaction } from 'idb';
import type { DatasetState } from '../types';

const DB_NAME = 'gtnh-recipe-browser';
const DATASET_STORE = 'datasets';
const ASSET_STORE = 'assets';
const METADATA_STORE = 'metadata';
const ASSET_INDEX_STORE = 'asset-index';
const LEGACY_CATALOG_STORE = 'catalogs';
const RUNTIME_STORE = 'runtime-cache';
const DATABASE_VERSION = 5;

interface CachedAsset {
  sha256: string;
  bytes: ArrayBuffer;
  byteLength: number;
  cachedAt: number;
}

interface CachedAssetIndexEntry {
  sha256: string;
  byteLength: number;
}

interface CachedMetadata {
  key: string;
  url: string;
  value: unknown;
  cachedAt: number;
}

let databasePromise: ReturnType<typeof openDB> | undefined;

export function activeDatasetSnapshot(
  datasets: readonly DatasetState[],
  datasetId: string,
  updatedAt = Date.now(),
): DatasetState[] {
  return datasets.map((dataset) => ({
    ...dataset,
    active: dataset.datasetId === datasetId,
    updatedAt: dataset.active === (dataset.datasetId === datasetId) ? dataset.updatedAt : updatedAt,
  }));
}

export function unreferencedDatasetAssets(
  datasets: readonly DatasetState[],
  datasetId: string,
): string[] {
  const target = datasets.find((dataset) => dataset.datasetId === datasetId);
  if (!target) return [];
  const retainedHashes = new Set(
    datasets
      .filter((dataset) => dataset.datasetId !== datasetId)
      .flatMap((dataset) => dataset.assetHashes ?? []),
  );
  return (target.assetHashes ?? []).filter((hash) => !retainedHashes.has(hash));
}

function assetByteLength(record: unknown): number | undefined {
  if (record === null || typeof record !== 'object') return undefined;
  const value = record as { bytes?: unknown; byteLength?: unknown };
  const bytes = value.bytes;
  const actualLength =
    bytes instanceof ArrayBuffer || ArrayBuffer.isView(bytes) ? bytes.byteLength : undefined;
  if (actualLength === undefined) return undefined;
  if (Number.isSafeInteger(value.byteLength) && value.byteLength === actualLength) {
    return value.byteLength;
  }
  return actualLength;
}

function assetIndexEntry(record: unknown): CachedAssetIndexEntry | undefined {
  if (record === null || typeof record !== 'object') return undefined;
  const value = record as { sha256?: unknown };
  const byteLength = assetByteLength(record);
  return typeof value.sha256 === 'string' && byteLength !== undefined
    ? { sha256: value.sha256, byteLength }
    : undefined;
}

async function migrateAssetIndex(
  transaction: IDBPTransaction<unknown, string[], 'versionchange'>,
): Promise<void> {
  const assets = transaction.objectStore(ASSET_STORE);
  const index = transaction.objectStore(ASSET_INDEX_STORE);
  let cursor = await assets.openCursor();
  while (cursor) {
    const entry = assetIndexEntry(cursor.value);
    if (entry) await index.put(entry);
    cursor = await cursor.continue();
  }
}

function database() {
  databasePromise ??= openDB(DB_NAME, DATABASE_VERSION, {
    upgrade(db, oldVersion, _newVersion, transaction) {
      if (!db.objectStoreNames.contains(DATASET_STORE)) {
        db.createObjectStore(DATASET_STORE, { keyPath: 'datasetId' });
      }
      if (!db.objectStoreNames.contains(ASSET_STORE)) {
        db.createObjectStore(ASSET_STORE, { keyPath: 'sha256' });
      }
      if (!db.objectStoreNames.contains(METADATA_STORE)) {
        db.createObjectStore(METADATA_STORE, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(ASSET_INDEX_STORE)) {
        db.createObjectStore(ASSET_INDEX_STORE, { keyPath: 'sha256' });
      }
      if (!db.objectStoreNames.contains(RUNTIME_STORE)) {
        db.createObjectStore(RUNTIME_STORE, { keyPath: ['datasetId', 'key'] }).createIndex(
          'datasetId',
          'datasetId',
        );
      }
      if (db.objectStoreNames.contains(LEGACY_CATALOG_STORE)) {
        db.deleteObjectStore(LEGACY_CATALOG_STORE);
      }
      if (oldVersion < 4) void migrateAssetIndex(transaction);
    },
    blocking() {
      void databasePromise?.then((db) => db.close());
      databasePromise = undefined;
    },
    terminated() {
      databasePromise = undefined;
    },
  });
  return databasePromise;
}

async function readDatasets(): Promise<DatasetState[]> {
  return (await database()).getAll(DATASET_STORE);
}

/** The versions on this device. None if the browser gives no access to its storage. */
export async function listDatasets(): Promise<DatasetState[]> {
  if (!('indexedDB' in globalThis)) return [];
  try {
    return await readDatasets();
  } catch (error) {
    console.warn('Unable to read the versions on this device', error);
    return [];
  }
}

export async function getDataset(datasetId: string): Promise<DatasetState | null> {
  if (!('indexedDB' in globalThis)) return null;
  return (await (await database()).get(DATASET_STORE, datasetId)) ?? null;
}

export async function saveDataset(dataset: DatasetState): Promise<void> {
  await (await database()).put(DATASET_STORE, dataset);
}

export async function activateDataset(datasetId: string): Promise<void> {
  const db = await database();
  const transaction = db.transaction(DATASET_STORE, 'readwrite');
  const store = transaction.objectStore(DATASET_STORE);
  const datasets = (await store.getAll()) as DatasetState[];
  // One that could not be saved must not leave this device without an active version.
  if (!datasets.some((dataset) => dataset.datasetId === datasetId))
    throw new Error('Browser storage does not hold this version');
  for (const dataset of activeDatasetSnapshot(datasets, datasetId)) await store.put(dataset);
  await transaction.done;
}

export async function removeDataset(datasetId: string): Promise<void> {
  const db = await database();
  const transaction = db.transaction(
    [DATASET_STORE, ASSET_STORE, ASSET_INDEX_STORE, RUNTIME_STORE],
    'readwrite',
  );
  const datasets = (await transaction.objectStore(DATASET_STORE).getAll()) as DatasetState[];
  for (const hash of unreferencedDatasetAssets(datasets, datasetId)) {
    await transaction.objectStore(ASSET_STORE).delete(hash);
    await transaction.objectStore(ASSET_INDEX_STORE).delete(hash);
  }
  const runtime = transaction.objectStore(RUNTIME_STORE);
  for (const key of await runtime.index('datasetId').getAllKeys(datasetId))
    await runtime.delete(key);
  await transaction.objectStore(DATASET_STORE).delete(datasetId);
  await transaction.done;
}

async function clearRuntimeCache(datasetId: string): Promise<void> {
  const transaction = (await database()).transaction(RUNTIME_STORE, 'readwrite');
  for (const key of await transaction.store.index('datasetId').getAllKeys(datasetId))
    await transaction.store.delete(key);
  await transaction.done;
}

/**
 * Remove candidate blobs which no longer belong to any installed dataset.
 *
 * This is separate from removeDataset because a legacy state can have the
 * same dataset ID as its replacement. In that case the replacement must be
 * written first, then the old state's hashes can be pruned without touching
 * blobs the new manifest still references.
 */
async function removeUnreferencedAssets(candidateHashes?: readonly string[]): Promise<void> {
  if (!('indexedDB' in globalThis)) return;
  const db = await database();
  const transaction = db.transaction([DATASET_STORE, ASSET_STORE, ASSET_INDEX_STORE], 'readwrite');
  const datasets = (await transaction.objectStore(DATASET_STORE).getAll()) as DatasetState[];
  const referenced = new Set(datasets.flatMap((dataset) => dataset.assetHashes ?? []));
  const candidates =
    candidateHashes ??
    (await transaction.objectStore(ASSET_STORE).getAllKeys()).filter(
      (key): key is string => typeof key === 'string',
    );
  for (const hash of new Set(candidates)) {
    if (!referenced.has(hash)) {
      await transaction.objectStore(ASSET_STORE).delete(hash);
      await transaction.objectStore(ASSET_INDEX_STORE).delete(hash);
    }
  }
  await transaction.done;
}

/**
 * Finish replacement of the obsolete rows selected by semantic version. The
 * caller must save the selected replacement row first so same-ID upgrades
 * retain its shared blobs. Other obsolete rows are removed, while hashes
 * owned by any current-format dataset remain referenced and cannot be pruned.
 */
export async function migrateObsoleteDatasetStates(
  replacementDatasetId: string,
  obsoleteStates: readonly Pick<DatasetState, 'datasetId' | 'assetHashes'>[],
): Promise<void> {
  if (obsoleteStates.length === 0) return;
  for (const obsolete of obsoleteStates) {
    if (obsolete.datasetId !== replacementDatasetId) await removeDataset(obsolete.datasetId);
    else await clearRuntimeCache(obsolete.datasetId);
  }
  // Only blobs owned by those obsolete rows are migration candidates. An
  // unrelated version or another in-flight load must not lose its bytes.
  await removeUnreferencedAssets(obsoleteStates.flatMap((state) => state.assetHashes ?? []));
}

/** Record verified cached pages together, without cloning already-owned blobs. */
export async function recordDatasetAssets(
  datasetId: string,
  assets: readonly { sha256: string; bytes: number }[],
): Promise<void> {
  if (!('indexedDB' in globalThis)) return;
  const pending = new Map(
    assets
      .filter((asset) => Number.isSafeInteger(asset.bytes) && asset.bytes >= 0)
      .map((asset) => [asset.sha256, asset.bytes]),
  );
  if (pending.size === 0) return;
  const db = await database();
  const transaction = db.transaction([DATASET_STORE, ASSET_STORE, ASSET_INDEX_STORE], 'readwrite');
  const datasets = transaction.objectStore(DATASET_STORE);
  const dataset = (await datasets.get(datasetId)) as DatasetState | undefined;
  if (!dataset) {
    await transaction.done;
    return;
  }
  const hashes = new Set(dataset.assetHashes ?? []);
  let addedBytes = 0;
  let added = false;
  for (const [sha256, byteLength] of pending) {
    // Ownership has already been recorded atomically. Content verification is
    // still performed by the asset loader before any bytes are used.
    if (hashes.has(sha256)) continue;
    const asset = (await transaction.objectStore(ASSET_STORE).get(sha256)) as
      CachedAsset | undefined;
    const actualByteLength = assetByteLength(asset);
    if (!asset || actualByteLength !== byteLength || asset.sha256 !== sha256) continue;
    await transaction
      .objectStore(ASSET_INDEX_STORE)
      .put({ sha256, byteLength: actualByteLength } satisfies CachedAssetIndexEntry);
    hashes.add(sha256);
    addedBytes += actualByteLength;
    added = true;
  }
  if (added)
    await datasets.put({
      ...dataset,
      status: dataset.status === 'catalog' ? 'partial' : dataset.status,
      storedBytes: dataset.storedBytes + addedBytes,
      assetHashes: [...hashes],
      updatedAt: Date.now(),
    });
  await transaction.done;
}

/** Record an on-demand asset in the owning dataset for accounting and cleanup. */
export async function recordDatasetAsset(
  datasetId: string,
  sha256: string,
  byteLength: number,
): Promise<void> {
  await recordDatasetAssets(datasetId, [{ sha256, bytes: byteLength }]);
}

export async function estimateStorage() {
  return navigator.storage?.estimate?.() ?? {};
}

export async function requestPersistentStorage(): Promise<boolean | undefined> {
  return navigator.storage?.persist?.();
}

export async function getCachedAsset(sha256: string): Promise<Uint8Array | null> {
  if (!('indexedDB' in globalThis)) return null;
  try {
    const record = (await (await database()).get(ASSET_STORE, sha256)) as CachedAsset | undefined;
    return record ? new Uint8Array(record.bytes) : null;
  } catch {
    return null;
  }
}

export async function hasCachedAsset(sha256: string): Promise<boolean> {
  if (!('indexedDB' in globalThis)) return false;
  try {
    return (await (await database()).count(ASSET_STORE, sha256)) > 0;
  } catch {
    return false;
  }
}

export async function cacheAsset(sha256: string, bytes: Uint8Array): Promise<void> {
  if (!('indexedDB' in globalThis)) throw new Error('IndexedDB is unavailable');
  const stored = Uint8Array.from(bytes).buffer;
  const db = await database();
  const transaction = db.transaction([ASSET_STORE, ASSET_INDEX_STORE], 'readwrite');
  await transaction.objectStore(ASSET_STORE).put({
    sha256,
    bytes: stored,
    byteLength: stored.byteLength,
    cachedAt: Date.now(),
  } satisfies CachedAsset);
  await transaction.objectStore(ASSET_INDEX_STORE).put({
    sha256,
    byteLength: stored.byteLength,
  } satisfies CachedAssetIndexEntry);
  await transaction.done;
}

/** Physical bytes currently held by the global SHA-keyed browser asset cache. */
export async function cachedAssetStats(): Promise<{ bytes: number; assets: number }> {
  const sizes = await cachedAssetSizes();
  let bytes = 0;
  for (const value of sizes.values()) bytes += value;
  return { bytes, assets: sizes.size };
}

export async function cachedAssetSizes(): Promise<Map<string, number>> {
  if (!('indexedDB' in globalThis)) return new Map();
  try {
    const db = await database();
    const transaction = db.transaction([ASSET_INDEX_STORE, ASSET_STORE], 'readonly');
    const [records, physicalKeys] = await Promise.all([
      transaction.objectStore(ASSET_INDEX_STORE).getAll() as Promise<CachedAssetIndexEntry[]>,
      transaction.objectStore(ASSET_STORE).getAllKeys() as Promise<IDBValidKey[]>,
    ]);
    await transaction.done;
    const physical = new Set(physicalKeys.filter((key): key is string => typeof key === 'string'));
    return new Map(
      records
        .filter(
          (record) =>
            physical.has(record.sha256) &&
            Number.isSafeInteger(record.byteLength) &&
            record.byteLength >= 0,
        )
        .map((record) => [record.sha256, record.byteLength]),
    );
  } catch {
    return new Map();
  }
}

export async function removeCachedAsset(sha256: string): Promise<void> {
  if (!('indexedDB' in globalThis)) return;
  try {
    const db = await database();
    const transaction = db.transaction([ASSET_STORE, ASSET_INDEX_STORE], 'readwrite');
    await transaction.objectStore(ASSET_STORE).delete(sha256);
    await transaction.objectStore(ASSET_INDEX_STORE).delete(sha256);
    await transaction.done;
  } catch {
    // A corrupt cache entry will simply be ignored on subsequent loads.
  }
}

export async function getCachedMetadata<T>(key: string): Promise<{ url: string; value: T } | null> {
  if (!('indexedDB' in globalThis)) return null;
  try {
    const record = (await (await database()).get(METADATA_STORE, key)) as
      CachedMetadata | undefined;
    return record ? { url: record.url, value: record.value as T } : null;
  } catch {
    return null;
  }
}

export async function cacheMetadata(key: string, url: string, value: unknown): Promise<void> {
  if (!('indexedDB' in globalThis)) return;
  try {
    await (
      await database()
    ).put(METADATA_STORE, {
      key,
      url,
      value,
      cachedAt: Date.now(),
    } satisfies CachedMetadata);
  } catch (error) {
    console.warn('Unable to persist dataset metadata', error);
  }
}

/** Changes a stored value in one step, so that other tabs and tasks can't undo each other. */
export async function updateMetadata<T>(
  key: string,
  change: (value: T | undefined) => T | undefined,
): Promise<void> {
  if (!('indexedDB' in globalThis)) return;
  try {
    const transaction = (await database()).transaction(METADATA_STORE, 'readwrite');
    const record = (await transaction.store.get(key)) as CachedMetadata | undefined;
    const value = change(record?.value as T | undefined);
    if (value !== undefined && value !== record?.value)
      await transaction.store.put({
        key,
        url: record?.url ?? '',
        value,
        cachedAt: Date.now(),
      } satisfies CachedMetadata);
    await transaction.done;
  } catch (error) {
    console.warn('Unable to persist dataset metadata', error);
  }
}

const MANIFEST_KEY = 'manifest:';

export function manifestCacheKey(url: string): string {
  return MANIFEST_KEY + url;
}

async function unusedManifestKeys(publishedUrls: readonly string[]): Promise<string[]> {
  const [keys, datasets] = await Promise.all([
    (await database()).getAllKeys(METADATA_STORE) as Promise<string[]>,
    readDatasets(),
  ]);
  const used = new Set(
    [...publishedUrls, ...datasets.map((dataset) => dataset.manifestUrl)].map(manifestCacheKey),
  );
  return keys.filter((key) => key.startsWith(MANIFEST_KEY) && !used.has(key));
}

const CLEANED_KEY = 'cleaned-for';

/**
 * Whether this device can hold files that nothing uses: something else was published since the
 * last cleanup, or a description is left of a dataset whose replacement was interrupted.
 */
export async function needsCleanup(
  published: string,
  publishedUrls: readonly string[],
): Promise<boolean> {
  if (!('indexedDB' in globalThis)) return false;
  if ((await getCachedMetadata<string>(CLEANED_KEY))?.value !== published) return true;
  return (await unusedManifestKeys(publishedUrls)).length > 0;
}

/** Files that belong to no stored dataset, except the given ones. */
export async function assetsWithoutDataset(keptHashes: ReadonlySet<string>): Promise<string[]> {
  const db = await database();
  const [stored, indexed, datasets] = await Promise.all([
    db.getAllKeys(ASSET_STORE) as Promise<string[]>,
    db.getAllKeys(ASSET_INDEX_STORE) as Promise<string[]>,
    readDatasets(),
  ]);
  const owned = new Set(datasets.flatMap((dataset) => dataset.assetHashes ?? []));
  return [...new Set([...stored, ...indexed])].filter(
    (hash) => !owned.has(hash) && !keptHashes.has(hash),
  );
}

/** Deletes the given files, unless a dataset uses them by now, and unused descriptions. */
export async function removeUnusedData(
  published: string,
  publishedUrls: readonly string[],
  hashes: readonly string[],
): Promise<void> {
  const manifests = await unusedManifestKeys(publishedUrls);
  const transaction = (await database()).transaction(
    [DATASET_STORE, ASSET_STORE, ASSET_INDEX_STORE, METADATA_STORE],
    'readwrite',
  );
  const datasets = (await transaction.objectStore(DATASET_STORE).getAll()) as DatasetState[];
  const owned = new Set(datasets.flatMap((dataset) => dataset.assetHashes ?? []));
  for (const hash of hashes) {
    if (owned.has(hash)) continue;
    await transaction.objectStore(ASSET_STORE).delete(hash);
    await transaction.objectStore(ASSET_INDEX_STORE).delete(hash);
  }
  for (const key of manifests) await transaction.objectStore(METADATA_STORE).delete(key);
  await transaction.done;
  await cacheMetadata(CLEANED_KEY, '', published);
}

/** Deletes prepared data except what belongs to `datasetId` and starts with `keyPrefix`. */
export async function keepRuntimeCache(datasetId: string, keyPrefix: string): Promise<void> {
  if (!('indexedDB' in globalThis)) return;
  const transaction = (await database()).transaction(RUNTIME_STORE, 'readwrite');
  for (const key of (await transaction.store.getAllKeys()) as [string, string][])
    if (key[0] !== datasetId || !key[1].startsWith(keyPrefix)) await transaction.store.delete(key);
  await transaction.done;
}

/** Disposable, versioned projections of already verified immutable data. */
export async function getRuntimeCache<T>(datasetId: string, key: string): Promise<T | null> {
  if (!('indexedDB' in globalThis)) return null;
  try {
    const record = await (await database()).get(RUNTIME_STORE, [datasetId, key]);
    return (record?.value as T) ?? null;
  } catch {
    return null;
  }
}

export async function cacheRuntimeData(
  datasetId: string,
  key: string,
  value: unknown,
): Promise<boolean> {
  if (!('indexedDB' in globalThis)) return false;
  try {
    const db = await database();
    const transaction = db.transaction([DATASET_STORE, RUNTIME_STORE], 'readwrite');
    if (await transaction.objectStore(DATASET_STORE).getKey(datasetId)) {
      await transaction.objectStore(RUNTIME_STORE).put({ datasetId, key, value });
      await transaction.done;
      return true;
    }
    await transaction.done;
    return false;
  } catch (error) {
    // Quota exhaustion must never prevent browsing or discard the verified source cache.
    console.warn('Unable to persist prepared dataset data', error);
    return false;
  }
}
