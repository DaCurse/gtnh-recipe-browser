import type { AssetDescriptor, OfflineInstallProgress } from '../types';

const checkpointInterval = 16;

export interface OfflineInstallOptions {
  assets: readonly AssetDescriptor[];
  completedHashes?: ReadonlySet<string>;
  concurrency?: number;
  attempts?: number;
  signal?: AbortSignal;
  load: (
    asset: AssetDescriptor,
    onProgress: (loaded: number) => void,
    signal?: AbortSignal,
  ) => Promise<void>;
  persist: (completedHashes: ReadonlySet<string>, complete: boolean) => Promise<void>;
  onProgress?: (progress: OfflineInstallProgress) => void;
  retryDelay?: (attempt: number) => Promise<void>;
}

function abortError(): DOMException {
  return new DOMException('Offline download was cancelled', 'AbortError');
}

function assertActive(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

export function storageShortfall(
  requiredBytes: number,
  usage?: number,
  quota?: number,
): number | undefined {
  if (usage === undefined || quota === undefined) return undefined;
  return Math.max(0, requiredBytes - Math.max(0, quota - usage));
}

/** What is still to be downloaded of these assets. Versions share many of them. */
export function missingBytes(
  assets: ReadonlyArray<{ sha256: string; bytes: number }>,
  storedSizes: ReadonlyMap<string, number>,
): number {
  const missing = new Map<string, number>();
  for (const { sha256, bytes } of assets) {
    if ((missing.get(sha256) ?? bytes) !== bytes)
      throw new Error(`Conflicting asset sizes share hash ${sha256}`);
    if (storedSizes.get(sha256) !== bytes) missing.set(sha256, bytes);
  }
  return [...missing.values()].reduce((total, bytes) => total + bytes, 0);
}

/** Its progress counts only what wasn't stored before. */
export async function installOfflineAssets({
  assets,
  completedHashes = new Set(),
  concurrency = 3,
  attempts = 3,
  signal,
  load,
  persist,
  onProgress,
  retryDelay = (attempt) => new Promise((resolve) => setTimeout(resolve, 250 * 2 ** (attempt - 1))),
}: OfflineInstallOptions): Promise<Set<string>> {
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new RangeError('Concurrency must be a positive integer');
  }
  if (!Number.isInteger(attempts) || attempts < 1) {
    throw new RangeError('Retry attempts must be a positive integer');
  }

  const assetsByHash = new Map<string, AssetDescriptor>();
  for (const asset of assets) {
    const previous = assetsByHash.get(asset.sha256);
    if (previous && (previous.bytes !== asset.bytes || previous.encoding !== asset.encoding)) {
      throw new Error(`Conflicting descriptors share asset hash ${asset.sha256}`);
    }
    // Keep the first descriptor's URL/label; the SHA is the ownership key and
    // later manifest references must not schedule a second physical download.
    if (!previous) assetsByHash.set(asset.sha256, asset);
  }
  const uniqueAssets = [...assetsByHash.values()];
  const completed = new Set(
    uniqueAssets.filter((asset) => completedHashes.has(asset.sha256)).map((asset) => asset.sha256),
  );
  const remaining = uniqueAssets.filter((asset) => !completed.has(asset.sha256));
  const totalBytes = remaining.reduce((total, asset) => total + asset.bytes, 0);
  let completedBytes = 0;
  let inFlightBytes = 0;
  let lastReportedBytes = 0;
  let next = 0;
  let stopped = false;
  let checkpointSize = completed.size;
  let saveQueue = Promise.resolve();

  const report = (asset?: AssetDescriptor, retry?: number) => {
    lastReportedBytes = Math.max(
      lastReportedBytes,
      Math.min(totalBytes, completedBytes + inFlightBytes),
    );
    onProgress?.({
      loadedBytes: lastReportedBytes,
      totalBytes,
      completedAssets: completed.size,
      totalAssets: uniqueAssets.length,
      currentAsset: asset?.id,
      retry,
    });
  };

  report();
  const worker = async () => {
    while (!stopped) {
      assertActive(signal);
      const index = next++;
      if (index >= remaining.length) return;
      const asset = remaining[index];
      for (let attempt = 1; attempt <= attempts; attempt++) {
        if (stopped) return;
        assertActive(signal);
        let loadedBytes = 0;
        let loaded = false;
        report(asset, attempt > 1 ? attempt : undefined);
        try {
          await load(
            asset,
            (loaded) => {
              const nextLoaded = Math.max(0, Math.min(asset.bytes, loaded));
              inFlightBytes += nextLoaded - loadedBytes;
              loadedBytes = nextLoaded;
              report(asset, attempt > 1 ? attempt : undefined);
            },
            signal,
          );
          assertActive(signal);
          loaded = true;
        } catch (error) {
          if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
            throw abortError();
          }
          if (attempt === attempts) throw error;
        } finally {
          inFlightBytes -= loadedBytes;
        }
        // The asset loader resolves only after verification and durable caching.
        // A checkpoint failure must not retry the underlying transfer.
        if (!loaded) {
          await retryDelay(attempt);
          continue;
        }
        completed.add(asset.sha256);
        completedBytes += asset.bytes;
        if (
          completed.size - checkpointSize >= checkpointInterval &&
          completed.size < uniqueAssets.length
        ) {
          const snapshot = new Set(completed);
          checkpointSize = snapshot.size;
          saveQueue = saveQueue.then(() => persist(snapshot, false));
          await saveQueue;
        }
        report(asset);
        break;
      }
    }
  };

  const results = await Promise.allSettled(
    Array.from({ length: Math.min(concurrency, remaining.length) }, () =>
      worker().catch((error: unknown) => {
        stopped = true;
        throw error;
      }),
    ),
  );
  const failed = results.find((result) => result.status === 'rejected');
  if (failed || signal?.aborted) {
    if (completed.size > checkpointSize) await persist(completed, false);
    if (failed) throw failed.reason;
    throw abortError();
  }
  await persist(completed, true);
  report();
  return completed;
}
