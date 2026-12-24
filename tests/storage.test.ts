import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import {
  activateDataset,
  cacheMetadata,
  cacheRuntimeData,
  getRuntimeCache,
  cacheAsset,
  cachedAssetSizes,
  cachedAssetStats,
  getCachedMetadata,
  getDataset,
  getCachedAsset,
  keepRuntimeCache,
  listDatasets,
  manifestCacheKey,
  migrateObsoleteDatasetStates,
  removeDataset,
  recordDatasetAsset,
  recordDatasetAssets,
  removeCachedAsset,
  removeStaleManifest,
  saveDataset,
  staleManifestKeys,
} from '../src/lib/dataset/storage';
import { CURRENT_DATASET_CACHE_VERSION } from '../src/lib/dataset/datasetVersions';
import type { DatasetState } from '../src/lib/types';

const DATABASE_NAME = 'gtnh-recipe-browser';

function dataset(datasetId: string, active: boolean, assetHashes: string[]): DatasetState {
  return {
    datasetId,
    gtnhVersion: datasetId,
    revision: 'fixture',
    displayName: datasetId,
    manifestUrl: `https://example.test/${datasetId}/manifest.json`,
    status: 'partial',
    storedBytes: assetHashes.length,
    totalBytes: 3,
    active,
    assetHashes,
    updatedAt: 1,
  };
}

function seedLegacyDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 3);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('datasets', { keyPath: 'datasetId' });
      db.createObjectStore('assets', { keyPath: 'sha256' }).put({
        sha256: 'legacy-hash',
        bytes: new Uint8Array([1, 2, 3]).buffer,
        byteLength: 3,
        cachedAt: 1,
      });
      db.createObjectStore('metadata', { keyPath: 'key' });
      db.createObjectStore('catalogs', { keyPath: 'datasetId' }).put({
        datasetId: 'legacy-catalog',
        expanded: new Array(10).fill('duplicate'),
      });
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
  });
}

function inspectDatabase(): Promise<{ storeNames: string[]; assetIndex: unknown }> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const storeNames = Array.from(db.objectStoreNames);
      const transaction = db.transaction('asset-index', 'readonly');
      const valueRequest = transaction.objectStore('asset-index').get('legacy-hash');
      let assetIndex: unknown;
      valueRequest.onsuccess = () => {
        assetIndex = valueRequest.result;
      };
      transaction.onerror = () => {
        db.close();
        reject(transaction.error);
      };
      transaction.oncomplete = () => {
        db.close();
        resolve({ storeNames, assetIndex });
      };
    };
  });
}

