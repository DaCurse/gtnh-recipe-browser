import { verifyAssetBytesAsync } from './integrity';
import {
  cacheAsset,
  cacheMetadata,
  getCachedAsset,
  getCachedMetadata,
  hasCachedAsset,
  removeCachedAsset,
} from './storage';
import type { DatasetAsset } from './datasetSchema';

interface AssetLoadProgress {
  loaded: number;
  total: number;
  cached: boolean;
}

type AssetProgressHandler = (progress: AssetLoadProgress) => void;

/** A download and those who wait for it. */
interface AssetLoad {
  bytes: Promise<Uint8Array>;
  cancel: () => void;
  waiting: number;
  watching: Set<AssetProgressHandler>;
}

const assetLoads = new Map<string, AssetLoad>();

function abortIfNeeded(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Operation was cancelled', 'AbortError');
}

/** How long to wait before asking again after a connection broke. */
const RETRY_PAUSES_MS = [1_000, 3_000];

/**
 * Asks again when the connection breaks, which browsers report as a TypeError. Answers with an
 * error status and wrong data are final, and so is a break while the device is offline.
 */
async function withRetries<T>(request: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (const pause of RETRY_PAUSES_MS) {
    try {
      return await request();
    } catch (error) {
      if (!(error instanceof TypeError) || navigator.onLine === false) throw error;
      abortIfNeeded(signal);
      console.warn('The connection broke, trying again', error);
      await new Promise((resolve) => setTimeout(resolve, pause));
      abortIfNeeded(signal);
    }
  }
  return request();
}

async function readResponseBytes(
  response: Response,
  asset: DatasetAsset,
  onProgress: AssetProgressHandler | undefined,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  if (!response.body) {
    abortIfNeeded(signal);
    const bytes = new Uint8Array(await response.arrayBuffer());
    abortIfNeeded(signal);
    onProgress?.({ loaded: bytes.byteLength, total: asset.bytes, cached: false });
    return bytes;
  }

  const bytes = new Uint8Array(asset.bytes);
  const reader = response.body.getReader();
  let loaded = 0;
  try {
    while (true) {
      abortIfNeeded(signal);
      const result = await reader.read();
      if (result.done) break;
      const end = loaded + result.value.byteLength;
      if (end > bytes.byteLength) {
        void reader.cancel().catch(() => {});
        throw new Error(`${asset.id}: size mismatch`);
      }
      bytes.set(result.value, loaded);
      loaded = end;
      onProgress?.({ loaded, total: asset.bytes, cached: false });
    }
  } finally {
    reader.releaseLock();
  }
  abortIfNeeded(signal);
  if (loaded !== bytes.byteLength) throw new Error(`${asset.id}: size mismatch`);
  return bytes;
}

async function download(
  asset: DatasetAsset,
  url: URL,
  onProgress?: AssetProgressHandler,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const { offset } = asset;
  // Browsers handle ranges of one file one at a time if they may keep them, so they may not.
  const response = await fetch(
    url,
    offset === undefined
      ? { signal }
      : {
          signal,
          cache: 'no-store',
          headers: { Range: `bytes=${offset}-${offset + asset.bytes - 1}` },
        },
  );
  if (!response.ok) throw new Error(`Unable to download ${asset.id}: HTTP ${response.status}`);
  // A server without support for ranges sends the whole file.
  return offset !== undefined && response.status !== 206
    ? new Uint8Array(await response.arrayBuffer()).slice(offset, offset + asset.bytes)
    : readResponseBytes(response, asset, onProgress, signal);
}

