import { describe, expect, it } from 'vitest';
import { installOfflineAssets, missingBytes, storageShortfall } from '../src/lib/dataset/offline';
import type { AssetDescriptor } from '../src/lib/types';

const assets: AssetDescriptor[] = Array.from({ length: 5 }, (_, index) => ({
  id: `asset-${index}`,
  url: `./asset-${index}`,
  bytes: 10 + index,
  sha256: `hash-${index}`,
  encoding: 'identity',
}));

describe('offline asset installation', () => {
  it('reports quota shortfalls while tolerating unavailable estimates', () => {
    expect(storageShortfall(80, 50, 100)).toBe(30);
    expect(storageShortfall(40, 50, 100)).toBe(0);
    expect(storageShortfall(80, undefined, 100)).toBeUndefined();
  });

  it('counts every missing asset once', () => {
    const stored = new Map([
      ['hash-0', 10],
      ['hash-1', 3],
    ]);
    expect(missingBytes([...assets, assets[4]!], stored)).toBe(11 + 12 + 13 + 14);
    expect(() => missingBytes([assets[4]!, { ...assets[4]!, bytes: 1 }], stored)).toThrow(
      'Conflicting asset sizes',
    );
  });

  it('limits downloads to three and persists progressive completion', async () => {
    let active = 0;
    let maximum = 0;
    const persisted: number[] = [];
    const completed = await installOfflineAssets({
      assets,
      load: async (asset, progress) => {
        active++;
        maximum = Math.max(maximum, active);
        progress(asset.bytes);
        await Promise.resolve();
        active--;
      },
      persist: async (hashes) => {
        persisted.push(hashes.size);
      },
    });

    expect(maximum).toBe(3);
    expect(completed.size).toBe(5);
    expect(persisted).toEqual([5]);
  });

  it('checkpoints batches of durable assets and marks completion once', async () => {
    const dataset = Array.from({ length: 35 }, (_, index) => ({
      ...assets[0]!,
      sha256: `hash-${index}`,
    }));
    const persisted: Array<[number, boolean]> = [];
    await installOfflineAssets({
      assets: dataset,
      concurrency: 8,
      load: async () => {},
      persist: async (hashes, complete) => {
        persisted.push([hashes.size, complete]);
      },
    });
    expect(persisted).toEqual([
      [16, false],
      [32, false],
      [35, true],
    ]);
  });

  it('resumes verified assets without loading them again', async () => {
    const loaded: string[] = [];
    const progress: number[][] = [];
    await installOfflineAssets({
      assets,
      completedHashes: new Set(['hash-0', 'hash-3']),
      load: async (asset) => {
        loaded.push(asset.id);
      },
      persist: async () => {},
      onProgress: ({ loadedBytes, totalBytes }) => progress.push([loadedBytes, totalBytes]),
    });

    // Only what was missing counts.
    expect(progress[0]).toEqual([0, 37]);
    expect(progress.at(-1)).toEqual([37, 37]);

    expect(loaded).toEqual(expect.arrayContaining(['asset-1', 'asset-2', 'asset-4']));
    expect(loaded).not.toContain('asset-0');
    expect(loaded).not.toContain('asset-3');
  });

  it('retries a failed asset at most three times', async () => {
    let calls = 0;
    await installOfflineAssets({
      assets: [assets[0]],
      load: async () => {
        calls++;
        if (calls < 3) throw new Error('temporary failure');
      },
      persist: async () => {},
      retryDelay: async () => {},
    });
    expect(calls).toBe(3);

    calls = 0;
    await expect(
      installOfflineAssets({
        assets: [assets[0]],
        load: async () => {
          calls++;
          throw new Error('permanent failure');
        },
        persist: async () => {},
        retryDelay: async () => {},
      }),
    ).rejects.toThrow('permanent failure');
    expect(calls).toBe(3);
  });

  it('cancels stale work while retaining completed assets', async () => {
    const controller = new AbortController();
    let saved = new Set<string>();
    const pending = installOfflineAssets({
      assets,
      concurrency: 1,
      signal: controller.signal,
      load: async (asset) => {
        if (asset.id === 'asset-1') controller.abort();
      },
      persist: async (hashes) => {
        saved = new Set(hashes);
      },
      retryDelay: async () => {},
    });

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(saved).toEqual(new Set(['hash-0']));
  });

  it('saves completed in-flight work before returning a download failure', async () => {
    const loaded: string[] = [];
    const persisted: string[][] = [];
    await expect(
      installOfflineAssets({
        assets,
        concurrency: 2,
        attempts: 1,
        load: async (asset) => {
          loaded.push(asset.id);
          if (asset.id === 'asset-0') throw new Error('network failure');
          await new Promise((resolve) => setTimeout(resolve, 0));
        },
        persist: async (hashes, complete) => {
          expect(complete).toBe(false);
          persisted.push([...hashes]);
        },
      }),
    ).rejects.toThrow('network failure');
    expect(loaded).toEqual(['asset-0', 'asset-1']);
    expect(persisted).toEqual([['hash-1']]);
  });

  it('reports aggregate byte progress without exceeding the pack size', async () => {
    const loadedBytes: number[] = [];
    await installOfflineAssets({
      assets: assets.slice(0, 2),
      load: async (asset, progress) => {
        progress(Math.floor(asset.bytes / 2));
        progress(asset.bytes);
      },
      persist: async () => {},
      onProgress: (progress) => loadedBytes.push(progress.loadedBytes),
    });

    expect(Math.max(...loadedBytes)).toBe(assets[0].bytes + assets[1].bytes);
    expect(Math.min(...loadedBytes)).toBeGreaterThanOrEqual(0);
    expect(loadedBytes).toEqual([...loadedBytes].sort((left, right) => left - right));
  });

  it('does not move progress backwards when a partial transfer retries', async () => {
    const loadedBytes: number[] = [];
    let attempt = 0;
    await installOfflineAssets({
      assets: [assets[0]!],
      load: async (asset, progress) => {
        attempt++;
        progress(attempt === 1 ? asset.bytes - 1 : 1);
        if (attempt === 1) throw new Error('retry');
        progress(asset.bytes);
      },
      persist: async () => {},
      retryDelay: async () => {},
      onProgress: (progress) => loadedBytes.push(progress.loadedBytes),
    });
    expect(loadedBytes).toEqual([...loadedBytes].sort((left, right) => left - right));
    expect(loadedBytes.at(-1)).toBe(assets[0]!.bytes);
  });

  it('downloads a content-addressed blob only once when manifests reference it twice', async () => {
    const shared = { ...assets[0]!, id: 'shared-from-catalog' };
    const loaded: string[] = [];
    const progress: number[] = [];
    const completed = await installOfflineAssets({
      assets: [assets[0]!, shared, assets[1]!],
      load: async (asset, onProgress) => {
        loaded.push(asset.id);
        onProgress(asset.bytes);
      },
      persist: async () => {},
      onProgress: (value) => progress.push(value.totalBytes),
    });

    expect(loaded).toEqual(['asset-0', 'asset-1']);
    expect(completed).toEqual(new Set(['hash-0', 'hash-1']));
    expect(progress.at(-1)).toBe(21);
  });
});