describe('IndexedDB dataset lifecycle', () => {
  it('migrates legacy asset sizes into a compact index and drops catalog snapshots', async () => {
    await seedLegacyDatabase();

    expect(await cachedAssetSizes()).toEqual(new Map([['legacy-hash', 3]]));
    expect(await getCachedAsset('legacy-hash')).toEqual(new Uint8Array([1, 2, 3]));
    expect(await inspectDatabase()).toEqual({
      storeNames: ['asset-index', 'assets', 'datasets', 'metadata', 'runtime-cache'],
      assetIndex: { sha256: 'legacy-hash', byteLength: 3 },
    });

    await removeCachedAsset('legacy-hash');
  });

  it('reads asset sizes without loading blob values', async () => {
    await cacheAsset('indexed-size', new Uint8Array([1, 2, 3, 4]));
    const getAll = vi.spyOn(IDBObjectStore.prototype, 'getAll');
    try {
      expect((await cachedAssetSizes()).get('indexed-size')).toBe(4);
      expect(
        getAll.mock.contexts.some(
          (context) => (context as unknown as IDBObjectStore).name === 'assets',
        ),
      ).toBe(false);
    } finally {
      getAll.mockRestore();
      await removeCachedAsset('indexed-size');
    }
  });

  it('switches versions atomically and retains shared assets during deletion', async () => {
    await cacheAsset('shared', new Uint8Array([1]));
    await cacheAsset('only-a', new Uint8Array([2]));
    await cacheAsset('only-b', new Uint8Array([3]));
    expect(await cachedAssetStats()).toEqual({ bytes: 3, assets: 3 });
    await saveDataset(dataset('version-a', true, ['shared', 'only-a']));
    await saveDataset(dataset('version-b', false, ['shared', 'only-b']));

    await activateDataset('version-b');
    expect((await listDatasets()).map(({ datasetId, active }) => [datasetId, active])).toEqual([
      ['version-a', false],
      ['version-b', true],
    ]);

    await removeDataset('version-a');
    expect(await getCachedAsset('only-a')).toBeNull();
    expect(await getCachedAsset('shared')).toEqual(new Uint8Array([1]));
    expect(await getCachedAsset('only-b')).toEqual(new Uint8Array([3]));
    expect(await cachedAssetStats()).toEqual({ bytes: 2, assets: 2 });

    await removeDataset('version-b');
    expect(await listDatasets()).toEqual([]);
    expect(await getCachedAsset('shared')).toBeNull();
    expect(await getCachedAsset('only-b')).toBeNull();
    expect(await cachedAssetStats()).toEqual({ bytes: 0, assets: 0 });
  });

  it('records only physically cached assets and merges concurrent ownership updates', async () => {
    const datasetId = 'recorded-assets-version';
    const firstHash = 'recorded-first';
    const secondHash = 'recorded-second';
    await saveDataset(dataset(datasetId, false, []));

    await recordDatasetAsset(datasetId, firstHash, 4);
    expect(await getDataset(datasetId)).toMatchObject({ assetHashes: [], storedBytes: 0 });

    await cacheAsset(firstHash, new Uint8Array([1, 2, 3, 4]));
    await cacheAsset(secondHash, new Uint8Array([5, 6]));
    await Promise.all([
      recordDatasetAsset(datasetId, firstHash, 4),
      recordDatasetAsset(datasetId, secondHash, 2),
      recordDatasetAsset(datasetId, firstHash, 4),
    ]);

    expect(await getDataset(datasetId)).toMatchObject({
      assetHashes: [firstHash, secondHash],
      storedBytes: 6,
      status: 'partial',
    });

    await removeCachedAsset(firstHash);
    expect((await cachedAssetSizes()).has(firstHash)).toBe(false);
  });

  it('batches ownership without rereading shared blobs or double-counting concurrent batches', async () => {
    const id = 'batched-assets';
    await saveDataset(dataset(id, false, []));
    await cacheAsset('batch-a', new Uint8Array([1, 2, 3]));
    await cacheAsset('batch-b', new Uint8Array([4, 5]));
    let blobReads = 0;
    const original = IDBObjectStore.prototype.get;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (
      this: IDBObjectStore,
      key,
    ) {
      if (this.name === 'assets') blobReads++;
      return original.call(this, key);
    });
    try {
      const assets = [
        { sha256: 'batch-a', bytes: 3 },
        { sha256: 'batch-b', bytes: 2 },
        { sha256: 'batch-a', bytes: 3 },
      ];
      await Promise.all([recordDatasetAssets(id, assets), recordDatasetAssets(id, assets)]);
      expect(blobReads).toBe(2);
      await recordDatasetAssets(id, assets);
      expect(blobReads).toBe(2);
      expect(await getDataset(id)).toMatchObject({
        assetHashes: ['batch-a', 'batch-b'],
        storedBytes: 5,
      });
      await recordDatasetAssets(id, [
        { sha256: 'absent', bytes: 99 },
        { sha256: 'batch-wrong', bytes: -1 },
      ]);
      expect(await getDataset(id)).toMatchObject({
        assetHashes: ['batch-a', 'batch-b'],
        storedBytes: 5,
      });
    } finally {
      spy.mockRestore();
    }
  });

  it('prunes obsolete rows after replacement while retaining current shared blobs', async () => {
    await cacheAsset('migration-only', new Uint8Array([1]));
    await cacheAsset('migration-shared', new Uint8Array([2]));
    await cacheAsset('other-legacy-only', new Uint8Array([3]));
    await cacheAsset('current-only', new Uint8Array([4]));
    await cacheAsset('same-version-only', new Uint8Array([6]));
    await cacheAsset('untracked-old-object', new Uint8Array([5]));
    await saveDataset(dataset('migration-version', false, ['migration-only', 'migration-shared']));
    const otherLegacy = dataset('other-legacy-version', true, [
      'other-legacy-only',
      'migration-shared',
    ]);
    otherLegacy.gtnhVersion = 'other-version';
    await saveDataset(otherLegacy);
    await saveDataset({
      ...dataset('current-version', false, ['migration-shared', 'current-only']),
      cacheVersion: CURRENT_DATASET_CACHE_VERSION,
    });
    await saveDataset({
      ...dataset('migration-version', false, ['migration-shared']),
      cacheVersion: CURRENT_DATASET_CACHE_VERSION,
    });
    const sameVersionObsolete = {
      ...dataset('same-version-obsolete', false, ['same-version-only']),
      gtnhVersion: 'migration-version',
      cacheVersion: CURRENT_DATASET_CACHE_VERSION,
    };
    await saveDataset(sameVersionObsolete);

    await migrateObsoleteDatasetStates('migration-version', [
      dataset('migration-version', false, ['migration-only', 'migration-shared']),
      otherLegacy,
      sameVersionObsolete,
    ]);

    expect(await getDataset('migration-version')).toMatchObject({
      cacheVersion: CURRENT_DATASET_CACHE_VERSION,
      assetHashes: ['migration-shared'],
    });
    expect(await getDataset('other-legacy-version')).toBeNull();
    expect(await getDataset('same-version-obsolete')).toBeNull();
    expect(await getDataset('current-version')).not.toBeNull();
    expect(await getCachedAsset('migration-only')).toBeNull();
    expect(await getCachedAsset('other-legacy-only')).toBeNull();
    expect(await getCachedAsset('same-version-only')).toBeNull();
    expect(await getCachedAsset('untracked-old-object')).toEqual(new Uint8Array([5]));
    expect(await getCachedAsset('migration-shared')).toEqual(new Uint8Array([2]));
    expect(await getCachedAsset('current-only')).toEqual(new Uint8Array([4]));
  });
});