async function downloadVerified(
  asset: DatasetAsset,
  manifestUrl: string,
  onProgress?: AssetProgressHandler,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  abortIfNeeded(signal);
  const cached = await getCachedAsset(asset.sha256);
  if (cached) {
    onProgress?.({ loaded: cached.byteLength, total: asset.bytes, cached: true });
    let valid = false;
    try {
      await verifyAssetBytesAsync(asset, cached);
      valid = true;
    } catch {
      // Remove a stale or corrupt record before attempting a clean download.
    }
    abortIfNeeded(signal);
    if (valid) return cached;
    await removeCachedAsset(asset.sha256);
  }

  abortIfNeeded(signal);
  if (!asset.url) throw new Error(`${asset.id}: the asset has no URL`);
  const url = new URL(asset.url, manifestUrl);
  const bytes = await withRetries(() => download(asset, url, onProgress, signal), signal);
  await verifyAssetBytesAsync(asset, bytes);
  abortIfNeeded(signal);
  try {
    await cacheAsset(asset.sha256, bytes);
  } catch (error) {
    // A full or blocked storage must not keep anyone from browsing.
    console.warn(`Unable to keep ${asset.id} on this device`, error);
  }
  return bytes;
}

function startLoad(asset: DatasetAsset, manifestUrl: string): AssetLoad {
  const controller = new AbortController();
  const watching = new Set<AssetProgressHandler>();
  const report: AssetProgressHandler = (progress) => {
    for (const watch of watching) watch(progress);
  };
  const forget = () => {
    if (assetLoads.get(asset.sha256) === load) assetLoads.delete(asset.sha256);
  };
  const load: AssetLoad = {
    bytes: downloadVerified(asset, manifestUrl, report, controller.signal),
    cancel: () => {
      forget();
      controller.abort();
    },
    waiting: 0,
    watching,
  };
  assetLoads.set(asset.sha256, load);
  void load.bytes.then(forget, forget);
  return load;
}

/**
 * Reads an asset from this device or the network and checks it. Callers share one download, which
 * goes on until all of them cancel. It is kept on this device if there is room.
 */
export async function fetchVerified(
  asset: DatasetAsset,
  manifestUrl: string,
  onProgress?: AssetProgressHandler,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  abortIfNeeded(signal);
  const load = assetLoads.get(asset.sha256) ?? startLoad(asset, manifestUrl);
  load.waiting++;
  if (onProgress) load.watching.add(onProgress);
  let stop = () => {};
  const cancelled = new Promise<never>((_, reject) => {
    stop = () => reject(new DOMException('Operation was cancelled', 'AbortError'));
  });
  signal?.addEventListener('abort', stop);
  try {
    return await Promise.race([load.bytes, cancelled]);
  } finally {
    signal?.removeEventListener('abort', stop);
    if (onProgress) load.watching.delete(onProgress);
    if (!--load.waiting) load.cancel();
  }
}

/** Makes sure that this device keeps an asset. Fails if there is no room for it. */
export async function storeVerified(
  asset: DatasetAsset,
  manifestUrl: string,
  onProgress?: AssetProgressHandler,
  signal?: AbortSignal,
): Promise<void> {
  const bytes = await fetchVerified(asset, manifestUrl, onProgress, signal);
  if (!(await hasCachedAsset(asset.sha256))) await cacheAsset(asset.sha256, bytes);
}

export async function fetchJsonNetworkFirst<T>(
  url: string,
  cacheKey: string,
  cachedWaitMs?: number,
): Promise<{ url: string; value: T }> {
  const cached = cachedWaitMs === undefined ? null : await getCachedMetadata<T>(cacheKey);
  const request = async () => {
    const response = await fetch(url, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const value = (await response.json()) as T;
    const result = { url: response.url || url, value };
    await cacheMetadata(cacheKey, result.url, value);
    return result;
  };
  const network = withRetries(async () => {
    try {
      return await request();
    } catch (networkError) {
      // A saved copy is better than waiting for another try.
      const fallback = cached ?? (await getCachedMetadata<T>(cacheKey));
      if (fallback) return fallback;
      throw networkError;
    }
  });
  if (!cached || cachedWaitMs === undefined) return network;
  // Continue revalidation in the background; a stalled server cannot delay a cached startup.
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      network,
      new Promise<typeof cached>((resolve) => {
        timer = setTimeout(() => resolve(cached), cachedWaitMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function decompress(bytes: Uint8Array): Promise<Uint8Array> {
  const input = Uint8Array.from(bytes).buffer;
  const stream = new Blob([input]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function yieldToBrowser(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}