describe('data left by an interrupted replacement', () => {
  it('is deleted, except files that are used, published or unknown', async () => {
    const save = (url: string, ...hashes: string[]) =>
      cacheMetadata(manifestCacheKey(url), url, {
        parts: hashes.map((sha256) => ({ sha256 })),
      });
    for (const hash of ['left-old', 'left-used', 'left-published', 'left-quests'])
      await cacheAsset(hash, new Uint8Array(1));
    const current = dataset('left-current', true, ['left-used']);
    await saveDataset(current);
    await save(current.manifestUrl, 'left-used');
    await save('https://example.test/published', 'left-published');
    await save('https://example.test/old', 'left-old', 'left-used', 'left-published');

    const stale = await staleManifestKeys(['https://example.test/published']);
    expect(stale).toEqual([manifestCacheKey('https://example.test/old')]);
    await removeStaleManifest(stale[0]!, new Set(['left-published']));
    expect(await getCachedAsset('left-old')).toBeNull();
    for (const hash of ['left-used', 'left-published', 'left-quests'])
      expect(await getCachedAsset(hash)).not.toBeNull();
    expect(await getCachedMetadata(stale[0]!)).toBeNull();
    expect(await staleManifestKeys(['https://example.test/published'])).toEqual([]);
    await removeDataset('left-current');
  });
});

describe('prepared dataset caches', () => {
  it('keeps only what the open version uses now', async () => {
    await saveDataset(dataset('open', true, []));
    await saveDataset(dataset('closed', false, []));
    await cacheRuntimeData('open', 'v2:entries', 1);
    await cacheRuntimeData('open', 'v1:entries', 1);
    await cacheRuntimeData('closed', 'v2:entries', 1);
    await keepRuntimeCache('open', 'v2');
    expect(await getRuntimeCache('open', 'v2:entries')).toBe(1);
    expect(await getRuntimeCache('open', 'v1:entries')).toBeNull();
    expect(await getRuntimeCache('closed', 'v2:entries')).toBeNull();
    await removeDataset('open');
    await removeDataset('closed');
  });

  it('preserves Maps and shared references, isolates versions, and deletes only the removed dataset cache', async () => {
    const item = { id: 'item', name: 'cached' };
    const projection = { entries: [item], byId: new Map([['item', item]]) };
    await saveDataset(dataset('prepared-a', false, []));
    await saveDataset(dataset('prepared-b', false, []));
    await cacheRuntimeData('prepared-a', 'projection-v1', projection);
    await cacheRuntimeData('prepared-b', 'projection-v1', { name: 'other version' });
    const restored = await getRuntimeCache<typeof projection>('prepared-a', 'projection-v1');
    expect(restored?.byId.get('item')).toBe(restored?.entries[0]);
    expect(await getRuntimeCache('prepared-a', 'projection-v2')).toBeNull();
    await removeDataset('prepared-a');
    expect(await getRuntimeCache('prepared-a', 'projection-v1')).toBeNull();
    expect(await getRuntimeCache('prepared-b', 'projection-v1')).toEqual({ name: 'other version' });
    await removeDataset('prepared-b');
  });
});
